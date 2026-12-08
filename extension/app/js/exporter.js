import { DEFAULT_TEXT_STYLE, EXPORT_CREDIT, getExportCredit } from './state.js';
import { hasMarkdownTable, parseMarkdownBlocks } from './markdown.js';

/**
 * Format a Date in local time as YYMMDD_HHmmss for export filenames.
 */
export function formatLocalTimestamp(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, '0');
  const yy = pad(d.getFullYear() % 100);
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const hh = pad(d.getHours());
  const mi = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  return `${yy}${mm}${dd}_${hh}${mi}${ss}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str) {
  return escapeHtml(str);
}

function sanitizeCssValue(value, fallback) {
  const str = String(value ?? '').trim();
  if (!str || /[;{}<>]/.test(str)) return fallback;
  return str;
}

function sanitizeUrl(url) {
  const str = String(url ?? '').trim();
  if (!str) return '';
  if (str.startsWith('data:image/') || str.startsWith('data:video/')) return str;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch (_) {}
  return '';
}

function renderMarkdownHtml(normalizedText) {
  const blocks = parseMarkdownBlocks(normalizedText);
  return blocks
    .map((block) => {
      if (block.type === 'text') {
        return `<div class="md-text-block">${escapeHtml(block.text)}</div>`;
      }
      const ths = block.headers
        .map((cell, idx) => {
          const align = block.alignments?.[idx];
          const alignStyle =
            align === 'center' || align === 'right' ? ` style="text-align:${align};"` : '';
          return `<th${alignStyle}>${escapeHtml(cell)}</th>`;
        })
        .join('');
      const trs = block.rows
        .map((row) => {
          const tds = row
            .map((cell, idx) => {
              const align = block.alignments?.[idx];
              const alignStyle =
                align === 'center' || align === 'right' ? ` style="text-align:${align};"` : '';
              return `<td${alignStyle}>${escapeHtml(cell)}</td>`;
            })
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');
      return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`;
    })
    .join('');
}

function renderItemHtml(item, offsetX, offsetY) {
  const left = Math.round(item.x - offsetX);
  const top = Math.round(item.y - offsetY);
  const width = Math.max(20, Math.round(item.width));
  const height = Math.max(20, Math.round(item.height));
  const zIndex = Math.max(1, Math.round(item.zIndex || 1));

  const boxStyle = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;z-index:${zIndex};`;

  if (item.type === 'text') {
    const style = item.textStyle || DEFAULT_TEXT_STYLE;
    const fontSize = Math.min(64, Math.max(12, Math.round(Number(style.fontSize) || 16)));
    const fontWeight = style.fontWeight === 'bold' ? 'bold' : 'normal';
    const fontStyle = style.fontStyle === 'italic' ? 'italic' : 'normal';
    const textAlign =
      style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left';
    const color = sanitizeCssValue(style.color, DEFAULT_TEXT_STYLE.color);
    const background = sanitizeCssValue(style.background, DEFAULT_TEXT_STYLE.background);
    const normalizedText = String(item.text || '').replace(/\r\n?/g, '\n');
    const hasTable = hasMarkdownTable(normalizedText);
    const bodyClass = hasTable ? 'board-text-body has-md-table' : 'board-text-body';
    const bodyContent = hasTable ? renderMarkdownHtml(normalizedText) : escapeHtml(normalizedText);

    return `<div class="board-item" data-type="text" style="${boxStyle}">
  <div class="board-item-content" style="border-radius:10px;background:${escapeAttr(background)};">
    <div class="${bodyClass}" style="font-size:${fontSize}px;font-weight:${fontWeight};font-style:${fontStyle};text-align:${textAlign};color:${escapeAttr(color)};">${bodyContent}</div>
  </div>
</div>`;
  }

  if (item.type === 'youtube' && item.embedId) {
    const safeId = escapeAttr(item.embedId);
    const startParam = item.startSeconds > 0 ? `&amp;start=${Math.floor(item.startSeconds)}` : '';
    const embedSrc = `https://www.youtube.com/embed/${safeId}?rel=0&amp;modestbranding=1&amp;playsinline=1&amp;controls=1${startParam}`;
    const openUrl = escapeAttr(sanitizeUrl(item.url) || `https://www.youtube.com/watch?v=${safeId}`);

    return `<div class="board-item" data-type="youtube" style="${boxStyle}">
  <div class="board-item-content">
    <iframe src="${embedSrc}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
    <a class="item-open-chip" href="${openUrl}" target="_blank" rel="noopener noreferrer">YouTube</a>
  </div>
</div>`;
  }

  if (item.type === 'video') {
    const safeSrc = escapeAttr(sanitizeUrl(item.url));
    return `<div class="board-item" data-type="video" style="${boxStyle}">
  <div class="board-item-content">
    <video src="${safeSrc}" controls loop muted playsinline></video>
  </div>
</div>`;
  }

  const safeImgSrc = escapeAttr(sanitizeUrl(item.url));
  const safeSourcePage = sanitizeUrl(item.sourcePageUrl);
  const chipHtml = safeSourcePage
    ? `\n    <a class="item-open-chip" href="${escapeAttr(safeSourcePage)}" target="_blank" rel="noopener noreferrer">Source</a>`
    : '';

  return `<div class="board-item" data-type="image" style="${boxStyle}">
  <div class="board-item-content">
    <img src="${safeImgSrc}" alt="" referrerpolicy="no-referrer" loading="lazy" />${chipHtml}
  </div>
</div>`;
}

/**
 * Serialize the current Pinboard state and credit into a standalone HTML document.
 */
export function exportBoardAsHtml(state, options = {}) {
  const exportedAt = options.exportedAt || new Date().toISOString();
  const lang = options.lang || 'en';
  const credit = getExportCredit(lang);
  const title = options.title || `${credit.app} Export (${exportedAt.slice(0, 10)})`;
  const items = Array.isArray(state?.items) ? [...state.items] : [];
  items.sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  const padding = 40;
  let minX = 0;
  let minY = 0;
  let stageW = 720;
  let stageH = 420;

  if (items.length > 0) {
    minX = Infinity;
    minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of items) {
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + item.width);
      maxY = Math.max(maxY, item.y + item.height);
    }
    stageW = Math.max(360, Math.round(maxX - minX + padding * 2));
    stageH = Math.max(240, Math.round(maxY - minY + padding * 2));
  }

  const offsetX = minX - padding;
  const offsetY = minY - padding;
  const itemsHtml = items.map((item) => renderItemHtml(item, offsetX, offsetY)).join('\n');

  const creditPayload = {
    ...credit,
    exportedAt,
  };
  const embeddedJson = JSON.stringify({ credit: creditPayload, ...state }, null, 2).replace(
    /<\/script/gi,
    '<\\/script'
  );

  return `<!doctype html>
<html lang="${escapeAttr(lang)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="generator" content="${escapeAttr(credit.app)} (${escapeAttr(credit.poweredBy)})" />
    <meta name="author" content="${escapeAttr(credit.author)}" />
    <title>${escapeHtml(title)}</title>
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        min-height: 100%;
        background-color: #111215;
        background-image: radial-gradient(circle, rgba(255, 255, 255, 0.09) 1.1px, transparent 1.1px);
        background-size: 30px 30px;
        color: #f3f4f6;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
      }
      body {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: space-between;
      }
      .pinboard-stage {
        position: relative;
        width: ${stageW}px;
        height: ${stageH}px;
        flex-shrink: 0;
      }
      .board-item {
        position: absolute;
        margin: 0;
        padding: 0;
        overflow: hidden;
      }
      .board-item-content {
        position: relative;
        width: 100%;
        height: 100%;
        overflow: hidden;
      }
      .board-item-content > img,
      .board-item-content > video,
      .board-item-content > iframe {
        display: block;
        width: 100%;
        height: 100%;
        border: 0;
        object-fit: fill;
      }
      .board-text-body {
        width: 100%;
        height: 100%;
        padding: 14px 18px;
        overflow: auto;
        overscroll-behavior: contain;
        line-height: 1.6;
        letter-spacing: -0.01em;
        white-space: pre-wrap;
        word-break: break-word;
        overflow-wrap: anywhere;
      }
      .board-text-body::-webkit-scrollbar {
        width: 10px;
        height: 10px;
      }
      .board-text-body::-webkit-scrollbar-track {
        background: transparent;
        margin: 4px 0;
      }
      .board-text-body::-webkit-scrollbar-corner {
        background: transparent;
      }
      .board-text-body::-webkit-scrollbar-button {
        display: none;
        width: 0;
        height: 0;
      }
      .board-text-body::-webkit-scrollbar-thumb {
        background-color: rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        border: 3px solid transparent;
        background-clip: content-box;
        min-height: 28px;
      }
      .board-item:hover .board-text-body::-webkit-scrollbar-thumb {
        background-color: rgba(255, 255, 255, 0.28);
      }
      .board-text-body::-webkit-scrollbar-thumb:hover {
        background-color: rgba(255, 255, 255, 0.46);
        border-width: 2px;
      }
      .board-text-body::-webkit-scrollbar-thumb:active {
        background-color: rgba(96, 165, 250, 0.72);
        border-width: 2px;
      }
      @supports not selector(::-webkit-scrollbar) {
        .board-text-body {
          scrollbar-width: thin;
          scrollbar-color: rgba(255, 255, 255, 0.26) transparent;
        }
      }
      .board-text-body.has-md-table {
        white-space: normal;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .md-text-block {
        white-space: pre-wrap;
        word-break: break-word;
        overflow-wrap: anywhere;
      }
      .md-table-wrap {
        width: 100%;
        overflow-x: auto;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(17, 18, 21, 0.35);
      }
      .md-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.92em;
        line-height: 1.45;
      }
      .md-table th,
      .md-table td {
        padding: 6px 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        text-align: left;
        vertical-align: top;
        word-break: break-word;
      }
      .md-table th {
        font-weight: 600;
        background: rgba(255, 255, 255, 0.08);
        color: #f9fafb;
      }
      .md-table tbody tr:nth-child(even) {
        background: rgba(255, 255, 255, 0.03);
      }
      .item-open-chip {
        position: absolute;
        top: 8px;
        right: 8px;
        padding: 3px 8px;
        border-radius: 6px;
        background: rgba(17, 18, 21, 0.82);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f3f4f6;
        font-size: 11px;
        text-decoration: none;
        opacity: 0;
        transition: opacity 0.15s ease;
      }
      .board-item:hover .item-open-chip {
        opacity: 1;
      }
      .pinboard-credit {
        position: fixed;
        right: 14px;
        bottom: 12px;
        padding: 6px 10px;
        border-radius: 8px;
        background: rgba(24, 26, 32, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #9ca3af;
        font-size: 11px;
        backdrop-filter: blur(8px);
      }
      .pinboard-credit strong {
        color: #f3f4f6;
      }
    </style>
  </head>
  <body>
    <main class="pinboard-stage">
${itemsHtml}
    </main>
    <footer class="pinboard-credit">
      <strong>${escapeHtml(credit.app)}</strong> · ${escapeHtml(credit.description)} · ${escapeHtml(credit.author)} (${escapeHtml(credit.license)}) · ${escapeHtml(exportedAt.slice(0, 10))}
    </footer>
    <script type="application/json" id="pinboard-data">
${embeddedJson}
    </script>
  </body>
</html>
`;
}

const DEFAULT_PNG_PADDING = 40;
const DEFAULT_PNG_MAX_SCALE = 2;
const DEFAULT_PNG_MAX_DIM = 8192;
const DEFAULT_PNG_MAX_PIXELS = 40_000_000;
const CANVAS_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif';

/**
 * Compute world bounding box and clamped high-DPI pixel dimensions for PNG capture.
 */
export function computeCaptureBounds(items, options = {}) {
  const padding = Number.isFinite(options.padding) ? options.padding : DEFAULT_PNG_PADDING;
  const maxScale = Number.isFinite(options.maxScale) ? options.maxScale : DEFAULT_PNG_MAX_SCALE;
  const maxDim = Number.isFinite(options.maxDim) ? options.maxDim : DEFAULT_PNG_MAX_DIM;
  const maxPixels = Number.isFinite(options.maxPixels) ? options.maxPixels : DEFAULT_PNG_MAX_PIXELS;

  const list = Array.isArray(items) ? items : [];
  let minX = 0;
  let minY = 0;
  let stageW = 720;
  let stageH = 420;

  if (list.length > 0) {
    minX = Infinity;
    minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const item of list) {
      const x = Number(item?.x) || 0;
      const y = Number(item?.y) || 0;
      const w = Math.max(20, Number(item?.width) || 20);
      const h = Math.max(20, Number(item?.height) || 20);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    }

    stageW = Math.max(320, Math.ceil(maxX - minX + padding * 2));
    stageH = Math.max(200, Math.ceil(maxY - minY + padding * 2));
  }

  const dimScale = Math.min(maxDim / stageW, maxDim / stageH);
  const areaScale = Math.sqrt(maxPixels / (stageW * stageH));
  const scale = Math.max(0.05, Math.min(maxScale, dimScale, areaScale));

  const pixelW = Math.min(maxDim, Math.max(1, Math.floor(stageW * scale + 1e-6)));
  const pixelH = Math.min(maxDim, Math.max(1, Math.floor(stageH * scale + 1e-6)));

  return {
    offsetX: minX - padding,
    offsetY: minY - padding,
    stageW,
    stageH,
    scale,
    pixelW,
    pixelH,
  };
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapCanvasTextLines(ctx, text, maxWidth) {
  const limit = Math.max(24, maxWidth);
  const paragraphs = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const lines = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }

    let current = '';
    const tokens = para.split(/(\s+)/);
    for (const token of tokens) {
      if (!token) continue;
      const candidate = current + token;
      if (ctx.measureText(candidate).width <= limit) {
        current = candidate;
        continue;
      }

      if (current.trimEnd()) {
        lines.push(current.trimEnd());
        current = '';
      }

      const trimmedToken = token.trimStart();
      if (!trimmedToken) continue;

      if (ctx.measureText(trimmedToken).width <= limit) {
        current = trimmedToken;
      } else {
        let chunk = '';
        for (const ch of trimmedToken) {
          const nextChunk = chunk + ch;
          if (chunk && ctx.measureText(nextChunk).width > limit) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk = nextChunk;
          }
        }
        current = chunk;
      }
    }

    if (current) {
      lines.push(current.trimEnd());
    }
  }

  return lines;
}

function loadImageElement(src, crossOrigin = null, timeoutMs = 10000) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (crossOrigin) {
      img.crossOrigin = crossOrigin;
    }
    img.referrerPolicy = 'no-referrer';
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = src;
  });
}

async function resolveCanvasImage(url, options = {}) {
  const safeUrl = sanitizeUrl(url);
  if (!safeUrl) return null;

  if (safeUrl.startsWith('data:image/')) {
    return loadImageElement(safeUrl);
  }

  if (typeof options.fetchImageDataUrl === 'function') {
    try {
      const dataUrl = await options.fetchImageDataUrl(safeUrl);
      if (dataUrl) {
        const img = await loadImageElement(dataUrl);
        if (img) return img;
      }
    } catch {
      // Fallback below
    }
  }

  return loadImageElement(safeUrl, 'anonymous');
}

function tryCaptureVideoFrame(videoEl) {
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
    return null;
  }
  try {
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = videoEl.videoWidth;
    tempCanvas.height = videoEl.videoHeight;
    const tempCtx = tempCanvas.getContext('2d');
    if (!tempCtx) return null;
    tempCtx.drawImage(videoEl, 0, 0, tempCanvas.width, tempCanvas.height);
    // Verify canvas is untainted before copying to the main export canvas.
    tempCanvas.toDataURL('image/png');
    return tempCanvas;
  } catch {
    return null;
  }
}

function truncateCanvasText(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (!str || maxWidth <= 12) return '';
  if (ctx.measureText(str).width <= maxWidth) return str;
  const ellipsis = '…';
  let out = '';
  for (const ch of str) {
    if (ctx.measureText(out + ch + ellipsis).width > maxWidth) break;
    out += ch;
  }
  return out ? out + ellipsis : ellipsis;
}

function drawFallbackCard(ctx, box, badge, sublabel) {
  const { x, y, width, height } = box;
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, 8);
  ctx.fillStyle = '#1b1d24';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();
  ctx.clip();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e5e7eb';
  ctx.font = `600 13px ${CANVAS_FONT_FAMILY}`;
  const centerY = sublabel ? y + height / 2 - 9 : y + height / 2;
  ctx.fillText(badge, x + width / 2, centerY);

  if (sublabel && width > 60 && height > 44) {
    ctx.fillStyle = '#9ca3af';
    ctx.font = `400 11px ${CANVAS_FONT_FAMILY}`;
    let display = sublabel;
    try {
      display = new URL(sublabel).hostname + new URL(sublabel).pathname;
    } catch {
      display = String(sublabel);
    }
    ctx.fillText(truncateCanvasText(ctx, display, width - 24), x + width / 2, centerY + 18);
  }
  ctx.restore();
}

function drawYouTubeCard(ctx, item, box, thumbImg) {
  const { x, y, width, height } = box;
  if (!thumbImg) {
    drawFallbackCard(ctx, box, 'YouTube', item.url || item.embedId || '');
    return;
  }

  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, 8);
  ctx.clip();
  ctx.drawImage(thumbImg, x, y, width, height);

  // Play button overlay
  const badgeW = Math.min(54, Math.max(32, width * 0.2));
  const badgeH = Math.round(badgeW * 0.7);
  const bx = x + (width - badgeW) / 2;
  const by = y + (height - badgeH) / 2;
  drawRoundedRect(ctx, bx, by, badgeW, badgeH, Math.min(10, badgeH * 0.28));
  ctx.fillStyle = 'rgba(239, 68, 68, 0.92)';
  ctx.fill();

  const triSize = Math.max(6, badgeH * 0.28);
  const cx = x + width / 2 + triSize * 0.14;
  const cy = y + height / 2;
  ctx.beginPath();
  ctx.moveTo(cx - triSize * 0.65, cy - triSize * 0.75);
  ctx.lineTo(cx + triSize * 0.85, cy);
  ctx.lineTo(cx - triSize * 0.65, cy + triSize * 0.75);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawTextCard(ctx, item, box) {
  const { x, y, width, height } = box;
  const style = item.textStyle || DEFAULT_TEXT_STYLE;
  const fontSize = Math.min(64, Math.max(12, Math.round(Number(style.fontSize) || 16)));
  const fontWeight = style.fontWeight === 'bold' ? 'bold' : 'normal';
  const fontStyle = style.fontStyle === 'italic' ? 'italic' : 'normal';
  const textAlign =
    style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left';
  const color = sanitizeCssValue(style.color, DEFAULT_TEXT_STYLE.color);
  const background = sanitizeCssValue(style.background, DEFAULT_TEXT_STYLE.background);

  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, 10);
  ctx.fillStyle = background;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();
  ctx.clip();

  const padX = 18;
  const padY = 14;
  const lineHeight = fontSize * 1.6;
  const rawText = item.text || '';

  if (!hasMarkdownTable(rawText)) {
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${CANVAS_FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.textBaseline = 'top';
    ctx.textAlign = textAlign;

    const lines = wrapCanvasTextLines(ctx, rawText, width - padX * 2);
    let anchorX = x + padX;
    if (textAlign === 'center') {
      anchorX = x + width / 2;
    } else if (textAlign === 'right') {
      anchorX = x + width - padX;
    }

    let cursorY = y + padY;
    const maxBottom = y + height - padY * 0.5;
    for (const line of lines) {
      if (cursorY > maxBottom) break;
      ctx.fillText(line, anchorX, cursorY);
      cursorY += lineHeight;
    }
    ctx.restore();
    return;
  }

  let cursorY = y + padY;
  const maxBottom = y + height - padY * 0.5;
  const contentW = Math.max(80, width - padX * 2);
  const blocks = parseMarkdownBlocks(rawText);

  for (const block of blocks) {
    if (cursorY > maxBottom) break;
    if (block.type === 'text') {
      ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${CANVAS_FONT_FAMILY}`;
      ctx.fillStyle = color;
      ctx.textBaseline = 'top';
      ctx.textAlign = textAlign;
      const lines = wrapCanvasTextLines(ctx, block.text, contentW);
      let anchorX = x + padX;
      if (textAlign === 'center') anchorX = x + width / 2;
      else if (textAlign === 'right') anchorX = x + width - padX;
      for (const line of lines) {
        if (cursorY > maxBottom) break;
        ctx.fillText(line, anchorX, cursorY);
        cursorY += lineHeight;
      }
      cursorY += 10;
      continue;
    }

    const colCount = block.headers.length;
    const cellFontSize = Math.max(11, Math.round(fontSize * 0.9));
    const cellLineHeight = cellFontSize * 1.45;
    const cellPadX = 8;
    const cellPadY = 6;
    const allRows = [block.headers, ...block.rows];

    ctx.font = `600 ${cellFontSize}px ${CANVAS_FONT_FAMILY}`;
    const naturalWidths = new Array(colCount).fill(40);
    for (let r = 0; r < allRows.length; r += 1) {
      ctx.font =
        r === 0
          ? `600 ${cellFontSize}px ${CANVAS_FONT_FAMILY}`
          : `400 ${cellFontSize}px ${CANVAS_FONT_FAMILY}`;
      for (let c = 0; c < colCount; c += 1) {
        const w = ctx.measureText(allRows[r][c] || '').width + cellPadX * 2 + 4;
        if (w > naturalWidths[c]) naturalWidths[c] = w;
      }
    }

    const totalNatural = naturalWidths.reduce((s, w) => s + w, 0);
    const minColW = Math.min(44, contentW / colCount);
    let colWidths = naturalWidths.map((w) => (w / Math.max(1, totalNatural)) * contentW);
    colWidths = colWidths.map((w) => Math.max(minColW, w));
    const scaledSum = colWidths.reduce((s, w) => s + w, 0);
    if (scaledSum > 0) {
      colWidths = colWidths.map((w) => (w / scaledSum) * contentW);
    }

    for (let r = 0; r < allRows.length; r += 1) {
      if (cursorY > maxBottom) break;
      const isHeader = r === 0;
      ctx.font =
        isHeader
          ? `600 ${cellFontSize}px ${CANVAS_FONT_FAMILY}`
          : `${fontStyle} ${fontWeight} ${cellFontSize}px ${CANVAS_FONT_FAMILY}`;

      const rowWrapped = [];
      let maxRowLines = 1;
      for (let c = 0; c < colCount; c += 1) {
        const lines = wrapCanvasTextLines(ctx, allRows[r][c] || '', Math.max(16, colWidths[c] - cellPadX * 2));
        const safeLines = lines.length > 0 ? lines : [''];
        rowWrapped.push(safeLines);
        if (safeLines.length > maxRowLines) maxRowLines = safeLines.length;
      }

      const rowH = maxRowLines * cellLineHeight + cellPadY * 2;
      let cellX = x + padX;
      for (let c = 0; c < colCount; c += 1) {
        const cw = colWidths[c];
        ctx.fillStyle = isHeader
          ? 'rgba(255, 255, 255, 0.08)'
          : r % 2 === 0
            ? 'rgba(255, 255, 255, 0.03)'
            : 'rgba(17, 18, 21, 0.35)';
        ctx.fillRect(cellX, cursorY, cw, rowH);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(cellX, cursorY, cw, rowH);

        const colAlign = block.alignments?.[c] || 'left';
        ctx.fillStyle = isHeader ? '#f9fafb' : color;
        ctx.textBaseline = 'top';
        ctx.textAlign = colAlign;
        let textX = cellX + cellPadX;
        if (colAlign === 'center') textX = cellX + cw / 2;
        else if (colAlign === 'right') textX = cellX + cw - cellPadX;

        let lineY = cursorY + cellPadY;
        for (const line of rowWrapped[c]) {
          ctx.fillText(line, textX, lineY);
          lineY += cellLineHeight;
        }
        cellX += cw;
      }
      cursorY += rowH;
    }
    cursorY += 10;
  }
  ctx.restore();
}

/**
 * Render the full board layout (background, grid, cards, credit) onto a high-DPI canvas PNG Blob.
 */
export async function exportBoardAsPngBlob(state, options = {}) {
  const exportedAt = options.exportedAt || new Date().toISOString();
  const rawItems = Array.isArray(state?.items) ? [...state.items] : [];
  const items = rawItems.sort((a, b) => (a.zIndex || 1) - (b.zIndex || 1));

  const { offsetX, offsetY, stageW, stageH, scale, pixelW, pixelH } =
    computeCaptureBounds(items, options);

  const canvas = document.createElement('canvas');
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  ctx.scale(scale, scale);

  // 1. Background fill
  ctx.fillStyle = '#111215';
  ctx.fillRect(0, 0, stageW, stageH);

  // 2. 30px dot grid aligned to world coordinates
  const gridStep = 30;
  const startDotX = ((-offsetX % gridStep) + gridStep) % gridStep;
  const startDotY = ((-offsetY % gridStep) + gridStep) % gridStep;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.beginPath();
  for (let gx = startDotX; gx <= stageW; gx += gridStep) {
    for (let gy = startDotY; gy <= stageH; gy += gridStep) {
      ctx.moveTo(gx + 1.1, gy);
      ctx.arc(gx, gy, 1.1, 0, Math.PI * 2);
    }
  }
  ctx.fill();

  // 3. Pre-load image/video assets cleanly before sequential z-order compositing
  const preparedAssets = await Promise.all(
    items.map(async (item) => {
      if (item.type === 'text') return null;

      if (item.type === 'youtube' && item.embedId) {
        const safeId = encodeURIComponent(String(item.embedId));
        const hq = await resolveCanvasImage(
          `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`,
          options
        );
        if (hq) return hq;
        return resolveCanvasImage(`https://i.ytimg.com/vi/${safeId}/mqdefault.jpg`, options);
      }

      if (item.type === 'video') {
        const videoEl =
          typeof options.findVideoElement === 'function' ? options.findVideoElement(item) : null;
        return tryCaptureVideoFrame(videoEl);
      }

      return resolveCanvasImage(item.url, options);
    })
  );

  // 4. Draw cards in z-index order
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const box = {
      x: Math.round((Number(item.x) || 0) - offsetX),
      y: Math.round((Number(item.y) || 0) - offsetY),
      width: Math.max(20, Math.round(Number(item.width) || 20)),
      height: Math.max(20, Math.round(Number(item.height) || 20)),
    };

    if (item.type === 'text') {
      drawTextCard(ctx, item, box);
    } else if (item.type === 'youtube') {
      drawYouTubeCard(ctx, item, box, preparedAssets[i]);
    } else if (item.type === 'video') {
      const frame = preparedAssets[i];
      if (frame) {
        ctx.save();
        drawRoundedRect(ctx, box.x, box.y, box.width, box.height, 8);
        ctx.clip();
        ctx.drawImage(frame, box.x, box.y, box.width, box.height);
        ctx.restore();
      } else {
        drawFallbackCard(ctx, box, 'VIDEO', item.url || '');
      }
    } else {
      const img = preparedAssets[i];
      if (img) {
        ctx.save();
        drawRoundedRect(ctx, box.x, box.y, box.width, box.height, 8);
        ctx.clip();
        ctx.drawImage(img, box.x, box.y, box.width, box.height);
        ctx.restore();
      } else {
        drawFallbackCard(ctx, box, 'IMAGE', item.url || '');
      }
    }
  }

  // 5. Bottom-right credit pill matching HTML export
  const credit = getExportCredit(options.lang);
  const creditText = `${credit.app} · ${credit.description} · ${credit.author} (${credit.license}) · ${exportedAt.slice(0, 10)}`;
  ctx.save();
  ctx.font = `500 11px ${CANVAS_FONT_FAMILY}`;
  const maxPillW = Math.max(120, stageW - 28);
  const label = truncateCanvasText(ctx, creditText, maxPillW - 20);
  const textW = ctx.measureText(label).width;
  const pillW = Math.min(maxPillW, textW + 20);
  const pillH = 24;
  const pillX = stageW - pillW - 14;
  const pillY = stageH - pillH - 12;

  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 8);
  ctx.fillStyle = 'rgba(24, 26, 32, 0.86)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  ctx.fillStyle = '#9ca3af';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, pillX + 10, pillY + pillH / 2 + 0.5);
  ctx.restore();

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to encode PNG image.'));
        }
      },
      'image/png'
    );
  });
}
