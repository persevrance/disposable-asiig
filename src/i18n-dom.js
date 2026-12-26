// Terjemahan Inggris untuk layar penyelenggara: buat acara, pembayaran, Panel, Mode layar.
// Layar itu menulis teks Indonesia langsung di templatnya. Modul ini menerjemahkan hasilnya di
// halaman memakai kamus (i18n-panel-en.js), dan hanya dimuat bila bahasanya Inggris.
// Dashboard (/admin) tetap berbahasa Indonesia. Isi yang ditulis pengguna tidak disentuh (RAW).
import EN from "./i18n-en.js";
import PANEL from "./i18n-panel-en.js";

const RAW = "script, style, code, .admin-shell, .status-name, .top-event, .cam-title h1, .join-title h1, .welcome, .home-event b, .pay-event b, "
  + ".mc-row .linklike, .mc-main small, .gb-body, .gb-head b, .roll-head h3, .roll-head .hint, .lb-who, .code, .link, .cr-phone b, .slug-field, [data-raw]";
const ATTRS = ["placeholder", "aria-label", "title"];

const DICT = { ...EN, ...PANEL };
const exact = new Map(), patterns = [];
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Jenis isian menurut namanya: {n}, {a}, {b}, {c} angka; {rp} rupiah; selain itu teks apa pun
const HOLE = (k) => (/^[nabc]\d?$/.test(k) ? "([\\d.,∞]+)" : /^rp\d?$/.test(k) ? "([−+]?Rp[\\d.]+)" : "((?:(?!\\. | · ).)+?)"); // teks bebas tidak melewati akhir kalimat atau tanda pemisah
for (const [id, en] of Object.entries(DICT)) {
  const names = [...id.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (!names.length) { exact.set(id, en); continue; }
  const re = new RegExp("^" + id.split(/\{\w+\}/).map(escRe).reduce((a, p, i) => a + HOLE(names[i - 1]) + p) + "$");
  patterns.push({ re, names, en, size: id.replace(/\{\w+\}/g, "").length });
}
patterns.sort((a, b) => b.size - a.size); // pola paling khusus dulu

function whole(s) {
  if (exact.has(s)) return exact.get(s);
  for (const p of patterns) {
    if (p.size < 3) continue;
    const m = p.re.exec(s);
    if (m) return p.en.replace(/\{(\w+)\}/g, (_, k) => { const v = m[p.names.indexOf(k) + 1] ?? ""; return exact.get(v) ?? v; });
  }
  return null;
}
// Kalimat utuh; bila tidak ada, per bagian (dipisah " · ") lalu per kalimat
export function tr(text) {
  const s = text.replace(/\s+/g, " ").trim();
  if (!/[a-z]/i.test(s)) return null;
  const w = whole(s);
  if (w !== null) return w;
  for (const [sep, join] of [[/ · /, " · "], [/(?<=[.!?:]) (?=[A-Z+])/, " "]]) {
    const parts = s.split(sep);
    if (parts.length < 2) continue;
    const out = parts.map((p) => tr(p));
    if (out.some((x) => x !== null)) return out.map((x, i) => x ?? parts[i]).join(join);
  }
  return null;
}

const done = new WeakMap();
function text(node) {
  if (done.get(node) === node.data || !node.parentElement || node.parentElement.tagName === "TEXTAREA" || node.parentElement.closest(RAW)) return;
  const out = tr(node.data);
  if (out !== null) node.data = node.data.match(/^\s*/)[0] + out + node.data.match(/\s*$/)[0];
  done.set(node, node.data);
}
function attrs(el) {
  if (el.closest(RAW)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    const out = v && tr(v);
    if (out && out !== v) el.setAttribute(a, out);
  }
}
function walk(root) {
  if (root.nodeType === 3) return text(root);
  if (root.nodeType !== 1) return;
  attrs(root);
  root.querySelectorAll("[placeholder], [aria-label], [title]").forEach(attrs);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) text(w.currentNode);
}

export function startDomTranslation() {
  walk(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") text(m.target);
      else if (m.type === "attributes") attrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
