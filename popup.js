const DEFAULT_DOMAINS = ['javbus.com', 'www.javbus.com'];
let statusTimer = null;

document.addEventListener('DOMContentLoaded', async () => {
  setVersionBadge();
  document.getElementById('saveBtn').addEventListener('click', saveConfig);
  document.getElementById('refreshBtn').addEventListener('click', () => refreshEmbyData());
  document.getElementById('addDomainBtn').addEventListener('click', addDomain);
  document.getElementById('newDomain').addEventListener('keypress', (event) => {
    if (event.key === 'Enter') addDomain();
  });
  await loadConfig();
});

function setVersionBadge() {
  try {
    const version = chrome.runtime.getManifest().version;
    document.getElementById('version').textContent = `v${version}`;
  } catch (error) {
    document.getElementById('version').textContent = 'v-';
  }
}

async function sendMessage(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    throw new Error(error?.message || '扩展后台暂不可用');
  }
}

async function getConfig() {
  const response = await sendMessage({ action: 'getConfig' });
  if (!response || !response.success) {
    throw new Error('读取配置失败');
  }
  return response.config || {};
}

async function loadConfig() {
  try {
    const config = await getConfig();
    document.getElementById('serverUrl').value = config.emby?.serverUrl || '';
    document.getElementById('apiKey').value = config.emby?.apiKey || '';
    document.getElementById('userId').value = config.emby?.userId || '';
    renderDomainList(config.customDomains || []);
  } catch (error) {
    showStatus(`加载配置失败：${error.message}`, 'error');
  }
}

function renderDomainList(customDomains) {
  const listEl = document.getElementById('domainList');
  listEl.replaceChildren();

  const domains = [
    ...DEFAULT_DOMAINS.map((domain) => ({ domain, isDefault: true })),
    ...(customDomains || []).map((domain) => ({ domain, isDefault: false }))
  ];

  domains.forEach(({ domain, isDefault }, index) => {
    const item = document.createElement('div');
    item.className = isDefault ? 'domain-item default' : 'domain-item';

    const label = document.createElement('span');
    label.textContent = domain;

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'delete-btn';
    deleteButton.textContent = '×';

    if (isDefault) {
      deleteButton.disabled = true;
      deleteButton.title = '默认域名不可删除';
    } else {
      deleteButton.title = '删除该域名';
      const customIndex = index - DEFAULT_DOMAINS.length;
      deleteButton.addEventListener('click', () => deleteDomain(customIndex));
    }

    item.append(label, deleteButton);
    listEl.appendChild(item);
  });
}

async function addDomain() {
  const input = document.getElementById('newDomain');
  const domain = input.value.trim().toLowerCase();

  if (!domain) {
    showStatus('请输入域名。', 'error');
    return;
  }

  try {
    const config = await getConfig();
    const customDomains = config.customDomains || [];
    const allDomains = [...DEFAULT_DOMAINS, ...customDomains];
    if (allDomains.includes(domain)) {
      showStatus('该域名已存在。', 'error');
      return;
    }

    customDomains.push(domain);
    await saveCustomDomains(customDomains);
    renderDomainList(customDomains);
    input.value = '';
    showStatus('域名已添加。', 'success');
  } catch (error) {
    showStatus(`添加失败：${error.message}`, 'error');
  }
}

async function deleteDomain(index) {
  try {
    const config = await getConfig();
    const customDomains = config.customDomains || [];
    customDomains.splice(index, 1);
    await saveCustomDomains(customDomains);
    renderDomainList(customDomains);
    showStatus('域名已删除。', 'success');
  } catch (error) {
    showStatus(`删除失败：${error.message}`, 'error');
  }
}

async function saveCustomDomains(customDomains) {
  const response = await sendMessage({ action: 'saveDomains', customDomains });
  if (!response || !response.success) {
    throw new Error('保存域名失败');
  }
}

async function saveConfig() {
  const saveButton = document.getElementById('saveBtn');
  saveButton.disabled = true;
  try {
    const current = await getConfig();
    const config = {
      ...current,
      emby: {
        ...(current.emby || {}),
        serverUrl: document.getElementById('serverUrl').value.trim(),
        apiKey: document.getElementById('apiKey').value.trim(),
        userId: document.getElementById('userId').value.trim()
      }
    };

    const saveResponse = await sendMessage({ action: 'saveConfig', config });
    if (!saveResponse || !saveResponse.success) {
      throw new Error(saveResponse?.error || '保存失败');
    }

    showStatus('已保存，正在刷新索引…', 'success');
    const refreshed = await refreshEmbyData({ silent: true });
    showStatus(
      refreshed ? '配置已保存，索引已更新。' : '配置已保存，但索引刷新失败。',
      refreshed ? 'success' : 'error'
    );
  } catch (error) {
    showStatus(`保存失败：${error.message}`, 'error');
  } finally {
    saveButton.disabled = false;
  }
}

async function refreshEmbyData(options = {}) {
  const refreshButton = document.getElementById('refreshBtn');
  refreshButton.disabled = true;
  if (!options.silent) {
    showStatus('正在刷新 Emby 索引…', 'info');
  }

  try {
    const response = await sendMessage({ action: 'refreshEmbyData', force: true });
    if (response && response.success) {
      document.getElementById('movieCount').textContent = String(response.count ?? 0);
      document.getElementById('lastUpdate').textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      if (!options.silent) {
        showStatus(`已加载 ${response.count ?? 0} 个条目。`, 'success');
      }
      return true;
    }
    throw new Error(response?.error || '未知错误');
  } catch (error) {
    document.getElementById('movieCount').textContent = '-';
    showStatus(`刷新失败：${error.message}`, 'error');
    return false;
  } finally {
    refreshButton.disabled = false;
  }
}

function showStatus(message, type = 'info') {
  const statusEl = document.getElementById('status');
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
  statusEl.classList.remove('hidden');

  if (statusTimer) {
    window.clearTimeout(statusTimer);
  }
  statusTimer = window.setTimeout(() => {
    statusEl.classList.add('hidden');
  }, 2800);
}
