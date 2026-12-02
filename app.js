const state = { ports: [], configs: [], filter: '', localOnly: false, view: 'common', scanState: 'idle', hasScanned: false, selectedPorts: new Set() };
const $ = (selector) => document.querySelector(selector);
const body = $('#ports-body');
const toast = $('#toast');

const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;

function isCommonService(port) {
  return Boolean(port.common);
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

function renderSelection(visible) {
  const selectedCount = state.selectedPorts.size;
  $('#batch-bar').hidden = selectedCount === 0;
  $('#selected-count').textContent = selectedCount;
  $('#batch-common').textContent = state.view === 'common' ? '移除到所有服务' : '添加到常用服务';
  const selectAll = $('#select-all');
  selectAll.disabled = visible.length === 0;
  selectAll.checked = visible.length > 0 && visible.every((port) => state.selectedPorts.has(port.port));
  selectAll.indeterminate = selectedCount > 0 && !selectAll.checked;
}

function updateSelection() {
  for (const input of body.querySelectorAll('[data-select]')) {
    input.checked = state.selectedPorts.has(Number(input.dataset.select));
    input.closest('tr').classList.toggle('is-selected', input.checked);
  }
  renderSelection(visiblePorts());
}

function render() {
  const visible = visiblePorts();
  if (state.selectedPorts.size) {
    const visiblePortNumbers = new Set(visible.map((port) => port.port));
    for (const selected of state.selectedPorts) {
      if (!visiblePortNumbers.has(selected)) state.selectedPorts.delete(selected);
    }
  }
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
  const viewTitle = commonView ? '常用服务' : '所有服务';
  $('#current-view').textContent = viewTitle;
  $('#list-title').textContent = viewTitle;
  const filtered = Boolean(state.filter.trim() || state.localOnly);
  const total = commonView ? state.ports.filter(isCommonService).length : state.ports.length;
  $('#result-summary').textContent = state.hasScanned
    ? `显示 ${visible.length} / ${total} 个服务`
    : state.scanState === 'error' ? '请刷新扫描重试' : '读取本机服务中…';
  renderSelection(visible);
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
      <td class="action-column"><div class="actions">
        <button type="button" class="icon-action" data-action="start" aria-label="启动" title="启动" ${scripts.start ? '' : 'disabled'}>${icon('play')}</button>
        <button type="button" class="icon-action" data-action="stop" aria-label="停止" title="停止" ${scripts.stop ? '' : 'disabled'}>${icon('stop')}</button>
        <button type="button" class="icon-action" data-action="restart" aria-label="重启" title="重启" ${scripts.restart ? '' : 'disabled'}>${icon('refresh')}</button>
        <button type="button" class="icon-action" data-config aria-label="${port.configured ? '编辑配置' : '配置服务'}" title="${port.configured ? '编辑配置' : '配置服务'}">${icon('settings')}</button></div>`;
    row.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => runAction(port, button.dataset.action, button)));
    row.querySelector('[data-config]').addEventListener('click', () => openConfig(port));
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

let serviceLoad = Promise.resolve();
let pendingRefresh;

function loadServices(rescan) {
  const load = serviceLoad.catch(() => {}).then(async () => {
    const { ports, configs } = await request(rescan ? '/api/ports' : '/api/ports?rescan=false');
    if (!Array.isArray(ports) || !Array.isArray(configs)) {
      throw new Error('服务数据格式不匹配，请重启端口管理器后刷新。');
    }
    state.ports = ports;
    state.configs = configs;
  });
  serviceLoad = load;
  return load;
}

async function reloadConfigs() {
  try {
    await loadServices(false);
    render();
  } catch (error) {
    notify(`配置已更新，列表刷新失败：${error.message}`, true);
  }
}

function refresh() {
  pendingRefresh ??= scanAndRender().finally(() => { pendingRefresh = undefined; });
  return pendingRefresh;
}

async function scanAndRender() {
  const button = $('#refresh');
  const status = $('#scan-status');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  $('#refresh-label').textContent = '扫描中…';
  status.dataset.state = state.scanState = 'loading';
  $('#last-scan').textContent = '正在扫描本机端口…';
  if (!state.hasScanned) render();
  try {
    await loadServices(true);
    state.hasScanned = true;
    status.dataset.state = state.scanState = 'ready';
    $('#last-scan').textContent = `更新于 ${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date())}`;
    render();
    return true;
  } catch (error) {
    status.dataset.state = state.scanState = 'error';
    $('#last-scan').textContent = state.hasScanned ? '扫描失败，当前显示上次结果' : '扫描失败';
    render();
    notify(error.message, true);
    return false;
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
    if (await refresh()) {
      const current = state.ports.find((item) => item.port === port);
      if (Boolean(current?.running) === expectedRunning) return true;
    }
    if (Date.now() < deadline) await pause(600);
  } while (Date.now() < deadline);
  return false;
}

function openConfig(port) {
  const existing = state.configs.find((item) => Number(item.port) === port.port) || {};
  $('#dialog-title').textContent = `${port.port} · 配置服务`;
  $('#form-port').value = port.port;
  $('#form-port').readOnly = true;
  $('#form-name').value = existing.name || port.processName || '';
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
    await reloadConfigs();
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
    await reloadConfigs();
  } catch (error) { showFormError(error.message); }
}

async function updateCommon(ports, common) {
  const button = $('#batch-common');
  button.disabled = true;
  try {
    await request('/api/configs/common', { method: 'PATCH', body: JSON.stringify({ ports, common }) });
    state.selectedPorts.clear();
    updateSelection();
    notify(common ? '已添加到常用服务。' : '已移除到所有服务。');
    await reloadConfigs();
  } catch (error) {
    const message = error.message === '未找到请求资源。'
      ? '批量服务接口尚未加载，请重启端口管理器后重试。'
      : error.message;
    notify(message, true);
  } finally {
    button.disabled = false;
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
body.addEventListener('change', (event) => {
  if (!event.target.matches('[data-select]')) return;
  const port = Number(event.target.dataset.select);
  if (event.target.checked) state.selectedPorts.add(port);
  else state.selectedPorts.delete(port);
  updateSelection();
});
$('#select-all').addEventListener('change', (event) => {
  state.selectedPorts = new Set(event.target.checked ? visiblePorts().map((port) => port.port) : []);
  updateSelection();
});
$('#clear-selection').addEventListener('click', () => { state.selectedPorts.clear(); updateSelection(); });
$('#batch-common').addEventListener('click', () => updateCommon([...state.selectedPorts], state.view === 'all'));
$('#search').addEventListener('input', (event) => { state.filter = event.target.value; render(); });
$('#localhost-only').addEventListener('change', (event) => { state.localOnly = event.target.checked; render(); });
$('#service-form').addEventListener('submit', saveConfig);
$('#delete-config').addEventListener('click', deleteConfig);
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $('#service-dialog').close()));
document.querySelectorAll('[data-result-close]').forEach((button) => button.addEventListener('click', () => $('#result-dialog').close()));
refresh();
