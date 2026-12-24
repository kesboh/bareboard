#pragma once
#include <webkit/webkit.h>
#include <filesystem>
#include <vector>
#include <stdexcept>

namespace folder {
namespace fs = std::filesystem;
struct Selection {
    WebKitFileChooserRequest* request;
    fs::path root;
    std::vector<std::string> files;
    ~Selection() { g_object_unref(request); }
};

// Only the native picker supplies paths. Do not follow links outside the job.
static void scan(GTask* task, gpointer, gpointer data, GCancellable*) {
    auto& job = *static_cast<Selection*>(data);
    try {
        if (job.root.empty()) throw std::runtime_error("Select a local folder.");
        uintmax_t bytes = 0;
        for (const auto& entry : fs::recursive_directory_iterator(job.root)) {
            if (!fs::is_regular_file(entry.symlink_status())) continue;
            const auto& path = entry.path().native();
            if (!g_utf8_validate(path.c_str(), -1, nullptr))
                throw std::runtime_error("A filename is not valid UTF-8.");
            const auto size = entry.file_size();
            if (job.files.size() >= 12000 || size > 400ull * 1024 * 1024 - bytes)
                throw std::runtime_error("Folder exceeds 12,000 files or 400 MiB.");
            bytes += size;
            job.files.push_back(path);
        }
        if (job.files.empty()) throw std::runtime_error("The folder contains no files.");
        g_task_return_boolean(task, TRUE);
    } catch (const std::exception& error) {
        g_task_return_new_error(task, G_IO_ERROR, G_IO_ERROR_FAILED, "%s", error.what());
    }
}

static void deliver(GObject* source, GAsyncResult* result, gpointer data) {
    g_autoptr(GTask) task = G_TASK(data);
    auto& job = *static_cast<Selection*>(g_task_get_task_data(task));
    g_autoptr(GError) error = nullptr;
    g_autoptr(JSCValue) ready =
        webkit_web_view_call_async_javascript_function_finish(WEBKIT_WEB_VIEW(source), result, &error);
    if (error) g_warning("Cannot deliver folder metadata: %s", error->message);
    if (!ready || !jsc_value_to_boolean(ready)) {
        webkit_file_chooser_request_cancel(job.request);
        return;
    }
    std::vector<const char*> paths;
    for (const auto& path : job.files)
        paths.push_back(path.c_str());
    paths.push_back(nullptr);
    webkit_file_chooser_request_select_files(job.request, paths.data());
}

static void scanned(GObject* source, GAsyncResult* result, gpointer) {
    auto* task = G_TASK(result);
    auto& job = *static_cast<Selection*>(g_task_get_task_data(task));
    g_autoptr(GError) error = nullptr;
    if (!g_task_propagate_boolean(task, &error) && !error) {
        webkit_file_chooser_request_cancel(job.request);
        return;
    }
    // WebKit supplies ordinary File objects without webkitRelativePath.
    // Send just the relative names in the same order, never JS source or file bytes.
    GVariantBuilder args, names;
    g_variant_builder_init(&args, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_init(&names, G_VARIANT_TYPE_VARDICT);
    const auto base = job.root.parent_path();
    unsigned index = 0;
    if (!error)
        for (const auto& path : job.files) {
            const auto name = fs::path(path).lexically_relative(base);
            g_variant_builder_add(&names, "{sv}", std::to_string(index++).c_str(),
                                  g_variant_new_string(name.c_str()));
        }
    const auto type = webkit_file_chooser_request_get_mime_types(job.request)[0];
    g_variant_builder_add(&args, "{sv}", "type", g_variant_new_string(type));
    g_variant_builder_add(&args, "{sv}", "names", g_variant_builder_end(&names));
    g_variant_builder_add(&args, "{sv}", "failure", g_variant_new_string(error ? error->message : ""));
    webkit_web_view_call_async_javascript_function(
        WEBKIT_WEB_VIEW(source),
        "return globalThis.bareboardFolderReady?.(type, Object.values(names), failure) || false;", -1,
        g_variant_builder_end(&args), nullptr, nullptr, nullptr, deliver, g_object_ref(task));
}

#if GTK_CHECK_VERSION(4, 10, 0)
static void response(GObject* dialog, GAsyncResult* result, gpointer data) {
    g_autoptr(GError) error = nullptr;
    g_autoptr(GFile) file = gtk_file_dialog_select_folder_finish(GTK_FILE_DIALOG(dialog), result, &error);
    if (error && !g_error_matches(error, GTK_DIALOG_ERROR, GTK_DIALOG_ERROR_DISMISSED) &&
        !g_error_matches(error, GTK_DIALOG_ERROR, GTK_DIALOG_ERROR_CANCELLED)) {
        g_autoptr(GTask) task = G_TASK(data);
        g_task_return_error(task, g_steal_pointer(&error));
        return;
    }
#else
static void response(GtkNativeDialog* dialog, int code, gpointer data) {
    g_autoptr(GFile) file =
        code == GTK_RESPONSE_ACCEPT ? gtk_file_chooser_get_file(GTK_FILE_CHOOSER(dialog)) : nullptr;
    g_object_unref(dialog);
#endif
    g_autoptr(GTask) task = G_TASK(data);
    auto& job = *static_cast<Selection*>(g_task_get_task_data(task));
    if (!file) {
        g_task_return_boolean(task, FALSE);
        return;
    }
    g_autofree char* path = g_file_get_path(file);
    if (path) job.root = path;
    g_task_run_in_thread(task, scan);
}

static gboolean choose(WebKitWebView* view, WebKitFileChooserRequest* request, gpointer) {
    const auto types = webkit_file_chooser_request_get_mime_types(request);
    if (!types || !types[0] || !g_str_has_prefix(types[0], "application/x-bareboard-directory-"))
        return FALSE;
    const char* title = g_str_has_prefix(types[0], "application/x-bareboard-directory-revision-")
                            ? "Open revision B folder"
                            : "Open board folder";
    auto* task = g_task_new(view, nullptr, scanned, nullptr);
    auto* job = new Selection{WEBKIT_FILE_CHOOSER_REQUEST(g_object_ref(request)), {}, {}};
    g_task_set_task_data(task, job, [](gpointer p) { delete static_cast<Selection*>(p); });
    auto* parent = GTK_WINDOW(gtk_widget_get_root(GTK_WIDGET(view)));
#if GTK_CHECK_VERSION(4, 10, 0)
    g_autoptr(GtkFileDialog) dialog = gtk_file_dialog_new();
    gtk_file_dialog_set_title(dialog, title);
    gtk_file_dialog_select_folder(dialog, parent, nullptr, response, task);
#else
    auto* dialog =
        gtk_file_chooser_native_new(title, parent, GTK_FILE_CHOOSER_ACTION_SELECT_FOLDER, "_Open", "_Cancel");
    gtk_native_dialog_set_modal(GTK_NATIVE_DIALOG(dialog), TRUE);
    g_signal_connect(dialog, "response", G_CALLBACK(response), task);
    gtk_native_dialog_show(GTK_NATIVE_DIALOG(dialog));
#endif
    return TRUE;
}

static void install(WebKitWebView* view) {
    // The GTK request API exposes accept types but no directory flag.
    auto* script = webkit_user_script_new(
        "globalThis.bareboardFolderType='application/x-bareboard-directory';",
        WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, nullptr, nullptr);
    webkit_user_content_manager_add_script(webkit_web_view_get_user_content_manager(view), script);
    webkit_user_script_unref(script);
    g_signal_connect(view, "run-file-chooser", G_CALLBACK(choose), nullptr);
}
} // namespace folder
