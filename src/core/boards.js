// What each board's pins can do. Pins that would break the board (flash, USB, serial) are left out.
// usb: the chip has a USB socket of its own, besides the serial port.

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const classic = (digital, pwm, analog, analogOnly = []) => [
  ...digital.map((n) => ({
    id: String(n), name: String(n), out: true, pwm: pwm.includes(n), pull: true,
    note: n < 2 ? 'shared with USB serial' : n === 13 ? 'built-in LED' : '',
  })),
  ...analog.map((n) => ({ id: `A${n}`, name: `A${n}`, analog: true, out: !analogOnly.includes(n), digitalIn: !analogOnly.includes(n), pull: !analogOnly.includes(n), note: '' })),
];
const gpio = (nums, analog, notes = {}, inputOnly = [], prefix = '') =>
  nums.map((n) => ({
    id: String(n), name: `${prefix}${n}`, analog: analog.includes(n),
    out: !inputOnly.includes(n), pwm: !inputOnly.includes(n), pull: !inputOnly.includes(n), note: notes[n] ?? '',
  }));

export const BOARDS = {
  uno: { name: 'Arduino Uno', family: 'avr', adc: 1023, led: '13', i2c: ['A4', 'A5'], servoKills: ['9', '10'], toneKills: ['3', '11'], pins: classic(range(0, 13), [3, 5, 6, 9, 10, 11], range(0, 5)) },
  nano: { name: 'Arduino Nano', family: 'avr', adc: 1023, led: '13', i2c: ['A4', 'A5'], servoKills: ['9', '10'], toneKills: ['3', '11'], pins: classic(range(0, 13), [3, 5, 6, 9, 10, 11], range(0, 7), [6, 7]) },
  mega: { name: 'Arduino Mega 2560', family: 'avr', adc: 1023, led: '13', i2c: ['20', '21'], servoKills: ['44', '45', '46'], toneKills: ['9', '10'], pins: classic(range(0, 53), [...range(2, 13), 44, 45, 46], range(0, 15)) },
  esp32: {
    name: 'ESP32 DevKit', family: 'esp32', adc: 4095, led: '2', i2c: ['21', '22'],
    pins: gpio([2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39, 0],
      [2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33, 34, 35, 36, 39],
      { 2: 'built-in LED on most boards', 12: 'must be low at power-up', 0: 'BOOT button', 34: 'input only', 35: 'input only', 36: 'input only', 39: 'input only', 16: 'used by PSRAM on WROVER', 17: 'used by PSRAM on WROVER' }, [34, 35, 36, 39]),
  },
  esp32s3: {
    name: 'ESP32-S3 DevKit', family: 'esp32', adc: 4095, led: null, i2c: ['8', '9'], usb: true,
    pins: gpio([1, 2, ...range(4, 18), 21, ...range(38, 42), 47, 48, 3, 0], [...range(1, 18)],
      { 48: 'colour LED on many boards', 3: 'read at power-up', 0: 'BOOT button' }),
  },
  esp32c3: {
    name: 'ESP32-C3', family: 'esp32', adc: 4095, led: '8', i2c: ['8', '9'], usb: true,
    pins: gpio([0, 1, 3, 4, 5, 6, 7, 10, 2, 8, 9], [0, 1, 2, 3, 4], { 2: 'read at power-up', 8: 'built-in LED on many boards', 9: 'BOOT button' }),
  },
  pico: {
    name: 'Raspberry Pi Pico', family: 'rp2040', adc: 1023, led: '25', i2c: ['4', '5'],
    pins: gpio([...range(0, 22), 25, 26, 27, 28], [26, 27, 28], { 25: 'built-in LED' }, [], 'GP'),
  },
};

/** The voltage of a pin that is high. */
export const voltsOf = (board) => (board.family === 'avr' ? 5 : 3.3);

const CAPS = {
  in: [(p) => p.digitalIn !== false, 'read on/off signals'],
  pull: [(p) => p.pull, 'read a button without an extra resistor'],
  out: [(p) => p.out, 'be an output'],
  pwm: [(p) => p.pwm, 'give an analog output (PWM)'],
  analog: [(p) => p.analog, 'read analog values'],
};
export const pinCan = (pin, cap) => CAPS[cap][0](pin);
export const capName = (cap) => CAPS[cap][1];
export const pinsFor = (board, cap) => BOARDS[board].pins.filter((p) => pinCan(p, cap));
