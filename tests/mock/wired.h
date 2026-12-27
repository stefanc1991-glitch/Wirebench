// Lets a sketch run in real time with its serial port on stdin and stdout, see plug.py.
// The file named by WORLD says what is on its pins ("5=1 6=2048"). Every change of its outputs goes to stderr.
#pragma once
#include <poll.h>
#include <unistd.h>
#include <chrono>
inline int world[100];
inline int waiting() { pollfd p{0, POLLIN, 0}; return poll(&p, 1, 0) > 0 && (p.revents & POLLIN); }
