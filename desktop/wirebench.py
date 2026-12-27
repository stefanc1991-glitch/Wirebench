"""Wirebench for Windows: opens the editor in its own window and keeps projects as files in the app folder.

Uses Python's standard library, and pySerial for the board on the USB cable. A small web server, reachable from this computer alone, hands the editor
to a Microsoft Edge window without tabs or address bar and reads and writes the project files.
"""
import ctypes
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

APP = Path(__file__).resolve().parent
sys.path.insert(0, str(APP))
from board import Board, find_ports  # noqa: E402 - they sit next to this file, where Python doesn't look by itself

ROOT = Path(os.environ.get("WIREBENCH_HOME") or APP.parent)
PROJECTS, SKETCHES = ROOT / "projects", ROOT / "sketches"
UNSAVED = PROJECTS / "unsaved"
RUNNING, SETTINGS = APP / "running.json", APP / "settings.json"
WINDOWS = os.name == "nt"
ENDING = ".wirebench.json"
# Wirebench.exe starts this again after any other exit code.
FINISHED = 10
# Requests that leave the files alone, so they needn't wait for each other.
NO_FILES = {f"/api/{name}" for name in ("here", "goodbye", "log", "ports", "connect", "disconnect", "hands", "board")}
MAX_BODY = 64 * 1024 * 1024
TYPES = {".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".ico": "image/x-icon", ".css": "text/css; charset=utf-8"}
RESERVED = {"con", "prn", "aux", "nul", *(f"{d}{n}" for d in ("com", "lpt") for n in range(1, 10))}


class Refused(Exception):
    """An answer the editor can show as it is."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- files
def safe_name(name):
    """A project name that Windows accepts as a file name."""
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(name))
    name = re.sub(r"\s+", " ", name).strip(" .")[:80].strip(" .")
    if not name or name.lower().split(".")[0] in RESERVED:
        name = f"Project {name}".strip()
    return name


def project_file(name):
    # Looser than safe_name: files you named yourself in Explorer should open too.
    if not isinstance(name, str) or not name or re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
        raise Refused(400, "That project name can't be used.")
    return PROJECTS / (name + ENDING)


def free_name(name, keep=None):
    """Adds a number when another project already has this name. Windows ignores capitals in names, so this does too."""
    taken = {p.name[: -len(ENDING)].lower() for p in PROJECTS.glob("*" + ENDING)} - {(keep or "").lower()}
    base, n = safe_name(name), 2
    name = base
    while name.lower() in taken:
        name, n = f"{base} {n}", n + 1
    return name


def patiently(action):
    """Virus scanners and cloud folders sometimes hold a file for a moment."""
    for wait in (0.05, 0.1, 0.2, 0.4, 0.8, None):
        try:
            return action()
        except PermissionError:
            if wait is None:
                raise
            time.sleep(wait)


def write_file(path, data):
    """Never leaves half a file behind, not even when the power goes."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(dir=path.parent, prefix="~", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        patiently(lambda: os.replace(temp, path))
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def version(path):
    s = path.stat()
    return f"{s.st_mtime_ns}-{s.st_size}"


def read_json(path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return default


def remember(key, value):
    settings = read_json(SETTINGS, {})
    if settings.get(key) == value:
        return
    try:
        write_file(SETTINGS, json.dumps({**settings, key: value}).encode())
    except OSError:
        pass  # nothing that matters is lost


disk = threading.RLock()


def list_projects():
    found = []
    for p in PROJECTS.glob("*" + ENDING):
        try:
            found.append({"name": p.name[: -len(ENDING)], "changed": p.stat().st_mtime * 1000})
        except OSError:
            continue
    return {"projects": sorted(found, key=lambda p: -p["changed"]), "unsaved": list_unsaved(), "folder": str(PROJECTS)}


def load(name):
    path = project_file(name)
    if not path.is_file():
        raise Refused(404, "This project file is no longer there.")
    data = patiently(path.read_bytes)
    return {"name": name, "version": version(path), "text": data.decode("utf-8-sig", "replace")}


def save(body):
    """name: where it was saved before, or null. title: what it should be called now. version: what the editor last saw."""
    old, title, text = body.get("name"), str(body.get("title") or "Untitled"), body["text"]
    json.loads(text)
    path = project_file(old) if old else None
    if path and path.is_file() and body.get("version") != version(path):
        raise Refused(409, "This project was changed somewhere else.")
    # Only a changed title renames the file, so a file you named yourself keeps its name.
    name = free_name(title, old) if not old or body.get("rename") else old
    target = project_file(name)
    write_file(target, text.encode("utf-8"))
    if path and path.name != target.name and path.exists():
        # Windows sees a name with other capitals as the same file.
        same = os.path.samefile(path, target)
        patiently(lambda: path.rename(target) if same else path.unlink())
    return {"name": name, "version": version(target)}


def remove(name):
    path, bin_ = project_file(name), PROJECTS / "deleted"
    if not path.is_file():
        raise Refused(404, "This project file is no longer there.")
    bin_.mkdir(exist_ok=True)
    patiently(lambda: os.replace(path, bin_ / f"{name} {time.strftime('%Y-%m-%d %H%M%S')}{ENDING}"))
    return {}


def unsaved_file(id_):
    if not re.fullmatch(r"[A-Za-z0-9-]{1,40}", str(id_)):
        raise Refused(400, "That can't be opened.")
    return UNSAVED / f"{id_}.json"


def list_unsaved():
    """Work that was never saved as a project, newest first. Older leftovers than the last five are cleared away."""
    found = sorted(UNSAVED.glob("*.json"), key=lambda p: -p.stat().st_mtime)
    for p in found[5:]:
        p.unlink(missing_ok=True)
    return [{"id": p.stem, "name": str(read_json(p, {}).get("name", "Untitled")), "changed": p.stat().st_mtime * 1000} for p in found[:5]]


def unsaved(body):
    """Keeps a copy of a project that has no file yet, in case the window or the computer stops."""
    path = unsaved_file(body["id"])
    if body.get("text"):
        write_file(path, body["text"].encode("utf-8"))
    elif body.get("drop"):
        path.unlink(missing_ok=True)
    elif path.is_file():
        return {"text": path.read_text("utf-8")}
    else:
        raise Refused(404, "This project is no longer there.")
    return {}


def write_sketch(body):
    """Arduino IDE wants a sketch in a folder of the same name. Returns its path and, if you had changed it by hand, your copy."""
    name = re.sub(r"\W+", "_", str(body.get("name")), flags=re.ASCII).strip("_")[:60] or "sketch"
    path = SKETCHES / name / f"{name}.ino"
    code, kept = str(body["code"]).encode("utf-8"), None
    written = read_json(SETTINGS, {}).get("sketches", {})
    if path.is_file():
        old = patiently(path.read_bytes)
        if old != code and hashlib.sha256(old).hexdigest() != written.get(name):
            kept = path.with_name(f"{name} {time.strftime('%Y-%m-%d %H%M%S')}.txt")
            write_file(kept, old)
    write_file(path, code)
    remember("sketches", {**written, name: hashlib.sha256(code).hexdigest()})
    return path, kept


def open_in_windows(path):
    """True when Windows had a program for it."""
    if not WINDOWS:
        return False
    try:
        os.startfile(path)
        return True
    except OSError:
        return False


def open_sketch(body):
    path, kept = write_sketch(body)
    opened = open_in_windows(path)
    if not opened:
        open_in_windows(path.parent)
    return {"path": str(path), "opened": opened, "kept": kept.name if kept else None}


def make_shortcut():
    """A shortcut on this computer's desktop, made by Windows itself through its IShellLink interface."""
    if not WINDOWS:
        raise Refused(500, "Shortcuts only work on Windows.")
    ole, shell = ctypes.windll.ole32, ctypes.windll.shell32
    desktop = ctypes.create_unicode_buffer(260)

    def guid(text):
        raw = (ctypes.c_byte * 16)()
        ole.CLSIDFromString(ctypes.c_wchar_p(text), raw)
        return raw

    def call(pointer, index, *args):
        """Calls a method by its place in the interface's table."""
        table = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        kinds = [ctypes.c_int if isinstance(a, int) else ctypes.c_wchar_p if isinstance(a, str) else ctypes.c_void_p for a in args]
        return ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, *kinds)(table[index])(pointer, *args)

    link, file = ctypes.c_void_p(), ctypes.c_void_p()
    ole.CoInitialize(None)
    try:
        shell.SHGetFolderPathW(None, 0x10, None, 0, desktop)
        if not desktop.value:
            raise OSError("no desktop folder")
        path = Path(desktop.value) / "Wirebench.lnk"
        create = ole.CoCreateInstance
        create.restype = ctypes.HRESULT
        create(guid("{00021401-0000-0000-C000-000000000046}"), None, 1, guid("{000214F9-0000-0000-C000-000000000046}"), ctypes.byref(link))
        call(link, 20, str(ROOT / "Wirebench.exe"))  # SetPath
        call(link, 9, str(ROOT))  # SetWorkingDirectory
        call(link, 17, str(APP / "wirebench.ico"), 0)  # SetIconLocation
        call(link, 0, guid("{0000010B-0000-0000-C000-000000000046}"), ctypes.byref(file))  # as IPersistFile
        call(file, 6, str(path), 1)  # Save
    except OSError as e:
        log(f"shortcut: {e!r}")
        raise Refused(500, "Windows didn't allow the shortcut. Right-click Wirebench.exe and choose “Send to › Desktop”.") from e
    finally:
        for pointer in (file, link):
            if pointer:
                call(pointer, 2)  # Release
        ole.CoUninitialize()
    return {}


# ---------------------------------------------------------------- the server
class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows this option would let another program take over the port.
    allow_reuse_address = not WINDOWS

    def __init__(self, port, token):
        super().__init__(("127.0.0.1", port), Handler)
        self.token = token
        self.open = set()  # the windows that have reported and haven't said goodbye
        self.met = False
        self.contact = time.monotonic()
        self.board = Board(log)

    @property
    def address(self):
        return f"127.0.0.1:{self.server_port}"

    @property
    def url(self):
        return f"http://{self.address}/?key={self.token}"

    def here(self, window):
        self.open.add(window)
        self.met = True

    def goodbye(self, window):
        self.met = True
        self.open.discard(window)
        return {}

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):
            log(f"request failed: {sys.exc_info()[1]!r}")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Wirebench"
    sys_version = ""

    def log_message(self, *args):
        pass

    def answer(self, status, data, kind="application/json; charset=utf-8"):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.close_connection:  # say so, or the next request may be sent into a closed connection
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self, key):
        # The key keeps other programs and websites out, the host check keeps out sites that point their name here.
        return self.headers.get("Host") == self.server.address and secrets.compare_digest((key or "").encode(), self.server.token.encode())

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/":
            if not self.allowed(url.query.removeprefix("key=")):
                return self.answer(403, "Start Wirebench from its folder.".encode(), "text/plain; charset=utf-8")
            page = (APP / "web" / "index.html").read_text("utf-8")
            start = json.dumps({"key": self.server.token})
            return self.answer(200, page.replace("/*DESKTOP*/", f"window.WIREBENCH_DESKTOP={start};", 1).encode(), TYPES[".html"])
        if url.path.startswith("/api/"):
            return self.api("GET", url.path)
        file = APP / "web" / Path(url.path).name
        if url.path == "/favicon.ico":
            file = APP / "wirebench.ico"
        if file.suffix in TYPES and file.suffix != ".html" and file.is_file():
            return self.answer(200, file.read_bytes(), TYPES[file.suffix])
        return self.answer(404, {"error": "Not found"})

    def do_POST(self):
        self.api("POST", urlsplit(self.path).path)

    def api(self, method, path):
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if not self.allowed(self.headers.get("X-Wirebench-Key")) or not 0 <= size <= MAX_BODY:
                self.close_connection = True
                raise Refused(403, "Start Wirebench from its folder.")
            body = json.loads(self.rfile.read(size) or b"{}")
            action = {
                ("GET", "/api/projects"): lambda: list_projects(),
                ("POST", "/api/load"): lambda: load(body["name"]),
                ("POST", "/api/save"): lambda: save(body),
                ("POST", "/api/delete"): lambda: remove(body["name"]),
                ("POST", "/api/unsaved"): lambda: unsaved(body),
                ("POST", "/api/sketch"): lambda: open_sketch(body),
                ("POST", "/api/folder"): lambda: {"opened": open_in_windows(PROJECTS), "path": str(PROJECTS)},
                ("POST", "/api/shortcut"): lambda: make_shortcut(),
                ("GET", "/api/ports"): lambda: {"ports": find_ports()},
                ("POST", "/api/connect"): lambda: self.server.board.connect(body["port"]),
                ("POST", "/api/disconnect"): lambda: self.server.board.disconnect(),
                ("POST", "/api/hands"): lambda: self.server.board.set_hands(body["hands"]),
                ("POST", "/api/board"): lambda: self.server.board.report(int(body["seen"]), int(body["lines"])),
                ("POST", "/api/here"): lambda: {},
                ("POST", "/api/goodbye"): lambda: self.server.goodbye(window),
                ("POST", "/api/log"): lambda: log("editor: " + str(body["text"])[:1000]) or {},
            }.get((method, path))
            if not action:
                raise Refused(404, "Not found")
            self.server.contact, window = time.monotonic(), self.headers.get("X-Wirebench-Window")
            if window and path != "/api/goodbye":
                self.server.here(window)
            if path in NO_FILES:
                result = action()
            else:
                with disk:
                    result = action()
            self.answer(200, result)
        except Refused as e:
            self.answer(e.status, {"error": str(e)})
        except (KeyError, TypeError, ValueError, AttributeError) as e:
            log(f"{path}: {e!r}")
            self.answer(400, {"error": "Something in that request wasn't right."})
        except OSError as e:
            log(f"{path}: {e!r}")
            self.answer(500, {"error": f"Windows couldn't do that: {e.strerror or e}"})


# ---------------------------------------------------------------- the window
def edge_path():
    for base in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
        path = Path(os.environ.get(base) or "?") / "Microsoft/Edge/Application/msedge.exe"
        if path.is_file():
            return path
    return None


def open_window(url):
    """Edge comes with Windows 10 and 11. Without it, the normal browser does the job."""
    browser = os.environ.get("WIREBENCH_BROWSER") or edge_path()
    if browser:
        profile = Path(tempfile.gettempdir()) / f"Wirebench window {hashlib.sha256(str(ROOT).encode()).hexdigest()[:8]}"
        extra = os.environ.get("WIREBENCH_BROWSER_ARGS", "").split()
        try:
            return subprocess.Popen([str(browser), f"--app={url}", f"--user-data-dir={profile}", "--window-size=1440,900", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-extensions", "--disable-background-mode", *extra])
        except OSError as e:
            log(f"Edge didn't start: {e!r}")
    webbrowser.open(url)
    return None


def message(text):
    if WINDOWS:
        ctypes.windll.user32.MessageBoxW(None, text, "Wirebench", 0x40)
    elif sys.stderr:
        print(text, file=sys.stderr)


def log(text):
    try:
        path = APP / "log.txt"
        if path.exists() and path.stat().st_size > 200_000:
            path.unlink()
        with path.open("a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")
    except OSError:
        pass


def already_running():
    """The address of a Wirebench that runs from this folder on this computer."""
    import http.client

    info = read_json(RUNNING, {})
    if info.get("computer") != os.environ.get("COMPUTERNAME", ""):
        return None
    try:
        c = http.client.HTTPConnection("127.0.0.1", int(info["port"]), timeout=1)
        c.request("GET", "/api/projects", headers={"X-Wirebench-Key": info["key"]})
        r = c.getresponse()
        # A copy of this folder can carry the running.json of the original.
        if r.status == 200 and json.loads(r.read())["folder"] == str(PROJECTS):
            return f"http://127.0.0.1:{int(info['port'])}/?key={info['key']}"
    except (OSError, KeyError, ValueError, TypeError, http.client.HTTPException):
        pass
    return None


def start_server(resume):
    """Uses the same address as last time if it can, so that a window that is still open finds its way back."""
    settings = read_json(SETTINGS, {})
    port, token = settings.get("port"), settings.get("key")
    if isinstance(port, int) and isinstance(token, str) and len(token) > 20:
        for _ in range(10 if resume else 1):
            try:
                return Server(port, token)
            except (OSError, OverflowError):
                time.sleep(0.3 if resume else 0)
    if resume:
        return None
    server = Server(0, secrets.token_urlsafe(24))
    remember("port", server.server_port)
    remember("key", server.token)
    return server


def wait_for_windows(server, window):
    """Returns why it can stop."""
    started = last = time.monotonic()
    ended = None
    while True:
        time.sleep(0.5)
        now = time.monotonic()
        if now - last > 5:  # the computer was asleep, so nobody could report
            server.contact = now
        last, quiet = now, now - server.contact
        running = window is not None and window.poll() is None
        if running:
            ended = None
        elif window is not None and ended is None:
            ended = now
            log(f"Edge ended with code {window.returncode} after {now - started:.0f} s")
        elif window is None:
            ended = now
        if not server.met:
            if quiet > 90 and not running:
                return "no window opened"
        elif not server.open:
            if quiet > 5:
                return "window closed"
        # Edge sometimes hands the window to another process and ends at once. Then its end says nothing.
        elif not running and quiet > (20 if window is not None and ended - started > 15 else 900):
            return "window gone"


def main():
    resume = "--resume" in sys.argv
    try:
        PROJECTS.mkdir(parents=True, exist_ok=True)
        write_file(PROJECTS / "~test", b"")
        (PROJECTS / "~test").unlink()
    except OSError:
        return message(f"Wirebench can't save in this folder:\n{ROOT}\n\nMove the whole Wirebench folder somewhere you can write, such as Documents, and start it again.")
    running = already_running()
    if running:
        if not resume:
            open_window(running)
        return None
    if RUNNING.exists():
        log("the last run was cut off")
    server = start_server(resume)
    if not server:
        return log("couldn't resume")
    write_file(RUNNING, json.dumps({"port": server.server_port, "key": server.token, "computer": os.environ.get("COMPUTERNAME", "")}).encode())
    threading.Thread(target=server.serve_forever, daemon=True).start()
    log("resumed" if resume else "started")
    window = None if resume or "--no-window" in sys.argv else open_window(server.url)
    log("stopped: " + wait_for_windows(server, window))
    server.board.disconnect()
    with disk:  # let a save that is under way finish
        RUNNING.unlink(missing_ok=True)
    return None


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001 - there is no console, so say it in a window
        log(f"stopped: {error!r}")
        message(f"Wirebench ran into a problem and stopped:\n{error}\n\nDetails are in app\\log.txt.")
    sys.exit(FINISHED)
