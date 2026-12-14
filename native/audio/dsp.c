#include "dsp.h"
#include <math.h>
#include <string.h>

// The JS buffer can start at an odd byte offset. Read signed LE explicitly.
static int sample(const uint8_t *p) {
    unsigned v = p[0] | ((unsigned)p[1] << 8);
    return v >= 32768 ? (int)v - 65536 : (int)v;
}

unsigned paron_detect(paron_gate *g, const uint8_t *pcm, double threshold,
                      const uint8_t *frames[3], double rms[3]) {
    double sum = 0;
    for (unsigned i = 0; i < PARON_BYTES; i += 2) {
        int v = sample(pcm + i);
        sum += v * v;
    }
    double level = sqrt(sum / PARON_SAMPLES);
    if (threshold <= 0) {
        g->hold = g->pending = 0;
    } else if (level >= (g->hold ? threshold * 0.7 : threshold)) {
        g->hold = 10;
    } else if (g->hold) {
        g->hold--;
    } else {
        memcpy(g->history[g->next], pcm, PARON_BYTES);
        g->energy[g->next] = level;
        g->next ^= 1;
        if (g->pending < 2) g->pending++;
        return 0;
    }
    unsigned count = 0;
    while (g->pending) {
        unsigned index = (g->next + 2 - g->pending) % 2;
        frames[count] = g->history[index];
        rms[count++] = g->energy[index];
        g->pending--;
    }
    frames[count] = pcm;
    rms[count++] = level;
    return count;
}

void paron_add(float *sum, const uint8_t *pcm, double gain) {
    for (unsigned i = 0; i < PARON_SAMPLES; i++)
        sum[i] = (float)(sum[i] + sample(pcm + i * 2) * gain);
}

void paron_render(const float *sum, bool limit, uint8_t *output) {
    for (unsigned i = 0; i < PARON_SAMPLES; i++) {
        double value = sum[i];
        if (limit && fabs(value) > 30000) {
            double extra = fabs(value) - 30000;
            value = copysign(round(30000 + 2767 * extra / (2767 + extra)), value);
        }
        // Match Math.round, including negative half-integers.
        uint16_t bits = (uint16_t)(int)floor(value + 0.5);
        output[2 * i] = (uint8_t)bits;
        output[2 * i + 1] = (uint8_t)(bits >> 8);
    }
}
