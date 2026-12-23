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

// Keep in step with limit() in lib/mixer.js.
static void limit_peaks(float *sum, double *limiter) {
    enum { SPAN = PARON_SAMPLES / PARON_STEPS };
    double needs[PARON_STEPS], curve[PARON_STEPS + 1];
    bool active = false;
    for (unsigned k = 0; k < PARON_STEPS; k++) {
        double peak = 0;
        for (unsigned i = k * SPAN; i < (k + 1) * SPAN; i++) {
            double value = fabs((double)sum[i]);
            if (value > peak) peak = value;
        }
        needs[k] = peak > 30000 ? 30000 / peak : 1;
    }
    curve[0] = *limiter;
    for (unsigned k = 0; k < PARON_STEPS; k++) {
        double gain = curve[k] + (1 - curve[k]) * 0.02;
        if (needs[k] < gain) gain = needs[k];
        if (k + 1 < PARON_STEPS && needs[k + 1] < gain) gain = needs[k + 1];
        curve[k + 1] = gain;
    }
    *limiter = curve[PARON_STEPS] > 0.999 ? 1 : curve[PARON_STEPS];
    for (unsigned k = 0; k <= PARON_STEPS; k++) active |= curve[k] != 1;
    if (!active) return;
    for (unsigned k = 0; k < PARON_STEPS; k++) {
        double gain = curve[k], step = (curve[k + 1] - curve[k]) / SPAN;
        for (unsigned i = k * SPAN; i < (k + 1) * SPAN; i++)
            sum[i] = (float)(sum[i] * (gain += step));
    }
}

void paron_render(float *sum, double *limiter, uint8_t *output) {
    if (limiter) limit_peaks(sum, limiter);
    for (unsigned i = 0; i < PARON_SAMPLES; i++) {
        double value = sum[i];
        if (limiter && fabs(value) > 30000) {
            double extra = fabs(value) - 30000;
            value = copysign(round(30000 + 2767 * extra / (2767 + extra)), value);
        }
        // Match Math.round, including negative half-integers.
        uint16_t bits = (uint16_t)(int)floor(value + 0.5);
        output[2 * i] = (uint8_t)bits;
        output[2 * i + 1] = (uint8_t)(bits >> 8);
    }
}
