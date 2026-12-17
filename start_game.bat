@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "PYTHON_EXE="

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -c "import flask, flask_socketio" >nul 2>nul
    if not errorlevel 1 set "PYTHON_EXE=%CD%\.venv\Scripts\python.exe"
)

if not defined PYTHON_EXE (
    call python -c "import flask, flask_socketio" >nul 2>nul
    if not errorlevel 1 set "PYTHON_EXE=python"
)

if not defined PYTHON_EXE if exist "%USERPROFILE%\.pyenv\pyenv-win\versions\3.10.9\python.exe" (
    "%USERPROFILE%\.pyenv\pyenv-win\versions\3.10.9\python.exe" -c "import flask, flask_socketio" >nul 2>nul
    if not errorlevel 1 set "PYTHON_EXE=%USERPROFILE%\.pyenv\pyenv-win\versions\3.10.9\python.exe"
)

if not defined PYTHON_EXE (
    echo [ERROR] No usable Python environment was found.
    echo Install Python 3.10 or newer and run: python -m pip install -r requirements.txt
    pause
    exit /b 1
)

if not defined PORT set "PORT=5001"

echo Starting Mahjong locally with: !PYTHON_EXE!
echo Keep this window open while playing. Press Ctrl+C to stop the server.

call "!PYTHON_EXE!" -c "from desktop_app import run_browser_server; run_browser_server()"
set "SERVER_EXIT=!ERRORLEVEL!"

if not "!SERVER_EXIT!"=="0" (
    echo.
    echo [ERROR] The Mahjong server stopped with exit code !SERVER_EXIT!.
    pause
)

exit /b !SERVER_EXIT!
