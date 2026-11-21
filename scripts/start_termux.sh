#!/usr/bin/env bash
set -e

echo "=== 台灣 16 張麻將：Android Termux 伺服器啟動腳本 ==="

if command -v pkg >/dev/null 2>&1; then
    if ! command -v python >/dev/null 2>&1; then
        echo "正在安裝 Python..."
        pkg update -y && pkg install -y python
    fi
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

if [ ! -d ".venv-termux" ]; then
    echo "建立 Python 虛擬環境..."
    python -m venv .venv-termux
fi

source .venv-termux/bin/activate

echo "確認相依套件 (Flask, Flask-SocketIO, simple-websocket)..."
python -m pip install --upgrade pip >/dev/null
python -m pip install Flask==3.1.2 Flask-SocketIO==5.5.1 simple-websocket==1.1.0 >/dev/null

export MAHJONG_ASYNC_MODE="threading"
export AI_PROVIDER="${AI_PROVIDER:-heuristic}"
export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-5001}"

if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock || true
fi

echo "正在啟動麻將伺服器 (Port: $PORT)..."
python run_server.py
