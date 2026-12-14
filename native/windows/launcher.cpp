#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>

// Pass the original argument tail to Node without shell expansion.
static BOOL WINAPI control(DWORD event) {
    return event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT;
}
int wmain() {
    wchar_t file[32768];
    DWORD n = GetModuleFileNameW(nullptr, file, 32768);
    if (!n || n >= 32768) return 1;
    std::wstring root(file);
    root.resize(root.find_last_of(L'\\') + 1);
    const auto node = root + L"runtime\\node.exe";
    const wchar_t* args = GetCommandLineW();
    bool quoted = false;
    while (*args && (quoted || (*args != ' ' && *args != '\t'))) {
        if (*args == '"') quoted = !quoted;
        ++args;
    }
    std::wstring cmd = L"\"" + node + L"\" \"" + root + L"tui\\main.js\"" + args;
    SetEnvironmentVariableW(L"NODE_OPTIONS", nullptr);
    SetEnvironmentVariableW(L"NODE_PATH", nullptr);
    SetEnvironmentVariableW(L"PARON_BUILTIN", L"1");
    const HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    const HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD inputMode = 0, outputMode = 0;
    const BOOL restoreInput = GetConsoleMode(input, &inputMode);
    const BOOL restoreOutput = GetConsoleMode(output, &outputMode);
    SetConsoleCtrlHandler(control, TRUE);
    STARTUPINFOW si = {};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi = {};
    if (!CreateProcessW(node.c_str(), cmd.data(), nullptr, nullptr, TRUE, 0,
                        nullptr, root.c_str(), &si, &pi)) {
        fwprintf(stderr, L"Cannot start Paron (%lu). Extract the entire ZIP first.\n", GetLastError());
        return 1;
    }
    CloseHandle(pi.hThread);
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hProcess);
    if (restoreInput) SetConsoleMode(input, inputMode);
    if (restoreOutput) SetConsoleMode(output, outputMode);
    return static_cast<int>(code);
}
