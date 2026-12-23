#ifndef PARON_DSP_H
#define PARON_DSP_H
#include <stdint.h>
#include <stdbool.h>

enum { PARON_SAMPLES = 960, PARON_BYTES = 1920, PARON_STEPS = 8 };
typedef struct {
    uint8_t history[2][PARON_BYTES];
    double energy[2];
    unsigned next, pending, hold;
} paron_gate;

// Returned frames are valid until the next call or reset.
unsigned paron_detect(paron_gate *gate, const uint8_t *pcm, double threshold,
                      const uint8_t *frames[3], double rms[3]);
void paron_add(float *sum, const uint8_t *pcm, double gain);
// The limiter gain carries over between frames. Pass NULL to skip limiting.
void paron_render(float *sum, double *limiter, uint8_t *output);
#endif
