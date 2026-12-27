// Turns the fields of a form into boxes that lie over the page. The page itself shows what
// is in them, drawn by PDFium as it will be printed. A box only shows its own text while
// it's being typed in, and until the page has been drawn again.

const REQUIRED = 1 << 1, MULTILINE = 1 << 12, PASSWORD = 1 << 13, EDITABLE = 1 << 18, SEVERAL = 1 << 21, COMB = 1 << 24;
const TICK_BOX = 2, RADIO = 3, COMBO = 4, LIST = 5, TEXT_FIELD = 6; // as in engine.js
const LINE = 1.17; // the height of a line, in font sizes

let lists = 0;
const px = (points) => `calc(var(--pt) * ${points}px)`; // --pt is how many pixels a point takes up

// `item` is a field from engine.js, on a page that is W x H points. `key` is unique to the
// file. Returns the box, and the list of suggestions if it has one.
export function makeField(item, W, H, key) {
  const { type, flags, box, max } = item, w = box[2] * W, h = box[3] * H;
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  let el;
  if (type === TICK_BOX || type === RADIO) {
    el = make('input', { type: type === RADIO ? 'radio' : 'checkbox', name: `${key}-${item.group}` });
  } else if (type === LIST || (type === COMBO && !(flags & EDITABLE))) {
    el = make('select', { multiple: type === LIST && (flags & SEVERAL) !== 0, size: type === LIST ? Math.max(2, item.options.length) : 0 });
    if (type === LIST) el.className = 'list'; else el.add(new Option('', -1));
    item.options.forEach(({ label }, i) => el.add(new Option(label, i)));
  } else {
    el = flags & MULTILINE && type === TEXT_FIELD ? make('textarea') : make('input', { type: 'text' });
    Object.assign(el, { autocomplete: 'off', spellcheck: false });
    if (type === TEXT_FIELD && max > 0) el.maxLength = max;
    if (type === TEXT_FIELD && flags & PASSWORD) el.classList.add('secret');
    if (el.type === 'text') el.enterKeyHint = 'next';
    if (type === TEXT_FIELD && flags & COMB && max > 0) {
      el.classList.add('comb');
      el.style.letterSpacing = `calc(var(--pt) * ${w / max}px - 1ch)`;
      el.style.paddingLeft = `calc((var(--pt) * ${w / max}px - 1ch) / 2)`;
    }
    if (type === COMBO) {
      el.setAttribute('list', `choices-${++lists}`);
    }
  }
  if (type >= COMBO) {
    const fits = Math.min(w, h) / LINE;
    el.style.fontSize = px(item.size || Math.max(4, Math.min(12, el.tagName === 'TEXTAREA' ? 12 : fits)));
    el.style.lineHeight = el.tagName === 'TEXTAREA' ? LINE : '';
    el.style.textAlign = ['', 'center', 'right'][item.align] ?? '';
  }
  el.ariaLabel = item.label;
  el.required = (flags & REQUIRED) !== 0;
  place(el, box);
  el.item = item;
  if (type !== COMBO || !(flags & EDITABLE)) return [el];
  const choices = make('datalist', { id: `choices-${lists}` });
  choices.append(...item.options.map(({ label }) => new Option(label)));
  return [el, choices];
}

// Stands in for a field of a form that may not be filled in.
export function makeLocked(item) {
  const el = document.createElement('button');
  el.ariaLabel = `${item.label} (locked)`;
  place(el, item.box);
  return el;
}

function place(el, [x, y, w, h]) {
  Object.assign(el.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
}

// What is in the box, as engine.js takes it.
export function readField(el) {
  if (el.type === 'checkbox' || el.type === 'radio') return el.checked;
  if (el.tagName === 'SELECT') return [...el.selectedOptions].map((o) => +o.value).filter((i) => i >= 0);
  return el.value;
}

// Puts what the file has in the box.
export function showField(el, item) {
  el.item = item;
  if (el.type === 'checkbox' || el.type === 'radio') el.checked = item.checked;
  else if (el.tagName === 'SELECT') {
    for (const o of el.options) o.selected = !!item.options[o.value]?.selected;
    if (item.type === COMBO && !item.options.some((o) => o.selected)) el.selectedIndex = 0;
  } else if (item.type === COMBO) el.value = item.options.find((o) => o.selected)?.label ?? item.value;
  else el.value = item.value;
}

// Letters that PDFium has no font for. It leaves them blank.
export const lettersMissing = (text) => [...new Set(text.match(/[^\s -~\xa0-\xac\xae-\xffŁłŒœŠšŸŽžƒˆ˜–—‘’“”•…‹›€™]/gu))].join(' ');
