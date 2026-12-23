// The part of the Arduino-ESP32 API that the OpenLM firmware calls, for
// clang --target=wasm32. Every hardware call is an import that the twin answers.
#pragma once
#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define ARDUINO_ISR_ATTR
#define DRAM_ATTR

// Seeed XIAO ESP32S3 pin map.
constexpr int D0 = 1, D1 = 2, D2 = 3, D3 = 4, D4 = 5, D5 = 6, D6 = 43, D7 = 44,
              D8 = 7, D9 = 8, D10 = 9;
constexpr int LOW = 0, HIGH = 1, CHANGE = 3;
constexpr int INPUT = 1, OUTPUT = 3, INPUT_PULLUP = 5;
constexpr double PI = 3.1415926535897932384626433832795;
constexpr double TWO_PI = 2 * PI;

template <class T, class L, class H> constexpr T constrain(T v, L lo, H hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

#define HOST(name) __attribute__((import_module("host"), import_name(#name)))
extern "C" {
HOST(millis) uint32_t millis();
HOST(micros) uint32_t micros();
HOST(delay) void delay(uint32_t ms);
HOST(delayMicroseconds) void delayMicroseconds(uint32_t us);
HOST(pinMode) void pinMode(int pin, int mode);
HOST(digitalRead) int digitalRead(int pin);
HOST(digitalWrite) void digitalWrite(int pin, int level);
HOST(ledcAttach) bool ledcAttach(int pin, uint32_t hz, int bits);
HOST(ledcWrite) void ledcWrite(int pin, uint32_t duty);
HOST(attachInterrupt) void attachInterrupt(int pin, void (*isr)(), int mode);
HOST(serialAvailable) int serialAvailable();
HOST(serialRead) int serialRead();
// `args` is the wasm32 variadic buffer: 4-byte ints, 8-byte aligned doubles.
HOST(serialPrintf) void serialPrintf(const char *format, const void *args);

__attribute__((export_name("setup"))) void setup();
__attribute__((export_name("loop"))) void loop();
}

struct HostSerial {
  void begin(unsigned long) {}
  int available() { return serialAvailable(); }
  int read() { return serialRead(); }
  __attribute__((format(printf, 2, 3))) void printf(const char *format, ...) {
    __builtin_va_list args;
    __builtin_va_start(args, format);
    serialPrintf(format, *reinterpret_cast<void **>(&args));
    __builtin_va_end(args);
  }
  void println(const char *text) { printf("%s\n", text); }
};
inline HostSerial Serial;

namespace std {
template <class E> class initializer_list {
  const E *items;
  size_t count;

public:
  constexpr initializer_list() : items(nullptr), count(0) {}
  constexpr size_t size() const { return count; }
  constexpr const E *begin() const { return items; }
  constexpr const E *end() const { return items + count; }
};
} // namespace std
