// Works out a document's headings from how its lines of text look, for files that don't
// say what their headings are. It's a guess: headings are short lines that are larger or
// bolder than most of the text, or numbered like "2.1".
//
// Lines are { page, y, end, left, right, height, size, bold, text }: y is a fraction of the
// page's height, end is y for the last character if a split word runs on to another line, and the rest is in points; height is the page's. `usage` maps each text size to [characters, bold characters] in the file.
const LONGEST = 160, MOST_LINES = 3, PER_PAGE = 6;
const LARGER = 1.12;
const CAPTION = /^(?:(?:fig(?:ure)?|table|chart)s?\b\.?\s*\d|(?:source|note)s?:)/iu;
const BULLET = /^[•▪◦●■□○►✓*–—-]\s/u;
const LEADERS = /(?:\.\s?){4,}|…{2,}|_{4,}/u; // as in a table of contents, or a form to fill in
const NUMBERED = new RegExp([
  /(?:[Cc]hapter|CHAPTER|[Pp]art|PART|[Ss]ection|SECTION|[Aa]ppendix|APPENDIX)\s+(\d{1,3}(?:\.\d{1,3})*|[IVXLC]{1,6}|[A-Z])\b/u,
  /(\d{1,3}(?:\.\d{1,3})*)[.):]?\s+(?=\p{L})/u,
  /([IVXLC]{1,6}|[A-Z])[.)]\s+(?=\p{L})/u,
].map((r) => `^${r.source}`).join('|'), 'u');
const PAGE_NUMBER = /^[\s.·…_]*(?:\d{1,4}|[ivxlc]{1,7})?[\s.·…_]*$/iu;
const RUNNING = /\bpage\b|^\d|^\S+\s+\S+\s.*\d$/u;
const SUBSECTION = /^\d{1,2}(\.\d{1,2}){1,3}\.?\s+\p{Lu}/u;

export const roundSize = (size) => Math.round(size * 2) / 2;

const isWords = (text) => {
  const words = text.replace(/^[\d.\s]+/, ''), letters = words.match(/\p{L}/gu)?.length ?? 0;
  return letters >= 2 && letters >= words.replace(/\s/g, '').length * 0.5;
};

// PDFium splits some lines into pieces. This puts a number in front of its heading, and marks
// bold words that are `inside` a sentence: they touch other text at the same height.
function joinPieces(all) {
  const lines = [], plain = new Map(), BAND = 6; // the lines that aren't bold, by page and height in points
  const level = (a, b) => a.page === b.page && Math.abs(a.y - b.y) * a.height < a.size * 0.5;
  const band = (line, more = 0) => Math.floor((line.y * line.height + more) / BAND);
  for (const line of all) {
    const before = lines.at(-1);
    if (before && level(line, before) && before.bold === line.bold && /^[\dA-Z]{1,3}(\.\d{1,3})*\.?$/.test(before.text)) {
      lines[lines.length - 1] = { ...line, left: before.left, text: `${before.text} ${line.text}` };
    } else lines.push(line);
  }
  for (const line of lines) {
    const key = `${line.page} ${band(line)}`;
    if (line.bold) continue;
    if (!plain.has(key)) plain.set(key, []);
    plain.get(key).push(line);
  }
  const touchesText = (line) => {
    for (let b = band(line, -line.size / 2); b <= band(line, line.size / 2); b++) {
      if (plain.get(`${line.page} ${b}`)?.some((o) => level(line, o) && o.left - line.size < line.right && o.right + line.size > line.left)) return true;
    }
    return false;
  };
  return lines.map((line) => (line.bold ? { ...line, inside: touchesText(line) } : line));
}

// Joins headings that run over more than one line, and drops blocks of large text. A short
// line of larger text is a heading by itself if a capital follows. (In text of the usual size,
// it's more likely a label in a table.) `widths` has the width of the text on each page.
function joinLines(lines, body, widths) {
  const blocks = [];
  for (const line of lines) {
    const b = blocks.at(-1);
    const next = b && b.page === line.page && b.style === line.style && line.index === b.last + 1
      && (line.size < body * LARGER || b.width > widths.get(b.page) * 0.35 || !/^\p{Lu}/u.test(line.text))
      && line.y > b.bottom && (line.y - b.bottom) * line.height < line.size * 1.9 && !(NUMBERED.test(line.text) && NUMBERED.test(b.text));
    if (next) {
      b.text += ` ${line.text}`;
      b.lines++;
      b.bottom = line.end;
      b.width = line.right - line.left;
      b.last = line.index;
    } else blocks.push({ ...line, lines: 1, width: line.right - line.left, bottom: line.end, last: line.index });
  }
  return blocks.filter((b) => b.lines <= MOST_LINES && b.text.length <= LONGEST);
}

// Drops page headers and footers: the same words at the same height in the margin of pages
// near each other. In "Page 3", "3 Title" or "Title of the book 3", a number that goes up with
// the page is a page number, but "Week 3" is a heading. Larger text may be a title that goes
// on over several pages, so its first page is kept.
function dropRepeats(blocks, body) {
  const seen = new Map(), dropped = new Set();
  for (const b of blocks) {
    if (b.y >= 0.1 && b.y <= 0.9) continue;
    const isLarge = b.size > body * 1.15, text = b.text.toLowerCase(), relative = (n) => `#${n - b.page}`;
    const keys = isLarge || (b.y > 0.07 && b.y < 0.93) || !RUNNING.test(text) ? [text] : new Set([text, text.replace(/\d+/, relative), text.replace(/\d+(?=\D*$)/, relative)]);
    for (const key of keys) {
      if (!seen.has(key)) seen.set(key, []);
      const group = seen.get(key);
      // Only the last few can be near enough: blocks are in page order.
      const near = group.slice(-6).filter((o) => o.page < b.page && b.page - o.page <= 2 && Math.abs(o.y - b.y) < 0.01);
      if (near.length) {
        if (!isLarge) near.forEach((o) => dropped.add(o));
        // Twice could be chance, if it's large.
        const again = near.filter((o) => o.follows);
        if (!isLarge || again.length) [b, ...again].forEach((o) => dropped.add(o));
        b.follows = true;
      }
      group.push(b);
    }
  }
  return blocks.filter((b) => !dropped.has(b));
}

// Drops tables of contents: lines that all come back on later pages, with no other text
// between them, only their page numbers and dots. `textBefore` counts the other lines before
// each line.
function dropContents(blocks, textBefore) {
  const last = new Map(), listed = new Map(), key = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (const b of blocks) last.set(key(b.text), b.page);
  // With or without a page number at the end.
  const returns = (b) => b && [b.text, b.text.replace(/\s+(?:\d+|[ivxlc]+)$/i, '')].some((text) => last.get(key(text)) > b.page);
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    if (returns(b) && returns(next) && next.page === b.page && next.index - b.last <= 3 && textBefore[next.index] === textBefore[b.last + 1]) listed.set(b.page, (listed.get(b.page) ?? 0) + 1);
  });
  return blocks.filter((b) => !(returns(b) && listed.get(b.page) >= 3));
}

export function findHeadings(all, usage, pages) {
  let body = 0, most = 0, chars = 0, bold = 0;
  for (const [size, [count, inBold]] of usage) {
    if (count > most) { most = count; body = size; }
    chars += count;
    bold += inBold;
  }
  if (!body) return [];
  const boldCounts = bold < chars * 0.4; // otherwise it says nothing

  // On a page with a table of contents, lines that end in a page number belong to it.
  const listed = new Map();
  for (const { page, text } of all) if (LEADERS.test(text) && /\d\s*$/.test(text)) listed.set(page, (listed.get(page) ?? 0) + 1);

  const plain = []; // numbered, but otherwise like the rest of the text
  const pieces = joinPieces(all), textBefore = [0];
  for (const { text } of pieces) textBefore.push(textBefore.at(-1) + (text && PAGE_NUMBER.test(text) ? 0 : 1));
  const lines = pieces.map((line, index) => ({ ...line, index })).filter((line) => {
    const { page, size, text, index } = line;
    if (!isWords(text) || LEADERS.test(text) || CAPTION.test(text) || BULLET.test(text)) return false;
    if (listed.get(page) >= 3 && /\s[\divx]+$/i.test(text)) return false;
    const larger = size >= body * LARGER && size >= body + 1, isBold = boldCounts && line.bold && !line.inside && size >= body * 0.9; // small capitals are smaller
    const isSentence = /[.,;]$/.test(text) && !NUMBERED.test(text);
    line.style = `${larger ? size : body}${isBold ? ' bold' : ''}`;
    if (larger) return !(isSentence && text.length > 60);
    if (isBold) return !isSentence;
    line.style = 'plain';
    const next = pieces[index + 1];
    const goesOn = next?.page === page && next.y > line.y && (next.y - line.end) * line.height < size * 1.7 && !next.bold && !SUBSECTION.test(next.text);
    if (SUBSECTION.test(text) && text.length <= 80 && !/[.,;:]$/.test(text) && !goesOn) plain.push(Object.assign(line, { last: index }));
    return false;
  });
  const edges = new Map();
  for (const { page, left, right } of all) {
    const [l, r] = edges.get(page) ?? [Infinity, 0];
    edges.set(page, [Math.min(l, left), Math.max(r, right)]);
  }
  let blocks = joinLines(lines, body, new Map([...edges].map(([page, [l, r]]) => [page, r - l])));
  if (plain.length >= 3) blocks = [...blocks, ...plain].sort((a, b) => a.index - b.index);
  blocks = dropContents(dropRepeats(blocks, body), textBefore);

  // The larger, the higher the level. Smaller styles are left out if there would be so many
  // headings that they are more likely to be labels in a form or a table.
  const styles = new Map();
  for (const b of blocks) {
    const s = styles.get(b.style) ?? { size: b.style === 'plain' ? 0 : b.size, bold: b.bold, count: 0, depth: Infinity, deepest: 0 };
    s.count++;
    b.depth = b.text.match(NUMBERED)?.slice(1).find(Boolean).split('.').length ?? 0;
    if (b.depth) s.depth = Math.min(s.depth, b.depth);
    s.deepest = Math.max(s.deepest, b.depth);
    styles.set(b.style, s);
  }
  const ranked = [...styles.values()].sort((a, b) => b.size - a.size || b.bold - a.bold);
  let rank = 0, total = 0;
  for (const [i, s] of ranked.entries()) {
    total += s.count;
    s.level = total > pages * PER_PAGE + 6 && i > 0 ? null : rank;
    // A title at the start stands by itself: what comes next isn't part of it.
    if (!(i === 0 && s.count === 1 && blocks[0] && styles.get(blocks[0].style) === s)) rank += 1 + (s.deepest ? s.deepest - s.depth : 0);
  }
  return tidyLevels(blocks.filter((b) => styles.get(b.style).level !== null).map((b) => {
    const s = styles.get(b.style);
    return { title: b.text, page: b.page, y: b.y, level: s.level + (b.depth ? b.depth - s.depth : 0) };
  }));
}

// Leaves out the document's title, which may be split over the first few items. What was
// under it moves up a level. In a merged file it can be one of several parts, so it stays.
export function dropTitle(items, title) {
  const plain = (text) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const whole = plain(title);
  let start = '', left = items;
  while (left.length) {
    const [first, ...others] = left;
    start += plain(first.title);
    if (!start || !whole.startsWith(start)) return items;
    let end = others.findIndex((item) => item.level <= first.level);
    if (end < 0) end = others.length;
    if (end > 0 && others.some((item, i) => i > end && item.level > first.level)) return items;
    left = others.map((item, i) => (i < end ? { ...item, level: item.level - 1 } : item));
    if (start === whole) return left;
  }
  return items;
}

// Starts at level 0, and never skips a level on the way down.
export function tidyLevels(items) {
  const open = []; // the levels, as given, that the current item is inside
  return items.map((item) => {
    while (open.length && open.at(-1) >= item.level) open.pop();
    open.push(item.level);
    return { ...item, level: open.length - 1 };
  });
}
