const DRAG_TTL_MS = 30_000;
const FALLBACK_RECENT_MS = 5_000;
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

function getExtensionBoardUrl() {
  return chrome.runtime.getURL('app/index.html');
}

function getSplitViewNoneId() {
  return typeof chrome.tabs?.SPLIT_VIEW_ID_NONE === 'number'
    ? chrome.tabs.SPLIT_VIEW_ID_NONE
    : -1;
}

function supportsNativeSplitView() {
  return (
    typeof chrome.tabs?.createSplit === 'function' ||
    typeof chrome.tabs?.SPLIT_VIEW_ID_NONE === 'number'
  );
}

function isTabInSplitView(tab) {
  return typeof tab?.splitViewId === 'number' && tab.splitViewId !== getSplitViewNoneId();
}

function configureSidePanelBehavior() {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
}

function openSidePanel(windowId) {
  if (!chrome.sidePanel?.open || windowId === undefined) {
    return Promise.reject(new Error('Side panel API unavailable'));
  }
  return chrome.sidePanel.open({ windowId });
}

async function openOrFocusBoardTab() {
  const extBoardUrl = getExtensionBoardUrl();
  const tabs = await chrome.tabs.query({ url: `${extBoardUrl}*` });
  const existing = tabs.find((tab) => tab.id !== undefined);
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    }
    return existing;
  }
  return chrome.tabs.create({ url: extBoardUrl });
}

async function openNativeSplitView(activeTab, extBoardUrl) {
  if (activeTab?.windowId !== undefined) {
    const existingTabs = await chrome.tabs.query({
      url: `${extBoardUrl}*`,
      windowId: activeTab.windowId,
    });
    const pairedBoard = existingTabs.find(
      (tab) =>
        tab.id !== undefined &&
        isTabInSplitView(tab) &&
        isTabInSplitView(activeTab) &&
        tab.splitViewId === activeTab.splitViewId
    );
    if (pairedBoard?.id !== undefined) {
      await chrome.tabs.update(pairedBoard.id, { active: true });
      return pairedBoard;
    }
  }

  if (activeTab?.id !== undefined && !activeTab.pinned && !isTabInSplitView(activeTab)) {
    return chrome.tabs.create({
      url: extBoardUrl,
      windowId: activeTab.windowId,
      splitWithTabId: activeTab.id,
      active: true,
    });
  }

  throw new Error('Active tab is not eligible for native split view');
}

function openBoardInSplitViewOrFallback(activeTab) {
  const extBoardUrl = getExtensionBoardUrl();
  if (!supportsNativeSplitView()) {
    return openSidePanel(activeTab?.windowId).catch(() => openOrFocusBoardTab());
  }

  if (activeTab?.url?.startsWith(extBoardUrl)) {
    return Promise.resolve(activeTab);
  }

  return openNativeSplitView(activeTab, extBoardUrl).catch(() =>
    openSidePanel(activeTab?.windowId).catch(() => openOrFocusBoardTab())
  );
}

async function dispatchToBoardOrQueue(payload) {
  if (!payload || (!payload.url && !payload.text)) return;
  const tabs = await chrome.tabs.query({
    url: [`${getExtensionBoardUrl()}*`],
  });
  if (tabs && tabs.length > 0) {
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'PUSH_ITEM', payload });
        return;
      } catch (_) {}
    }
  }
  try {
    const response = await chrome.runtime.sendMessage({ type: 'PUSH_ITEM', payload });
    if (response?.ok) {
      return;
    }
  } catch (_) {}
  await queuePendingItem(payload);
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pinboard-add-image',
      title: '모아샷에 이미지 추가',
      contexts: ['image'],
    });
    chrome.contextMenus.create({
      id: 'pinboard-add-media',
      title: '모아샷에 링크/동영상 추가',
      contexts: ['link', 'video', 'page'],
    });
    chrome.contextMenus.create({
      id: 'pinboard-add-text',
      title: '모아샷에 텍스트 추가',
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: 'pinboard-open-sidepanel',
      title: '모아샷 사이드 패널로 열기',
      contexts: ['action'],
    });
    chrome.contextMenus.create({
      id: 'pinboard-open-tab',
      title: '모아샷 새 탭으로 열기',
      contexts: ['action'],
    });
  });
}

chrome.action.onClicked.addListener((activeTab) => {
  openBoardInSplitViewOrFallback(activeTab);
});

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
  registerContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
  registerContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'pinboard-open-sidepanel') {
    openSidePanel(tab?.windowId).catch(() => openOrFocusBoardTab());
    return;
  }

  if (info.menuItemId === 'pinboard-open-tab') {
    openOrFocusBoardTab();
    return;
  }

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

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchImageAsDataUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return rawUrl;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(parsed.href, {
      signal: controller.signal,
      credentials: 'omit',
      cache: 'force-cache',
    });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > 20 * 1024 * 1024) return null;
    const rawMime = (response.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
    const mime = rawMime.startsWith('image/') ? rawMime : 'image/png';
    return `data:${mime};base64,${arrayBufferToBase64(buffer)}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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

  if (message.type === 'FETCH_IMAGE_DATA_URL') {
    fetchImageAsDataUrl(message.url).then((dataUrl) => sendResponse({ dataUrl }));
    return true;
  }

  return false;
});
