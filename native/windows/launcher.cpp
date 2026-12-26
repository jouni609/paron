#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>
#ifdef PARON_SINGLE
#include <filesystem>
#include <fstream>
#include <memory>
#include <stdexcept>
namespace fs = std::filesystem;

static bool ready(const fs::path& dir) {
    return fs::is_regular_file(dir / L"runtime/node.exe") &&
           fs::is_regular_file(dir / L"tui/main.js") &&
           fs::is_regular_file(dir / L".ready");
}

static std::string signature(const fs::path& dir) {
    return "Paron cache v1 " + dir.filename().string();
}

static bool plain(const fs::path& path) {
    const auto attrs = GetFileAttributesW(path.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_REPARSE_POINT);
}

// Only new launchers mark their own builds and hold .ready open without
// FILE_SHARE_DELETE. Never infer ownership from a name or age alone.
static void prune(const fs::path& base, const fs::path& keep) {
    std::error_code ec;
    for (fs::directory_iterator it(base, ec), end; !ec && it != end; it.increment(ec)) {
        const auto path = it->path();
        const auto name = path.filename().wstring();
        if (path == keep || name.size() != 20 ||
            name.find_first_not_of(L"0123456789abcdef") != std::wstring::npos) continue;
        const auto marker = path / L".ready";
        if (!plain(path) || !plain(marker) || !ready(path)) continue;
        const auto expected = signature(path);
        std::string contents(expected.size(), '\0');
        std::ifstream file(marker, std::ios::binary);
        if (!file.read(contents.data(), contents.size()) || contents != expected ||
            file.peek() != EOF) continue;
        file.close();
        // An active launch prevents this deletion. Once removed, the build
        // cannot be reused by another launcher while it is being cleaned up.
        if (DeleteFileW(marker.c_str())) {
            std::error_code ignored;
            fs::remove_all(path, ignored);
        }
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
        std::ofstream marker(app / L".ready", std::ios::binary);
        marker << signature(dest);
        marker.close();
        if (!marker) throw std::runtime_error("Cannot mark extracted package");
        if (!ready(app)) throw std::runtime_error("Incomplete package");
        std::error_code ec;
        fs::rename(app, dest, ec);
        if (ec && !ready(dest)) throw std::runtime_error("Cannot finalize Paron. Check the existing build folder in the Paron versions cache.");
    } catch (...) {
        std::error_code ec;
        fs::remove_all(temp, ec);
        throw;
    }
    std::error_code ec;
    fs::remove_all(temp, ec);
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
    std::unique_ptr<void, decltype(&CloseHandle)> inUse(nullptr, CloseHandle);
    try {
        const auto dir = unpack();
        const auto handle = CreateFileW((dir / L".ready").c_str(), GENERIC_READ,
                                        FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
        if (handle == INVALID_HANDLE_VALUE) throw std::runtime_error("Cannot lock Paron cache. Retry the launch.");
        inUse.reset(handle);
        root = dir.wstring() + L"\\";
        try {
            prune(dir.parent_path(), dir);
        } catch (const fs::filesystem_error&) {
            // A locked or inaccessible cache entry must not prevent startup.
        }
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
