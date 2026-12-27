// A stand-in for the Arduino core, so generated sketches can run on a PC with a clock the test controls.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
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
#ifdef WIRED
#include "wired.h"
#endif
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
#ifdef WIRED
inline int digitalRead(int pin) { return written[pin] ? written[pin] - 1 : world[pin] > 0; }
inline int analogRead(int pin) { return world[pin]; }
#else
inline int digitalRead(int pin) { return written[pin] ? written[pin] - 1 : level(pin); }
inline int analogRead(int pin) { return pin == A0 && ADC == 1023 ? 0 : (T * (3 + pin)) % (ADC + 1); }
#endif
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
  String substring(unsigned a, unsigned b = 9999) const { return s.substr(std::min<size_t>(a, s.size()), b - a); }
  void replace(char a, char b) { std::replace(s.begin(), s.end(), a, b); }
  int indexOf(char c) const { auto p = s.find(c); return p == std::string::npos ? -1 : (int)p; }
  unsigned length() const { return s.size(); }
  void remove(unsigned a) { s.erase(a); }
  char operator[](unsigned i) const { return s[i]; }
  bool operator==(const String &o) const { return s == o.s; }
  bool operator!=(const String &o) const { return s != o.s; }
  String operator+(const String &o) const { return s + o.s; }
};
#define F(x) x
inline bool isDigit(int c) { return c >= '0' && c <= '9'; }
struct Stream {
  void begin(long = 0) {}
#ifdef WIRED
  int available() { return waiting(); }
  int read() { return getchar(); }
  int availableForWrite() { return 64; }
  void print(const String &t) { fputs(t.s.c_str(), stdout); }
  void println(const String &t) { print(t); fputs("\r\n", stdout); fflush(stdout); }
#else
  int available() { return 0; }
  int read() { return -1; }
  int availableForWrite() { return 0; }
  void print(const String &) {}
  void println(const String &t) { printf("P %lu %s\n", T, t.s.c_str()); }
#endif
  void print(char c) { print(String(std::string(1, c))); }
  void print(int n) { print(String(std::to_string(n))); }
  void println(int n) { println(String(std::to_string(n))); }
  void println(float n, int d) { println(String(n, d)); }
};
struct SerialT : Stream {};
extern SerialT Serial;
inline void trace(const char *k, float v) { printf("%s=%.9g ", k, v); }
inline void trace(const char *k, bool v) { printf("%s=%d ", k, v); }
inline void trace(const char *k, const String &v) { printf("%s='%s' ", k, v.s.c_str()); }
