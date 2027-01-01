@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Qinglan 2.1 / 2.0 / 1.7 3D GUI Launcher

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install Node.js 18 or newer: https://nodejs.org/
  pause
  exit /b 1
)
where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python not found. The Qinglan bridge needs Python 3.
  pause
  exit /b 1
)

rem Remember whether the caller explicitly chose a qinglan-chess root.
set "ROOT_WAS_SET="
if defined QINGLAN_ROOT set "ROOT_WAS_SET=1"
rem Syzygy 3-4-5 tables still come from qinglan-chess (not copied into the GUI).
if not defined QINGLAN_ROOT set "QINGLAN_ROOT=D:\Users\Administrator\Documents\deepseek-harness\default-workspace\qinglan-chess"

rem Qinglan 2.1, 2.0 and 1.7 are bundled in engines\ (2.1/2.0 need the SFNNv1 network).
rem Environment variables can point at other copies; see engines\README.md.
set "ENGINE21=%~dp0engines\qinglan_2.1.exe"
if defined QINGLAN_21_EXE set "ENGINE21=%QINGLAN_21_EXE%"
if not exist "%ENGINE21%" (
  echo [ERROR] Qinglan 2.1 engine not found:
  echo   %ENGINE21%
  echo Restore engines\qinglan_2.1.exe or set QINGLAN_21_EXE and run again.
  pause
  exit /b 1
)

set "NET21=%~dp0engines\nn-62ef826d1a6d.nnue"
if defined QINGLAN_21_NNUE set "NET21=%QINGLAN_21_NNUE%"
if not exist "%NET21%" (
  echo [ERROR] Qinglan 2.1 NNUE network not found:
  echo   %NET21%
  echo Restore engines\nn-62ef826d1a6d.nnue or set QINGLAN_21_NNUE and run again.
  pause
  exit /b 1
)

set "ENGINE20=%~dp0engines\qinglan_2.0.exe"
if defined QINGLAN_20_EXE set "ENGINE20=%QINGLAN_20_EXE%"
if not exist "%ENGINE20%" (
  echo [ERROR] Qinglan 2.0 engine not found:
  echo   %ENGINE20%
  echo Restore engines\qinglan_2.0.exe or set QINGLAN_20_EXE and run again.
  pause
  exit /b 1
)

set "NET20=%~dp0engines\nn-62ef826d1a6d.nnue"
if defined QINGLAN_20_NNUE set "NET20=%QINGLAN_20_NNUE%"
if not exist "%NET20%" (
  echo [ERROR] Qinglan 2.0 NNUE network not found:
  echo   %NET20%
  echo Restore engines\nn-62ef826d1a6d.nnue or set QINGLAN_20_NNUE and run again.
  pause
  exit /b 1
)

set "ENGINE17=%~dp0engines\qinglan_1.7.exe"
if defined ROOT_WAS_SET if exist "%QINGLAN_ROOT%\dist\qinglan\qinglan.exe" set "ENGINE17=%QINGLAN_ROOT%\dist\qinglan\qinglan.exe"
if defined QINGLAN_17_EXE set "ENGINE17=%QINGLAN_17_EXE%"
if not defined QINGLAN_17_EXE (
  if defined QINGLAN_EXE set "ENGINE17=%QINGLAN_EXE%"
)
if not exist "%ENGINE17%" (
  echo [ERROR] Qinglan 1.7 engine not found:
  echo   %ENGINE17%
  echo Restore engines\qinglan_1.7.exe or set QINGLAN_17_EXE / QINGLAN_EXE and run again.
  pause
  exit /b 1
)

if not defined PORT set "PORT=8140"
start "Qinglan 2.1 / 2.0 / 1.7 3D GUI Server - close this window to stop" /min cmd /k "node server.mjs"
ping -n 3 127.0.0.1 >nul
start "" "http://127.0.0.1:%PORT%/"
exit /b 0
