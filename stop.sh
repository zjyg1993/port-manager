#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-4318}"
PID_FILE="$ROOT_DIR/.runtime/port-manager.pid"
PID=""

if [[ -f "$PID_FILE" ]]; then
  CANDIDATE="$(cat "$PID_FILE")"
  if [[ "$CANDIDATE" =~ ^[1-9][0-9]*$ ]] && kill -0 "$CANDIDATE" 2>/dev/null; then
    CANDIDATE_CWD="$(lsof -Pan -p "$CANDIDATE" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1)"
    [[ "$CANDIDATE_CWD" == "$ROOT_DIR" ]] && PID="$CANDIDATE"
  fi
fi

if [[ -z "$PID" ]]; then
  while IFS= read -r CANDIDATE; do
    [[ "$CANDIDATE" =~ ^[1-9][0-9]*$ ]] || continue
    CANDIDATE_CWD="$(lsof -Pan -p "$CANDIDATE" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1)"
    if [[ "$CANDIDATE_CWD" == "$ROOT_DIR" ]]; then
      PID="$CANDIDATE"
      break
    fi
  done < <(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)
fi

if [[ -z "$PID" ]]; then
  rm -f "$PID_FILE"
  echo "端口检测工具未在 localhost:${PORT} 运行。"
  exit 0
fi

echo "正在停止端口检测工具，PID: ${PID}"
kill -TERM "$PID" 2>/dev/null || true
for _ in {1..20}; do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "端口检测工具已停止。"
    exit 0
  fi
  sleep 0.25
done

kill -KILL "$PID" 2>/dev/null || true
rm -f "$PID_FILE"
echo "端口检测工具已强制停止。"
