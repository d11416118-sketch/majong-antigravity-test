"""桌面版入口（Windows .exe／macOS .app）。

在背景執行緒啟動麻將伺服器，再用系統內建的網頁元件開一個獨立視窗，
使用者不需要安裝 Python、Docker，也不必自己打開瀏覽器。

`--self-test` 會真的開視窗、確認網頁與 Socket.IO 都連上後自動關閉，
成功回傳 0，失敗回傳 1，供打包後檢查使用。
"""

import http.client
import json
import logging
import os
import secrets
import socket
import sys
import tempfile
import threading
import time
import traceback
import webbrowser
from pathlib import Path

APP_TITLE = "台灣麻將"
APP_DIR_NAME = "TaiwanMahjong"
DEFAULT_PORT = 5001
PORT_ATTEMPTS = 20
START_TIMEOUT_SECONDS = 40
SELF_TEST_TIMEOUT_SECONDS = 90
MAX_LOG_BYTES = 1024 * 1024

_server_error = None


def program_dir() -> Path:
    """使用者看得到的程式所在資料夾（不是 PyInstaller 的暫存解壓目錄）。"""
    if not getattr(sys, "frozen", False):
        return Path(__file__).resolve().parent
    executable = Path(sys.executable).resolve()
    for parent in executable.parents:
        if parent.suffix == ".app":
            return parent.parent
    return executable.parent


def user_data_dir() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / APP_DIR_NAME


def choose_home(program: Path, user_dir: Path) -> Path:
    """程式旁邊已有 data/mahjong.db 就沿用（舊玩家的帳號不會不見），否則用使用者資料夾。"""
    if (program / "data" / "mahjong.db").is_file():
        return program
    return user_dir


def configure_environment(program: Path, home: Path) -> None:
    from backend.env_loader import load_env

    load_env(str(program / ".env"))
    load_env(str(home / ".env"))

    configured = os.environ.get("MAHJONG_DB_PATH", "").strip()
    db_path = Path(configured).expanduser() if configured else Path("data") / "mahjong.db"
    if not db_path.is_absolute():
        # 打包後的「專案根目錄」是用完即刪的暫存目錄，相對路徑必須改以 home 為準。
        db_path = home / db_path
    os.environ["MAHJONG_DB_PATH"] = str(db_path)
    os.environ["MAHJONG_ASYNC_MODE"] = "threading"


def redirect_output(log_path: Path) -> None:
    """視窗程式沒有主控台，stdout／stderr 會是 None，改寫到記錄檔。"""
    if sys.stdout is not None and sys.stderr is not None:
        return
    try:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        # 同時開兩個視窗時會共用記錄檔，所以用附加模式，太大才清空。
        too_big = log_path.exists() and log_path.stat().st_size > MAX_LOG_BYTES
        stream = open(log_path, "w" if too_big else "a", encoding="utf-8", buffering=1)
    except OSError:
        stream = open(os.devnull, "w", encoding="utf-8")
    sys.stdout = sys.stdout or stream
    sys.stderr = sys.stderr or stream


def is_mahjong_server(port: int, startup_token: str = "") -> bool:
    # 直接連回本機，不使用系統代理，也不跟隨重新導向。
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        conn.request("GET", "/", headers={"X-Mahjong-Probe": "1"})
        with conn.getresponse() as response:
            if response.status != 200 or response.headers.get_content_type() != "text/html":
                return False
            if startup_token and response.getheader("X-Mahjong-Startup") != startup_token:
                return False
            body = response.read(512 * 1024)
            markers = (b"static/js/socket.io.js", b'id="lobby-lan-share"', b'id="lobby-fill-ai-button"')
            if not all(marker in body for marker in markers):
                return False
            server = response.getheader("Server", "")
            if startup_token:
                return True
            if server:
                return server.startswith(("Werkzeug/", "eventlet/"))
        # eventlet 可能省略 Server，另核對專案的主機資訊。
        conn.close()
        conn.request("GET", "/api/server-info")
        with conn.getresponse() as response:
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                return False
            info = json.loads(response.read(16384))
            return (isinstance(info, dict) and info.get("port") == port
                    and info.get("local_url") == f"http://127.0.0.1:{port}/"
                    and isinstance(info.get("lan_urls"), list))
    except (OSError, ValueError, http.client.HTTPException, RecursionError):
        return False
    finally:
        conn.close()


def mark_startup(app, token: str) -> None:
    from flask import request

    @app.after_request
    def identify(response):
        if (request.path == "/" and request.remote_addr == "127.0.0.1"
                and request.headers.get("X-Mahjong-Probe") == "1"):
            response.headers["X-Mahjong-Startup"] = token
        return response


def run_browser_server() -> None:
    """批次檔入口，保留 run_server 的區網網址與執行模式。"""
    port = int(os.environ["PORT"])
    url = f"http://127.0.0.1:{port}/"
    if is_mahjong_server(port):
        print(f"Mahjong is already running: {url}")
        webbrowser.open(url)
        return

    import run_server

    host = os.environ.get("HOST", "0.0.0.0")
    token = secrets.token_hex(32)
    mark_startup(run_server.app, token)

    def open_when_ready():
        for _ in range(60):
            if is_mahjong_server(port, token):
                webbrowser.open(url)
                return
            time.sleep(1)

    run_server.print_urls(host, port)
    threading.Thread(target=open_when_ready, daemon=True).start()
    run_server.run_mahjong_server(host=host, port=port, debug=False)


def port_is_free(port: int) -> bool:
    # Windows 允許重複綁定同一個埠，所以先試著連線，再試著綁定。
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.5)
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            return False
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if sys.platform != "win32":
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("0.0.0.0", port))
        except OSError:
            return False
    return True


def find_free_port(first: int) -> int:
    for port in range(first, first + PORT_ATTEMPTS):
        if port_is_free(port):
            return port
    raise RuntimeError(f"連接埠 {first}–{first + PORT_ATTEMPTS - 1} 都被其他程式占用了。")


def serve(host: str, port: int, token: str) -> None:
    global _server_error
    try:
        import app as mahjong_app

        mark_startup(mahjong_app.app, token)
        logging.getLogger("werkzeug").setLevel(logging.WARNING)
        mahjong_app.run_mahjong_server(host=host, port=port, debug=False)
    except BaseException:  # 包含 werkzeug 綁定失敗時的 SystemExit
        _server_error = traceback.format_exc()
        print(_server_error, file=sys.stderr, flush=True)


def start_server(host: str, port: int) -> None:
    os.environ["PORT"] = str(port)
    token = secrets.token_hex(32)
    threading.Thread(target=serve, args=(host, port, token), name="MahjongServer", daemon=True).start()
    deadline = time.monotonic() + START_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        if _server_error:
            raise RuntimeError(f"伺服器啟動失敗：\n{_server_error.strip().splitlines()[-1]}")
        if is_mahjong_server(port, token):
            return
        time.sleep(0.15)
    raise RuntimeError("伺服器啟動逾時。")


def show_message(text: str) -> None:
    """顯示系統對話框，直到使用者按下確定。"""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, text, APP_TITLE, 0x40)
    elif sys.platform == "darwin":
        import subprocess

        script = (
            "on run argv\n"
            "display dialog (item 1 of argv) with title (item 2 of argv) "
            'buttons {"確定"} default button 1\n'
            "end run"
        )
        subprocess.run(["osascript", "-e", script, text, APP_TITLE], check=False)
    else:
        print(text, flush=True)


def has_modern_webview() -> bool:
    """Windows 缺少 WebView2 時 pywebview 會退回 IE 核心，遊戲無法在上面執行。"""
    if sys.platform != "win32":
        return True
    from webview.platforms import winforms

    return winforms.renderer == "edgechromium"


def run_self_test(window, result: dict) -> None:
    deadline = time.monotonic() + SELF_TEST_TIMEOUT_SECONDS
    script = (
        "JSON.stringify({title: document.title, webgl: !!document.createElement('canvas')"
        ".getContext('webgl2'), api: typeof io, "
        "connected: !!(window.__selfTest && window.__selfTest.connected)})"
    )
    try:
        window.events.loaded.wait(SELF_TEST_TIMEOUT_SECONDS)
        window.evaluate_js("window.__selfTest = io(); true")
        while time.monotonic() < deadline:
            state = window.evaluate_js(script)
            result["state"] = state
            if state and '"connected":true' in state:
                result["ok"] = True
                break
            time.sleep(0.3)
    except Exception:
        result["state"] = traceback.format_exc()
    finally:
        window.destroy()


def open_window(url: str, storage: Path, owns_server: bool, self_test: bool) -> bool:
    import webview

    if not has_modern_webview():
        raise RuntimeError("找不到 Microsoft Edge WebView2")

    window = webview.create_window(
        APP_TITLE,
        url,
        width=1360,
        height=860,
        min_size=(720, 480),
        background_color="#10231c",
        confirm_close=owns_server and not self_test,
        localization={
            "global.quitConfirmation": "關閉後遊戲主機也會停止，同桌的其他玩家會一起斷線。確定要離開嗎？",
            "global.quit": "離開",
            "global.ok": "確定",
            "global.cancel": "取消",
        },
    )
    result = {"ok": not self_test}
    webview.start(
        run_self_test if self_test else None,
        (window, result) if self_test else None,
        private_mode=False,  # 保留登入狀態與介面設定
        storage_path=str(storage),
    )
    if self_test:
        print(f"SELF-TEST ok={result['ok']} {result.get('state')}", flush=True)
    return result["ok"]


def main() -> int:
    self_test = "--self-test" in sys.argv[1:]
    program = program_dir()
    if self_test:
        # 自我測試不可碰到玩家真正的資料庫。
        user_dir = home = Path(tempfile.mkdtemp(prefix="mahjong-self-test-"))
        os.environ["MAHJONG_DB_PATH"] = str(home / "mahjong.db")
        os.environ["AI_PROVIDER"] = "heuristic"
    else:
        user_dir = user_data_dir()
        home = choose_home(program, user_dir)

    log_path = Path(os.environ.get("MAHJONG_LOG_PATH") or user_dir / "mahjong.log")
    redirect_output(log_path)

    try:
        configure_environment(program, home)
        port = int(os.environ.get("PORT") or DEFAULT_PORT)
        owns_server = self_test or not is_mahjong_server(port)
        if owns_server:
            port = find_free_port(port)
            host = "127.0.0.1" if self_test else os.environ.get("HOST", "0.0.0.0")
            start_server(host, port)
        url = f"http://127.0.0.1:{port}/"
        print(f"data={os.environ['MAHJONG_DB_PATH']} url={url} owns_server={owns_server}", flush=True)
    except Exception as exc:
        traceback.print_exc()
        if not self_test:
            show_message(f"台灣麻將無法啟動。\n\n{exc}\n\n記錄檔：{log_path}")
        return 1

    try:
        return 0 if open_window(url, user_dir / "webview", owns_server, self_test) else 1
    except Exception as exc:
        traceback.print_exc()
        if self_test:
            return 1
        webbrowser.open(url)
        if owns_server:
            show_message(
                f"無法開啟遊戲視窗（{exc}），已改用瀏覽器開啟：\n{url}\n\n"
                "遊玩期間請不要關閉這個訊息，按下「確定」會停止遊戲主機。"
            )
        return 0


if __name__ == "__main__":
    exit_code = main()
    if sys.stdout is not None:
        sys.stdout.flush()
    # 伺服器的背景執行緒不會自己結束，直接離開；資料庫每筆寫入都已各自提交。
    os._exit(exit_code)
