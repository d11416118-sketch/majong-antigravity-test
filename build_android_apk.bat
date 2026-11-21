@echo off
chcp 65001 >nul
setlocal

echo ========================================================
echo   台灣 16 張麻將 - Android APK 本機打包工具
echo ========================================================

if exist "C:\Program Files\Android\openjdk\jdk-21.0.8\bin\java.exe" (
    set "JAVA_HOME=C:\Program Files\Android\openjdk\jdk-21.0.8"
)
if exist "%LOCALAPPDATA%\Android\Sdk" (
    set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
)
set "PATH=%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%PATH%"

pushd "%~dp0android"
call gradlew.bat assembleDebug
if errorlevel 1 (
    popd
    echo [錯誤] APK 編譯失敗，請檢查上方輸出訊息。
    pause
    exit /b 1
)
popd

copy /Y "%~dp0android\app\build\outputs\apk\debug\app-debug.apk" "%~dp0taiwan-mahjong-android.apk" >nul
echo.
echo [完成] 已成功產出 Android 安裝檔：
echo   %~dp0taiwan-mahjong-android.apk
echo.
pause
