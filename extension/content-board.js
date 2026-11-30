(() => {
  const APP_SOURCE = 'pinboard-app';
  const EXT_SOURCE = 'pinboard-extension';

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const msg = e.data;
    if (!msg || msg.source !== APP_SOURCE) return;

    if (msg.type === 'PING') {
      window.postMessage({ source: EXT_SOURCE, type: 'PONG' }, '*');
      return;
    }

    if (msg.type === 'LOOKUP_DRAG') {
      chrome.runtime.sendMessage(
        { type: 'LOOKUP_DRAG', candidateUrls: msg.candidateUrls || [] },
        (response) => {
          window.postMessage(
            {
              source: EXT_SOURCE,
              type: 'DRAG_META_RESULT',
              requestId: msg.requestId,
              meta: response?.meta || null,
            },
            '*'
          );
        }
      );
      return;
    }

    if (msg.type === 'REQUEST_PENDING') {
      chrome.runtime.sendMessage({ type: 'DRAIN_PENDING' }, (response) => {
        const items = Array.isArray(response?.items) ? response.items : [];
        if (items.length > 0) {
          window.postMessage(
            {
              source: EXT_SOURCE,
              type: 'PENDING_ITEMS',
              items,
            },
            '*'
          );
        }
      });
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'PUSH_ITEM' && message.payload) {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: 'PUSH_ITEM',
          payload: message.payload,
        },
        '*'
      );
    }
  });

  // Notify app if bridge loaded after app initialization
  window.postMessage({ source: EXT_SOURCE, type: 'PONG' }, '*');
})();
