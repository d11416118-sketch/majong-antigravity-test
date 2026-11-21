import os

from app import app, get_lan_ips, run_mahjong_server, socketio


def print_urls(host, port):
    print(f"Local: http://127.0.0.1:{port}/", flush=True)
    print(f"Four clients: http://127.0.0.1:{port}/test-clients", flush=True)
    if host in {"0.0.0.0", "::"}:
        for ip in get_lan_ips():
            print(f"LAN: http://{ip}:{port}/", flush=True)
            print(f"LAN four clients: http://{ip}:{port}/test-clients", flush=True)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5001"))
    host = os.environ.get("HOST", "0.0.0.0")
    print_urls(host, port)
    run_mahjong_server(host=host, port=port, debug=False)
