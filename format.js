export const fmtPx = (p) => (p == null ? '–' : p.toLocaleString('ko-KR', p >= 10000 ? { maximumFractionDigits: 0 } : p >= 1000 ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : p >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 4 }));
export const fmtK = (k) => (k == null ? '–' : k.toLocaleString('ko-KR', { maximumFractionDigits: 4 })); // 행사가
export const fmtUsd = (x) => (x == null ? '–' : x >= 9.995e8 ? `$${(x / 1e9).toFixed(x >= 1e10 ? 1 : 2)}B` : x >= 9.995e5 ? `$${(x / 1e6).toFixed(x >= 1e8 ? 0 : 1)}M` : x >= 1000 ? `$${Math.round(x / 1e3)}K` : `$${Math.round(x)}`);
export const fmtPct = (x, d = 1) => { if (x == null) return '–'; const t = Math.abs(x).toFixed(d); return `${+t === 0 ? '' : x > 0 ? '+' : '−'}${t}%`; };
export const fmtQty = (x) => (x == null ? '–' : x >= 1e9 ? `${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e5 ? `${Math.round(x / 1e3)}K` : x >= 1e4 ? `${(x / 1e3).toFixed(1)}K` : Math.round(x).toLocaleString('ko-KR'));
export const tone = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const kst = (o) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...o });
const F = { t: kst({ hour: '2-digit', minute: '2-digit', hour12: false }), md: kst({ month: 'numeric', day: 'numeric' }), h: kst({ hour: 'numeric', hour12: false }), full: kst({ month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) };
export const time = (ms) => F.t.format(ms), md = (ms) => F.md.format(ms).replace(/\. ?/g, '/').replace(/\/$/, ''), full = (ms) => F.full.format(ms), kstHour = (ms) => (new Date(ms).getUTCHours() + 9) % 24;

// 글자는 언제나 textContent로만 넣는다(거래소에서 온 값이 태그로 해석되지 않게)
export function h(tag, attrs, ...kids) {
  const el = typeof tag === 'string' ? document.createElement(tag) : tag;
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || (v === false && !k.startsWith('aria-'))) continue;
    if (k === 'on') for (const [e, fn] of Object.entries(v)) el.addEventListener(e, fn);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true && !k.startsWith('aria-') ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x != null && x !== false).map((x) => (x instanceof Node ? x : document.createTextNode(String(x)))));
  return el;
}
export const fill = (el, ...kids) => { el.replaceChildren(); return h(el, null, ...kids); };
const NS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v != null) el.setAttribute(k, v);
  el.append(...kids.flat(3).filter((x) => x != null && x !== false).map((x) => (x instanceof Node ? x : document.createTextNode(String(x)))));
  return el;
}
