"""Plays a board on a USB cable: runs a sketch, made for this PC, behind a serial port. Use: plug.py <program> <where the port appears>"""
import os
import pty
import signal
import subprocess
import sys
import tty

program, port = sys.argv[1:]
ours, theirs = pty.openpty()
tty.setraw(theirs)
os.symlink(os.ttyname(theirs), port)
sketch = subprocess.Popen([program], stdin=ours, stdout=ours)
signal.signal(signal.SIGTERM, lambda *_: sketch.kill())
sketch.wait()
os.unlink(port)
