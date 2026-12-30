// A select as wide as the choice it shows. CSS says it with field-sizing: content; a browser that does not know that (Firefox, Safari
// before 26) makes it as wide as its longest choice. app.js loads this file for them alone.
export const PICKS = '.nc-sel, .lq-pick';

const px = (v) => Number.parseFloat(v) || 0;
let pen = null;
const textWidth = (text, font) => {
  pen ??= document.createElement('canvas').getContext('2d');
  pen.font = font;
  return pen.measureText(text).width;
};

/** The width of a select for the choice it shows: the text and what is beside it. look: its computed style; measure(text, font). */
export function widthOf(select, look, measure = textWidth) {
  const text = select.options[select.selectedIndex]?.text ?? '';
  const beside = px(look.paddingLeft) + px(look.paddingRight) + px(look.borderLeftWidth) + px(look.borderRightWidth);
  return Math.ceil(measure(text, `${look.fontWeight} ${look.fontSize} ${look.fontFamily}`) + beside) + 1;
}

/** Every such select, those of now and those of a page that comes. */
export function fitPicks(doc = document) {
  const fit = (el) => {
    el.style.width = `${widthOf(el, getComputedStyle(el))}px`;
  };
  const all = (at) => {
    const own = at.closest?.(PICKS);
    if (own) fit(own);
    else at.querySelectorAll?.(PICKS).forEach(fit);
  };
  all(doc.body);
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) all(n);
  }).observe(doc.body, { childList: true, subtree: true });
  doc.addEventListener(
    'change',
    (e) => {
      if (e.target.matches?.(PICKS)) fit(e.target);
    },
    true,
  );
}
