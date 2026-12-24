#include <webkit/webkit.h>
#include <filesystem>
#include <cstdio>

#include "wheel.h"
#include "folder.h"
#include "drop.h"

#if GTK_CHECK_VERSION(4, 8, 0)
struct BoardWheel {
    bool overBoard = false;
    WheelSteps steps;
};

static void installBoardWheel(WebKitWebView* view, WebKitUserContentManager* manager) {
    auto* wheel = new BoardWheel;
    g_object_set_data_full(G_OBJECT(manager), "board-wheel", wheel,
                           [](gpointer p) { delete static_cast<BoardWheel*>(p); });
    auto hover = +[](WebKitUserContentManager*, JSCValue* value, BoardWheel* state) {
        state->overBoard = jsc_value_to_boolean(value);
        state->steps = {};
    };
    g_signal_connect(manager, "script-message-received::boardHover", G_CALLBACK(hover), wheel);
    webkit_user_content_manager_register_script_message_handler(manager, "boardHover", nullptr);
    auto* script = webkit_user_script_new(R"JS(
        (() => {
            const board = document.getElementById('board');
            if (!board) return;
            const hover = over => window.webkit.messageHandlers.boardHover.postMessage(over);
            let pointer;
            board.addEventListener('pointerenter', e => { pointer = e; hover(true); });
            board.addEventListener('pointermove', e => { pointer = e; });
            board.addEventListener('pointerleave', () => { pointer = null; hover(false); });
            window.bareboardWheel = steps => {
                if (!pointer) return;
                const {clientX, clientY} = pointer;
                // One full notch measured 84 CSS pixels on the Wayland desktop.
                const deltaY = Math.sign(steps) * 84;
                for (let i = 0; i < Math.abs(steps); ++i)
                    board.dispatchEvent(new WheelEvent('wheel', {clientX, clientY, deltaY, cancelable:true}));
            };
        })();
    )JS",
                                          WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
                                          WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_END, nullptr, nullptr);
    webkit_user_content_manager_add_script(manager, script);
    webkit_user_script_unref(script);

    auto* capture = gtk_event_controller_legacy_new();
    gtk_event_controller_set_propagation_phase(capture, GTK_PHASE_CAPTURE);
    auto scroll = +[](GtkEventController* controller, GdkEvent* event, BoardWheel* state) -> gboolean {
        if (!state->overBoard || gdk_event_get_event_type(event) != GDK_SCROLL ||
            gdk_scroll_event_get_unit(event) != GDK_SCROLL_UNIT_WHEEL)
            return FALSE;
        double dx = 0, dy = 0;
        gdk_scroll_event_get_deltas(event, &dx, &dy);
        if (!dy) return FALSE;
        const int steps = state->steps.add(dy, gdk_event_get_time(event));
        if (steps) {
            auto* web = WEBKIT_WEB_VIEW(gtk_event_controller_get_widget(controller));
            g_autofree char* call = g_strdup_printf("window.bareboardWheel?.(%d)", steps);
            webkit_web_view_evaluate_javascript(web, call, -1, nullptr, nullptr, nullptr, nullptr, nullptr);
        }
        return TRUE;
    };
    g_signal_connect(capture, "event", G_CALLBACK(scroll), wheel);
    gtk_widget_add_controller(GTK_WIDGET(view), capture);
}
#endif

constexpr auto viewerUri = "https://bareboard.example/";

static gboolean policy(WebKitWebView*, WebKitPolicyDecision* decision, WebKitPolicyDecisionType type,
                       gpointer) {
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
        auto* action = webkit_navigation_policy_decision_get_navigation_action(
            WEBKIT_NAVIGATION_POLICY_DECISION(decision));
        auto* uri = webkit_uri_request_get_uri(webkit_navigation_action_get_request(action));
        if (!g_strcmp0(uri, viewerUri)) return FALSE;
        // PNG and CSV exports use local object URLs.
        if (uri && g_str_has_prefix(uri, "blob:https://bareboard.example/")) {
            webkit_policy_decision_download(decision);
            return TRUE;
        }
    }
    webkit_policy_decision_ignore(decision);
    return TRUE;
}

static void restrictBrowserUI(WebKitWebView* view) {
    g_signal_connect(view, "decide-policy", G_CALLBACK(policy), nullptr);
    auto disableMenu =
        +[](WebKitWebView*, WebKitContextMenu*, WebKitHitTestResult*, gpointer) -> gboolean { return TRUE; };
    g_signal_connect(view, "context-menu", G_CALLBACK(disableMenu), nullptr);
    // Reload discards the local board. Keep viewer shortcuts such as Ctrl+O.
    auto* keys = gtk_event_controller_key_new();
    auto preventReload =
        +[](GtkEventControllerKey*, guint key, guint, GdkModifierType modifiers, gpointer) -> gboolean {
        return key == GDK_KEY_F5 || ((modifiers & GDK_CONTROL_MASK) && gdk_keyval_to_lower(key) == GDK_KEY_r);
    };
    gtk_event_controller_set_propagation_phase(keys, GTK_PHASE_CAPTURE);
    g_signal_connect(keys, "key-pressed", G_CALLBACK(preventReload), nullptr);
    gtk_widget_add_controller(GTK_WIDGET(view), keys);
}

static void openWindow(GtkApplication* app, GFile** files, int count, const char*, gpointer data) {
    auto* window = gtk_application_window_new(app);
    gtk_window_set_title(GTK_WINDOW(window), "Bareboard");
    gtk_window_set_icon_name(GTK_WINDOW(window), g_application_get_application_id(G_APPLICATION(app)));
    if (!data) {
        auto* message = gtk_label_new("Could not load index.html beside Bareboard.\n"
                                      "Rebuild the viewer or restore the missing file.");
        gtk_window_set_default_size(GTK_WINDOW(window), 460, 160);
        gtk_window_set_child(GTK_WINDOW(window), message);
        gtk_window_present(GTK_WINDOW(window));
        return;
    }
    gtk_window_set_default_size(GTK_WINDOW(window), 1280, 900);
    auto* view = WEBKIT_WEB_VIEW(webkit_web_view_new());
    restrictBrowserUI(view);
    folder::install(view);
    drop::install(view);
    const bool software = g_strcmp0(g_getenv("BAREBOARD_RENDERER"), "software") == 0;
    auto* manager = webkit_web_view_get_user_content_manager(view);
#if WEBKIT_CHECK_VERSION(2, 46, 0)
    auto* settings = webkit_web_view_get_settings(view);
    webkit_settings_set_enable_2d_canvas_acceleration(settings, !software);
    if (!software) {
        // Avoid sharing accelerated image surfaces between the worker and the page.
        auto* script = webkit_user_script_new("globalThis.bareboardPixelTransfer = true;",
                                              WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
                                              WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, nullptr, nullptr);
        webkit_user_content_manager_add_script(manager, script);
        webkit_user_script_unref(script);
    }
#else
    webkit_settings_set_hardware_acceleration_policy(webkit_web_view_get_settings(view),
                                                     WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER);
#endif
#if GTK_CHECK_VERSION(4, 8, 0)
    installBoardWheel(view, manager);
#endif
    if (g_getenv("BAREBOARD_PROBE")) {
        auto report = +[](WebKitUserContentManager*, JSCValue* value, gpointer) {
            g_autofree char* json = jsc_value_to_string(value);
            std::puts(json);
            std::fflush(stdout);
        };
        g_signal_connect(manager, "script-message-received::report", G_CALLBACK(report), nullptr);
        webkit_user_content_manager_register_script_message_handler(manager, "report", nullptr);
    }
    if (count) {
        auto* pending = g_ptr_array_new_with_free_func(g_object_unref);
        for (int i = 0; i < count; ++i) g_ptr_array_add(pending, g_object_ref(files[i]));
        g_object_set_data_full(G_OBJECT(view), "launch-files", pending,
                               [](gpointer p) { g_ptr_array_unref(static_cast<GPtrArray*>(p)); });
        auto loaded = +[](WebKitWebView* web, WebKitLoadEvent event, gpointer) {
            if (event != WEBKIT_LOAD_FINISHED) return;
            g_autoptr(GPtrArray) list =
                static_cast<GPtrArray*>(g_object_steal_data(G_OBJECT(web), "launch-files"));
            if (!list) return;
            std::vector<GFile*> items;
            for (unsigned i = 0; i < list->len; ++i) items.push_back(G_FILE(list->pdata[i]));
            if (!drop::openFiles(web, items.data(), items.size()))
                g_warning("Cannot open the selected files");
        };
        g_signal_connect(view, "load-changed", G_CALLBACK(loaded), nullptr);
    }
    gtk_window_set_child(GTK_WINDOW(window), GTK_WIDGET(view));
    webkit_web_view_load_html(view, static_cast<const char*>(data), viewerUri);
    gtk_window_present(GTK_WINDOW(window));
}

int main(int argc, char** argv) {
    std::error_code ec;
    auto path = std::filesystem::canonical("/proc/self/exe", ec).parent_path() / "index.html";
    g_autofree char* html = nullptr;
    g_autoptr(GError) error = nullptr;
    if (ec || !g_file_get_contents(path.c_str(), &html, nullptr, &error) || !*html) {
        std::fprintf(stderr, "Bareboard: %s\n",
                     ec      ? ec.message().c_str()
                     : error ? error->message
                             : "Empty index.html");
        g_clear_pointer(&html, g_free);
    }
    g_autoptr(GtkApplication) app =
        gtk_application_new("io.github.kesboh.Bareboard",
                            GApplicationFlags(G_APPLICATION_NON_UNIQUE | G_APPLICATION_HANDLES_OPEN));
    auto activate = +[](GtkApplication* app, gpointer data) { openWindow(app, nullptr, 0, nullptr, data); };
    g_signal_connect(app, "open", G_CALLBACK(openWindow), html);
    g_signal_connect(app, "activate", G_CALLBACK(activate), html);
    const int status = g_application_run(G_APPLICATION(app), argc, argv);
    return html ? status : 1;
}
