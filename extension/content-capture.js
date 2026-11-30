(() => {
  let lastContextMeta = null;

  function isYouTubeHref(url) {
    if (!url) return false;
    try {
      const parsed = new URL(url, location.href);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      return (
        host === 'youtu.be' ||
        host === 'youtube.com' ||
        host === 'm.youtube.com' ||
        host === 'music.youtube.com'
      );
    } catch (_) {
      return false;
    }
  }

  function extractTargetMeta(startTarget) {
    if (!(startTarget instanceof Element)) return null;

    const anchor = startTarget.closest('a[href]');
    const img = startTarget.tagName === 'IMG' ? startTarget : startTarget.querySelector('img');
    const video = startTarget.tagName === 'VIDEO' ? startTarget : startTarget.closest('video');

    if (anchor && isYouTubeHref(anchor.href)) {
      const rectTarget = img || anchor;
      const rect = rectTarget.getBoundingClientRect();
      return {
        kind: 'youtube',
        url: anchor.href,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        naturalWidth: img?.naturalWidth || 0,
        naturalHeight: img?.naturalHeight || 0,
        sourcePageUrl: location.href,
        capturedAt: Date.now(),
      };
    }

    if (img) {
      const src = img.currentSrc || img.src || '';
      if (!src) return null;
      const rect = img.getBoundingClientRect();
      return {
        kind: 'image',
        url: src,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        sourcePageUrl: location.href,
        capturedAt: Date.now(),
      };
    }

    if (video) {
      const sourceEl = video.querySelector('source[src]');
      const src = video.currentSrc || video.src || sourceEl?.src || '';
      if (!src) return null;
      const rect = video.getBoundingClientRect();
      return {
        kind: 'video',
        url: src,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        naturalWidth: video.videoWidth || 0,
        naturalHeight: video.videoHeight || 0,
        sourcePageUrl: location.href,
        capturedAt: Date.now(),
      };
    }

    if (anchor && anchor.href) {
      const rect = anchor.getBoundingClientRect();
      return {
        kind: 'link',
        url: anchor.href,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        naturalWidth: 0,
        naturalHeight: 0,
        sourcePageUrl: location.href,
        capturedAt: Date.now(),
      };
    }

    return null;
  }

  document.addEventListener(
    'dragstart',
    (e) => {
      const payload = extractTargetMeta(e.target);
      if (!payload || payload.width <= 0 || payload.height <= 0) return;

      try {
        e.dataTransfer?.setData('application/x-pinboard-meta', JSON.stringify(payload));
      } catch (_) {}

      try {
        chrome.runtime.sendMessage({ type: 'CAPTURE_DRAG', payload });
      } catch (_) {}
    },
    true
  );

  document.addEventListener(
    'contextmenu',
    (e) => {
      lastContextMeta = extractTargetMeta(e.target);
    },
    true
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'GET_LAST_CONTEXT_META') {
      sendResponse(lastContextMeta);
      return false;
    }
    return false;
  });
})();
