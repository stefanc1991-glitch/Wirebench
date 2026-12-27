"""Builds dist/Wirebench/ and dist/Wirebench-windows.zip. Run "npm run build" first.

Needs a MinGW-w64 compiler for the small Wirebench.exe. Works on Windows and Linux.
"""
import hashlib
import re
import shutil
import subprocess
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOP = HERE.parent
CACHE, OUT = TOP / ".cache", TOP / "dist" / "Wirebench"
# Python for Windows as published by the Python project on nuget.org.
PYTHON, SHA256 = "3.13.17", "dce409744b088f94c6e37ba41f8100c384c27e029e843237364c602d30d475e5"
# Reads and writes COM ports.
PYSERIAL = ("https://files.pythonhosted.org/packages/07/bc/587a445451b253b285629263eb51c2d8e9bcea4fc97826266d186f96f558/pyserial-3.5-py2.py3-none-any.whl", "c4451db6ba391ca6ca299fb3ec7bae67a5c55dde170964c7a14ceefec02f2cf0")
# Not needed to run Wirebench.
DROP = ("test", "idlelib", "ensurepip", "tkinter", "turtledemo", "lib2to3", "site-packages", "pydoc_data", "venv", "__phello__", "_pyrepl", "unittest", "sqlite3", "curses", "dbm")
FONTS = {"barlow": ("Barlow", (400, 500, 600, 700)), "jetbrains-mono": ("JetBrains Mono", (400, 600))}


def fetch(name, url, sha256):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(exist_ok=True)
        with urllib.request.urlopen(url) as r:
            path.write_bytes(r.read())
    found = hashlib.sha256(path.read_bytes()).hexdigest()
    if found != sha256:
        path.unlink()
        raise SystemExit(f"{name} has the wrong checksum: {found}")
    return path


def unpack_pyserial(to):
    with zipfile.ZipFile(fetch("pyserial-3.5.whl", *PYSERIAL)) as z:
        for item in z.namelist():
            if re.match(r"serial/(\w+|tools/(__init__|list_ports\w*))\.py$", item):
                target = to / item
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(z.read(item))
    shutil.copy(HERE / "pyserial-license.txt", to / "serial" / "license.txt")


def unpack_python(to):
    with zipfile.ZipFile(fetch(f"python.{PYTHON}.nupkg", f"https://api.nuget.org/v3-flatcontainer/python/{PYTHON}/python.{PYTHON}.nupkg", SHA256)) as z:
        for item in z.infolist():
            path = item.filename
            if item.is_dir() or not path.startswith("tools/"):
                continue
            parts = path.split("/")[1:]
            if parts[0] in ("include", "libs", "Scripts") or parts[-1].endswith((".pdb", ".pyc", ".whl")) or (parts[0] == "Lib" and parts[1] in DROP):
                continue
            if parts[0] == "DLLs" and re.match(r"_test|_ctypes_test|sqlite3|_sqlite3|xxlimited|_tkinter|tcl|tk", parts[-1]):
                continue
            target = to.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(z.read(item))


def web(to):
    to.mkdir(parents=True)
    rules = []
    for package, (family, weights) in FONTS.items():
        folder = TOP / "node_modules" / "@fontsource" / package
        for w in weights:
            for part, unicode in (("latin", "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"), ("latin-ext", "U+0100-02BA,U+1E00-1E9F,U+2113,U+2C60-2C7F,U+A720-A7FF")):
                name = f"{package}-{part}-{w}-normal.woff2"
                shutil.copy(folder / "files" / name, to / name)
                rules.append(f"@font-face{{font-family:'{family}';font-weight:{w};font-display:swap;src:url(/{name}) format('woff2');unicode-range:{unicode}}}")
        shutil.copy(folder / "LICENSE", to / f"{package}-license.txt")
    page = (TOP / "dist" / "wirebench.html").read_text("utf-8")
    page, n = re.subn(r'<link rel="stylesheet" href="https://fonts[^>]*>', lambda _: "<style>" + "".join(rules) + "</style>\n<script>/*DESKTOP*/</script>", page)
    assert n == 1, "font link not found in the page"
    (to / "index.html").write_text(page, "utf-8", newline="\n")


def launcher(to):
    gcc = shutil.which("x86_64-w64-mingw32-gcc") or shutil.which("gcc")
    windres = shutil.which("x86_64-w64-mingw32-windres") or shutil.which("windres")
    CACHE.mkdir(exist_ok=True)
    res = CACHE / "launcher.res.o"
    subprocess.run([windres, "launcher.rc", str(res)], check=True, cwd=HERE)
    subprocess.run([gcc, "-Os", "-s", "-Wall", "-municode", "-mwindows", "-static", "-Wl,--no-insert-timestamp", "launcher.c", str(res), "-o", str(to)], check=True, cwd=HERE)


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    app = OUT / "app"
    unpack_python(app / "python")
    unpack_pyserial(app)
    web(app / "web")
    for name in ("wirebench.py", "board.py", "wirebench.ico"):
        shutil.copy(HERE / name, app / name)
    launcher(OUT / "Wirebench.exe")
    for name in ("Start Wirebench.cmd", "LEES MIJ.txt"):
        shutil.copy(HERE / name, OUT / name)
    (OUT / "projects").mkdir()
    zip_path = TOP / "dist" / "Wirebench-windows.zip"
    zip_path.unlink(missing_ok=True)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr("Wirebench/projects/", b"")
        for f in sorted(p for p in OUT.rglob("*") if p.is_file()):
            z.write(f, Path("Wirebench") / f.relative_to(OUT))
    size = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file())
    print(f"{zip_path.name}: {zip_path.stat().st_size / 1e6:.1f} MB, unpacked {size / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
