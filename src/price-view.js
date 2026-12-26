// Tampilan harga yang dipakai bersama oleh halaman harga, buat acara, layar bayar, dan upgrade:
// keterangan satu baris di bawah tiap pilihan, rincian, dan bilah total yang selalu terlihat.
// Semua angka berasal dari price_settings() (Dashboard → Keuangan), bukan ditulis di sini.
import { t } from "./i18n.js";
import { quote, rp, keepFee, sameRateUpTo, nextDiscount } from "./price.js";
import { esc, fmtDate, ICON } from "./ui.js";

// ---------- keterangan satu baris ----------
// Hasil: { line, tip } dengan tip = { text, key?, value? }; key/value = pilihan yang disarankan (tombol)
export function shotsInfo(cfg, shots) {
  const rate = quote(cfg, 1, shots).rate, up = sameRateUpTo(cfg, shots);
  return {
    line: t("{rp} per tamu, sekitar {rp2} per potretan", { rp: rp(rate), rp2: rp(rate / shots) }),
    tip: up > shots ? { text: t("Naikkan ke {n}, harganya sama", { n: up }), key: "shots", value: up } : null,
  };
}
export function guestsInfo(cfg, guests, shots, canUnlimited = true) {
  const q = quote(cfg, guests, shots), next = nextDiscount(cfg, guests);
  let tip = null;
  if (canUnlimited && q.total >= cfg.price_unlimited) tip = { text: t("Paket Unlimited lebih hemat: {rp}", { rp: rp(cfg.price_unlimited) }), key: "unlimited", value: true };
  else if (next && quote(cfg, next[0], shots).total <= q.total) tip = { text: t("Naikkan ke {n} tamu, harganya tidak naik", { n: next[0] }), key: "guests", value: next[0] };
  else if (next) tip = { text: t("Diskon {p}% mulai {n} tamu", { p: next[1], n: next[0] }) };
  else if (q.discount_pct) tip = { text: t("Sudah termasuk diskon {p}%", { p: q.discount_pct }) };
  else if (!q.free && q.total === cfg.min) tip = { text: t("Pembayaran minimum {rp}", { rp: rp(cfg.min) }) };
  return { line: q.free ? t("Gratis untuk ukuran ini") : t("{n} tamu × {rp} = {rp2}", { n: guests, rp: rp(q.rate), rp2: rp(q.subtotal) }), tip };
}
export const keepLine = (cfg) => t("{n} hari pertama gratis, lalu {rp} per hari", { n: cfg.keep_free_days, rp: rp(cfg.keep_per_day) });
export const durationLine = (cfg, extra) => (extra
  ? t("+{n} hari tambahan × {rp} = {rp2}", { n: extra, rp: rp(cfg.extra_day_price), rp2: rp(extra * cfg.extra_day_price) })
  : t("Harga sudah termasuk {n} jam dari waktu mulai", { n: cfg.event_base_hours ?? 24 }));
// Pilihan masa simpan: gratis, paket, terlama, lalu atur sendiri. min = masa simpan sekarang (upgrade)
export function keepChoices(cfg, min = 0) {
  return [...new Set([min, cfg.keep_free_days, cfg.keep_flat_days, cfg.keep_max_days])]
    .filter((d) => d && d >= min && d <= cfg.keep_max_days).sort((a, b) => a - b).map((days) => ({ days, fee: keepFee(cfg, days) }));
}
// Masa simpan lebih lama yang harganya sama atau lebih murah
export function keepTip(cfg, days) {
  const fee = keepFee(cfg, days);
  const best = fee ? keepChoices(cfg).filter((c) => c.days > days && c.fee <= fee).pop() : null;
  return best ? { text: t("Naikkan ke {n} hari, harganya tidak naik", { n: best.days }), key: "keepDays", value: best.days } : null;
}
export const infoHtml = ({ line, tip }) => `<small class="pi-line">${esc(line || "")}</small>${tip
  ? (tip.key ? `<button type="button" class="pi-tip" data-tip="${tip.key}" data-tip-v="${tip.value}">${esc(tip.text)}</button>` : `<small class="pi-note">${esc(tip.text)}</small>`) : ""}`;

// ---------- rincian ----------
// q: hasil price_quote() atau estimate(). Urutan tetap: paket, diskon, sudah dibayar, hari tambahan,
// ubah jadwal, simpan foto, promo, biaya layanan. Baris bernilai nol tidak ditampilkan.
export function priceLines(cfg, q, { guests, shots, promo = "", fee = 0, feeName = "" }) {
  const rows = [];
  const add = (label, value, small = "", minus = false) => rows.push(`<div${minus ? ' class="minus"' : ""}><span>${esc(label)}${small ? ` <small>${esc(small)}</small>` : ""}</span><span>${minus ? "−" : ""}${typeof value === "number" ? rp(value) : esc(value)}</span></div>`);
  if (q.credit && !q.due) { /* upgrade tanpa mengubah tamu atau potretan */ }
  else if (q.unlimited) add(t("Unlimited tamu & potretan"), q.subtotal);
  else {
    add(t("{a} tamu × {b} potretan", { a: guests, b: shots }), q.free ? t("Gratis") : q.subtotal, q.free ? "" : t("{rp} per tamu", { rp: rp(q.rate) }));
    if (!q.free) {
      if (q.volume_discount > 0) add(t("Diskon jumlah tamu ({n}%)", { n: q.discount_pct }), q.volume_discount, "", true);
      const gap = q.total - (q.subtotal - q.volume_discount);
      if (gap > 0) add(q.total === cfg.min ? t("Penyesuaian ke pembayaran minimum") : t("Pembulatan ke atas per Rp1.000"), gap);
    }
  }
  if (q.credit && q.due) add(t("Paketmu sekarang"), Math.min(q.credit, q.total), t("tidak dibayar lagi"), true);
  if (q.extra_day_fee) add(t("Hari tambahan"), q.extra_day_fee, t("{n} hari × {rp}", { n: q.extra_days - (q.extra_days_paid || 0), rp: rp(cfg.extra_day_price) }));
  if (q.reschedule_fee) add(t("Ubah jadwal selesai"), q.reschedule_fee, q.ends_at ? t("ke {x}", { x: fmtDate(q.ends_at) }) : "");
  if (q.keep_due) {
    const days = q.keep_days - cfg.keep_free_days, daily = !q.keep_credit && q.keep_days < cfg.keep_flat_days;
    add(t("Simpan foto {n} hari", { n: q.keep_days }), q.keep_due, daily ? t("{n} hari × {rp}", { n: days, rp: rp(cfg.keep_per_day) }) : q.keep_credit ? t("cukup selisihnya") : "");
  } else if (!q.credit && !q.keep_credit) add(t("Simpan foto {n} hari", { n: q.keep_days }), t("Gratis"));
  if (q.promo_discount) add(t("Kode promo {x}", { x: promo.toUpperCase() }), q.promo_discount, "", true);
  if (fee) add(t("Biaya layanan pembayaran"), fee, feeName);
  return rows.join("");
}

// ---------- bilah total ----------
// Menempel di bawah layar atau dialog. buttons: HTML tombol; lines: rincian yang bisa dibuka.
export function totalBar({ total, note = "", lines = "", buttons, label = t("Total") }) {
  return `<div class="tbar">
    ${total === null ? "" : `<div class="tb-lines pay-lines" id="tb-lines" hidden>${lines}</div>
    <button type="button" class="tb-sum" ${lines ? "" : "disabled "}data-act="lines" aria-expanded="false" aria-controls="tb-lines">
      <span><span>${esc(label)}</span><small class="tb-note">${esc(note)}</small></span>
      <span class="tb-r"><b class="tb-num" aria-live="polite">${esc(total)}</b><small>${lines ? t("Rincian") + ICON.chevronDown : ""}</small></span></button>`}
    <div class="tb-btns">${buttons}</div></div>`;
}
export function bindTotalBar(root, state = {}) {
  const b = root.querySelector('[data-act="lines"]'), box = root.querySelector(".tb-lines");
  if (!b) return;
  const show = (on) => { state.open = on; box.hidden = !on; b.setAttribute("aria-expanded", String(on)); };
  show(Boolean(state.open));
  b.onclick = () => show(box.hidden);
}
export function setTotal(root, total, lines, note) {
  root.querySelector(".tb-num").textContent = total;
  root.querySelector(".tb-lines").innerHTML = lines;
  if (note !== undefined) root.querySelector(".tb-note").textContent = note;
}
export const money = (n) => (n ? rp(n) : t("Gratis"));

// ---------- isian ukuran: − angka + dengan pilihan cepat ----------
export function sizeField({ key, label, value, min, max, presets, info = "", hint = "" }) {
  return `<div class="sz" data-size="${key}">
    <div class="cr-row"><label for="sz-${key}" class="cr-label">${esc(label)}</label>
      <div class="cr-stepper small">
        <button type="button" data-step="${key}" data-by="-1" aria-label="${esc(t(`Kurangi ${label.toLowerCase()}`))}" ${value <= min ? "disabled" : ""}>−</button>
        <input id="sz-${key}" type="number" name="${key}" inputmode="numeric" min="${min}" max="${max}" value="${value}" />
        <button type="button" data-step="${key}" data-by="1" aria-label="${esc(t(`Tambah ${label.toLowerCase()}`))}" ${value >= max ? "disabled" : ""}>+</button>
      </div></div>
    <div class="chips">${presets.map(([v, l]) => `<button type="button" class="chip" data-pick="${key}" data-v="${v}" aria-pressed="${value === v}">${esc(t(l ?? String(v)))}</button>`).join("")}</div>
    <div class="pi" data-info="${key}">${info}</div>${hint ? `<small class="hint">${esc(hint)}</small>` : ""}</div>`;
}
// set(key, angka) dipanggil untuk stepper, ketikan, pilihan cepat, dan saran harga
export function bindSizeFields(root, limits, get, set) {
  const put = (k, v) => { const [min, max] = limits[k]; set(k, Math.min(max, Math.max(min, Math.round(Number(v) || min)))); };
  root.querySelectorAll("[data-step]").forEach((b) => (b.onclick = () => put(b.dataset.step, get(b.dataset.step) + Number(b.dataset.by))));
  root.querySelectorAll("[data-pick]").forEach((b) => (b.onclick = () => put(b.dataset.pick, b.dataset.v)));
  for (const k of Object.keys(limits)) root.querySelector(`[data-size="${k}"] input`)?.addEventListener("change", (e) => put(k, e.target.value));
}
