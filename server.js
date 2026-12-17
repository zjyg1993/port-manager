const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const HOST = process.env.LOCALPORT_HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4318);
const ROOT = __dirname;
const LEGACY_DATA_FILE = path.join(ROOT, 'services.json');
const DEFAULT_DATA_DIR = process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support', 'LocalPort')
  : process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'LocalPort')
    : path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'share'), 'localport');
const DATA_DIR = path.resolve(process.env.LOCALPORT_DATA_DIR || DEFAULT_DATA_DIR);
const DATA_FILE = path.join(DATA_DIR, 'services.json');
const STATIC = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'application/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);

function initializeDataStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(DATA_DIR, 0o700);
  if (fs.existsSync(LEGACY_DATA_FILE)) {
    const legacyConfigs = readConfigFile(LEGACY_DATA_FILE);
    const mergedConfigs = mergeConfigs(loadConfigs(), legacyConfigs);
    saveConfigs(mergedConfigs);
    fs.unlinkSync(LEGACY_DATA_FILE);
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('请求内容不是有效 JSON。')); }
    });
    req.on('error', reject);
  });
}

function respond(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
}

function readConfigFile(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function loadConfigs() {
  return readConfigFile(DATA_FILE);
}

function saveConfigs(configs) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(configs, null, 2) + '\n', { mode: 0o600 });
  if (process.platform !== 'win32') fs.chmodSync(DATA_FILE, 0o600);
}

function mergeConfigs(currentConfigs, legacyConfigs) {
  const byPort = new Map(currentConfigs.map((config) => [Number(config.port), config]));
  for (const legacy of legacyConfigs) {
    const port = Number(legacy.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    const current = byPort.get(port);
    if (!current) {
      byPort.set(port, { ...legacy, port });
      continue;
    }
    const legacyScripts = Object.fromEntries(Object.entries(legacy.scripts || {})
      .filter(([, value]) => typeof value === 'string' && value.trim()));
    byPort.set(port, {
      ...current,
      port,
      name: typeof legacy.name === 'string' && legacy.name.trim() ? legacy.name.trim() : current.name,
      note: typeof legacy.note === 'string' && legacy.note.trim() ? legacy.note.trim() : current.note,
      common: Object.prototype.hasOwnProperty.call(legacy, 'common') ? Boolean(legacy.common) : Boolean(current.common),
      scripts: { ...(current.scripts || {}), ...legacyScripts },
    });
  }
  return [...byPort.values()].sort((a, b) => Number(a.port) - Number(b.port));
}

function commandOutput(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && error.code !== 1) return reject(new Error(stderr || error.message));
      resolve(stdout);
    });
  });
}

function parseLsof(output) {
  const services = new Map();
  let processId = '';
  let processName = '';
  let transport = '';
  let address = '';

  const commit = () => {
    if (transport !== 'TCP' || !address) return;
    const match = address.match(/^(.*):(\d+)$/);
    if (!match) return;
    const host = match[1];
    const port = Number(match[2]);
    const scope = ['127.0.0.1', '[::1]', 'localhost'].includes(host) ? 'localhost' : 'all-interface';
    const key = `${port}:${processId}`;
    const entry = services.get(key) || {
      id: key,
      port,
      pid: Number(processId),
      processName,
      addresses: [],
      scope,
    };
    if (!entry.addresses.includes(host)) entry.addresses.push(host);
    if (scope === 'all-interface') entry.scope = 'all-interface';
    services.set(key, entry);
  };

  for (const line of output.split('\n')) {
    if (!line) continue;
    const field = line[0];
    const value = line.slice(1);
    if (field === 'p') { commit(); processId = value; processName = ''; transport = ''; address = ''; }
    else if (field === 'c') processName = value;
    else if (field === 'f') { commit(); transport = ''; address = ''; }
    else if (field === 'P') transport = value;
    else if (field === 'n') address = value;
  }
  commit();
  return [...services.values()].sort((a, b) => a.port - b.port || a.pid - b.pid);
}

function parseWindowsNetstat(output) {
  const services = new Map();
  for (const line of output.split('\n')) {
    const match = line.trim().match(/^TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)$/i);
    if (!match) continue;
    const address = match[1];
    const separator = address.lastIndexOf(':');
    if (separator < 1) continue;
    const host = address.slice(0, separator);
    const port = Number(address.slice(separator + 1));
    const pid = Number(match[2]);
    if (!Number.isInteger(port) || !Number.isInteger(pid)) continue;
    const scope = ['127.0.0.1', '[::1]', 'localhost'].includes(host) ? 'localhost' : 'all-interface';
    const key = `${port}:${pid}`;
    const entry = services.get(key) || {
      id: key,
      port,
      pid,
      processName: `PID ${pid}`,
      addresses: [],
      scope,
    };
    if (!entry.addresses.includes(host)) entry.addresses.push(host);
    if (scope === 'all-interface') entry.scope = 'all-interface';
    services.set(key, entry);
  }
  return [...services.values()].sort((a, b) => a.port - b.port || a.pid - b.pid);
}

async function scanListeningPorts() {
  const output = process.platform === 'win32'
    ? await commandOutput('netstat', ['-ano', '-p', 'TCP'])
    : await commandOutput('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-FpcPtn']);
  return process.platform === 'win32' ? parseWindowsNetstat(output) : parseLsof(output);
}

let lastListeningPorts;
let pendingScan;

async function getListeningPorts(rescan) {
  if (!rescan && lastListeningPorts) return lastListeningPorts;
  pendingScan ??= scanListeningPorts()
    .then((ports) => { lastListeningPorts = ports; return ports; })
    .finally(() => { pendingScan = undefined; });
  return pendingScan;
}

function mergeConfiguredServices(listeningPorts, configs) {
  const configMap = new Map(configs.map((item) => [Number(item.port), item]));
  const liveServices = listeningPorts.map((item) => {
    const config = configMap.get(item.port);
    return {
      ...item,
      serviceName: config?.name?.trim() || item.processName || '未知服务',
      note: config?.note || '',
      configured: Boolean(config),
      common: Boolean(config?.common),
      scripts: config?.scripts || {},
      running: true,
    };
  });
  const livePorts = new Set(liveServices.map((item) => item.port));
  const stoppedConfigs = configs
    .filter((item) => !livePorts.has(Number(item.port)))
    .map((item) => ({
      id: `${item.port}:saved`,
      port: Number(item.port),
      pid: null,
      processName: '—',
      addresses: [],
      scope: 'configured',
      serviceName: item.name?.trim() || `端口 ${item.port}`,
      note: item.note || '',
      configured: true,
      common: Boolean(item.common),
      scripts: item.scripts || {},
      running: false,
    }));
  return [...liveServices, ...stoppedConfigs].sort((a, b) => a.port - b.port || Number(b.running) - Number(a.running));
}

function validateConfig(payload) {
  const port = validatePort(payload.port);
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  return {
    port,
    name: text(payload.name),
    note: text(payload.note),
    common: Boolean(payload.common),
    scripts: {
      start: text(payload.scripts?.start),
      stop: text(payload.scripts?.stop),
      restart: text(payload.scripts?.restart),
    },
  };
}

function validatePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1–65535 之间的整数。');
  return port;
}

function setCommonPorts(ports, common) {
  const configs = loadConfigs();
  const byPort = new Map();
  for (const config of configs) {
    const port = Number(config.port);
    if (!byPort.has(port)) byPort.set(port, config);
  }
  const changed = ports.map((port) => {
    const current = byPort.get(port) || { port, name: '', note: '', scripts: {} };
    const { hidden, ...saved } = current;
    return { ...saved, port, common: Boolean(common), scripts: current.scripts || {} };
  });
  const touched = new Set(ports);
  const next = [...configs.filter((config) => !touched.has(Number(config.port))), ...changed];
  saveConfigs(next.sort((a, b) => a.port - b.port));
  return changed;
}

function runScript(script, context) {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const child = spawn(isWindows ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh', isWindows ? ['/d', '/s', '/c', script] : ['-lc', script], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(context.port), SERVICE_PID: String(context.pid || '') },
      detached: false,
    });
    let output = '';
    const append = (chunk) => { output += chunk.toString(); if (output.length > 20000) output = output.slice(-20000); };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (error) => resolve({ ok: false, output: error.message }));
    child.on('close', (code, signal) => resolve({
      ok: code === 0,
      output: output || (code === 0 ? '脚本已执行完成。' : `脚本退出：${signal || `状态码 ${code}`}`),
    }));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === 'GET' && STATIC.has(url.pathname)) {
      const [file, type] = STATIC.get(url.pathname);
      return respond(res, 200, fs.readFileSync(path.join(ROOT, file)), type);
    }
    if (req.method === 'GET' && url.pathname === '/api/ports') {
      const listeningPorts = await getListeningPorts(url.searchParams.get('rescan') !== 'false');
      const configs = loadConfigs();
      return respond(res, 200, { ports: mergeConfiguredServices(listeningPorts, configs), configs });
    }
    if (req.method === 'GET' && url.pathname === '/api/configs') return respond(res, 200, { configs: loadConfigs() });
    if ((req.method === 'POST' || req.method === 'PUT') && url.pathname === '/api/configs') {
      const adding = req.method === 'POST';
      const config = validateConfig(await readJson(req));
      const storedConfigs = loadConfigs();
      const existing = adding && storedConfigs.find((item) => Number(item.port) === config.port);
      if (existing) {
        const error = existing.common
          ? `端口 ${config.port} 已在常用服务中。`
          : `端口 ${config.port} 已有配置，可在「所有服务」中勾选并添加到常用服务。`;
        return respond(res, 409, { error });
      }
      if (adding) config.common = true;
      const configs = storedConfigs.filter((item) => Number(item.port) !== config.port);
      configs.push(config);
      configs.sort((a, b) => a.port - b.port);
      saveConfigs(configs);
      return respond(res, adding ? 201 : 200, { config });
    }
    if (req.method === 'PATCH' && url.pathname === '/api/configs/common') {
      const { ports, common } = await readJson(req);
      if (!Array.isArray(ports) || !ports.length) throw new Error('请至少选择一个端口。');
      const uniquePorts = [...new Set(ports.map(validatePort))];
      return respond(res, 200, { configs: setCommonPorts(uniquePorts, common) });
    }
    if (req.method === 'PATCH' && url.pathname.match(/^\/api\/configs\/\d+\/common$/)) {
      const port = validatePort(url.pathname.split('/')[3]);
      const { common } = await readJson(req);
      const [config] = setCommonPorts([port], common);
      return respond(res, 200, { config });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/configs/')) {
      const port = Number(url.pathname.split('/').pop());
      const configs = loadConfigs().filter((item) => Number(item.port) !== port);
      saveConfigs(configs);
      return respond(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/actions') {
      const { port, action, pid } = await readJson(req);
      if (!['start', 'stop', 'restart'].includes(action)) throw new Error('不支持的操作。');
      const config = loadConfigs().find((item) => Number(item.port) === Number(port));
      const script = config?.scripts?.[action];
      if (!script) throw new Error(`请先为 ${port} 端口填写“${{ start: '开启', stop: '关闭', restart: '重启' }[action]}”脚本。`);
      return respond(res, 200, await runScript(script, { port: Number(port), pid: Number(pid) }));
    }
    return respond(res, 404, { error: '未找到请求资源。' });
  } catch (error) {
    return respond(res, 400, { error: error.message || '请求失败。' });
  }
});

initializeDataStore();
server.listen(PORT, HOST, () => {
  console.log(`Port Manager is running at http://${HOST}:${PORT}`);
  console.log(`Service configuration: ${DATA_FILE}`);
});
