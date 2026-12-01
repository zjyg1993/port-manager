const state = { ports: [], configs: [], filter: '', localOnly: false, view: 'common', scanState: 'idle', hasScanned: false, selectedPorts: new Set() };
const $ = (selector) => document.querySelector(selector);
const body = $('#ports-body');
const toast = $('#toast');

const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;

function isCommonService(port) {
  return Boolean(port.common);
}

function mergeConfiguredServices(livePorts, configs) {
  const configMap = new Map(configs.map((config) => [Number(config.port), config]));
  const livePortNumbers = new Set();
  const services = livePorts.map((port) => {
    const config = configMap.get(Number(port.port));
    livePortNumbers.add(Number(port.port));
    if (!config) return port;
    return {
      ...port,
      serviceName: config.name?.trim() || port.serviceName || port.processName || `端口 ${port.port}`,
      note: config.note || port.note || '',
      configured: true,
      common: Boolean(config.common),
      scripts: config.scripts || port.scripts || {},
    };
  });
  const stoppedServices = configs
    .filter((config) => !livePortNumbers.has(Number(config.port)))
    .map((config) => ({
      id: `${config.port}:configured`,
      port: Number(config.port),
      pid: null,
      processName: '—',
      addresses: [],
      scope: 'configured',
      serviceName: config.name?.trim() || `端口 ${config.port}`,
      note: config.note || '',
      configured: true,
      common: Boolean(config.common),
      scripts: config.scripts || {},
      running: false,
    }));
  return [...services, ...stoppedServices].sort((a, b) => a.port - b.port || Number(b.running) - Number(a.running));
}

async function request(url, options) {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '操作失败。');
  return data;
}

function notify(message, error = false) {
  toast.textContent = message;
  toast.className = `toast show${error ? ' error' : ''}`;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { toast.className = 'toast'; }, 3200);
}

function visiblePorts() {
  const query = state.filter.toLowerCase().trim();
  return state.ports.filter((port) => {
    if (state.view === 'common' && !isCommonService(port)) return false;
    if (state.localOnly && port.scope === 'all-interface') return false;
    return !query || [port.port, port.serviceName, port.note, port.processName, port.pid, port.addresses.join(' ')].join(' ').toLowerCase().includes(query);
  });
}

function render() {
  const visible = visiblePorts();
  const common = state.ports.filter(isCommonService);
  const selectionVisible = visible;
  state.selectedPorts = new Set([...state.selectedPorts].filter((port) => selectionVisible.some((item) => Number(item.port) === Number(port))));
  const selectedCount = state.selectedPorts.size;
  if (state.hasScanned) {
    $('#total-count').textContent = state.ports.length;
    $('#local-count').textContent = state.ports.filter((item) => item.running && item.scope === 'localhost').length;
    $('#configured-count').textContent = state.ports.filter((item) => item.configured).length;
  }
  const commonView = state.view === 'common';
  $('#show-common').classList.toggle('active', commonView);
  $('#show-common').setAttribute('aria-pressed', String(commonView));
  $('#show-all').classList.toggle('active', !commonView);
  $('#show-all').setAttribute('aria-pressed', String(!commonView));
  $('#list-title').textContent = commonView ? '常用服务' : '所有服务';
  const filtered = Boolean(state.filter.trim() || state.localOnly);
  const total = commonView ? common.length : state.ports.length;
  $('#result-summary').textContent = state.hasScanned
    ? `显示 ${visible.length} / ${total} 个服务`
    : state.scanState === 'error' ? '请刷新扫描重试' : '读取本机服务中…';
  $('#batch-bar').hidden = selectedCount === 0;
  $('#selected-count').textContent = selectedCount;
  $('#batch-common').textContent = commonView ? '移除到所有服务' : '添加到常用服务';
  const selectAll = $('#select-all');
  selectAll.disabled = selectionVisible.length === 0;
  selectAll.checked = selectionVisible.length > 0 && selectionVisible.every((port) => state.selectedPorts.has(port.port));
  selectAll.indeterminate = selectionVisible.some((port) => state.selectedPorts.has(port.port)) && !selectAll.checked;
  const focusedCheckbox = body.contains(document.activeElement) ? document.activeElement.dataset.select : undefined;
  body.replaceChildren(...visible.map((port) => {
    const row = document.createElement('tr');
    const scripts = port.scripts || {};
    const selected = state.selectedPorts.has(port.port);
    row.classList.toggle('is-selected', selected);
    row.innerHTML = `
      <td class="checkbox-cell"><label class="select-control"><input type="checkbox" data-select="${port.port}" aria-label="选择 ${port.port} 端口" title="选择服务" ${selected ? 'checked' : ''} /></label></td>
      <td><span class="port-number">${port.port}</span></td>
      <td><div class="service-name"><a class="service-link" href="http://localhost:${port.port}" target="_blank" rel="noopener noreferrer" title="打开 localhost:${port.port}"><span>${escapeHtml(port.serviceName)}</span>${icon('arrow')}</a>${port.configured ? '<span class="configured-dot" role="img" aria-label="已配置" title="已配置"></span>' : ''}</div></td>
      <td><div class="process">${escapeHtml(port.processName)}</div><span class="pid">${port.pid ? `PID ${port.pid}` : '等待启动'}</span></td>
      <td><span class="status ${port.running ? 'running' : 'stopped'}"><i></i>${port.running ? '运行中' : '未运行'}</span></td>
      <td><div class="actions">
        <button type="button" class="icon-action" data-action="start" aria-label="启动" title="启动" ${scripts.start ? '' : 'disabled'}>${icon('play')}</button>
        <button type="button" class="icon-action" data-action="stop" aria-label="停止" title="停止" ${scripts.stop ? '' : 'disabled'}>${icon('stop')}</button>
        <button type="button" class="icon-action" data-action="restart" aria-label="重启" title="重启" ${scripts.restart ? '' : 'disabled'}>${icon('refresh')}</button>
        <button type="button" class="icon-action" data-config aria-label="${port.configured ? '编辑配置' : '配置服务'}" title="${port.configured ? '编辑配置' : '配置服务'}">${icon('settings')}</button></div>`;
    row.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => runAction(port, button.dataset.action, button)));
    row.querySelector('[data-config]').addEventListener('click', () => openConfig(port));
    row.querySelector('[data-select]')?.addEventListener('change', (event) => {
      if (event.target.checked) state.selectedPorts.add(port.port);
      else state.selectedPorts.delete(port.port);
      render();
    });
    return row;
  }));
  if (focusedCheckbox) {
    [...body.querySelectorAll('[data-select]')].find((input) => input.dataset.select === focusedCheckbox)?.focus({ preventScroll: true });
  }
  $('#empty').hidden = !state.hasScanned || visible.length !== 0;
  $('#empty-message').textContent = filtered
    ? '当前筛选下没有服务'
    : commonView ? '暂无常用服务' : '暂无服务';
  $('#clear-filters').hidden = !filtered && !commonView;
  $('#clear-filters').textContent = filtered ? '清除筛选' : '查看所有服务';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[char]);
}

async function refresh() {
  const button = $('#refresh');
  const status = $('#scan-status');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  $('#refresh-label').textContent = '扫描中…';
  status.dataset.state = state.scanState = 'loading';
  $('#last-scan').textContent = '正在扫描本机端口…';
  if (!state.hasScanned) render();
  try {
    const [ports, configs] = await Promise.all([request('/api/ports'), request('/api/configs')]);
    state.configs = configs.configs;
    state.ports = mergeConfiguredServices(ports.ports, state.configs);
    state.hasScanned = true;
    status.dataset.state = state.scanState = 'ready';
    $('#last-scan').textContent = `更新于 ${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date())}`;
    render();
  } catch (error) {
    status.dataset.state = state.scanState = 'error';
    $('#last-scan').textContent = state.hasScanned ? '扫描失败，当前显示上次结果' : '扫描失败';
    render();
    notify(error.message, true);
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    $('#refresh-label').textContent = '刷新扫描';
  }
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function refreshUntilServiceSettles(port, action) {
  const expectedRunning = action !== 'stop';
  const deadline = Date.now() + 12000;
  do {
    await refresh();
    const current = state.ports.find((item) => Number(item.port) === Number(port));
    if (Boolean(current?.running) === expectedRunning) return true;
    if (Date.now() < deadline) await pause(600);
  } while (Date.now() < deadline);
  return false;
}

function openConfig(port = null) {
  const existing = port ? state.configs.find((item) => Number(item.port) === Number(port.port)) || {} : {};
  $('#dialog-title').textContent = port ? `${port.port} · 配置服务` : '配置服务';
  $('#form-port').value = port?.port || '';
  $('#form-port').readOnly = Boolean(port);
  $('#form-name').value = existing.name || port?.processName || '';
  $('#form-note').value = existing.note || '';
  $('#form-start').value = existing.scripts?.start || '';
  $('#form-stop').value = existing.scripts?.stop || '';
  $('#form-restart').value = existing.scripts?.restart || '';
  $('#delete-config').hidden = !existing.port;
  $('#form-error').hidden = true;
  $('#service-dialog').showModal();
}

async function saveConfig(event) {
  event.preventDefault();
  $('#form-error').hidden = true;
  const payload = {
    port: Number($('#form-port').value), name: $('#form-name').value, note: $('#form-note').value,
    common: Boolean(state.configs.find((item) => Number(item.port) === Number($('#form-port').value))?.common),
    scripts: { start: $('#form-start').value, stop: $('#form-stop').value, restart: $('#form-restart').value },
  };
  try {
    await request('/api/configs', { method: 'PUT', body: JSON.stringify(payload) });
    $('#service-dialog').close();
    notify('服务配置已保存。');
    await refresh();
  } catch (error) { showFormError(error.message); }
}

function showFormError(message) {
  const field = $('#form-error');
  field.textContent = message;
  field.hidden = false;
}

async function deleteConfig() {
  const port = $('#form-port').value;
  if (!confirm(`确定移除 ${port} 端口的脚本配置吗？`)) return;
  try {
    await request(`/api/configs/${port}`, { method: 'DELETE' });
    $('#service-dialog').close();
    notify('配置已移除。');
    await refresh();
  } catch (error) { showFormError(error.message); }
}

async function updateCommon(ports, common) {
  const uniquePorts = [...new Set(ports.map(Number))];
  try {
    await Promise.all(uniquePorts.map((port) => request(`/api/configs/${port}/common`, { method: 'PATCH', body: JSON.stringify({ common }) })));
    state.selectedPorts.clear();
    notify(common ? '已添加到常用服务。' : '已移除到所有服务。');
    await refresh();
  } catch (error) {
    const message = error.message === '未找到请求资源。'
      ? '批量服务接口尚未加载，请重启端口管理器后重试。'
      : error.message;
    notify(message, true);
    await refresh();
  }
}

async function runAction(port, action, button) {
  const actionName = { start: '启动', stop: '停止', restart: '重启' }[action];
  if (!confirm(`确定要执行“${port.serviceName}”的${actionName}脚本吗？`)) return;
  const buttonIcon = button.innerHTML;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.innerHTML = icon('refresh');
  try {
    const result = await request('/api/actions', { method: 'POST', body: JSON.stringify({ port: port.port, pid: port.pid, action }) });
    const settled = result.ok ? await refreshUntilServiceSettles(port.port, action) : false;
    $('#result-title').textContent = `${actionName}${result.ok ? '完成' : '失败'}`;
    $('#result-note').textContent = `${port.serviceName} · 端口 ${port.port}`;
    $('#result-output').textContent = `${result.output}${result.ok && !settled ? '\n\n服务仍在切换中，列表将在下次刷新时更新。' : ''}`;
    $('#result-dialog').showModal();
  } catch (error) { notify(error.message, true); }
  finally { button.disabled = false; button.removeAttribute('aria-busy'); button.innerHTML = buttonIcon; }
}

$('#refresh').addEventListener('click', refresh);
$('#clear-filters').addEventListener('click', () => {
  if (!state.filter.trim() && !state.localOnly && state.view === 'common') {
    $('#show-all').click();
    $('#show-all').focus();
    return;
  }
  state.filter = '';
  state.localOnly = false;
  state.selectedPorts.clear();
  $('#search').value = '';
  $('#localhost-only').checked = false;
  render();
  $('#search').focus();
});
$('#show-common').addEventListener('click', () => { state.view = 'common'; state.selectedPorts.clear(); render(); });
$('#show-all').addEventListener('click', () => { state.view = 'all'; state.selectedPorts.clear(); render(); });
$('#select-all').addEventListener('change', (event) => {
  const ports = visiblePorts().map((port) => port.port);
  ports.forEach((port) => event.target.checked ? state.selectedPorts.add(port) : state.selectedPorts.delete(port));
  render();
});
$('#clear-selection').addEventListener('click', () => { state.selectedPorts.clear(); render(); });
$('#batch-common').addEventListener('click', () => updateCommon([...state.selectedPorts], state.view === 'all'));
$('#search').addEventListener('input', (event) => { state.filter = event.target.value; render(); });
$('#localhost-only').addEventListener('change', (event) => { state.localOnly = event.target.checked; render(); });
$('#service-form').addEventListener('submit', saveConfig);
$('#delete-config').addEventListener('click', deleteConfig);
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $('#service-dialog').close()));
document.querySelectorAll('[data-result-close]').forEach((button) => button.addEventListener('click', () => $('#result-dialog').close()));
refresh();
