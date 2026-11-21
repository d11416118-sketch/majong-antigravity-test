import os
import threading
import traceback
from pathlib import Path

_server_thread = None
_server_lock = threading.Lock()
_server_error = None


def _run_server_loop(files_dir: str, extra_ips: str, port: int) -> None:
    global _server_error
    try:
        data_dir = Path(files_dir) / "data"
        data_dir.mkdir(parents=True, exist_ok=True)
        os.environ["MAHJONG_DB_PATH"] = str(data_dir / "mahjong.db")
        os.environ["MAHJONG_ASYNC_MODE"] = "threading"
        os.environ["AI_PROVIDER"] = os.environ.get("AI_PROVIDER", "heuristic")
        os.environ["PORT"] = str(port)
        if extra_ips:
            os.environ["MAHJONG_EXTRA_LAN_IPS"] = extra_ips

        import app as mahjong_app

        mahjong_app.run_mahjong_server(host="0.0.0.0", port=port, debug=False)
    except Exception as exc:  # pragma: no cover
        _server_error = f"{exc}\n{traceback.format_exc()}"


def start_background_server(files_dir: str, extra_ips: str = "", port: int = 5001) -> str:
    global _server_thread
    with _server_lock:
        if _server_thread is not None and _server_thread.is_alive():
            return "ALREADY_RUNNING"

        _server_thread = threading.Thread(
            target=_run_server_loop,
            args=(files_dir, extra_ips, int(port)),
            name="MahjongFlaskServer",
            daemon=True,
        )
        _server_thread.start()
        return "STARTED"


def update_extra_lan_ips(extra_ips: str) -> None:
    os.environ["MAHJONG_EXTRA_LAN_IPS"] = extra_ips or ""


def get_last_error() -> str:
    return _server_error or ""
