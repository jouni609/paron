#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>
#ifdef PARON_SINGLE
#include <chrono>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <vector>
namespace fs = std::filesystem;

static bool ready(const fs::path& dir) {
    return fs::is_regular_file(dir / L"runtime/node.exe") &&
           fs::is_regular_file(dir / L"tui/main.js") &&
           fs::is_regular_file(dir / L".ready");
}

// Best-effort cleanup of superseded versions and abandoned staging folders.
static void prune(const fs::path& base, const fs::path& keep) {
    std::error_code ec;
    const auto now = fs::file_time_type::clock::now();
    const auto keepName = keep.filename().wstring();
    std::vector<fs::path> stale;
    for (const auto& entry : fs::directory_iterator(base, ec)) {
        const auto path = entry.path();
        const auto name = path.filename().wstring();
        if (name == keepName) continue;
        if (name.rfind(L"setup-", 0) == 0) {
            std::error_code timeEc;
            const auto modified = fs::last_write_time(path, timeEc);
            if (timeEc || now - modified < std::chrono::hours(1)) continue;
        }
        stale.push_back(path);
    }
    for (const auto& path : stale) {
        std::error_code rmEc;
        fs::remove_all(path, rmEc);
    }
}

// Publish only complete builds. Concurrent first launches use separate staging folders.
static fs::path unpack() {
    wchar_t local[32768], system[MAX_PATH];
    DWORD size = GetEnvironmentVariableW(L"LOCALAPPDATA", local, 32768);
    if (!size || size >= 32768) throw std::runtime_error("Local AppData unavailable");
    const auto base = fs::path(local) / L"Paron" / L"versions";
    const auto dest = base / PARON_BUILD;
    if (ready(dest)) return dest;
    fs::create_directories(base);
    const auto temp = base / (L"setup-" + std::to_wstring(GetCurrentProcessId()) +
                              L"-" + std::to_wstring(GetTickCount64()));
    if (!fs::create_directory(temp)) throw std::runtime_error("Cannot create staging directory");
    try {
        fputs("Preparing Paron for first use...\n", stderr);
        auto resource = FindResourceW(nullptr, MAKEINTRESOURCEW(101), MAKEINTRESOURCEW(10));
        auto data = resource ? LoadResource(nullptr, resource) : nullptr;
        auto bytes = data ? LockResource(data) : nullptr;
        if (!bytes) throw std::runtime_error("Missing application data");
        std::ofstream zip(temp / L"app.zip", std::ios::binary);
        zip.write(static_cast<const char*>(bytes), SizeofResource(nullptr, resource));
        zip.close();
        if (!zip) throw std::runtime_error("Cannot write application data");
        UINT len = GetSystemDirectoryW(system, MAX_PATH);
        if (!len || len >= MAX_PATH) throw std::runtime_error("System directory unavailable");
        const auto tar = fs::path(system) / L"tar.exe";
        std::wstring cmd = L"\"" + tar.wstring() + L"\" -xf app.zip";
        STARTUPINFOW si = {};
        si.cb = sizeof(si);
        PROCESS_INFORMATION pi = {};
        if (!CreateProcessW(tar.c_str(), cmd.data(), nullptr, nullptr, FALSE,
                            CREATE_NO_WINDOW, nullptr, temp.c_str(), &si, &pi))
            throw std::runtime_error("Windows tar.exe unavailable. Use the portable ZIP.");
        CloseHandle(pi.hThread);
        WaitForSingleObject(pi.hProcess, INFINITE);
        DWORD code = 1;
        GetExitCodeProcess(pi.hProcess, &code);
        CloseHandle(pi.hProcess);
        if (code) throw std::runtime_error("Extraction failed. Download Paron again.");
        const auto app = temp / L"paron";
        std::ofstream(app / L".ready").close();
        if (!ready(app)) throw std::runtime_error("Incomplete package");
        std::error_code ec;
        fs::rename(app, dest, ec);
        if (ec && !ready(dest)) {
            std::error_code rmEc;
            fs::remove_all(dest, rmEc);
            ec.clear();
            fs::rename(app, dest, ec);
        }
        if (ec && !ready(dest)) throw std::runtime_error("Cannot finalize Paron. Clear the Paron versions cache.");
    } catch (...) {
        std::error_code ec;
        fs::remove_all(temp, ec);
        throw;
    }
    std::error_code ec;
    fs::remove_all(temp, ec);
    prune(base, dest);
    return dest;
}
#endif

// Pass the original argument tail to Node without shell expansion.
static BOOL WINAPI control(DWORD event) {
    return event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT;
}
int wmain() {
#ifdef PARON_SINGLE
    std::wstring root;
    try {
        root = unpack().wstring() + L"\\";
    } catch (const std::exception& e) {
        fprintf(stderr, "Paron: %s\n", e.what());
        DWORD mode;
        if (GetConsoleMode(GetStdHandle(STD_INPUT_HANDLE), &mode)) {
            fputs("Press Enter to close.\n", stderr);
            getchar();
        }
        return 1;
    }
#else
    wchar_t file[32768];
    DWORD n = GetModuleFileNameW(nullptr, file, 32768);
    if (!n || n >= 32768) return 1;
    std::wstring root(file);
    const auto slash = root.find_last_of(L'\\');
    if (slash == std::wstring::npos) return 1;
    root.resize(slash + 1);
#endif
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
        fprintf(stderr, "Cannot start Paron (%lu). Check the runtime files.\n", GetLastError());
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
