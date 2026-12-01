#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-4318}"
PID_FILE="$ROOT_DIR/.runtime/port-manager.pid"
LOG_FILE="$ROOT_DIR/.runtime/port-manager.log"
NODE_BIN="$(command -v node || true)"

if [[ -z "$NODE_BIN" ]]; then
  echo "未找到 Node.js，请先安装 Node.js。" >&2
  exit 1
fi

LISTEN_PID="$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -n 1 || true)"
if [[ "$LISTEN_PID" =~ ^[1-9][0-9]*$ ]]; then
  LISTEN_CWD="$(lsof -Pan -p "$LISTEN_PID" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1)"
  if [[ "$LISTEN_CWD" == "$ROOT_DIR" ]]; then
    mkdir -p "$ROOT_DIR/.runtime"
    echo "$LISTEN_PID" > "$PID_FILE"
    echo "端口检测工具已在运行：http://localhost:${PORT}（PID: ${LISTEN_PID}）。"
    exit 0
  fi
  echo "端口 ${PORT} 已被其他进程占用（PID: ${LISTEN_PID}），已拒绝启动。" >&2
  exit 1
fi

if [[ -f "$PID_FILE" ]]; then
  OLD_PID="$(cat "$PID_FILE")"
  if [[ "$OLD_PID" =~ ^[1-9][0-9]*$ ]] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "端口检测工具已在运行（PID: ${OLD_PID}）。"
    exit 0
  fi
  rm -f "$PID_FILE"
fi

mkdir -p "$ROOT_DIR/.runtime"
: > "$LOG_FILE"
cd "$ROOT_DIR"
PORT="$PORT" nohup "$NODE_BIN" server.js > "$LOG_FILE" 2>&1 < /dev/null &
PID=$!
echo "$PID" > "$PID_FILE"

for _ in {1..20}; do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "启动失败，最近日志如下：" >&2
    tail -n 30 "$LOG_FILE" >&2 || true
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:${PORT}/api/ports" >/dev/null 2>&1; then
    echo "端口检测工具已启动：http://localhost:${PORT}（PID: ${PID}）。"
    exit 0
  fi
  sleep 0.25
done

echo "端口检测工具正在启动：http://localhost:${PORT}（PID: ${PID}）。"
