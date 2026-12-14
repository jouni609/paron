#define NAPI_VERSION 8
#include <node_api.h>
#include <stdlib.h>
#include "engine.h"

typedef struct { paron_stream *stream; } handle;
static const napi_type_tag tag={0x1d3ebcab822f4962ULL,0xa564bbe53705fa17ULL};

static napi_value error(napi_env env, const char *msg) {
    napi_throw_error(env,NULL,msg);
    return NULL;
}
static void release(napi_env env,void *data,void *hint) {
    (void)env; (void)hint;
    handle *h=data;
    paron_close(h->stream);
    free(h);
}

typedef struct { napi_env env; napi_value array; unsigned index; } listing;
static bool add_device(void *user,bool input,const char *name) {
    listing *l=user;
    napi_value device,label,direction;
    return napi_create_object(l->env,&device)==napi_ok &&
           napi_create_string_utf8(l->env,name,NAPI_AUTO_LENGTH,&label)==napi_ok &&
           napi_get_boolean(l->env,input,&direction)==napi_ok &&
           napi_set_named_property(l->env,device,"name",label)==napi_ok &&
           napi_set_named_property(l->env,device,"input",direction)==napi_ok &&
           napi_set_element(l->env,l->array,l->index++,device)==napi_ok;
}
static napi_value devices(napi_env env,napi_callback_info info) {
    (void)info;
    listing l={env,NULL,0};
    if(napi_create_array(env,&l.array)!=napi_ok || !paron_list(add_device,&l))
        return error(env,"Device enumeration failed");
    return l.array;
}
static napi_value open_device(napi_env env,napi_callback_info info) {
    napi_value args[2],obj;
    size_t n=2,len=0;
    bool input;
    char name[1024];
    if(napi_get_cb_info(env,info,&n,args,NULL,NULL)!=napi_ok || !n ||
       napi_get_value_bool(env,args[0],&input)!=napi_ok)
        return error(env,"Expected input flag");
    if(n==2 && (napi_get_value_string_utf8(env,args[1],name,sizeof name,&len)!=napi_ok ||
       !len || len>=sizeof(name)-1)) return error(env,"Invalid device name");
    handle *h=calloc(1,sizeof(*h));
    if(!h) return error(env,"Allocation failed");
    h->stream=paron_open(input,n==2?name:NULL);
    if(!h->stream || napi_create_object(env,&obj)!=napi_ok ||
       napi_type_tag_object(env,obj,&tag)!=napi_ok ||
       napi_wrap(env,obj,h,release,NULL,NULL)!=napi_ok) {
        release(env,h,NULL);
        return error(env,"Cannot open selected audio device");
    }
    return obj;
}
static napi_value operate(napi_env env,napi_callback_info info) {
    napi_value args[3],result;
    size_t n=3,size;
    bool valid=false,input;
    void *pcm,*ptr;
    if(napi_get_cb_info(env,info,&n,args,NULL,NULL)!=napi_ok || !n ||
       napi_check_object_type_tag(env,args[0],&tag,&valid)!=napi_ok || !valid ||
       napi_unwrap(env,args[0],&ptr)!=napi_ok) return error(env,"Invalid stream");
    handle *h=ptr;
    if(n==1) {
        paron_close(h->stream);
        h->stream=NULL;
        return NULL;
    }
    if(n!=3 || !h->stream || napi_get_value_bool(env,args[1],&input)!=napi_ok ||
       napi_is_buffer(env,args[2],&valid)!=napi_ok || !valid ||
       napi_get_buffer_info(env,args[2],&pcm,&size)!=napi_ok || size!=1920)
        return error(env,"Expected active stream and 1920-byte buffer");
    napi_get_boolean(env,paron_transfer(h->stream,input,pcm),&result);
    return result;
}
napi_status paron_export_dsp(napi_env env, napi_value exports);
NAPI_MODULE_INIT() {
    if (paron_export_dsp(env, exports) != napi_ok) return NULL;
    napi_property_descriptor api[]={
      {"devices",NULL,devices,NULL,NULL,NULL,napi_default,NULL},
      {"open",NULL,open_device,NULL,NULL,NULL,napi_default,NULL},
      {"operate",NULL,operate,NULL,NULL,NULL,napi_default,NULL}
    };
    if(napi_define_properties(env,exports,3,api)!=napi_ok)return NULL;
    return exports;
}
