#define WIN32_LEAN_AND_MEAN
#define NAPI_VERSION 8
#include <windows.h>
#include <node_api.h>

// Only the selected function key and the two fixed mute controls.
static napi_value buttons(napi_env env, napi_callback_info info) {
    napi_value args[1];
    size_t count = 1;
    int32_t key = 8;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok) return NULL;
    if (count && (napi_get_value_int32(env, args[0], &key) != napi_ok ||
        (key != 7 && key != 8 && key != 11 && key != 12))) {
        napi_throw_range_error(env, NULL, "Unsupported function key");
        return NULL;
    }
    int mask = 0;
    if (GetAsyncKeyState(VK_F1 + key - 1) & 0x8000) mask |= 1;
    if (GetAsyncKeyState(VK_F9) & 0x8000) mask |= 2;
    if (GetAsyncKeyState(VK_F10) & 0x8000) mask |= 4;
    napi_value value;
    if (napi_create_int32(env, mask, &value) != napi_ok) return NULL;
    return value;
}

NAPI_MODULE_INIT() {
    napi_property_descriptor api = {"buttons",NULL,buttons,NULL,NULL,NULL,napi_default,NULL};
    if (napi_define_properties(env,exports,1,&api) != napi_ok) return NULL;
    napi_value enabled;
    if (napi_get_boolean(env, true, &enabled) != napi_ok) return NULL;
    if (napi_set_named_property(env, exports, "selectableButtons", enabled) != napi_ok) return NULL;
    return exports;
}
