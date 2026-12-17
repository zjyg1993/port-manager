const state = { ports: [], configs: [], filter: '', localOnly: false, view: 'common', scanState: 'idle', scanError: '', hasScanned: false, selectedPorts: new Set() };
const $ = (selector) => document.querySelector(selector);
const body = $('#ports-body');
const toast = $('#toast');
const batchActionButtons = document.querySelectorAll('[data-batch-action]');
const actionNames = { start: '启动', stop: '停止', restart: '重启' };
let actionPending = false;
const actionDialog = $('#action-dialog');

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

function notify(message, error = false, { pending = false, details = false } = {}) {
  clearTimeout(notify.timer);
  toast.classList.add('show');
  toast.classList.toggle('error', error);
  toast.classList.toggle('pending', pending);
  $('#view-result').hidden = !details;
  $('#dismiss-toast').hidden = !details;
  $('#toast-message').textContent = message;
  if (!pending && !details) {
    notify.timer = setTimeout(() => { toast.classList.remove('show'); }, 3200);
  }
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
  const commonView = state.view === 'common';
  const commonButton = $('#batch-common');
  commonButton.textContent = commonView ? '移出常用服务' : '添加到常用服务';
  commonButton.classList.toggle('primary', commonView);
  commonButton.classList.toggle('danger', commonView);
  for (const button of batchActionButtons) {
    const action = button.dataset.batchAction;
    button.disabled = actionPending || !visible.some((port) => state.selectedPorts.has(port.port) && port.scripts?.[action]);
  }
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
  $('#show-common').setAttribute('aria-pressed', String(commonView));
  $('#show-all').setAttribute('aria-pressed', String(!commonView));
  const filtered = Boolean(state.filter.trim() || state.localOnly);
  $('#clear-search').hidden = $('#search').value === '';
  $('#scan-error').hidden = state.scanState !== 'error';
  $('#scan-error-title').textContent = state.hasScanned ? '扫描失败，正在显示上次结果' : '无法读取本机端口';
  $('#scan-error-detail').textContent = state.scanError;
  const total = commonView ? state.ports.filter(isCommonService).length : state.ports.length;
  $('#result-summary').textContent = state.hasScanned
    ? (filtered ? `显示 ${visible.length} / ${total} 个服务` : `共 ${total} 个服务`)
    : state.scanState === 'error' ? '请刷新扫描重试' : '读取本机服务中…';
  renderSelection(visible);
  const active = document.activeElement;
  const focusedRow = active?.closest('#ports-body tr');
  const focusedPort = focusedRow?.dataset.port;
  const focusedControl = focusedRow ? [...focusedRow.querySelectorAll('a, button, input')].indexOf(active) : -1;
  body.replaceChildren(...visible.map((port) => {
    const row = document.createElement('tr');
    const scripts = port.scripts || {};
    const selected = state.selectedPorts.has(port.port);
    const scopeLabel = port.scope === 'localhost' ? '回环绑定' : port.scope === 'all-interface' ? '非回环绑定' : '';
    const name = escapeHtml(port.serviceName);
    const portDetail = [scopeLabel, port.configured ? '已配置' : ''].filter(Boolean).join(' · ');
    row.setAttribute('role', 'row');
    row.dataset.port = port.port;
    row.classList.toggle('is-selected', selected);
    row.innerHTML = `
      <td class="checkbox-cell" role="cell"><label class="select-control"><input type="checkbox" data-select="${port.port}" aria-label="选择 ${name}（端口 ${port.port}）" ${selected ? 'checked' : ''} /></label></td>
      <td class="service-cell" role="cell">
        <a class="service-link" href="http://localhost:${port.port}" target="_blank" rel="noopener noreferrer" title="在新标签页打开 localhost:${port.port}"><span>${name}</span>${icon('arrow')}</a>
        ${port.note ? `<span class="service-note">${escapeHtml(port.note)}</span>` : ''}
      </td>
      <td class="port-cell" role="cell">
        <span class="port-number">${port.port}</span>
        ${portDetail ? `<span class="row-detail">${portDetail}</span>` : ''}
      </td>
      <td class="process-cell" role="cell"><span class="process">${escapeHtml(port.processName)}</span>${port.pid ? `<span class="row-detail pid">PID ${port.pid}</span>` : ''}</td>
      <td class="status-cell" role="cell"><span class="status ${port.running ? 'running' : 'stopped'}"><i aria-hidden="true"></i>${port.running ? '运行中' : '未运行'}</span></td>
      <td class="action-column" role="cell"><div class="actions">
        <button type="button" class="icon-action" data-action="start" aria-label="启动 ${name}" title="启动" ${scripts.start && !actionPending ? '' : 'disabled'}>${icon('play')}<span class="mobile-only">启动</span></button>
        <button type="button" class="icon-action" data-action="stop" aria-label="停止 ${name}" title="停止" ${scripts.stop && !actionPending ? '' : 'disabled'}>${icon('stop')}<span class="mobile-only">停止</span></button>
        <button type="button" class="icon-action" data-action="restart" aria-label="重启 ${name}" title="重启" ${scripts.restart && !actionPending ? '' : 'disabled'}>${icon('refresh')}<span class="mobile-only">重启</span></button>
        <button type="button" class="icon-action" data-config aria-label="${port.configured ? '编辑' : '添加'} ${name} 的配置" title="${port.configured ? '编辑配置' : '配置服务'}">${icon('settings')}<span class="mobile-only">配置</span></button>
      </div></td>`;
    row.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => runActions([port], button.dataset.action)));
    row.querySelector('[data-config]').addEventListener('click', () => openConfig(port));
    return row;
  }));
  if (focusedControl >= 0) {
    const control = body.querySelector(`[data-port="${focusedPort}"]`)?.querySelectorAll('a, button, input')[focusedControl];
    (control && !control.disabled ? control : $('#search')).focus();
  }
  $('#empty').hidden = !state.hasScanned || visible.length !== 0;
  $('#table-wrap').hidden = visible.length === 0;
  $('#empty-message').textContent = filtered
    ? '当前筛选下没有服务'
    : commonView ? '暂无常用服务' : '暂无服务';
  $('#empty-detail').textContent = filtered
    ? '可以换个关键词，或清除全部筛选。'
    : commonView ? '点击「添加服务」，或从「所有服务」中选择已有服务。' : '启动本机服务后，刷新扫描即可更新列表。';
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
  $('#table-wrap').setAttribute('aria-busy', 'true');
  $('#scan-error').hidden = true;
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
    state.scanError = error.message;
    $('#last-scan').textContent = state.hasScanned ? '扫描失败，当前显示上次结果' : '扫描失败';
    render();
    return false;
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    $('#table-wrap').removeAttribute('aria-busy');
    $('#refresh-label').textContent = '刷新扫描';
  }
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function refreshUntilServicesSettle(ports, action) {
  await pendingRefresh;
  const expectedRunning = action !== 'stop';
  let unsettled = new Set(ports);
  const deadline = Date.now() + 12000;
  do {
    if (await refresh()) {
      const running = new Set(state.ports.filter((port) => port.running).map((port) => port.port));
      unsettled = new Set(ports.filter((port) => running.has(port) !== expectedRunning));
      if (!unsettled.size) break;
    }
    if (Date.now() < deadline) await pause(600);
  } while (Date.now() < deadline);
  return unsettled;
}

function openConfig(port) {
  const adding = !port;
  const existing = state.configs.find((item) => Number(item.port) === port?.port) || {};
  $('#dialog-title').textContent = adding ? '添加服务' : `${port.port} · 配置服务`;
  $('#dialog-description').textContent = adding ? '保存后会加入常用服务。' : '保存后可使用启动、停止和重启操作。';
  $('#save-config').textContent = adding ? '添加服务' : '保存配置';
  $('#form-port').value = port?.port ?? '';
  $('#form-port').readOnly = !adding;
  $('#form-name').value = existing.name || port?.processName || '';
  $('#form-note').value = existing.note || '';
  $('#form-start').value = existing.scripts?.start || '';
  $('#form-stop').value = existing.scripts?.stop || '';
  $('#form-restart').value = existing.scripts?.restart || '';
  $('#delete-config').hidden = !existing.port;
  $('#form-error').hidden = true;
  $('#service-dialog').showModal();
  if (adding) $('#form-port').focus();
}

async function saveConfig(event) {
  event.preventDefault();
  const button = $('#save-config');
  if (button.disabled) return;
  $('#form-error').hidden = true;
  const port = Number($('#form-port').value);
  const adding = !$('#form-port').readOnly;
  const payload = {
    port, name: $('#form-name').value, note: $('#form-note').value,
    common: adding || Boolean(state.configs.find((item) => Number(item.port) === port)?.common),
    scripts: { start: $('#form-start').value, stop: $('#form-stop').value, restart: $('#form-restart').value },
  };
  button.disabled = true;
  try {
    await request('/api/configs', { method: adding ? 'POST' : 'PUT', body: JSON.stringify(payload) });
  } catch (error) {
    showFormError(error.message);
    return;
  } finally {
    button.disabled = false;
  }
  $('#service-dialog').close();
  if (adding) {
    state.view = 'common';
    state.filter = '';
    state.localOnly = false;
    state.selectedPorts.clear();
    $('#search').value = '';
    $('#localhost-only').checked = false;
  }
  notify(adding ? '已添加到常用服务。' : '服务配置已保存。');
  await reloadConfigs();
}

function showFormError(message) {
  const field = $('#form-error');
  field.textContent = message;
  field.hidden = false;
}

async function deleteConfig() {
  const port = $('#form-port').value;
  if (!await confirmChange('移除服务配置', `端口 ${port} 的服务名称、备注和脚本配置将被移除。`, '移除配置', true)) return;
  $('#form-error').hidden = true;
  try {
    await request(`/api/configs/${port}`, { method: 'DELETE' });
    $('#service-dialog').close();
    notify('配置已移除。');
    await reloadConfigs();
  } catch (error) { showFormError(error.message); }
}

async function updateCommon(ports, common) {
  const button = $('#batch-common');
  if (!ports.length || button.disabled) return;
  if (!common && !await confirmChange(
    '移出常用服务',
    `将所选的 ${ports.length} 个服务移出常用列表。你仍可在「所有服务」中查看它们。`,
    '确认移出',
    true,
  )) return;

  button.disabled = true;
  try {
    await request('/api/configs/common', { method: 'PATCH', body: JSON.stringify({ ports, common }) });
    const hadBatchFocus = $('#batch-bar').contains(document.activeElement) || document.activeElement === document.body;
    state.selectedPorts.clear();
    updateSelection();
    if (hadBatchFocus) $('#search').focus();
    notify(common ? '已添加到常用服务。' : '已移出常用服务。');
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

function confirmChange(title, message, label, isDestructive) {
  if (actionDialog.open) return false;
  const confirmButton = $('#action-confirm');
  $('#action-title').textContent = title;
  $('#action-message').textContent = message;
  confirmButton.textContent = label;
  confirmButton.classList.toggle('danger', isDestructive);
  return new Promise((resolve) => {
    const decide = (event) => {
      event.preventDefault();
      actionDialog.removeEventListener('submit', decide);
      actionDialog.removeEventListener('cancel', decide);
      const confirmed = event.submitter === confirmButton;
      actionDialog.close();
      resolve(confirmed);
    };
    actionDialog.addEventListener('submit', decide);
    actionDialog.addEventListener('cancel', decide);
    actionDialog.showModal();
  });
}

async function runActions(ports, action, batch = false) {
  if (actionPending) return;
  const actionName = actionNames[action];
  const label = batch ? `批量${actionName}` : actionName;
  const runnable = ports.filter((port) => port.scripts?.[action]);
  if (!runnable.length) return;
  const skipped = ports.length - runnable.length;
  const { serviceName, port } = ports[0];
  const service = `${serviceName} · 端口 ${port}`;
  const message = batch
    ? `将执行 ${runnable.length} 个服务的${actionName}脚本。${skipped ? `另有 ${skipped} 个服务缺少脚本，将跳过。` : ''}`
    : `将执行“${serviceName}”（端口 ${port}）的${actionName}脚本。`;
  if (!await confirmChange(`确认${label}服务`, message, `确认${label}`, action !== 'start')) return;

  actionPending = true;
  const progressLabel = batch ? label : service;
  notify(`${progressLabel} · 正在执行${actionName}脚本…`, false, { pending: true });
  render();

  const results = [];
  let unsettled = new Set();
  try {
    for (const target of ports) {
      if (!target.scripts?.[action]) {
        results.push({ target, skipped: true, output: `未配置${actionName}脚本。` });
        continue;
      }
      try {
        const result = await request('/api/actions', { method: 'POST', body: JSON.stringify({ port: target.port, pid: target.pid, action }) });
        results.push({ target, ok: result.ok, output: result.output || '脚本没有输出。' });
      } catch (error) {
        results.push({ target, ok: false, output: error.message });
      }
    }
    const succeeded = results.filter((result) => result.ok);
    if (succeeded.length) {
      notify(`${progressLabel} · 正在重新扫描，确认服务状态…`, false, { pending: true });
      unsettled = await refreshUntilServicesSettle(succeeded.map(({ target }) => target.port), action);
    }
  } finally {
    actionPending = false;
    render();
  }

  const failed = results.filter((result) => result.ok === false).length;
  const pendingState = unsettled.size ? (batch ? `，${unsettled.size} 个服务状态待确认` : '，尚未确认服务状态') : '';
  const title = batch ? `${label}结果` : failed ? `${actionName}失败` : `${actionName}脚本执行成功`;
  const summary = batch
    ? `成功 ${runnable.length - failed}，失败 ${failed}${skipped ? `，跳过 ${skipped}` : ''}${pendingState}`
    : `${service}${pendingState}`;
  $('#result-title').textContent = title;
  $('#result-note').textContent = summary;
  $('#result-output').textContent = batch ? results.map(({ target, skipped, ok, output }) => {
    const outcome = skipped ? '跳过' : ok ? '成功' : '失败';
    const status = unsettled.has(target.port) ? '（服务状态待确认）' : '';
    return `${target.serviceName} · 端口 ${target.port} · ${outcome}${status}\n${output}`;
  }).join('\n\n') : results[0].output;
  notify(batch ? `${title} · ${summary}` : `${service} · ${title}${pendingState}`, failed > 0, { details: true });
}

$('#dismiss-toast').addEventListener('click', () => {
  toast.classList.remove('show');
  if (toast.contains(document.activeElement)) $('#search').focus({ preventScroll: true });
});
$('#view-result').addEventListener('click', () => $('#result-dialog').showModal());
$('#add-service').addEventListener('click', () => openConfig());
$('#refresh').addEventListener('click', refresh);
$('#retry-scan').addEventListener('click', () => {
  $('#list-title').focus({ preventScroll: true });
  refresh();
});
$('#clear-search').addEventListener('click', () => {
  const search = $('#search');
  search.value = '';
  state.filter = '';
  render();
  search.focus();
});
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
$('#clear-selection').addEventListener('click', () => {
  state.selectedPorts.clear();
  updateSelection();
  $('#select-all').focus();
});
$('#batch-common').addEventListener('click', () => updateCommon([...state.selectedPorts], state.view === 'all'));
for (const button of batchActionButtons) {
  button.addEventListener('click', () => {
    const selected = new Map();
    for (const port of visiblePorts()) {
      if (state.selectedPorts.has(port.port) && !selected.has(port.port)) selected.set(port.port, port);
    }
    runActions([...selected.values()], button.dataset.batchAction, true);
  });
}
$('#search').addEventListener('input', (event) => { state.filter = event.target.value; render(); });
$('#localhost-only').addEventListener('change', (event) => { state.localOnly = event.target.checked; render(); });
$('#service-form').addEventListener('submit', saveConfig);
$('#delete-config').addEventListener('click', () => {
  if (!$('#save-config').disabled) deleteConfig();
});
$('#service-dialog').addEventListener('cancel', (event) => {
  if ($('#save-config').disabled) event.preventDefault();
});
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => {
  if (!$('#save-config').disabled) $('#service-dialog').close();
}));
document.querySelectorAll('[data-result-close]').forEach((button) => button.addEventListener('click', () => $('#result-dialog').close()));
refresh();
