const APP_SOURCE = 'pinboard-app';
const EXT_SOURCE = 'pinboard-extension';

function isNativeExtensionPage() {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome?.runtime?.id) &&
    typeof chrome.runtime.sendMessage === 'function'
  );
}

export class ExtensionBridge {
  /**
   * Communicates with Pinboard Companion background worker directly in extension pages
   * or via window.postMessage when hosted on the optional local dev server.
   * @param {{ onStatusChange?: (connected: boolean) => void, onPushItem?: (payload: any) => void }} [options]
   */
  constructor(options = {}) {
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onPushItem = options.onPushItem || (() => {});
    this.isNativeExtension = isNativeExtensionPage();
    this.connected = this.isNativeExtension;
    this.pendingLookups = new Map();
    this._seq = 0;

    this._bindMessages();
    if (this.isNativeExtension) {
      queueMicrotask(() => {
        this.onStatusChange(true);
        this.requestPendingItems();
      });
    } else {
      this.ping();
    }
  }

  ping() {
    if (this.isNativeExtension) return;
    window.postMessage({ source: APP_SOURCE, type: 'PING' }, '*');
  }

  requestPendingItems() {
    if (this.isNativeExtension) {
      chrome.runtime.sendMessage({ type: 'DRAIN_PENDING' }, (response) => {
        if (chrome.runtime.lastError) return;
        const items = Array.isArray(response?.items) ? response.items : [];
        for (const item of items) {
          this.onPushItem(item);
        }
      });
      return;
    }
    window.postMessage({ source: APP_SOURCE, type: 'REQUEST_PENDING' }, '*');
  }

  lookupDragMeta(candidateUrls, timeoutMs = 150) {
    if (this.isNativeExtension) {
      const candidates = Array.isArray(candidateUrls) ? candidateUrls : [];
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          resolve(null);
        }, timeoutMs);

        chrome.runtime.sendMessage(
          { type: 'LOOKUP_DRAG', candidateUrls: candidates },
          (response) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (chrome.runtime.lastError) {
              resolve(null);
              return;
            }
            resolve(response?.meta || null);
          }
        );
      });
    }

    if (!this.connected) {
      return Promise.resolve(null);
    }
    const requestId = `req_${++this._seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingLookups.delete(requestId);
        resolve(null);
      }, timeoutMs);

      this.pendingLookups.set(requestId, { resolve, timer });
      window.postMessage(
        {
          source: APP_SOURCE,
          type: 'LOOKUP_DRAG',
          requestId,
          candidateUrls: Array.isArray(candidateUrls) ? candidateUrls : [],
        },
        '*'
      );
    });
  }

  fetchImageAsDataUrl(url, timeoutMs = 10000) {
    if (!url || typeof url !== 'string') return Promise.resolve(null);
    if (url.startsWith('data:')) return Promise.resolve(url);

    if (this.isNativeExtension) {
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, timeoutMs);
        try {
          chrome.runtime.sendMessage(
            { type: 'FETCH_IMAGE_DATA_URL', url },
            (response) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              if (chrome.runtime.lastError || !response || !response.dataUrl) {
                resolve(null);
                return;
              }
              resolve(response.dataUrl);
            }
          );
        } catch {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        }
      });
    }

    return Promise.resolve(null);
  }

  _bindMessages() {
    if (this.isNativeExtension) {
      if (chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
          if (message?.type === 'PUSH_ITEM' && message.payload) {
            this.onPushItem(message.payload);
            sendResponse({ ok: true });
          }
        });
      }
      return;
    }

    window.addEventListener('message', (e) => {
      if (e.source !== window) return;
      const msg = e.data;
      if (!msg || msg.source !== EXT_SOURCE) return;

      if (msg.type === 'PONG') {
        if (!this.connected) {
          this.connected = true;
          this.onStatusChange(true);
          this.requestPendingItems();
        }
        return;
      }

      if (msg.type === 'DRAG_META_RESULT' && msg.requestId) {
        const entry = this.pendingLookups.get(msg.requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingLookups.delete(msg.requestId);
          entry.resolve(msg.meta || null);
        }
        return;
      }

      if (msg.type === 'PUSH_ITEM' && msg.payload) {
        this.onPushItem(msg.payload);
        return;
      }

      if (msg.type === 'PENDING_ITEMS' && Array.isArray(msg.items)) {
        for (const item of msg.items) {
          this.onPushItem(item);
        }
      }
    });
  }
}
