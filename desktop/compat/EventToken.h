#pragma once

#include <cstdint>

// The WebView2 SDK includes EventToken.h from the Windows SDK. MinGW omits it.
struct EventRegistrationToken {
    std::int64_t value;
};
