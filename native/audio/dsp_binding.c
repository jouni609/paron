#define NAPI_VERSION 8
#include <node_api.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "dsp.h"

static const napi_type_tag gate_tag = {0x5c468bd159ad191eULL, 0x84b0da993dfa3a8bULL};

static napi_value invalid(napi_env env, const char *msg) {
    napi_throw_error(env, NULL, msg);
    return NULL;
}

static void destroy_gate(napi_env env, void *data, void *hint) {
    (void)env;
    (void)hint;
    free(data);
}

static napi_value new_gate(napi_env env, napi_callback_info info) {
    (void)info;
    napi_value obj;
    paron_gate *gate = calloc(1, sizeof(*gate));
    if (!gate || napi_create_object(env, &obj) != napi_ok ||
        napi_type_tag_object(env, obj, &gate_tag) != napi_ok ||
        napi_wrap(env, obj, gate, destroy_gate, NULL, NULL) != napi_ok) {
        free(gate);
        return invalid(env, "Cannot create voice gate");
    }
    return obj;
}

static const uint8_t *frame(napi_env env, napi_value value) {
    bool valid;
    size_t size;
    void *bytes;
    if (napi_is_buffer(env, value, &valid) != napi_ok || !valid ||
        napi_get_buffer_info(env, value, &bytes, &size) != napi_ok ||
        size != PARON_BYTES) return NULL;
    return bytes;
}

static napi_value detect(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value args[3], result;
    bool valid;
    void *ptr;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok ||
        (argc != 1 && argc != 3) ||
        napi_check_object_type_tag(env, args[0], &gate_tag, &valid) != napi_ok || !valid ||
        napi_unwrap(env, args[0], &ptr) != napi_ok) return invalid(env, "Invalid gate");
    if (argc == 1) {
        memset(ptr, 0, sizeof(paron_gate));
        return NULL;
    }
    double threshold, levels[3];
    const uint8_t *pcm = frame(env, args[1]), *frames[3];
    if (!pcm || napi_get_value_double(env, args[2], &threshold) != napi_ok ||
        !isfinite(threshold) || threshold < 0) return invalid(env, "Invalid frame or threshold");
    unsigned n = paron_detect(ptr, pcm, threshold, frames, levels);
    if (!n) return NULL;
    if (napi_create_array(env, &result) != napi_ok) return NULL;
    for (unsigned i = 0; i < n; i++) {
        napi_value data = args[1], level;
        if (i + 1 < n && napi_create_buffer_copy(env, PARON_BYTES, frames[i], NULL, &data) != napi_ok)
            return NULL;
        if (napi_create_double(env, levels[i], &level) != napi_ok ||
            napi_set_element(env, result, 2*i, data) != napi_ok ||
            napi_set_element(env, result, 2*i+1, level) != napi_ok) return NULL;
    }
    return result;
}

static napi_value mix(napi_env env, napi_callback_info info) {
    size_t argc = 2, count;
    napi_value args[2], result;
    napi_typedarray_type type;
    void *state;
    uint32_t length;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || !argc ||
        napi_get_array_length(env, args[0], &length) != napi_ok ||
        !length || length % 2) return invalid(env, "Expected frame/gain pairs");
    if (argc != 2 ||
        napi_get_typedarray_info(env, args[1], &type, &count, &state, NULL, NULL) != napi_ok ||
        type != napi_float64_array || count != 1) return invalid(env, "Expected limiter state");
    double *limiter = state;
    if (!(*limiter > 0 && *limiter <= 1)) return invalid(env, "Invalid limiter state");
    float sum[PARON_SAMPLES] = {0};
    double gain = 0;
    for (uint32_t i = 0; i < length; i += 2) {
        napi_value data, volume;
        if (napi_get_element(env, args[0], i, &data) != napi_ok ||
            napi_get_element(env, args[0], i+1, &volume) != napi_ok ||
            napi_get_value_double(env, volume, &gain) != napi_ok ||
            !isfinite(gain) || gain < 0 || gain > 2) return invalid(env, "Invalid gain");
        const uint8_t *pcm = frame(env, data);
        if (!pcm) return invalid(env, "Invalid PCM frame");
        paron_add(sum, pcm, gain);
    }
    void *out;
    if (napi_create_buffer(env, PARON_BYTES, &out, &result) != napi_ok) return NULL;
    paron_render(sum, length > 2 || gain > 1 || *limiter < 1 ? limiter : NULL, out);
    return result;
}

napi_status paron_export_dsp(napi_env env, napi_value exports) {
    napi_property_descriptor api[] = {
        {"newGate", NULL, new_gate, NULL, NULL, NULL, napi_default, NULL},
        {"detect", NULL, detect, NULL, NULL, NULL, napi_default, NULL},
        {"mix", NULL, mix, NULL, NULL, NULL, napi_default, NULL}
    };
    return napi_define_properties(env, exports, 3, api);
}

#ifdef PARON_DSP_ONLY
NAPI_MODULE_INIT() {
    return paron_export_dsp(env, exports) == napi_ok ? exports : NULL;
}
#endif
