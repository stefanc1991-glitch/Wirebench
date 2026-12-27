#pragma once
#include "Arduino.h"
struct Servo { void attach(int) {} void write(int) {} };
#define DHT11 11
#define DHT22 22
struct DHT { int p; DHT(int p, int) : p(p) {} void begin() {} float readTemperature() { return (T / 100 + p) % 40; } float readHumidity() { return (T / 90 + p) % 100; } };
#define NEO_GRB 1
#define NEO_KHZ800 2
struct Adafruit_NeoPixel { Adafruit_NeoPixel(int, int, int) {} void begin() {} void show() {} void setPixelColor(int, uint32_t) {} static uint32_t ColorHSV(uint16_t h, uint8_t s, uint8_t v) { return h * 7u + s + v; } };
struct TwoWire { void begin(int, int) {} };
extern TwoWire Wire;
struct LiquidCrystal_I2C { LiquidCrystal_I2C(int, int, int) {} void init() {} void backlight() {} void setCursor(int, int) {} void print(char) {} };
