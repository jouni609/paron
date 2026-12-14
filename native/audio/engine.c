#include "engine.h"
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#ifndef PARON_TEST
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_ENGINE
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MINIAUDIO_IMPLEMENTATION
#include "miniaudio.h"
#endif

enum { FRAME = 960, CAPACITY = 8192 };
struct paron_stream {
    bool input;
    atomic_uint head, tail;
    int16_t pcm[CAPACITY];
#ifndef PARON_TEST
    ma_context context;
    ma_device device;
#endif
};

// One producer and one consumer. The callback never waits or allocates.
static bool push(paron_stream *s, const void *src, unsigned n) {
    unsigned head = atomic_load_explicit(&s->head, memory_order_relaxed);
    unsigned tail = atomic_load_explicit(&s->tail, memory_order_acquire);
    if (n > CAPACITY - (head - tail)) return false;
    unsigned pos = head % CAPACITY;
    unsigned first = n < CAPACITY-pos ? n : CAPACITY-pos;
    memcpy(s->pcm + pos, src, first*2);
    memcpy(s->pcm, (const char *)src + first*2, (n-first)*2);
    atomic_store_explicit(&s->head, head+n, memory_order_release);
    return true;
}

static unsigned pull(paron_stream *s, void *dst, unsigned n, bool exact) {
    unsigned tail = atomic_load_explicit(&s->tail, memory_order_relaxed);
    unsigned head = atomic_load_explicit(&s->head, memory_order_acquire);
    if (n > head-tail) {
        if (exact) return 0;
        n = head-tail;
    }
    unsigned pos = tail % CAPACITY;
    unsigned first = n < CAPACITY-pos ? n : CAPACITY-pos;
    memcpy(dst, s->pcm + pos, first*2);
    memcpy((char *)dst + first*2, s->pcm, (n-first)*2);
    atomic_store_explicit(&s->tail, tail+n, memory_order_release);
    return n;
}

#ifndef PARON_TEST
static void process_pcm(ma_device *d, void *output, const void *input, ma_uint32 n) {
    paron_stream *s = d->pUserData;
    if (s->input) {
        if (input) push(s,input,n);
    } else {
        unsigned got = pull(s,output,n,false);
        if (got < n) memset((char *)output+got*2,0,(n-got)*2);
    }
}
#endif

bool paron_list(paron_visit visit, void *user) {
#ifdef PARON_TEST
    return visit(user,true,"Test capture") && visit(user,false,"Test playback");
#else
    ma_context ctx;
    if (ma_context_init(NULL,0,NULL,&ctx)!=MA_SUCCESS) return false;
    ma_device_info *out, *in;
    ma_uint32 no, ni;
    bool ok = ma_context_get_devices(&ctx,&out,&no,&in,&ni)==MA_SUCCESS;
    for (unsigned i=0;ok && i<ni;i++) ok=visit(user,true,in[i].name);
    for (unsigned i=0;ok && i<no;i++) ok=visit(user,false,out[i].name);
    ma_context_uninit(&ctx);
    return ok;
#endif
}

paron_stream *paron_open(bool input, const char *name) {
    paron_stream *s=calloc(1,sizeof(*s));
    if (!s) return NULL;
    s->input=input;
    atomic_init(&s->head,0);
    atomic_init(&s->tail,0);
#ifdef PARON_TEST
    if (name && strcmp(name,input?"Test capture":"Test playback")) {
        free(s);
        return NULL;
    }
#else
    if (ma_context_init(NULL,0,NULL,&s->context)!=MA_SUCCESS) {free(s);return NULL;}
    ma_device_config cfg=ma_device_config_init(input?ma_device_type_capture:ma_device_type_playback);
    cfg.sampleRate=48000;
    cfg.capture.format=cfg.playback.format=ma_format_s16;
    cfg.capture.channels=cfg.playback.channels=1;
    cfg.periodSizeInFrames=480;
    cfg.dataCallback=process_pcm;
    cfg.pUserData=s;
    if (name) {
        ma_device_info *out,*in;
        ma_uint32 no,ni;
        if (ma_context_get_devices(&s->context,&out,&no,&in,&ni)!=MA_SUCCESS) goto fail;
        ma_device_info *list=input?in:out;
        const ma_device_id *match=NULL;
        for (unsigned i=0;i<(input?ni:no);i++) {
            if (strcmp(list[i].name,name)) continue;
            if (match) goto fail;
            match=&list[i].id;
        }
        if (!match) goto fail;
        if (input) cfg.capture.pDeviceID=match;
        else cfg.playback.pDeviceID=match;
    }
    if (ma_device_init(&s->context,&cfg,&s->device)!=MA_SUCCESS) goto fail;
    if (ma_device_start(&s->device)!=MA_SUCCESS) {
        ma_device_uninit(&s->device);
        goto fail;
    }
    return s;
fail:
    ma_context_uninit(&s->context);
    free(s);
    return NULL;
#endif
    return s;
}

bool paron_transfer(paron_stream *s, bool input, void *frame) {
    if (!s || s->input!=input) return false;
#ifdef PARON_TEST
    // Exercise both halves of the ring without accessing system devices.
    int16_t scratch[FRAME]={0};
    if(input) {
        for(unsigned i=0;i<FRAME;i++) scratch[i]=(int16_t)(i-480);
        push(s,scratch,FRAME);
    }
    else pull(s,scratch,FRAME,true);
#endif
    return input ? pull(s,frame,FRAME,true)==FRAME : push(s,frame,FRAME);
}

void paron_close(paron_stream *s) {
    if (!s) return;
#ifndef PARON_TEST
    ma_device_uninit(&s->device);
    ma_context_uninit(&s->context);
#endif
    free(s);
}
