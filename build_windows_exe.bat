@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ========================================================
echo   台灣 16 張麻將 - Windows 執行檔打包工具
echo ========================================================

set "BUILD_PY=.venv-build\Scripts\python.exe"
if not exist "%BUILD_PY%" (
    echo 第一次打包，正在建立專用環境...
    if exist "%USERPROFILE%\.pyenv\pyenv-win\versions\3.10.9\python.exe" (
        "%USERPROFILE%\.pyenv\pyenv-win\versions\3.10.9\python.exe" -m venv .venv-build
    ) else (
        python -m venv .venv-build
    )
)
if not exist "%BUILD_PY%" (
    echo [錯誤] 找不到 Python 3.10 或更新版本。
    pause
    exit /b 1
)

"%BUILD_PY%" -m pip install -q --disable-pip-version-check -r desktop\requirements.txt
if errorlevel 1 goto failed
"%BUILD_PY%" -m PyInstaller --noconfirm --clean --log-level WARN desktop\TaiwanMahjong.spec
if errorlevel 1 goto failed
copy /Y "dist\TaiwanMahjong.exe" "TaiwanMahjong.exe" >nul
if errorlevel 1 goto failed

echo.
echo [完成] 已產出：%~dp0TaiwanMahjong.exe
pause
exit /b 0

:failed
echo.
echo [錯誤] 打包失敗，請檢查上方訊息。若遊戲正在執行，請先關閉再重試。
pause
exit /b 1
