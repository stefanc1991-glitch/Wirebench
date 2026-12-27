// A stand-in for the Arduino core, so generated sketches can run on a PC with a clock the test controls.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <algorithm>
using std::max; using std::min; using std::isnan;
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
enum { A0 = 14, A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11, A12, A13, A14, A15 };
#define constrain(x, a, b) ((x) < (a) ? (a) : ((x) > (b) ? (b) : (x)))
extern unsigned long T;
extern int ADC;
inline unsigned long millis() { return T; }
inline unsigned long micros() { return T * 1000; }
inline void delay(int) {}
inline void delayMicroseconds(int) {}
inline int written[100]; // 1 + what an output was set to; 0 for an input
inline void pinMode(int pin, int mode) { written[pin] = mode == OUTPUT ? 1 : 0; }
inline void digitalWrite(int pin, int v) { written[pin] = 1 + v; }
inline void analogWrite(int, int) {}
inline void tone(int, int) {}
inline void noTone(int) {}
inline void randomSeed(unsigned long) {}
// The same made-up world as world() in host.test.js.
inline int level(int pin) { return (T / (31 + pin * 17)) % 2; }
inline int digitalRead(int pin) { return written[pin] ? written[pin] - 1 : level(pin); }
inline int analogRead(int pin) { return pin == A0 && ADC == 1023 ? 0 : (T * (3 + pin)) % (ADC + 1); }
inline unsigned long pulseIn(int pin, int, unsigned long) { return ((T / 7 + pin) % 199 + 2) * 58; }
extern uint32_t seed;
inline double nextRandom() { seed = seed * 1664525u + 1013904223u; return seed / 4294967296.0; }
inline long random(long lo, long hi) { if (lo >= hi) return lo; return lo + (long)std::floor(nextRandom() * (hi - lo)); }
struct String {
  std::string s;
  String(const char *c = "") : s(c) {}
  String(std::string c) : s(c) {}
  String(float v, unsigned int d) { // real cores round halves away from zero
    char b[80]; const double k = std::pow(10, d), a = std::fabs((double)v);
    snprintf(b, sizeof b, "%s%.*f", v < 0 ? "-" : "", (int)d, a < 1e12 ? std::floor(a * k + 0.5) / k : a); s = b;
  }
  void trim() {}
  bool startsWith(const char *c) const { return s.rfind(c, 0) == 0; }
  bool endsWith(const char *c) const { std::string e(c); return s.size() >= e.size() && s.compare(s.size() - e.size(), e.size(), e) == 0; }
  float toFloat() const { return strtof(s.c_str(), 0); }
  String substring(unsigned a) const { return s.substr(a); }
  int indexOf(char c) const { auto p = s.find(c); return p == std::string::npos ? -1 : (int)p; }
  unsigned length() const { return s.size(); }
  void remove(unsigned a) { s.erase(a); }
  char operator[](unsigned i) const { return s[i]; }
  bool operator==(const String &o) const { return s == o.s; }
  bool operator!=(const String &o) const { return s != o.s; }
  String operator+(const String &o) const { return s + o.s; }
};
struct SerialT { void begin(long) {} void println(const String &t) { printf("P %lu %s\n", T, t.s.c_str()); } };
extern SerialT Serial;
inline void trace(const char *k, float v) { printf("%s=%.9g ", k, v); }
inline void trace(const char *k, bool v) { printf("%s=%d ", k, v); }
inline void trace(const char *k, const String &v) { printf("%s='%s' ", k, v.s.c_str()); }
