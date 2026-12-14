#ifndef PARON_ENGINE_H
#define PARON_ENGINE_H
#include <stdint.h>
#include <stdbool.h>

typedef struct paron_stream paron_stream;
typedef bool (*paron_visit)(void *user, bool input, const char *name);
bool paron_list(paron_visit visit, void *user);
paron_stream *paron_open(bool input, const char *name);
void paron_close(paron_stream *s);
bool paron_transfer(paron_stream *s, bool input, void *frame);
#endif
