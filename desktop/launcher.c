/* Wirebench.exe: starts app\python\pythonw.exe app\wirebench.py from the folder it is in. */
#include <windows.h>
#include <wchar.h>

#define ROOM 32768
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
    /* -I: ignore any other Python settings on this computer. -B: write no cache files. */
    _snwprintf(command, ROOM * 2 - 1, L"\"%ls\" -I -B \"%ls\"", python, script);
    STARTUPINFOW start = { .cb = sizeof start };
    PROCESS_INFORMATION process;
    if (!CreateProcessW(python, command, NULL, NULL, FALSE, 0, NULL, root, &start, &process))
        return fail(L"Windows didn't let Wirebench start its Python.\n\nA virus scanner may be blocking it. You can also try \"Start Wirebench.cmd\".");
    AllowSetForegroundWindow(process.dwProcessId);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return 0;
}
