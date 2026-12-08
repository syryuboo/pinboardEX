function padRow(cells, colCount) {
  const row = Array.isArray(cells) ? cells.slice(0, colCount) : [];
  while (row.length < colCount) row.push('');
  return row;
}

function splitMarkdownRow(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || !trimmed.includes('|')) return null;

  let inner = trimmed;
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|') && !inner.endsWith('\\|')) {
    inner = inner.slice(0, -1);
  }

  const cells = [];
  let current = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseSeparatorRow(line) {
  const cells = splitMarkdownRow(line);
  if (!cells || cells.length < 2) return null;

  const alignments = [];
  for (const cell of cells) {
    const token = cell.trim();
    if (!/^:?-{2,}:?$/.test(token)) return null;
    if (token.startsWith(':') && token.endsWith(':')) {
      alignments.push('center');
    } else if (token.endsWith(':')) {
      alignments.push('right');
    } else {
      alignments.push('left');
    }
  }
  return alignments;
}

/**
 * Normalize cell content for a single-line Markdown table cell.
 */
export function escapeMarkdownCell(text) {
  return String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

/**
 * Convert 2D rows (and optional column alignments) into a GitHub-flavored Markdown table.
 */
export function rowsToMarkdownTable(rows, alignments = null) {
  if (!Array.isArray(rows) || rows.length < 2) return '';
  const colCount = rows.reduce(
    (max, r) => Math.max(max, Array.isArray(r) ? r.length : 0),
    0
  );
  if (colCount < 2) return '';

  const normalizedRows = rows.map((row) =>
    padRow(row, colCount).map((cell) => escapeMarkdownCell(cell))
  );
  const nonEmptyCount = normalizedRows.reduce(
    (sum, r) => sum + r.filter((c) => c.length > 0).length,
    0
  );
  if (nonEmptyCount < 2) return '';

  const headerLine = `| ${normalizedRows[0].join(' | ')} |`;
  const sepCells = Array.from({ length: colCount }, (_, idx) => {
    const align = alignments?.[idx];
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    return '---';
  });
  const sepLine = `| ${sepCells.join(' | ')} |`;
  const bodyLines = normalizedRows.slice(1).map((row) => `| ${row.join(' | ')} |`);
  return [headerLine, sepLine, ...bodyLines].join('\n');
}

/**
 * Parse text into ordered `{ type: 'text', text }` and `{ type: 'table', headers, alignments, rows }` blocks.
 */
export function parseMarkdownBlocks(text) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks = [];
  let textLines = [];

  const flushTextLines = () => {
    while (textLines.length > 0 && !textLines[0].trim()) textLines.shift();
    while (textLines.length > 0 && !textLines[textLines.length - 1].trim()) textLines.pop();
    if (textLines.length === 0) return;
    blocks.push({ type: 'text', text: textLines.join('\n') });
    textLines = [];
  };

  let i = 0;
  while (i < lines.length) {
    if (i + 2 < lines.length) {
      const headerCells = splitMarkdownRow(lines[i]);
      const sepAlignments = parseSeparatorRow(lines[i + 1]);
      if (
        headerCells &&
        sepAlignments &&
        headerCells.length >= 2 &&
        headerCells.length === sepAlignments.length
      ) {
        const colCount = headerCells.length;
        const bodyRows = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowLine = lines[j];
          if (!rowLine.trim()) break;
          const rowCells = splitMarkdownRow(rowLine);
          if (!rowCells || rowCells.length < 2) break;
          bodyRows.push(padRow(rowCells, colCount));
          j += 1;
        }
        if (bodyRows.length >= 1) {
          flushTextLines();
          blocks.push({
            type: 'table',
            headers: padRow(headerCells, colCount),
            alignments: sepAlignments,
            rows: bodyRows,
          });
          i = j;
          continue;
        }
      }
    }

    textLines.push(lines[i]);
    i += 1;
  }

  flushTextLines();
  return blocks;
}

/**
 * Return true if the given text contains at least one valid Markdown table block.
 */
export function hasMarkdownTable(text) {
  return parseMarkdownBlocks(text).some((block) => block.type === 'table');
}

/**
 * Convert multi-line tab-separated text (Excel / Google Sheets copy) into a Markdown table.
 */
export function tsvToMarkdownTable(text) {
  if (!text || typeof text !== 'string') return null;
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.length > 0);

  if (lines.length < 2) return null;
  if (!lines.every((line) => line.includes('\t'))) return null;

  const rows = lines.map((line) => line.split('\t').map((cell) => cell.trim()));
  const colCounts = new Set(rows.map((r) => r.length));
  if (colCounts.size !== 1) return null;
  const colCount = rows[0].length;
  if (colCount < 2) return null;

  const looksLikeUrlOnly = rows.every((r) =>
    r.every((cell) => !cell || /^(?:https?|data|blob):/i.test(cell))
  );
  if (looksLikeUrlOnly) return null;

  const md = rowsToMarkdownTable(rows);
  return md || null;
}
