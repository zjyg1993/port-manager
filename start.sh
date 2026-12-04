#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-4318}"
RUNTIME_DIR="$ROOT_DIR/.runtime"
PID_FILE="$RUNTIME_DIR/port-manager.pid"
LOG_FILE="$RUNTIME_DIR/port-manager.log"
NODE_VERSION="24.23.0"

node_is_usable() {
  local version
  [[ -n "$1" ]] && version="$("$1" --version 2>/dev/null)" &&
    [[ "$version" =~ ^v([0-9]+)\. ]] && (( BASH_REMATCH[1] >= 18 ))
}

download_node() (
  local archive_name="$1" expected_sha="$2" node_bin="$3"
  local source archive actual_sha cleanup temp_dir
  local -a sha_command
  if command -v shasum >/dev/null 2>&1; then
    sha_command=(shasum -a 256)
  elif command -v sha256sum >/dev/null 2>&1; then
    sha_command=(sha256sum)
  else
    echo "自动下载 Node.js 需要 shasum 或 sha256sum。" >&2
    exit 1
  fi

  mkdir -p "$(dirname "$node_bin")" || exit 1
  temp_dir="$(mktemp -d "$(dirname "$node_bin")/.download.XXXXXXXX")" || exit 1
  printf -v cleanup 'rm -rf -- %q' "$temp_dir"
  trap "$cleanup" EXIT
  archive="$temp_dir/$archive_name"

  for source in https://mirrors.tuna.tsinghua.edu.cn/nodejs-release https://nodejs.org/dist; do
    echo "正在下载 Node.js v${NODE_VERSION}（${source}）…" >&2
    if ! curl --disable --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
        --connect-timeout 8 --max-time 180 --output "$archive" "$source/v$NODE_VERSION/$archive_name"; then
      continue
    fi
    actual_sha="$("${sha_command[@]}" < "$archive")" || exit 1
    if [[ "${actual_sha%% *}" != "$expected_sha" ]]; then
      echo "Node.js 下载包的 SHA-256 校验失败（${source}）。" >&2
      continue
    fi

    tar -xOzf "$archive" "${archive_name%.tar.gz}/bin/node" > "$temp_dir/node" || exit 1
    chmod 755 "$temp_dir/node" || exit 1
    if ! node_is_usable "$temp_dir/node"; then
      echo "下载的 Node.js 无法在当前系统运行，可用兼容的 Node.js 18+ 执行 npm start。" >&2
      exit 1
    fi
    mv -f "$temp_dir/node" "$node_bin" || exit 1
    exit 0
  done

  echo "无法下载通过校验的 Node.js，请检查网络后重试。" >&2
  exit 1
)

resolve_node() {
  local node_bin platform archive_name expected_sha host app_resources
  host="$(uname -s):$(uname -m)"
  if [[ "$host" == Darwin:* ]]; then
    for app_resources in "/Applications/ChatGPT.app/Contents/Resources" "${HOME:-}/Applications/ChatGPT.app/Contents/Resources"; do
      for node_bin in "$app_resources/cua_node/bin/node" "$app_resources/node"; do
        if [[ -x "$node_bin" ]] && node_is_usable "$node_bin"; then
          printf '%s\n' "$node_bin"
          return
        fi
      done
    done
  fi

  # SHA-256 values from https://nodejs.org/en/blog/release/v24.23.0#shasums
  case "$host" in
    Darwin:arm64) platform=darwin-arm64; expected_sha=fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6 ;;
    Darwin:x86_64) platform=darwin-x64; expected_sha=fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666 ;;
    Linux:aarch64|Linux:arm64) platform=linux-arm64; expected_sha=bf65da170e4379961830989f2ae8e56cc537797ff836568da955ea66a267a7fd ;;
    Linux:x86_64) platform=linux-x64; expected_sha=87245483164e626bcc267117435d5642609c53df37a26cc51d9545cc9956b49a ;;
    *) echo "当前平台不支持自动下载，可用 Node.js 18+ 执行 npm start。" >&2; return 1 ;;
  esac

  archive_name="node-v$NODE_VERSION-$platform.tar.gz"
  node_bin="$RUNTIME_DIR/node/${archive_name%.tar.gz}/node"
  if ! node_is_usable "$node_bin"; then
    download_node "$archive_name" "$expected_sha" "$node_bin" || return 1
  fi
  printf '%s\n' "$node_bin"
}

LISTEN_PID="$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -n 1 || true)"
if [[ "$LISTEN_PID" =~ ^[1-9][0-9]*$ ]]; then
  LISTEN_CWD="$(lsof -Pan -p "$LISTEN_PID" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1)"
  if [[ "$LISTEN_CWD" == "$ROOT_DIR" ]]; then
    mkdir -p "$RUNTIME_DIR"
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

NODE_BIN="$(resolve_node)" || exit 1
mkdir -p "$RUNTIME_DIR"
printf 'Node.js: %s\n' "$NODE_BIN" > "$LOG_FILE"
cd "$ROOT_DIR"
PORT="$PORT" nohup "$NODE_BIN" server.js >> "$LOG_FILE" 2>&1 < /dev/null &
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
