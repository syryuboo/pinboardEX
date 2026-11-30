const APP_SOURCE = 'pinboard-app';
const EXT_SOURCE = 'pinboard-extension';

export class ExtensionBridge {
  /**
   * Communicates with Pinboard Companion extension via window.postMessage.
   * @param {{ onStatusChange?: (connected: boolean) => void, onPushItem?: (payload: any) => void }} [options]
   */
  constructor(options = {}) {
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onPushItem = options.onPushItem || (() => {});
    this.connected = false;
    this.pendingLookups = new Map();
    this._seq = 0;

    this._bindMessages();
    this.ping();
  }

  ping() {
    window.postMessage({ source: APP_SOURCE, type: 'PING' }, '*');
  }

  requestPendingItems() {
    window.postMessage({ source: APP_SOURCE, type: 'REQUEST_PENDING' }, '*');
  }

  lookupDragMeta(candidateUrls, timeoutMs = 150) {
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

  _bindMessages() {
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
