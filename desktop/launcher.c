/* Wirebench.exe: starts app\python\pythonw.exe app\wirebench.py from the folder it is in.
   It stays in the background and starts it again if something, such as a virus scanner, cuts it off. */
#include <windows.h>
#include <wchar.h>

#define ROOM 32768
#define FINISHED 10 /* the same as in wirebench.py */
static wchar_t root[ROOM], python[ROOM], script[ROOM], command[ROOM * 2];

static int fail(const wchar_t *text) { MessageBoxW(NULL, text, L"Wirebench", MB_ICONINFORMATION); return 1; }

int WINAPI wWinMain(HINSTANCE self, HINSTANCE prev, PWSTR args, int show) {
    (void)self; (void)prev; (void)args; (void)show;
    DWORD n = GetModuleFileNameW(NULL, root, ROOM - 64);
    if (n == 0 || n >= ROOM - 64) return fail(L"The path of this folder is too long.");
    *wcsrchr(root, L'\\') = 0;
    _snwprintf(python, ROOM - 1, L"%ls\\app\\python\\pythonw.exe", root);
    _snwprintf(script, ROOM - 1, L"%ls\\app\\wirebench.py", root);
    if (GetFileAttributesW(python) == INVALID_FILE_ATTRIBUTES || GetFileAttributesW(script) == INVALID_FILE_ATTRIBUTES)
        return fail(L"The \"app\" folder is missing.\n\nIf you opened Wirebench from inside a zip file: extract the whole zip first (right-click it, Extract All), then start Wirebench from the new folder.");
    for (int round = 0; round < 6; round++) {
        /* -I: ignore any other Python settings on this computer. -B: write no cache files. */
        _snwprintf(command, ROOM * 2 - 1, L"\"%ls\" -I -B \"%ls\"%ls", python, script, round ? L" --resume" : L"");
        STARTUPINFOW start = { .cb = sizeof start };
        PROCESS_INFORMATION process;
        if (!CreateProcessW(python, command, NULL, NULL, FALSE, 0, NULL, root, &start, &process)) {
            if (round) { Sleep(3000); continue; }
            return fail(L"Windows didn't let Wirebench start its Python.\n\nA virus scanner may be blocking it. Allow app\\python\\pythonw.exe there, or try \"Start Wirebench.cmd\".");
        }
        AllowSetForegroundWindow(process.dwProcessId);
        CloseHandle(process.hThread);
        DWORD code = 0;
        WaitForSingleObject(process.hProcess, INFINITE);
        GetExitCodeProcess(process.hProcess, &code);
        CloseHandle(process.hProcess);
        if (code == FINISHED) return 0;
        Sleep(1000);
    }
    return fail(L"Wirebench keeps being stopped.\n\nA virus scanner may be blocking it. Allow app\\python\\pythonw.exe there. Details are in app\\log.txt.");
}
