const DRAG_TTL_MS = 30_000;
const FALLBACK_RECENT_MS = 5_000;
const BOARD_TAB_PATTERNS = [
  'http://localhost:8787/*',
  'http://127.0.0.1:8787/*',
  'http://10.30.21.145:8787/*',
];
const SESSION_KEY = 'pinboard_recent_drags';
const PENDING_KEY = 'pendingItems';

let memoryDrags = [];

function normalizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString();
  } catch (_) {
    return url.trim();
  }
}

async function readSessionDrags() {
  if (chrome.storage?.session) {
    try {
      const data = await chrome.storage.session.get(SESSION_KEY);
      if (Array.isArray(data[SESSION_KEY])) {
        memoryDrags = data[SESSION_KEY];
      }
    } catch (_) {}
  }
  const now = Date.now();
  memoryDrags = memoryDrags.filter((entry) => now - (entry.capturedAt || 0) <= DRAG_TTL_MS);
  return memoryDrags;
}

async function writeSessionDrags(entries) {
  const now = Date.now();
  memoryDrags = entries.filter((entry) => now - (entry.capturedAt || 0) <= DRAG_TTL_MS).slice(-20);
  if (chrome.storage?.session) {
    try {
      await chrome.storage.session.set({ [SESSION_KEY]: memoryDrags });
    } catch (_) {}
  }
}

async function recordDragMeta(payload) {
  if (!payload || !payload.url) return;
  const current = await readSessionDrags();
  current.push({
    ...payload,
    normalizedUrl: normalizeUrl(payload.url),
    capturedAt: payload.capturedAt || Date.now(),
  });
  await writeSessionDrags(current);
}

async function lookupDragMeta(candidateUrls) {
  const drags = await readSessionDrags();
  if (drags.length === 0) return null;

  const normalizedCandidates = (Array.isArray(candidateUrls) ? candidateUrls : [])
    .map(normalizeUrl)
    .filter(Boolean);

  for (let i = drags.length - 1; i >= 0; i -= 1) {
    const entry = drags[i];
    if (normalizedCandidates.includes(entry.normalizedUrl) || normalizedCandidates.includes(entry.url)) {
      return entry;
    }
  }

  const latest = drags[drags.length - 1];
  if (latest && Date.now() - (latest.capturedAt || 0) <= FALLBACK_RECENT_MS) {
    return latest;
  }
  return null;
}

async function queuePendingItem(payload) {
  const data = await chrome.storage.local.get(PENDING_KEY);
  const current = Array.isArray(data[PENDING_KEY]) ? data[PENDING_KEY] : [];
  current.push(payload);
  await chrome.storage.local.set({ [PENDING_KEY]: current.slice(-50) });
}

async function drainPendingItems() {
  const data = await chrome.storage.local.get(PENDING_KEY);
  const items = Array.isArray(data[PENDING_KEY]) ? data[PENDING_KEY] : [];
  if (items.length > 0) {
    await chrome.storage.local.set({ [PENDING_KEY]: [] });
  }
  return items;
}

async function dispatchToBoardOrQueue(payload) {
  if (!payload || !payload.url) return;
  const tabs = await chrome.tabs.query({ url: BOARD_TAB_PATTERNS });
  if (tabs && tabs.length > 0) {
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'PUSH_ITEM', payload });
        return;
      } catch (_) {}
    }
  }
  await queuePendingItem(payload);
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pinboard-add-image',
      title: 'Pinboard에 이미지 추가',
      contexts: ['image'],
    });
    chrome.contextMenus.create({
      id: 'pinboard-add-media',
      title: 'Pinboard에 링크/동영상 추가',
      contexts: ['link', 'video', 'page'],
    });
    chrome.contextMenus.create({
      id: 'pinboard-add-text',
      title: 'Pinboard에 텍스트 추가',
      contexts: ['selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'pinboard-add-text') {
    const selectedText = (info.selectionText || '').trim();
    if (!selectedText) return;
    await dispatchToBoardOrQueue({
      kind: 'text',
      text: selectedText,
      url: '',
      sourcePageUrl: info.pageUrl || tab?.url || '',
    });
    return;
  }

  let contextMeta = null;
  if (tab?.id) {
    try {
      contextMeta = await chrome.tabs.sendMessage(tab.id, { type: 'GET_LAST_CONTEXT_META' });
    } catch (_) {}
  }

  const targetUrl =
    info.srcUrl ||
    info.linkUrl ||
    contextMeta?.url ||
    info.pageUrl ||
    tab?.url ||
    '';

  if (!targetUrl) return;

  const isImageMenu = info.menuItemId === 'pinboard-add-image';
  const matchesContext = contextMeta && normalizeUrl(contextMeta.url) === normalizeUrl(targetUrl);

  const payload = {
    kind: isImageMenu ? 'image' : contextMeta?.kind || 'media',
    url: targetUrl,
    width: matchesContext ? contextMeta.width : 0,
    height: matchesContext ? contextMeta.height : 0,
    naturalWidth: matchesContext ? contextMeta.naturalWidth : 0,
    naturalHeight: matchesContext ? contextMeta.naturalHeight : 0,
    sourcePageUrl: info.pageUrl || tab?.url || '',
  };

  await dispatchToBoardOrQueue(payload);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'CAPTURE_DRAG') {
    recordDragMeta(message.payload).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'LOOKUP_DRAG') {
    lookupDragMeta(message.candidateUrls).then((meta) => sendResponse({ meta }));
    return true;
  }

  if (message.type === 'DRAIN_PENDING') {
    drainPendingItems().then((items) => sendResponse({ items }));
    return true;
  }

  return false;
});
