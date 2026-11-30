const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.bmp']);

function parseTimeStringToSeconds(raw) {
  if (!raw) return 0;
  const trimmed = String(raw).trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  const match = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
  if (!match) return 0;
  const hours = Number.parseInt(match[1] || '0', 10);
  const mins = Number.parseInt(match[2] || '0', 10);
  const secs = Number.parseInt(match[3] || '0', 10);
  return hours * 3600 + mins * 60 + secs;
}

function safeUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed);
  } catch (_) {
    return null;
  }
}

function getPathExtension(urlStr) {
  const parsed = safeUrl(urlStr);
  if (!parsed) return '';
  const pathname = parsed.pathname.toLowerCase();
  const dotIdx = pathname.lastIndexOf('.');
  if (dotIdx === -1) return '';
  return pathname.slice(dotIdx);
}

function parsePixelSize(value) {
  if (value === null || value === undefined) return null;
  const match = String(value).trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
  if (!match) return null;
  const num = Number.parseFloat(match[1]);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

/**
 * Parse a YouTube URL into embed ID, Shorts flag, and start timestamp.
 */
export function parseYouTubeUrl(url) {
  const parsed = safeUrl(url);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const parts = parsed.pathname.split('/').filter(Boolean);
  let embedId = null;
  let isShorts = false;

  if (host === 'youtu.be') {
    embedId = parts[0] || null;
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    if (parts[0] === 'watch' || parsed.pathname === '/watch') {
      embedId = parsed.searchParams.get('v');
    } else if (parts[0] === 'shorts' && parts[1]) {
      embedId = parts[1];
      isShorts = true;
    } else if ((parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') && parts[1]) {
      embedId = parts[1];
    }
  }

  if (!embedId || !/^[a-zA-Z0-9_-]{6,20}$/.test(embedId)) {
    return null;
  }

  const startRaw = parsed.searchParams.get('t') || parsed.searchParams.get('start');
  const startSeconds = parseTimeStringToSeconds(startRaw);
  const canonicalUrl = isShorts
    ? `https://www.youtube.com/shorts/${embedId}`
    : `https://www.youtube.com/watch?v=${embedId}${startSeconds > 0 ? `&t=${startSeconds}s` : ''}`;

  return {
    embedId,
    isShorts,
    startSeconds,
    canonicalUrl,
  };
}

export function isDirectVideoUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('data:video/')) return true;
  return VIDEO_EXTENSIONS.has(getPathExtension(url));
}

export function isLikelyImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('data:image/')) return true;
  if (IMAGE_EXTENSIONS.has(getPathExtension(url))) return true;
  const parsed = safeUrl(url);
  return Boolean(parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:'));
}

export function isSingleUrlText(str) {
  if (!str || typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  const parsed = safeUrl(trimmed);
  return Boolean(
    parsed &&
      (parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'data:' ||
        parsed.protocol === 'blob:')
  );
}

function firstUriLine(uriList) {
  if (!uriList || typeof uriList !== 'string') return '';
  const lines = uriList
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  return lines[0] || '';
}

const BLOCK_TEXT_SELECTOR =
  'p, div, li, h1, h2, h3, h4, h5, h6, figcaption, blockquote, tr, section, article, pre';

function extractPlainTextFromHtmlDoc(doc) {
  if (!doc?.body) return '';
  const clone = doc.body.cloneNode(true);
  clone.querySelectorAll('img, video, source, svg, script, style, noscript').forEach((el) => {
    el.remove();
  });
  clone.querySelectorAll('br').forEach((br) => {
    br.replaceWith('\n');
  });
  clone.querySelectorAll(BLOCK_TEXT_SELECTOR).forEach((block) => {
    block.prepend('\n');
    block.append('\n');
  });
  return (clone.textContent || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extract one or more media/text descriptors from HTML clipboard/drop payload.
 * When images/videos and text coexist, returns them as separate items.
 */
export function extractItemsFromHtml(htmlString) {
  if (!htmlString || typeof htmlString !== 'string') return [];
  const doc = new DOMParser().parseFromString(htmlString, 'text/html');
  const items = [];
  const seenMediaKeys = new Set();

  doc.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src')?.trim() || '';
    if (!src) return;

    const width = parsePixelSize(img.style?.width) || parsePixelSize(img.getAttribute('width'));
    const height = parsePixelSize(img.style?.height) || parsePixelSize(img.getAttribute('height'));
    if (width === 1 && height === 1) return;

    const anchor = img.closest('a[href]');
    const anchorHref = anchor?.getAttribute('href')?.trim() || '';
    const anchorYt = anchorHref ? parseYouTubeUrl(anchorHref) : null;

    if (anchorYt) {
      const key = `yt:${anchorYt.embedId}`;
      if (seenMediaKeys.has(key)) return;
      seenMediaKeys.add(key);
      items.push({
        type: 'youtube',
        url: anchorYt.canonicalUrl,
        embedId: anchorYt.embedId,
        isShorts: anchorYt.isShorts,
        startSeconds: anchorYt.startSeconds,
        width: anchorYt.isShorts ? 270 : 480,
        height: anchorYt.isShorts ? 480 : 270,
        candidateUrls: [anchorHref, anchorYt.canonicalUrl, src].filter(Boolean),
      });
      return;
    }

    if (seenMediaKeys.has(src)) return;
    seenMediaKeys.add(src);
    items.push({
      type: 'image',
      url: src,
      width,
      height,
      candidateUrls: [src, anchorHref].filter(Boolean),
    });
  });

  doc.querySelectorAll('video').forEach((video) => {
    const sourceEl = video.querySelector('source[src]');
    const src = (video.getAttribute('src') || sourceEl?.getAttribute('src') || '').trim();
    if (!src || seenMediaKeys.has(src)) return;
    seenMediaKeys.add(src);

    const anchor = video.closest('a[href]');
    const anchorHref = anchor?.getAttribute('href')?.trim() || '';
    const width = parsePixelSize(video.style?.width) || parsePixelSize(video.getAttribute('width'));
    const height = parsePixelSize(video.style?.height) || parsePixelSize(video.getAttribute('height'));
    items.push({
      type: 'video',
      url: src,
      width,
      height,
      candidateUrls: [src, anchorHref].filter(Boolean),
    });
  });

  if (items.length === 0) {
    const anchor = doc.querySelector('a[href]');
    const anchorHref = anchor?.getAttribute('href')?.trim() || '';
    const anchorYt = anchorHref ? parseYouTubeUrl(anchorHref) : null;
    if (anchorHref) {
      const bodyText = doc.body?.textContent?.trim() || '';
      const anchorText = anchor?.textContent?.trim() || '';
      const isStandaloneLink = Boolean(
        anchorYt || isDirectVideoUrl(anchorHref) || (bodyText && bodyText === anchorText)
      );
      if (isStandaloneLink) {
        const parsed = parsePlainInput(anchorHref);
        if (parsed) return [parsed];
      }
    }

    const htmlText = extractPlainTextFromHtmlDoc(doc);
    if (htmlText) {
      return [
        {
          type: 'text',
          text: htmlText,
          url: '',
          width: null,
          height: null,
          candidateUrls: [],
        },
      ];
    }
    return [];
  }

  const htmlText = extractPlainTextFromHtmlDoc(doc);
  if (htmlText) {
    const mediaUrls = new Set(items.flatMap((it) => [it.url, ...(it.candidateUrls || [])]).filter(Boolean));
    if (!mediaUrls.has(htmlText)) {
      items.push({
        type: 'text',
        text: htmlText,
        url: '',
        width: null,
        height: null,
        candidateUrls: [],
      });
    }
  }

  return items;
}

/**
 * Extract first image, video, or anchor metadata from HTML clipboard/drop payload.
 */
export function extractFromHtml(htmlString) {
  return extractItemsFromHtml(htmlString)[0] || null;
}

export function parsePlainInput(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (isSingleUrlText(trimmed)) {
    if (trimmed.startsWith('blob:')) {
      return { error: 'BLOB_URL_UNSUPPORTED', url: trimmed, candidateUrls: [trimmed] };
    }

    const yt = parseYouTubeUrl(trimmed);
    if (yt) {
      return {
        type: 'youtube',
        url: yt.canonicalUrl,
        embedId: yt.embedId,
        isShorts: yt.isShorts,
        startSeconds: yt.startSeconds,
        width: yt.isShorts ? 270 : 480,
        height: yt.isShorts ? 480 : 270,
        candidateUrls: [trimmed, yt.canonicalUrl],
      };
    }

    if (isDirectVideoUrl(trimmed)) {
      return {
        type: 'video',
        url: trimmed,
        width: null,
        height: null,
        candidateUrls: [trimmed],
      };
    }

    if (isLikelyImageUrl(trimmed)) {
      return {
        type: 'image',
        url: trimmed,
        width: null,
        height: null,
        candidateUrls: [trimmed],
      };
    }
  }

  return {
    type: 'text',
    text: trimmed,
    url: '',
    width: null,
    height: null,
    candidateUrls: [],
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일을 읽을 수 없습니다.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Parse Drag & Drop or Clipboard DataTransfer into one or more descriptors.
 * Mixed image + text selections are split into separate media and text items.
 */
export async function parseDataTransferItems(dataTransfer) {
  if (!dataTransfer) return [];

  let customMeta = null;
  try {
    const rawMeta = dataTransfer.getData('application/x-pinboard-meta');
    if (rawMeta) {
      customMeta = JSON.parse(rawMeta);
    }
  } catch (_) {}

  const html = dataTransfer.getData('text/html');
  const uriList = dataTransfer.getData('text/uri-list');
  const plain = dataTransfer.getData('text/plain');
  const plainTrimmed = (plain || '').trim();

  const candidates = [];
  if (customMeta?.url) candidates.push(customMeta.url);

  let results = [];
  if (html) {
    const htmlItems = extractItemsFromHtml(html);
    const mediaItems = htmlItems.filter((item) => item.type !== 'text');
    const htmlTextItem = htmlItems.find((item) => item.type === 'text') || null;

    if (mediaItems.length > 0) {
      results = [...mediaItems];
      const mediaUrlSet = new Set(
        mediaItems.flatMap((it) => [it.url, ...(it.candidateUrls || [])]).filter(Boolean)
      );
      if (plainTrimmed && !mediaUrlSet.has(plainTrimmed) && !isSingleUrlText(plainTrimmed)) {
        results.push({
          type: 'text',
          text: plainTrimmed,
          url: '',
          width: null,
          height: null,
          candidateUrls: [],
        });
      } else if (htmlTextItem) {
        results.push(htmlTextItem);
      }
    } else if (htmlTextItem && !uriList) {
      results = plainTrimmed && !isSingleUrlText(plainTrimmed)
        ? [
            {
              type: 'text',
              text: plainTrimmed,
              url: '',
              width: null,
              height: null,
              candidateUrls: [],
            },
          ]
        : [htmlTextItem];
    } else if (htmlItems.length > 0) {
      results = htmlItems;
    }
  }

  const uriCandidate = firstUriLine(uriList);
  if (results.length === 0 && uriCandidate && (!plainTrimmed || plainTrimmed === uriCandidate)) {
    const parsedUri = parsePlainInput(uriCandidate);
    if (parsedUri) results = [parsedUri];
  }

  if (results.length === 0 && dataTransfer.files && dataTransfer.files.length > 0) {
    const fileItems = [];
    for (const file of Array.from(dataTransfer.files)) {
      if (file.type.startsWith('image/')) {
        const dataUrl = await readFileAsDataUrl(file);
        fileItems.push({
          type: 'image',
          url: dataUrl,
          width: null,
          height: null,
          candidateUrls: [],
        });
      } else if (file.type.startsWith('video/')) {
        const dataUrl = await readFileAsDataUrl(file);
        fileItems.push({
          type: 'video',
          url: dataUrl,
          width: null,
          height: null,
          candidateUrls: [],
        });
      }
    }
    if (fileItems.length > 0) {
      results = fileItems;
      if (plainTrimmed && !isSingleUrlText(plainTrimmed)) {
        results.push({
          type: 'text',
          text: plainTrimmed,
          url: '',
          width: null,
          height: null,
          candidateUrls: [],
        });
      }
    }
  }

  if (results.length === 0 && plainTrimmed) {
    const parsedPlain = parsePlainInput(plain);
    if (parsedPlain) results = [parsedPlain];
  }

  if (results.length === 0 && customMeta?.url) {
    const parsedMeta = parsePlainInput(customMeta.url);
    if (parsedMeta) results = [parsedMeta];
  }

  if (results.length === 0) return [];

  const mediaCount = results.filter((item) => item.type !== 'text').length;

  return results.map((parsed) => {
    if (parsed.error) return parsed;
    if (parsed.url?.startsWith('blob:')) {
      return { error: 'BLOB_URL_UNSUPPORTED', url: parsed.url, candidateUrls: [parsed.url] };
    }
    if (parsed.type === 'text') {
      return parsed;
    }

    const candidateUrls = Array.from(
      new Set([...(parsed.candidateUrls || []), ...candidates, parsed.url].filter(Boolean))
    );

    const matchesMeta =
      customMeta &&
      customMeta.width > 0 &&
      customMeta.height > 0 &&
      (mediaCount === 1 || candidateUrls.includes(customMeta.url));

    if (matchesMeta) {
      return {
        ...parsed,
        width: customMeta.width,
        height: customMeta.height,
        naturalWidth: customMeta.naturalWidth || parsed.naturalWidth || 0,
        naturalHeight: customMeta.naturalHeight || parsed.naturalHeight || 0,
        sourcePageUrl: customMeta.sourcePageUrl || parsed.sourcePageUrl || '',
        candidateUrls,
      };
    }

    return {
      ...parsed,
      candidateUrls,
    };
  });
}

/**
 * Parse Drag & Drop or Clipboard DataTransfer into the primary descriptor.
 */
export async function parseDataTransfer(dataTransfer) {
  const items = await parseDataTransferItems(dataTransfer);
  return items[0] || null;
}
