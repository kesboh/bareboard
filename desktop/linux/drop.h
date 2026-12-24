#pragma once
#include <webkit/webkit.h>
#include <vector>

// WebKitGTK can expose a native drag as text/uri-list with an empty FileList.
// Keep the paths in GTK and give them to the normal multi-file input once.
namespace drop {
constexpr auto key = "bareboard-drop";

static gboolean choose(WebKitWebView* view, WebKitFileChooserRequest* request, gpointer) {
    auto types = webkit_file_chooser_request_get_mime_types(request);
    if (!types || g_strcmp0(types[0], "application/x-bareboard-drop")) return FALSE;
    g_auto(GStrv) files = static_cast<GStrv>(g_object_steal_data(G_OBJECT(view), key));
    if (files)
        webkit_file_chooser_request_select_files(request, files);
    else
        webkit_file_chooser_request_cancel(request);
    return TRUE;
}

static void script(WebKitWebView* view, const char* code) {
    webkit_web_view_evaluate_javascript(view, code, -1, nullptr, nullptr, nullptr, nullptr, nullptr);
}

// Both desktop file activation and native drops supply GFiles from GTK.
static gboolean openFiles(WebKitWebView* view, GFile* const* items, unsigned count) {
    if (!count || count > 12000) return FALSE;
    g_auto(GStrv) files = g_new0(char*, count + 1);
    for (unsigned i = 0; i < count; ++i) {
        files[i] = g_file_get_path(items[i]);
        if (!files[i] || !g_file_test(files[i], G_FILE_TEST_IS_REGULAR)) return FALSE;
    }
    g_object_set_data_full(G_OBJECT(view), key, g_steal_pointer(&files),
                           [](gpointer p) { g_strfreev(static_cast<GStrv>(p)); });
    script(view, R"JS((() => {
        const input = document.getElementById('files');
        input.accept = 'application/x-bareboard-drop';
        try { input.click(); } finally { input.removeAttribute('accept'); }
    })())JS");
    return TRUE;
}

static gboolean receive(GtkDropTarget*, const GValue* value, double, double, WebKitWebView* view) {
    auto* list = static_cast<GdkFileList*>(g_value_get_boxed(value));
    std::vector<GFile*> files;
    for (auto* item = gdk_file_list_get_files(list); item; item = item->next)
        files.push_back(G_FILE(item->data));
    return openFiles(view, files.data(), files.size());
}

static void install(WebKitWebView* view) {
    auto* target = gtk_drop_target_new(GDK_TYPE_FILE_LIST, GDK_ACTION_COPY);
    gtk_event_controller_set_propagation_phase(GTK_EVENT_CONTROLLER(target), GTK_PHASE_CAPTURE);
    auto enter = +[](GtkDropTarget*, double, double, WebKitWebView* view) {
        script(view, "document.getElementById('drop-overlay').hidden=false");
        return GDK_ACTION_COPY;
    };
    auto leave = +[](GtkDropTarget*, WebKitWebView* view) {
        script(view, "document.getElementById('drop-overlay').hidden=true");
    };
    g_signal_connect(target, "enter", G_CALLBACK(enter), view);
    g_signal_connect(target, "leave", G_CALLBACK(leave), view);
    g_signal_connect(target, "drop", G_CALLBACK(receive), view);
    g_signal_connect(view, "run-file-chooser", G_CALLBACK(choose), nullptr);
    gtk_widget_add_controller(GTK_WIDGET(view), GTK_EVENT_CONTROLLER(target));
}
} // namespace drop
