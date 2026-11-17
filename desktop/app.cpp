#define NOMINMAX
#include <windows.h>
#include <shlobj.h>
#include <shlwapi.h>
#ifdef __MINGW32__
// Use the UUID annotations in Microsoft's header with Clang's __uuidof.
#undef __uuidof
#undef MIDL_INTERFACE
#define MIDL_INTERFACE(id) struct __declspec(uuid(id))
#endif
#include <WebView2.h>
#include "resource.h"

#include <atomic>
#include <bit>
#include <memory>
#include <new>
#include <string>
#include <string_view>
#include <utility>

namespace {
constexpr wchar_t viewerUrl[] = L"https://bareboard.example/index.html";
constexpr wchar_t windowClass[] = L"BareboardWebView";

template<class T> struct ComPtr {
    T* value{};
    explicit ComPtr(T* owned = nullptr) : value(owned) {}
    ~ComPtr() { reset(); }
    ComPtr(const ComPtr&) = delete;
    ComPtr& operator=(const ComPtr&) = delete;
    explicit operator bool() const { return value != nullptr; }
    T* operator->() const { return value; }
    T** out() { reset(); return &value; }
    void reset() {
        if (const auto old = std::exchange(value, nullptr)) old->Release();
    }
    void retain(T* borrowed) {
        borrowed->AddRef();
        reset();
        value = borrowed;
    }
};

struct CoString {
    PWSTR value{};
    ~CoString() { CoTaskMemFree(value); }
    std::wstring_view view() const { return value ? value : L""; }
};

template<class Interface, class Function, class First, class Second>
auto makeHandler(Function fn, HRESULT (STDMETHODCALLTYPE Interface::*)(First, Second)) {
    class Handler final : public Interface {
        Function body;
        std::atomic<ULONG> refs{1};
    public:
        explicit Handler(Function function) : body(std::move(function)) {}
        HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** out) override {
            if (!out) return E_POINTER;
            *out = nullptr;
            if (iid != IID_IUnknown && iid != __uuidof(Interface)) return E_NOINTERFACE;
            *out = static_cast<Interface*>(this);
            AddRef();
            return S_OK;
        }
        ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
        ULONG STDMETHODCALLTYPE Release() override {
            const auto remaining = --refs;
            if (!remaining) delete this;
            return remaining;
        }
        HRESULT STDMETHODCALLTYPE Invoke(First first, Second second) override {
            return body(first, second);
        }
    };
    return ComPtr<Interface>(new (std::nothrow) Handler(std::move(fn)));
}

template<class Interface, class Function> auto handler(Function fn) {
    return makeHandler<Interface>(std::move(fn), &Interface::Invoke);
}

using CreateEnvironment = decltype(&CreateCoreWebView2EnvironmentWithOptions);

struct Host : std::enable_shared_from_this<Host> {
    HINSTANCE instance;
    HWND window{};
    HMODULE loader{};
    ComPtr<ICoreWebView2Environment> environment;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> web;
    int exitCode{};

    explicit Host(HINSTANCE module) : instance(module) {}
    ~Host() {
        shutdown();
        if (loader) FreeLibrary(loader);
    }

    void shutdown() {
        window = nullptr;
        if (controller) controller->Close();
        web.reset();
        controller.reset();
        environment.reset();
    }

    void fail(const wchar_t* message) {
        if (!window) return;
        exitCode = 1;
        MessageBoxW(window, message, L"Bareboard", MB_ICONERROR | MB_OK);
        PostMessageW(window, WM_CLOSE, 0, 0);
    }

    void startupError(HRESULT error) {
        if (error == HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)) {
            fail(L"The Microsoft Edge WebView2 Runtime is required to open Bareboard. "
                 L"Install the Evergreen WebView2 Runtime and reopen the app.");
        } else {
            wchar_t message[160]{};
            swprintf_s(message, L"Could not start the Bareboard window. WebView2 returned 0x%08lX.",
                       static_cast<unsigned long>(error));
            fail(message);
        }
    }

    void resize() {
        if (!controller || !window) return;
        RECT area{};
        GetClientRect(window, &area);
        controller->put_Bounds(area);
    }

    HRESULT serve(ICoreWebView2WebResourceRequestedEventArgs* args) {
        ComPtr<ICoreWebView2WebResourceRequest> request;
        CoString address;
        HRESULT result = args->get_Request(request.out());
        if (FAILED(result)) return result;
        result = request->get_Uri(&address.value);
        if (FAILED(result)) return result;
        ComPtr<ICoreWebView2WebResourceResponse> response;
        if (address.view() == viewerUrl) {
            const auto resource = FindResourceW(instance, MAKEINTRESOURCEW(IDR_VIEWER), RT_RCDATA);
            const auto loaded = resource ? LoadResource(instance, resource) : nullptr;
            const auto bytes = loaded ? static_cast<const BYTE*>(LockResource(loaded)) : nullptr;
            if (!bytes) return E_FAIL;
            ComPtr<IStream> html(SHCreateMemStream(bytes, SizeofResource(instance, resource)));
            if (!html) return E_OUTOFMEMORY;
            result = environment->CreateWebResourceResponse(html.value, 200, L"OK",
                L"Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store", response.out());
        } else {
            result = environment->CreateWebResourceResponse(nullptr, 404, L"Not Found", L"", response.out());
        }
        return SUCCEEDED(result) ? args->put_Response(response.value) : result;
    }

    HRESULT startViewer(ICoreWebView2Controller* created) {
        controller.retain(created);
        HRESULT result = created->get_CoreWebView2(web.out());
        if (FAILED(result)) return result;
        ComPtr<ICoreWebView2Settings> settings;
        if (SUCCEEDED(web->get_Settings(settings.out()))) {
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            ComPtr<ICoreWebView2Settings3> keys;
            if (SUCCEEDED(settings->QueryInterface(IID_PPV_ARGS(keys.out()))))
                keys->put_AreBrowserAcceleratorKeysEnabled(FALSE);
        }
        ComPtr<ICoreWebView2Controller2> background;
        if (SUCCEEDED(created->QueryInterface(IID_PPV_ARGS(background.out()))))
            background->put_DefaultBackgroundColor(COREWEBVIEW2_COLOR{255, 25, 25, 25});

        const auto navigation = handler<ICoreWebView2NavigationStartingEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) {
                CoString url;
                const auto result = args->get_Uri(&url.value);
                return args->put_Cancel(FAILED(result) || url.view() != viewerUrl);
            });
        const auto newWindow = handler<ICoreWebView2NewWindowRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) {
                return args->put_Handled(TRUE);
            });
        const auto assets = handler<ICoreWebView2WebResourceRequestedEventHandler>(
            [weak = weak_from_this()](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) {
                const auto host = weak.lock();
                return host && host->window ? host->serve(args) : E_ABORT;
            });
        if (!navigation || !newWindow || !assets) return E_OUTOFMEMORY;
        EventRegistrationToken token{};
        result = web->add_NavigationStarting(navigation.value, &token);
        if (FAILED(result)) return result;
        result = web->add_NewWindowRequested(newWindow.value, &token);
        if (FAILED(result)) return result;
        result = web->add_WebResourceRequested(assets.value, &token);
        if (FAILED(result)) return result;
        result = web->AddWebResourceRequestedFilter(L"https://bareboard.example/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
        if (FAILED(result)) return result;

        resize();
        return web->Navigate(viewerUrl);
    }

    void start() {
        loader = LoadLibraryExW(L"WebView2Loader.dll", nullptr, LOAD_LIBRARY_SEARCH_APPLICATION_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!loader) {
            fail(L"Could not load WebView2Loader.dll. Extract the full Bareboard package before running Bareboard.exe.");
            return;
        }
        const auto create = std::bit_cast<CreateEnvironment>(GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions"));
        if (!create) {
            startupError(HRESULT_FROM_WIN32(GetLastError()));
            return;
        }
        CoString folder;
        const HRESULT pathResult = SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DEFAULT, nullptr, &folder.value);
        if (FAILED(pathResult)) {
            startupError(pathResult);
            return;
        }
        const std::wstring profile = std::wstring(folder.view()) + L"\\Bareboard\\WebView2";
        const auto ready = handler<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [weak = weak_from_this()](HRESULT error, ICoreWebView2Environment* created) {
                const auto host = weak.lock();
                if (!host || !host->window) return S_OK;
                if (FAILED(error) || !created) {
                    host->startupError(FAILED(error) ? error : E_FAIL);
                    return S_OK;
                }
                host->environment.retain(created);
                const auto attached = handler<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [weak](HRESULT error, ICoreWebView2Controller* created) {
                        const auto host = weak.lock();
                        if (!host || !host->window) {
                            if (created) created->Close();
                            return S_OK;
                        }
                        if (SUCCEEDED(error)) error = created ? host->startViewer(created) : E_FAIL;
                        if (FAILED(error)) host->startupError(error);
                        return S_OK;
                    });
                error = attached ? created->CreateCoreWebView2Controller(host->window, attached.value) : E_OUTOFMEMORY;
                if (FAILED(error)) host->startupError(error);
                return S_OK;
            });
        const auto result = ready ? create(nullptr, profile.c_str(), nullptr, ready.value) : E_OUTOFMEMORY;
        if (FAILED(result)) startupError(result);
    }
};

LRESULT CALLBACK windowProc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    auto* host = reinterpret_cast<Host*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (message == WM_NCCREATE) {
        host = static_cast<Host*>(reinterpret_cast<const CREATESTRUCTW*>(lparam)->lpCreateParams);
        host->window = window;
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(host));
    }
    if (host) {
        switch (message) {
        case WM_SIZE: host->resize(); return 0;
        case WM_MOVE:
            if (host->controller) host->controller->NotifyParentWindowPositionChanged();
            return 0;
        case WM_SETFOCUS:
            if (host->controller) host->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            return 0;
        case WM_DESTROY:
            host->shutdown();
            PostQuitMessage(host->exitCode);
            return 0;
        default: break;
        }
    }
    return DefWindowProcW(window, message, wparam, lparam);
}

int run(HINSTANCE instance, int show) {
    const auto brush = CreateSolidBrush(RGB(25, 25, 25));
    const auto icon = MAKEINTRESOURCEW(IDI_BAREBOARD);
    const auto smallIcon = static_cast<HICON>(LoadImageW(instance, icon, IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR));
    WNDCLASSEXW cls{};
    cls.cbSize = sizeof(cls);
    cls.hInstance = instance;
    cls.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    cls.hIcon = LoadIconW(instance, icon);
    cls.hIconSm = smallIcon;
    cls.hbrBackground = brush;
    cls.lpfnWndProc = windowProc;
    cls.lpszClassName = windowClass;
    if (!RegisterClassExW(&cls)) {
        if (smallIcon) DestroyIcon(smallIcon);
        DeleteObject(brush);
        return 1;
    }
    const auto host = std::make_shared<Host>(instance);
    const int dpi = GetDpiForSystem();
    const auto window = CreateWindowExW(0, windowClass, L"Bareboard", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        CW_USEDEFAULT, CW_USEDEFAULT, MulDiv(1330, dpi, 96), MulDiv(820, dpi, 96),
        nullptr, nullptr, instance, host.get());
    int result = 1;
    if (window) {
        ShowWindow(window, show);
        host->start();
        MSG message{};
        int received;
        while ((received = GetMessageW(&message, nullptr, 0, 0)) > 0) {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        if (received == 0) result = static_cast<int>(message.wParam);
    }
    UnregisterClassW(windowClass, instance);
    if (smallIcon) DestroyIcon(smallIcon);
    DeleteObject(brush);
    return result;
}
} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int show) {
    const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    if (FAILED(com)) return 1;
    const int result = run(instance, show);
    CoUninitialize();
    return result;
}
