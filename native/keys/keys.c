#define WIN32_LEAN_AND_MEAN
#define NAPI_VERSION 8
#include <windows.h>
#include <node_api.h>

// Fixed push-to-talk and mute controls only. Never return text or arbitrary keys.
static napi_value buttons(napi_env env, napi_callback_info info) {
    (void)info;
    int mask = 0;
    if (GetAsyncKeyState(VK_F8) & 0x8000) mask |= 1;
    if (GetAsyncKeyState(VK_F9) & 0x8000) mask |= 2;
    if (GetAsyncKeyState(VK_F10) & 0x8000) mask |= 4;
    napi_value value;
    if (napi_create_int32(env, mask, &value) != napi_ok) return NULL;
    return value;
}

NAPI_MODULE_INIT() {
    napi_property_descriptor api = {"buttons",NULL,buttons,NULL,NULL,NULL,napi_default,NULL};
    if (napi_define_properties(env,exports,1,&api) != napi_ok) return NULL;
    return exports;
}
