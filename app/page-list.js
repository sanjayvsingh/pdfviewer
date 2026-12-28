// Reads a page list such as "1, 3, 6-8". Pages keep the order they are typed in, so
// "8, 1-3" puts page 8 first and "3-1" counts down. "6-" runs to the last page.
// Returns { pages, list } (counted from 0, and the list tidied up) or { error }.
export function parsePages(text, count) {
  const parts = text.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s*-\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return { error: 'Type the pages you want.' };
  const pages = [];
  for (const part of parts) {
    const range = /^(\d+)(-(\d*))?$/.exec(part);
    if (!range) return { error: `"${part}" isn't a page or range.` };
    const from = +range[1], to = range[2] ? (range[3] ? +range[3] : count) : from;
    const wrong = [from, to].find((n) => n < 1 || n > count);
    if (wrong !== undefined) return { error: `There is no page ${wrong}. This file has ${count === 1 ? '1 page' : `pages 1 to ${count}`}.` };
    for (let n = from; ; n += from < to ? 1 : -1) {
      pages.push(n - 1);
      if (n === to) break;
    }
  }
  return { pages, list: parts.join(',') };
}

// The other way round, for page numbers in order: [1, 3, 6, 7, 8] is "1, 3, 6-8".
export function listPages(pages) {
  const runs = [];
  for (const n of pages) if (n - 1 === runs.at(-1)?.[1]) runs.at(-1)[1] = n; else runs.push([n, n]);
  return runs.map(([from, to]) => (from === to ? from : `${from}-${to}`)).join(', ');
}
