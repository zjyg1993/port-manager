# LocalPort

一个可复制到其他机器运行的本地端口管理工具。它扫描正在监听的 TCP 端口，显示对应进程和地址，并支持为端口保存自定义开启、关闭、重启脚本。

## 启动

在 macOS 或 Linux 上，在项目目录运行 `./start.sh` 即可后台启动。脚本优先使用 macOS 上 ChatGPT 客户端内置的 Node.js 18 或以上版本，其次使用项目 `.runtime/node/` 中已下载的版本。首次下载优先走清华大学开源软件镜像站，失败后回退到 Node.js 官方源。

自动下载适用于 macOS 和使用 glibc 的 Linux（x64、ARM64）。脚本下载 Node.js 24.23.0 LTS，核对官方 SHA-256 后将可执行文件缓存到 `.runtime/node/`。下次启动可直接复用缓存。

已有兼容 Node.js 的机器也可使用当前环境的 Node.js 在前台启动：

```bash
cd /path/to/localhost-port-manager
npm start
```

浏览器打开 `http://127.0.0.1:4318`。

## 使用方式

1. 点击“刷新扫描”，查看本机可访问的 TCP 监听端口；打开“仅回环绑定”时，才只显示绑定 `127.0.0.1` / `::1` 的服务。
2. 点击每行末尾的齿轮，填写服务名和脚本。
3. 保存后，可在对应行点击“开启 / 关闭 / 重启”。每次执行都会要求确认，并展示终端输出。
4. 在“所有服务”中勾选服务后，可批量添加到“常用服务”；在“常用服务”中可批量移除。

macOS/Linux 的脚本在该工具目录下通过 `/bin/sh` 执行；Windows 通过 `cmd.exe` 执行。可用环境变量：

- `$PORT`：当前端口
- `$SERVICE_PID`：扫描到的进程 PID（常用于停止脚本，如 `kill $SERVICE_PID`）

## 数据与分发

应用本体不保存任何机器或用户的服务信息。服务名称、常用列表、备注和管理脚本会按运行者保存到系统应用数据目录：

- macOS：`~/Library/Application Support/LocalPort/services.json`
- Linux：`~/.local/share/localport/services.json`（可遵循 `XDG_STATE_HOME`）
- Windows：`%APPDATA%\\LocalPort\\services.json`

首次启动新版时，会自动将旧版应用目录中的 `services.json` 迁移到上述位置。将应用目录复制到其他机器时，不会带上当前电脑的项目路径或脚本。

可用 `LOCALPORT_DATA_DIR` 指定自定义配置目录，适合备份或受管部署；该目录中的脚本由运行该机器的用户负责填写和执行。默认只绑定 `127.0.0.1`。如确实需要通过局域网访问，可显式设置 `LOCALPORT_HOST=0.0.0.0`，但这会允许能访问该端口的用户触发管理脚本，必须配合网络访问控制使用。

## 注意

- macOS/Linux 使用 `lsof` 扫描；Windows 使用 `netstat` 扫描。Windows 的进程名称会显示为 PID，可在服务配置中填写更易读的服务名称。
- “全网卡”表示服务监听 `*`、`0.0.0.0` 或其他非 loopback 地址；默认筛选只显示严格绑定 localhost 的服务。
- 自定义脚本拥有当前登录用户的权限，请只保存你信任的命令。
