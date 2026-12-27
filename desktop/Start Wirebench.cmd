@echo off
rem Reserve: gebruik dit als Wirebench.exe wordt tegengehouden.
cd /d "%~dp0"
start "" "app\python\pythonw.exe" -I -B "app\wirebench.py"
