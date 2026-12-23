// Single-precision math used by the firmware. cosf and sinf come from the host.
#pragma once
extern "C" {
__attribute__((import_module("host"), import_name("cosf"))) float cosf(float);
__attribute__((import_module("host"), import_name("sinf"))) float sinf(float);
}
inline float fabsf(float x) { return __builtin_fabsf(x); }
inline float copysignf(float x, float y) { return __builtin_copysignf(x, y); }
inline float fminf(float a, float b) { return a != a ? b : (b != b || a < b) ? a : b; }
inline float fmaxf(float a, float b) { return a != a ? b : (b != b || a > b) ? a : b; }
inline long lroundf(float x) {
  return static_cast<long>(x + __builtin_copysignf(0.5f, x));
}
