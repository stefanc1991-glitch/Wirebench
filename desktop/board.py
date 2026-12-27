"""The board on the USB cable: finds it, listens to the program on it and passes on what you set by hand.

The program on the board answers only when it was made with the live link, see src/core/live.js for what they say to each other.
A Windows port can be open in one program at a time, so this lets go as soon as Arduino IDE starts to upload.
"""
import ctypes
import os
import re
import threading
import time

import serial
from serial.tools import list_ports

SPEED = 115200
# Tools that Arduino IDE runs at the end of building a sketch and while uploading it.
UPLOADERS = re.compile(r"(esptool|espota|avrdude|bossac|picotool|rp2040load|uf2conv|.+-(size|objcopy))(\.exe|\.py)?$", re.I)
HANDS_OFF = 6  # seconds after the last sign of an upload
SILENT = 2.5  # seconds
KNOWN = {
    (0x303A, None): "ESP32 (its own USB)", (0x1A86, 0x7523): "Board with a CH340 chip", (0x1A86, None): "Board with a CH34x chip", (0x10C4, 0xEA60): "Board with a CP210x chip",
    (0x0403, None): "Board with an FTDI chip", (0x067B, None): "Board with a PL2303 chip", (0x2E8A, None): "Raspberry Pi Pico", (0x239A, None): "Adafruit board",
    (0x2341, 0x0043): "Arduino Uno", (0x2341, 0x0001): "Arduino Uno", (0x2A03, 0x0043): "Arduino Uno", (0x2341, 0x0042): "Arduino Mega 2560", (0x2341, 0x0010): "Arduino Mega 2560", (0x2A03, 0x0042): "Arduino Mega 2560",
    (0x2341, None): "Arduino board", (0x2A03, None): "Arduino board",
}


def find_ports():
    """What is plugged in now. Boards come first; ports that aren't USB, such as Bluetooth, come last."""
    extra = os.environ.get("WIREBENCH_PORT")  # for tests
    found = [{"port": extra, "name": "ESP32 (its own USB)", "likely": True}] if extra and os.path.exists(extra) else []
    for p in list_ports.comports():
        name = KNOWN.get((p.vid, p.pid)) or KNOWN.get((p.vid, None))
        about = re.sub(r"\s*\((COM\d+)\)$", "", p.description or "")
        if p.vid is not None or os.name == "nt":
            found.append({"port": p.device, "name": name or (about if about not in ("", "n/a") else "Serial port"), "likely": bool(name)})
    return sorted(found, key=lambda p: (not p["likely"], [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", p["port"])]))


def running_programs():
    if os.name != "nt":
        names = []
        for pid in filter(str.isdigit, os.listdir("/proc")):
            try:
                with open(f"/proc/{pid}/comm") as f:
                    names.append(f.read().strip())
            except OSError:
                pass
        return names

    class Entry(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("usage", ctypes.c_uint32), ("pid", ctypes.c_uint32), ("heap", ctypes.c_size_t), ("module", ctypes.c_uint32), ("threads", ctypes.c_uint32), ("parent", ctypes.c_uint32), ("priority", ctypes.c_long), ("flags", ctypes.c_uint32), ("name", ctypes.c_wchar * 260)]

    kernel = ctypes.WinDLL("kernel32")
    kernel.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    shot, entry, names = ctypes.c_void_p(kernel.CreateToolhelp32Snapshot(2, 0)), Entry(size=ctypes.sizeof(Entry)), []
    if shot.value in (None, ctypes.c_void_p(-1).value):
        return names
    more = kernel.Process32FirstW(shot, ctypes.byref(entry))
    while more:
        names.append(entry.name)
        more = kernel.Process32NextW(shot, ctypes.byref(entry))
    kernel.CloseHandle(shot)
    return names


def uploading():
    return any(UPLOADERS.match(name) for name in running_programs())


class Board:
    """One connection. state: off, opening, open (no answer yet), live, busy, gone or paused."""

    def __init__(self, log=lambda text: None):
        self.log = log
        self.news = threading.Condition()
        self.port = None
        self.state = "off"
        self.hello = None
        self.count = 0  # goes up with every change
        self.values = {}  # place: (count, text)
        self.text = []  # (number, line)
        self.lines = 0
        self.hands = {}
        self.todo = []
        self.thread = None

    # ------------------------------------------------ for the editor
    def connect(self, port):
        if not self.is_there(port):
            raise OSError("that port is no longer there")
        if port != self.port:
            self.disconnect()
            with self.news:
                self.port, self.text = port, []
                self.tell("opening")
            self.thread = threading.Thread(target=self.run, args=(port,), daemon=True)
            self.thread.start()
        return {}

    def disconnect(self):
        with self.news:
            thread, self.thread, self.port = self.thread, None, None
            self.tell("off")
        if thread:
            thread.join(3)
        return {}

    def set_hands(self, hands):
        """hands: {place: number}. A place that is left out gets its value from the program again."""
        new = {str(int(k)): float(v) for k, v in hands.items()}
        with self.news:
            if self.state != "live":
                return {}
            for k in {**self.hands, **new}:
                if self.hands.get(k) != new.get(k):
                    line = f"~{k}={new[k]:g}" if k in new else f"~{k}-"
                    self.todo = [t for t in self.todo if not re.match(rf"~{k}[=-]", t)] + [line]
            self.hands = new
        return {}

    def report(self, seen, lines, wait=1.0):
        """Answers as soon as there is something newer than the editor has seen."""
        with self.news:
            if seen > self.count or lines > self.lines:  # the editor remembers an earlier run of this app
                seen = lines = 0
            self.news.wait_for(lambda: self.count != seen, wait)
            return {
                "seen": self.count, "lines": self.lines, "state": self.state, "port": self.port, "hello": self.hello,
                "values": {k: t for k, (n, t) in self.values.items() if n > seen}, "text": [t for n, t in self.text if n > lines],
            }

    # ------------------------------------------------ the connection
    def tell(self, state=None):
        """Call with self.news held."""
        self.count += 1
        if state:
            if state != self.state:
                self.log(f"board: {state} {self.port or ''}".rstrip())
            self.state = state
            if state != "live":
                # What you set by hand ends with the connection: another program may be on the board next time.
                self.hello, self.values, self.hands, self.todo = None, {}, {}, []
        self.news.notify_all()

    def wanted(self, port):
        return self.port == port and self.thread is threading.current_thread()

    def set_state(self, port, state):
        with self.news:
            if self.wanted(port) and state != self.state:
                self.tell(state)

    def run(self, port):
        while self.wanted(port):
            if self.hands_off(port):
                continue
            try:
                link = serial.Serial(baudrate=SPEED, timeout=0.1, write_timeout=0.2)
                link.port, link.dtr, link.rts = port, True, True
                if os.name != "nt":
                    link.exclusive = True
                link.open()
            except (OSError, ValueError) as e:
                there = self.is_there(port)
                if there and self.state != "busy":
                    self.log(f"board: {port} didn't open: {e}")
                self.set_state(port, "busy" if there else "gone")
                time.sleep(1)
                continue
            self.set_state(port, "open")
            try:
                self.talk(port, link)
            except (OSError, TypeError) as e:  # unplugged. pyserial can answer that with a TypeError
                self.log(f"board: lost {port}: {e!r}")
                self.set_state(port, "opening" if self.is_there(port) else "gone")
                time.sleep(0.5)
            finally:
                try:
                    link.close()
                except OSError:
                    pass

    def is_there(self, port):
        return port in [p["port"] for p in find_ports()]

    def hands_off(self, port):
        """True after waiting out an upload by Arduino IDE."""
        if not uploading():
            return False
        self.set_state(port, "paused")
        free = time.monotonic() + HANDS_OFF
        while self.wanted(port) and time.monotonic() < free:
            time.sleep(0.25)
            if uploading():
                free = time.monotonic() + HANDS_OFF
        return True

    def talk(self, port, link):
        rest, heard, asked, looked = b"", 0.0, 0.0, 0.0
        while self.wanted(port):
            waiting = min(link.in_waiting, 4096)
            data = link.read(waiting) if waiting else b""
            if not data:
                time.sleep(0.01)
            now = time.monotonic()
            if data:
                *whole, rest = (rest + data).split(b"\n")
                if len(rest) > 20000:
                    whole, rest = [rest], b""
                if whole and self.hear(port, whole):
                    heard = now
            if self.hello and now - heard > SILENT:
                self.set_state(port, "open")
            if now - looked > 0.25:
                looked = now
                if uploading():
                    return
            with self.news:
                if now - asked > 0.5:
                    asked = now
                    # Everything you set by hand is repeated, so that one lost letter never lasts.
                    self.todo = ["~", *(f"~{k}={v:g}" for k, v in self.hands.items())] if self.hello else ["~?"]
                line = self.todo.pop(0) if self.todo else None
            if line:
                try:
                    link.write(line.encode() + b"\n")
                except serial.SerialTimeoutException:  # the program on the board doesn't listen, but it may still talk
                    link.reset_output_buffer()

    def hear(self, port, whole):
        """Returns whether the live link was among it."""
        ours = False
        with self.news:
            if not self.wanted(port):
                return False
            for raw in whole:
                line = raw.rstrip(b"\r").decode("utf-8", "replace")
                at = line.rfind("\x01")
                if at < 0:
                    if line.strip("\0"):
                        self.lines += 1
                        self.text = [*self.text[-499:], (self.lines, line[:500])]
                    continue
                line = line[at + 1:]
                if line.startswith("!"):
                    ours = True
                    if line[1:] != self.hello:
                        self.hello, self.values = line[1:], {}
                        self.tell("live")
                elif self.hello and (m := re.fullmatch(r"(\d{1,4}):(.*)", line)):
                    ours = True
                    if self.values.get(m[1], (0, None))[1] != m[2]:
                        self.values[m[1]] = (self.count + 1, m[2])
            self.tell()
        return ours
