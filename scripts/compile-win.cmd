@echo off
setlocal
if not defined VSCMD_ARG_TGT_ARCH (
  for /f "tokens=*" %%i in ('"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath') do call "%%i\VC\Auxiliary\Build\vcvars64.bat"
)
if /i not "%VSCMD_ARG_TGT_ARCH%"=="x64" exit /b 1
set "SDK=%NODE_ROOT%\include\node"
set "LIBNODE=%NODE_ROOT%\x64\node.lib"
set "PA=%CD%\node_modules\naudiodon\portaudio"
pushd out\win-obj
if "%~1"=="single" (
  rc /nologo bundle.rc || exit /b 1
  cl /nologo /O2 /MT /EHsc /std:c++17 /DPARON_SINGLE /I. /FIbuild.h ..\..\native\windows\launcher.cpp bundle.res /Fe:single.exe || exit /b 1
  if not exist single.exe exit /b 1
  popd
  exit /b 0
)
for /d %%i in ("%VCToolsRedistDir%x64\Microsoft.VC*.CRT") do copy /y "%%i\vcruntime140.dll" . >nul
if not exist vcruntime140.dll exit /b 1
cl /nologo /O2 /MT /EHsc /std:c++17 ..\..\native\windows\launcher.cpp /Fe:paron.exe || exit /b 1
cl /nologo /O2 /MT /std:c11 /LD /DPARON_DSP_ONLY /I"%SDK%" ..\..\native\audio\dsp.c ..\..\native\audio\dsp_binding.c "%LIBNODE%" /link /OUT:paron_dsp.node || exit /b 1
cl /nologo /O2 /MT /std:c11 /LD /I"%SDK%" ..\..\native\keys\keys.c "%LIBNODE%" user32.lib /link /OUT:paron_keys.node || exit /b 1
cl /nologo /O2 /MT /EHsc /std:c++17 /LD /DNODE_GYP_MODULE_NAME=naudiodon /I"%SDK%" /I"%PA%\include" src\*.cc "%LIBNODE%" "%PA%\bin\portaudio_x64.lib" /link /OUT:naudiodon.node || exit /b 1
popd


