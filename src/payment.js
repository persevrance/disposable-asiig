// Pembayaran acara lewat Midtrans Snap (layar desain "Ringkasan pembayaran", "Menunggu
// pembayaran", "Tambah tamu"). Harga dihitung ulang server (price_quote / start_order);
// token Snap dibuat Worker (/api/pay/checkout). Server Key tidak pernah sampai ke browser.
import { t, locale } from "./i18n.js";
import { supabase, rpc, friendly } from "./supabase.js";
import { rp, shotsCap, estimate } from "./price.js";
import { shotPresets } from "./shots.js";
import { priceLines, totalBar, bindTotalBar, setTotal, money, sizeField, bindSizeFields, shotsInfo, guestsInfo, infoHtml, keepChoices } from "./price-view.js";
import { esc, toast, modal, confirmDialog, keepPlace, fmtRange, fmtDate, toLocalInput, fromLocalInput, ICON } from "./ui.js";

// Pilihan cepat jumlah tamu
const G_PRESETS = [25, 50, 100, 150, 200, 300, 500];

let cfgCache = null;
export async function priceSettings(force = false) {
  if (!cfgCache || force) cfgCache = await rpc("price_settings");
  return cfgCache;
}
export const paymentsOn = async () => Boolean((await priceSettings().catch(() => null))?.payments_enabled);

// Muat snap.js (sandbox atau produksi). Token Snap hanya dikenali oleh snap.js dari mode yang
// membuatnya, jadi mode mengikuti pesanan; bila berbeda dengan snap.js yang sudah dimuat
// (mode Midtrans diganti saat halaman terbuka), snap.js dimuat ulang.
let snapLoading = null, snapMode = null;
function loadSnap(cfg, production = cfg.midtrans_production) {
  production = Boolean(production);
  if (snapMode !== null && snapMode !== production) {
    document.querySelectorAll("script[data-snap]").forEach((s) => s.remove());
    try { delete window.snap; } catch { window.snap = undefined; }
    snapLoading = null;
  }
  if (window.snap && snapMode === production) return Promise.resolve(window.snap);
  if (!cfg.midtrans_client_key) return Promise.reject(new Error("PEMBAYARAN_BELUM_SIAP"));
  snapMode = production;
  snapLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = production ? "https://app.midtrans.com/snap/snap.js" : "https://app.sandbox.midtrans.com/snap/snap.js";
    s.dataset.clientKey = cfg.midtrans_client_key;
    s.dataset.snap = production ? "production" : "sandbox";
    s.onload = () => (window.snap ? resolve(window.snap) : reject(new Error("MIDTRANS_GAGAL")));
    s.onerror = () => { snapLoading = null; snapMode = null; reject(new Error("MIDTRANS_GAGAL: snap.js tidak termuat")); };
    document.head.append(s);
  });
  return snapLoading;
}

async function payFetch(route, body) {
  const { data } = await supabase.auth.getSession();
  const tok = data.session?.access_token;
  if (!tok) throw new Error("BELUM_LOGIN");
  const send = () => fetch(`/api/pay/${route}`, {
    method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // "Failed to fetch" = koneksi putus sebelum ada jawaban (mis. koneksi HTTP/2 lama yang
  // sudah ditutup). Browser tidak mengulang POST sendiri; checkout dan status aman diulang
  // karena start_order memakai ulang pesanan tertunda yang sama.
  let res;
  try { res = await send(); } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    await new Promise((r) => setTimeout(r, 800));
    res = await send();
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
  return out;
}

// Sebelum acara dihapus: batalkan tagihan yang masih bisa dibayar, supaya tidak ada uang masuk
// untuk acara yang sudah tidak ada. Gagal bila ternyata sudah lunas.
export async function cancelOpenOrders(eventId) {
  const open = await rpc("event_open_orders", { p_event: eventId }).catch(() => []); // database lama: lewati
  if (open?.length) await payFetch("cancel", { event_id: eventId });
}

const PAY_LABEL = {
  qris: "QRIS", other_qris: "QRIS", gopay: "GoPay", shopeepay: "ShopeePay", bank_transfer: "Virtual account",
  echannel: "Mandiri Bill", credit_card: "Kartu kredit", cstore: "Gerai retail", akulaku: "Akulaku", tanpa_biaya: "Tanpa biaya",
};
// Metode yang bisa dipilih di layar Pembayaran (dipetakan ke enabled_payments di worker/pay.js).
// Yang tampil hanya yang kanalnya dinyalakan superadmin (Keuangan → Metode pembayaran,
// app_settings.pay_channels); Virtual account tampil bila minimal satu bank hidup.
const METHODS = [
  { id: "qris", name: "QRIS", desc: "Scan dari semua e-wallet & m-banking" },
  { id: "gopay", name: "GoPay", desc: "Buka aplikasi GoPay" },
  { id: "shopeepay", name: "ShopeePay", desc: "Buka aplikasi ShopeePay" },
  { id: "va", name: "Virtual account", desc: "" },
];
// Kanal Midtrans untuk tiap metode, juga dipakai panel Keuangan untuk daftar toggle
export const PAY_CHANNELS = [
  { id: "qris", name: "QRIS", group: "E-money / QRIS" },
  { id: "gopay", name: "GoPay", group: "E-money / QRIS" },
  { id: "shopeepay", name: "ShopeePay", group: "E-money / QRIS" },
  { id: "bca_va", name: "BCA", group: "Virtual account" },
  { id: "bni_va", name: "BNI", group: "Virtual account" },
  { id: "bri_va", name: "BRI", group: "Virtual account" },
  { id: "permata_va", name: "Permata", group: "Virtual account" },
  { id: "cimb_va", name: "CIMB Niaga", group: "Virtual account" },
  { id: "echannel", name: "Mandiri", group: "Virtual account" },
];
export const DEFAULT_PAY_CHANNELS = ["qris", "gopay", "bni_va", "bri_va", "permata_va", "cimb_va", "echannel"];
// Metode yang aktif menurut price_settings().pay_channels, dengan keterangan bank VA yang hidup
function activeMethods(cfg) {
  const on = new Set(Array.isArray(cfg?.pay_channels) ? cfg.pay_channels : DEFAULT_PAY_CHANNELS);
  const banks = PAY_CHANNELS.filter((c) => c.group === "Virtual account" && on.has(c.id)).map((c) => c.name.split(" ")[0]);
  return METHODS.flatMap((m) => (m.id === "va"
    ? (banks.length ? [{ ...m, desc: banks.join(", ") }] : [])
    : (on.has(m.id) ? [m] : [])));
}
const METHOD_KEY = "payMethod";
const loadMethod = () => { try { return localStorage.getItem(METHOD_KEY) || "qris"; } catch { return "qris"; } };
const saveMethod = (v) => { try { localStorage.setItem(METHOD_KEY, v); } catch { /* abaikan */ } };
const methodName = (id) => METHODS.find((m) => m.id === id)?.name || "";
const metaLine = (ev) => [fmtRange(ev.starts_at, ev.ends_at), ev.unlimited ? "tamu dan potretan tanpa batas" : `${ev.max_shots} potretan`].filter(Boolean).join(" · ");
const touch = () => window.matchMedia?.("(pointer: coarse)").matches;

// Pesanan yang masih bisa dibayar untuk acara ini (lengkap dengan token Snap), atau null
export async function pendingOrder(eventId) {
  const rows = await rpc("event_orders", { p_event: eventId }).catch(() => []);
  const row = (rows || []).find((o) => o.status === "pending" && new Date(o.expires_at) - Date.now() > 30e3);
  const o = row && await rpc("order_status", { p_order: row.id }).catch(() => null);
  return o?.status === "pending" && o.snap_token ? o : null;
}

// Layar pembayaran di dalam host. ev = status acara; event_id kosong = acara belum dibuat.
// opts: { guests, shots, unlimited, keepDays, endsAt   ukuran yang dibeli (bawaan: ukuran acara)
//         resume      lanjutkan pesanan tertunda (true) atau pesanan tertentu (objek pesanan)
//         prepare     async: buat/simpan acara tepat sebelum membayar, mengembalikan statusnya
//         head, foot  HTML di atas dan di bawah isian (ringkasan, hapus draf); onDraw(host)
//         onPaid(order | null, ev), onBack, quiet (tanpa pesan lunas; layar berikutnya sudah menyebutnya) }
export function mountPayment(host, ev, opts = {}) {
  const P = {
    guests: opts.guests ?? ev.max_members, shots: opts.shots ?? ev.max_shots, unlimited: opts.unlimited ?? Boolean(ev.unlimited),
    keepDays: opts.keepDays ?? ev.keep_days ?? 30,
    endsAt: opts.endsAt || null,      // jadwal selesai baru (Upgrade acara)
  };
  const upgrade = Boolean(ev.event_id) && ev.pay_status !== "draft";
  let promo = "", order = null, timer = 0, poll = 0, stopped = false, timeUp = false, method = loadMethod(), first = true;
  const barState = {};
  const stop = () => { stopped = true; clearInterval(timer); clearInterval(poll); };

  // Pesanan tertunda dilanjutkan dengan ukuran, promo, dan metode yang sama
  function adopt(o) {
    order = o; promo = o.promo_code || ""; if (o.pay_method) method = o.pay_method;
    Object.assign(P, { guests: o.guests, shots: o.shots, unlimited: o.unlimited, keepDays: o.keep_days ?? P.keepDays, endsAt: o.ends_at || null });
    waiting();
  }

  async function summary() {
    stop(); stopped = false; timeUp = false;
    if (first) host.innerHTML = `<p class="hint">Menghitung harga…</p>`;
    let q, cfg;
    try {
      [q, cfg] = await Promise.all([
        rpc("price_quote", { p_guests: P.guests, p_shots: P.shots, p_promo: P.unlimited ? null : promo || null, p_event: ev.event_id || null, p_unlimited: P.unlimited, p_keep_days: P.keepDays,
          p_ends_at: ev.event_id ? P.endsAt : ev.ends_at, ...(ev.event_id ? {} : { p_starts_at: ev.starts_at }) }),
        priceSettings(),
      ]);
    } catch (e) {
      host.innerHTML = `<p class="hint">${esc(friendly(e))}</p><button type="button" class="btn" data-act="retry">Coba lagi</button>`;
      host.querySelector('[data-act="retry"]').onclick = summary;
      return;
    }
    if (stopped) return;
    const methods = activeMethods(cfg);
    if (!methods.some((m) => m.id === method)) method = methods[0]?.id || null;
    const noMethod = Boolean(q.amount) && !methods.length;
    // Biaya layanan pembayaran (biaya Midtrans + PPN) tergantung metode; dihitung server di price_quote
    const feeOf = (id) => (q.amount ? Number(q.pay_fees?.[id]) || 0 : 0);
    const totalOf = (id) => q.amount + feeOf(id);
    const payLabel = () => (q.amount ? `Bayar ${rp(totalOf(method))} dengan ${methodName(method)}` : ev.event_id ? "Aktifkan tanpa biaya" : "Buat acara");
    const lines = () => priceLines(cfg, q, { guests: P.guests, shots: P.shots, promo, fee: feeOf(method), feeName: methodName(method) });
    const note = () => (feeOf(method) ? `termasuk biaya layanan ${rp(feeOf(method))}` : "");
    const draw = () => { host.innerHTML = `
      <div class="pay">
        ${opts.head ?? `
        <div class="pay-head">
          ${opts.onBack ? `<button type="button" class="round-btn ghost-round" data-act="back" aria-label="Kembali">${ICON.back}</button>` : ""}
          <h3>${upgrade ? "Periksa & bayar" : "Pembayaran"}</h3>
        </div>
        <div class="pay-card pay-event">
          <span class="pay-thumb" aria-hidden="true">${ICON.camera}</span>
          <div><b>${esc(ev.name)}</b><small>${esc(metaLine({ ...ev, max_shots: P.shots, unlimited: P.unlimited, ends_at: P.endsAt || ev.ends_at }))}</small></div>
        </div>`}
        ${noMethod ? `<p class="pay-err" role="alert">Belum ada metode pembayaran yang aktif. Coba lagi nanti atau hubungi kami.</p>` : ""}
        ${q.amount && methods.length ? `<div class="pay-methods">
          <b id="pay-m-label">Metode pembayaran</b>
          <div class="pay-method-grid" role="radiogroup" aria-labelledby="pay-m-label">${methods.map((m) => `
            <button type="button" class="pay-method-opt" role="radio" data-method="${m.id}" aria-checked="${m.id === method}" tabindex="${m.id === method ? 0 : -1}">
              <i aria-hidden="true"></i><span><b>${m.name}</b><small>${m.desc}</small></span>${feeOf(m.id) ? `<em>+${rp(feeOf(m.id))}</em>` : ""}</button>`).join("")}
          </div>
          ${methods.some((m) => feeOf(m.id)) ? `<small class="hint">Angka di kanan adalah biaya layanan tiap metode, sesuai tarif Midtrans dan PPN.</small>` : ""}
          <p class="pay-tip" data-for="qris"${method === "qris" && touch() ? "" : " hidden"}>${ICON.camera}<span><b>Bayar dari HP ini?</b> Simpan gambar QR, lalu pilih dari galeri di aplikasi bank atau e-wallet.</span></p>
        </div>` : ""}
        ${q.unlimited || !(q.due > 0) ? "" : `
        <details class="cr-fold pay-promo-fold" data-fold="promo"${promo || q.promo_error ? " open" : ""}>
          <summary><span>Punya kode promo?</span>${q.promo_discount ? `<small>${esc(promo.toUpperCase())} · −${rp(q.promo_discount)}</small>` : ""}</summary>
          <form class="pay-promo" novalidate>
            <label class="sr-only" for="pay-promo">Kode promo</label>
            <input id="pay-promo" name="promo" placeholder="Kode promo" maxlength="30" autocomplete="off" value="${esc(promo)}"${q.promo_error ? ' aria-invalid="true" aria-describedby="promo-err"' : ""} />
            <button type="submit" class="btn small">${promo ? "Ganti" : "Pakai"}</button>
          </form>
          ${q.promo_error ? `<p class="pay-err" id="promo-err" role="alert">${esc(friendly(q.promo_error))}</p>` : ""}
        </details>`}
        <p class="pay-note">${ICON.shield}<span>${upgrade
          ? "Perubahan berlaku begitu pembayaran terkonfirmasi. Tamu yang sudah masuk tidak terganggu."
          : q.amount ? "Begitu pembayaran terkonfirmasi, acara langsung aktif dan QR siap dibagikan." : "Acara langsung aktif dan QR siap dibagikan."}</span></p>
        ${q.amount ? `<p class="hint pay-legal">Dengan membayar, kamu menyetujui <a href="/syarat.html" target="_blank" rel="noopener">Syarat layanan</a> dan <a href="/pengembalian-dana.html" target="_blank" rel="noopener">Kebijakan pengembalian dana</a>.</p>` : ""}
        ${opts.foot || ""}
        ${totalBar({ total: money(totalOf(method)), note: note(), lines: lines(), buttons: `<button type="button" class="btn primary" data-act="pay"${noMethod ? " disabled" : ""}>${payLabel()}</button>` })}
      </div>`; };
    if (first) draw(); else keepPlace(host, draw);
    if (q.promo_error) host.querySelector(".pay-promo-fold").open = true;
    first = false;
    bindTotalBar(host, barState);
    opts.onDraw?.(host);
    host.querySelector('[data-act="back"]')?.addEventListener("click", () => { stop(); opts.onBack(); });
    host.querySelector(".pay-promo")?.addEventListener("submit", (e) => { e.preventDefault(); promo = e.target.promo.value.trim(); e.target.querySelector("button").disabled = true; summary(); });
    host.querySelector('[data-act="pay"]').onclick = (e) => pay(e.currentTarget, cfg, q.amount, payLabel);
    // Pilih metode: klik, atau panah kiri/kanan/atas/bawah di dalam grup (pola radio)
    const group = host.querySelector(".pay-method-grid");
    if (group) {
      const pick = (id, focus) => {
        method = id; saveMethod(id);
        group.querySelectorAll("[data-method]").forEach((b) => {
          const on = b.dataset.method === id;
          b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1;
          if (on && focus) b.focus();
        });
        host.querySelector(".pay-tip").hidden = id !== "qris" || !touch();
        host.querySelector('[data-act="pay"]').textContent = payLabel();
        setTotal(host, money(totalOf(id)), lines(), note());
      };
      group.onclick = (e) => { const b = e.target.closest("[data-method]"); if (b) pick(b.dataset.method); };
      group.onkeydown = (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const ids = methods.map((m) => m.id);
        pick(ids[(ids.indexOf(method) + d + ids.length) % ids.length], true);
      };
    }
  }

  async function pay(btn, cfg, amount, label) {
    btn.disabled = true; btn.textContent = amount ? "Menyiapkan pembayaran…" : ev.event_id ? "Mengaktifkan…" : "Membuat acara…";
    try {
      if (opts.prepare) {
        ev = await opts.prepare();
        if (ev.pay_status !== "draft") { stop(); return opts.onPaid?.(null, ev); }   // ukuran gratis: langsung aktif
      }
      order = await payFetch("checkout", { event_id: ev.event_id, guests: P.guests, shots: P.shots, promo: P.unlimited ? null : promo || null, method: amount ? method : null, unlimited: P.unlimited, keep_days: P.keepDays, ends_at: P.endsAt });
      if (order.status === "paid") return done();
      if (stopped) return;
      timeUp = false;
      waiting();
      await openSnap(cfg);
    } catch (e) {
      toast(friendly(e), 6000);
      // Metode baru saja dimatikan admin: muat ulang daftar metode
      if (String(e?.message || "").includes("METODE_NONAKTIF")) { await priceSettings(true).catch(() => null); return summary(); }
      if (btn.isConnected) { btn.disabled = false; btn.textContent = label(); }
    }
  }

  async function openSnap(cfg) {
    cfg ||= await priceSettings();
    // Mode pesanan menentukan snap.js; pengaturan yang di-cache bisa sudah usang (Client Key ikut mode)
    const production = typeof order.production === "boolean" ? order.production : cfg.midtrans_production;
    if (production !== Boolean(cfg.midtrans_production)) cfg = await priceSettings(true);
    const snap = await loadSnap(cfg, production);
    snap.pay(order.snap_token, {
      onSuccess: () => check(true), onPending: () => check(false), onError: () => toast("Pembayaran gagal. Coba lagi atau pilih metode lain."),
      onClose: () => check(false),
    });
  }

  async function check(loud) {
    try {
      const o = await payFetch("status", { order_id: order.id });
      if (stopped) return;
      order = { ...order, ...o };
      if (o.status === "paid") return done();
      if (o.status === "expired" || o.status === "failed") return waiting();
      if (loud) toast("Pembayaran belum terkonfirmasi. Tunggu sebentar lalu cek lagi.");
      renderStatus();
    } catch (e) { if (loud) toast(friendly(e)); }
  }

  function waiting() {
    stop(); stopped = false;
    const dead = timeUp || order.status === "expired" || order.status === "failed";
    host.innerHTML = `
      <div class="pay pay-wait">
        <span class="pay-icon ${dead ? "bad" : ""}" aria-hidden="true">${ICON.clock}</span>
        <h3 tabindex="-1">${dead ? (order.status === "failed" ? "Pembayaran gagal" : "Waktu pembayaran habis") : "Menunggu pembayaran"}</h3>
        <p>${dead ? "Buat pembayaran baru; acaramu tetap tersimpan. Kalau kamu sudah terlanjur membayar, tekan cek status." : "Selesaikan pembayaran di jendela Midtrans. Halaman ini otomatis berganti begitu pembayaran diterima."}</p>
        <div class="pay-card pay-lines">
          <div><span>Total${order.pay_fee ? ` <small>(termasuk biaya layanan ${rp(order.pay_fee)})</small>` : ""}</span><b>${rp(order.amount)}</b></div>
          ${order.promo_code ? `<div><span>Kode promo</span><b>${esc(order.promo_code)}</b></div>` : ""}
          <div><span>Metode</span><b class="pay-method">${esc(PAY_LABEL[order.payment_type] || methodName(order.pay_method) || order.payment_type || "Belum dipilih")}</b></div>
          ${dead ? "" : `<div><span>Bayar sebelum</span><b class="pay-deadline"></b></div>`}
          <div><span>No. pesanan</span><code>${esc(order.id)}</code></div>
        </div>
        <div class="pay-actions">
          ${dead ? `<button type="button" class="btn primary" data-act="change">Buat pembayaran baru</button>
               <button type="button" class="btn" data-act="check">Saya sudah bayar, cek status</button>`
            : `<button type="button" class="btn primary" data-act="reopen">Buka lagi jendela pembayaran</button>
               <button type="button" class="btn" data-act="check">Saya sudah bayar, cek status</button>
               <button type="button" class="btn ghost" data-act="change">${upgrade ? "Ganti metode pembayaran" : "Ubah pesanan atau metode"}</button>`}
          <p class="hint">Boleh ditutup dulu. Lanjutkan kapan saja dari <a href="#/">beranda</a>${upgrade ? " atau Panel acara" : ""}.</p>
        </div>
      </div>`;
    host.querySelector('[data-act="reopen"]')?.addEventListener("click", () => openSnap().catch((e) => toast(friendly(e))));
    host.querySelector('[data-act="check"]')?.addEventListener("click", () => check(true));
    // Kembali ke ringkasan; checkout berikutnya membuat pesanan baru dan membatalkan yang ini
    host.querySelector('[data-act="change"]')?.addEventListener("click", () => { first = true; summary(); });
    renderStatus();
    if (!dead) timer = setInterval(renderStatus, 1000);
    // Webhook Midtrans memperbarui database; cek ringan tiap 4 detik (10 detik setelah waktu habis)
    poll = setInterval(async () => {
      try {
        const o = await rpc("order_status", { p_order: order.id });
        if (stopped) return;
        if (o.status === "paid") done();
        else if (o.status !== order.status) { order = { ...order, ...o }; waiting(); }
      } catch { /* coba lagi */ }
    }, dead ? 10000 : 4000);
  }

  function renderStatus() {
    const d = host.querySelector(".pay-deadline"); if (!d) return;
    const left = Math.max(0, new Date(order.expires_at) - Date.now());
    if (!left && !timeUp) return expire();
    const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
    d.textContent = `${new Date(order.expires_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })} · sisa ${mm}:${String(ss).padStart(2, "0")}`;
    const m = host.querySelector(".pay-method");
    if (m && order.payment_type) m.textContent = PAY_LABEL[order.payment_type] || order.payment_type;
  }
  // Batas waktu lewat: tanya Midtrans sekali lagi, lalu tawarkan pembayaran baru
  async function expire() {
    timeUp = true;
    await check(false);
    if (!stopped && order.status === "pending") waiting();
  }

  function done() {
    stop();
    if (!opts.quiet) toast("Pembayaran diterima. Terima kasih!");
    opts.onPaid?.(order, ev);
  }

  if (opts.resume && typeof opts.resume === "object") adopt(opts.resume);
  else if (opts.resume && ev.event_id) {
    host.innerHTML = `<p class="hint">Memeriksa pesanan…</p>`;
    pendingOrder(ev.event_id).then((o) => (stopped ? null : o ? adopt(o) : summary()));
  } else summary();
  return stop;
}

// Dialog pembayaran (Panel, Dashboard). Hanya tertutup lewat tombol X supaya tidak hilang saat membayar.
const dialogHost = () => modal(`<div class="dialog pay-dialog"><button type="button" class="round-btn ghost-round pay-x" data-act="x" aria-label="Tutup">${ICON.close}</button><div class="pay-host"></div></div>`, { lock: true });
export function openPayment(ev, opts = {}) {
  const { box, close } = dialogHost();
  const stop = mountPayment(box.querySelector(".pay-host"), ev, {
    resume: true, ...opts, onPaid: (o, st) => { close(); opts.onPaid?.(o, st); },
  });
  box.querySelector(".pay-x").onclick = () => { stop(); close(); opts.onClose?.(); };
  watchClosed(box, stop);
}
function watchClosed(box, stop) {
  const obs = new MutationObserver(() => { if (!box.isConnected) { stop(); obs.disconnect(); } });
  obs.observe(document.body, { childList: true });
  // Pindah halaman saat dialog terbuka: dialog ikut ditutup
  addEventListener("hashchange", () => box.remove(), { once: true });
}

// Upgrade acara aktif: tamu & potretan, jadwal selesai, masa simpan. Beberapa perubahan bisa digabung;
// semua dibayar sebagai selisih dari yang sudah dibayar.
export async function openUpgrade(ev, { members = null, onPaid, onClose } = {}) {
  let cfg, now;
  try {
    [cfg, now] = await Promise.all([priceSettings(true),
      rpc("price_quote", { p_guests: ev.max_members, p_shots: ev.max_shots, p_event: ev.event_id, p_unlimited: Boolean(ev.unlimited), p_keep_days: ev.keep_days })]);
  } catch (e) { return toast(friendly(e)); }
  const base = { ...ev, extra_days_paid: now.extra_days_paid };
  const cap = shotsCap(cfg), full = !ev.unlimited && members !== null && members >= ev.max_members;
  const keepOpts = keepChoices(cfg, ev.keep_days);
  // ends: jadwal selesai baru (ISO) atau null = tidak diubah
  const st = { guests: ev.max_members, shots: ev.max_shots, unlimited: Boolean(ev.unlimited), keepDays: ev.keep_days || cfg.keep_free_days, ends: null };
  const { box, close } = dialogHost();
  const host = box.querySelector(".pay-host"), barState = {};
  let stopPay = () => {}, fresh = true;
  box.querySelector(".pay-x").onclick = () => { stopPay(); close(); onClose?.(); };
  watchClosed(box, () => stopPay());
  const endsErr = () => {
    if (!st.ends) return "";
    if (new Date(st.ends) <= new Date()) return "Jadwal selesai harus di masa depan.";
    if (ev.starts_at && new Date(st.ends) <= new Date(ev.starts_at)) return "Jadwal selesai harus setelah waktu mulai.";
    return "";
  };
  const changed = () => ({
    size: st.unlimited !== Boolean(ev.unlimited) || (!st.unlimited && (st.guests !== ev.max_members || st.shots !== ev.max_shots)),
    ends: Boolean(st.ends), keep: st.keepDays !== ev.keep_days,
  });
  const sizeText = (u, g, r) => (u ? "Tanpa batas" : `${g} tamu × ${r} potretan`);
  const fold = (id, title, from, to, body) => `
    <details class="cr-fold" data-fold="${id}">
      <summary><span><b>${title}</b><small>${esc(from)}${to ? ` → <em>${esc(to)}</em>` : ""}</small></span></summary>
      <div class="cr-fold-in">${body}</div></details>`;
  function draw() {
    const bad = endsErr(), c = changed(), same = !c.size && !c.ends && !c.keep;
    const q = estimate(cfg, { guests: st.guests, shots: st.shots, unlimited: st.unlimited, keepDays: st.keepDays, ends: bad ? null : st.ends }, base);
    const later = st.ends && ev.ends_at && new Date(st.ends) > new Date(ev.ends_at);
    host.innerHTML = `
      <div class="pay upgrade">
        <h3>Upgrade acara</h3>
        ${full ? `<p class="pay-warn" role="status">${ICON.bell}<span><b>Peserta sudah penuh (${members}/${ev.max_members}).</b> Tamu baru tertahan di layar gabung.</span></p>` : `<p class="hint">Pilih yang mau diubah. Kamu cukup membayar selisihnya.</p>`}
        ${ev.unlimited ? `<p class="hint">Acara ini sudah Unlimited tamu & potretan.</p>` : fold("size", "Tamu & potretan", sizeText(false, ev.max_members, ev.max_shots), c.size ? sizeText(st.unlimited, st.guests, st.shots) : "", `
          ${st.unlimited ? "" : sizeField({ key: "guests", label: "Jumlah tamu", value: st.guests, min: ev.max_members, max: cfg.max_members_limit,
            presets: G_PRESETS.filter((v) => v > ev.max_members && v <= cfg.max_members_limit).slice(0, 4).map((v) => [v]), info: infoHtml(guestsInfo(cfg, st.guests, st.shots)) })
          + sizeField({ key: "shots", label: "Potretan per tamu", value: st.shots, min: ev.max_shots, max: cap,
            presets: shotPresets(cfg, cap, ev.max_shots), info: infoHtml(shotsInfo(cfg, st.shots)), hint: "Tambahan potretan berlaku juga untuk tamu yang sudah masuk." })}
          <button type="button" class="up-unl" role="switch" data-act="unl" aria-checked="${st.unlimited}">
            <span><b>Unlimited tamu & potretan</b><small>${rp(cfg.price_unlimited)} · tanpa diskon & promo · album dibuka setelah acara selesai</small></span>
            <span class="switch bare" aria-hidden="true"><span class="knob"></span></span></button>`)}
        ${fold("ends", "Jadwal selesai", ev.ends_at ? fmtDate(ev.ends_at) : "tanpa jadwal selesai", c.ends && !bad ? fmtDate(st.ends) : "", `
          <div class="up-ends">
            <input type="datetime-local" id="up-ends" data-act="ends" aria-label="Jadwal selesai" value="${toLocalInput(st.ends || ev.ends_at)}" min="${toLocalInput(new Date().toISOString())}"${bad ? ' aria-invalid="true"' : ""} />
            ${st.ends ? `<button type="button" class="btn small ghost" data-act="ends-reset">Batal ubah</button>` : ""}
          </div>
          ${bad ? `<p class="pay-err" role="alert">${bad}</p>` : ""}
          <small class="hint">Dimajukan gratis. Diundur ${rp(cfg.reschedule_per_day ?? 3890)} per hari, atau ${rp(cfg.reschedule_same_day ?? 1890)} bila hanya jamnya yang diundur di hari yang sama.</small>
          ${q.extra_day_fee || !later ? `<small class="hint">Acara lebih dari ${cfg.event_base_hours ?? 24} jam dari waktu mulai ditambah ${rp(cfg.extra_day_price ?? 25000)} per hari tambahan.</small>` : ""}`)}
        ${keepOpts.length > 1 ? fold("keep", "Simpan foto", `${ev.keep_days} hari`, c.keep ? `${st.keepDays} hari` : "", `
          <div class="cr-opts" role="radiogroup" aria-label="Simpan foto">${keepOpts.map(({ days, fee }) => {
            const due = Math.max(0, fee - q.keep_credit);
            return `<button type="button" class="cr-pick" role="radio" data-keep="${days}" aria-checked="${days === st.keepDays}"><b>${days} hari</b><small>${days === ev.keep_days ? "sekarang" : due ? `+${rp(due)}` : "Gratis"}</small></button>`; }).join("")}</div>`) : ""}
        ${totalBar({ label: "Bayar selisih", total: rp(q.amount), note: same ? "belum ada perubahan" : q.amount ? "belum termasuk biaya layanan" : "", lines: priceLines(cfg, q, st),
          buttons: `${cfg.payments_enabled ? `<button type="button" class="btn primary" data-act="next" ${same || bad ? "disabled" : ""}>${same ? "Pilih yang mau diubah" : q.amount ? "Lanjut ke pembayaran" : "Simpan tanpa biaya"}</button>` : ""}${ev.is_admin && (q.amount || !cfg.payments_enabled) && !same && !bad ? `<button type="button" class="btn up-gift" data-act="gift">Terapkan tanpa bayar</button>` : ""}` })}
      </div>`;
  }
  function render() {
    if (fresh) { draw(); if (full) host.querySelector('[data-fold="size"]').open = true; fresh = false; } else keepPlace(host, draw);
    bindTotalBar(host, barState);
    bindSizeFields(host, { guests: [ev.max_members, cfg.max_members_limit], shots: [ev.max_shots, cap] }, (k) => st[k], (k, v) => { st[k] = v; render(); });
    host.querySelectorAll("[data-tip]").forEach((b) => (b.onclick = () => { const k = b.dataset.tip; st[k] = k === "unlimited" ? true : Number(b.dataset.tipV); render(); }));
    host.querySelector('[data-act="unl"]')?.addEventListener("click", () => { st.unlimited = !st.unlimited; render(); });
    host.querySelectorAll("[data-keep]").forEach((b) => (b.onclick = () => { st.keepDays = Number(b.dataset.keep); render(); }));
    host.querySelector('[data-act="ends"]').addEventListener("change", (e) => {
      const v = fromLocalInput(e.target.value);
      // Sama dengan jadwal sekarang (atau dikosongkan) = tidak diubah
      st.ends = v && !(ev.ends_at && toLocalInput(v) === toLocalInput(ev.ends_at)) ? v : null;
      render();
    });
    host.querySelector('[data-act="ends-reset"]')?.addEventListener("click", () => { st.ends = null; render(); });
    host.querySelector('[data-act="gift"]')?.addEventListener("click", async () => {
      const c = changed();
      if (!(await confirmDialog({ title: "Terapkan tanpa bayar?", text: "Khusus superadmin. Perubahan langsung berlaku, tidak ada tagihan, dan tercatat di Log.", ok: "Terapkan" }))) return;
      const p = { ...(c.size ? (st.unlimited ? { unlimited: true } : { max_members: st.guests, max_shots: st.shots }) : {}), ...(c.ends ? { ends_at: st.ends } : {}), ...(c.keep ? { keep_days: st.keepDays } : {}) };
      try { await rpc("set_event", { p_event: ev.event_id, p_patch: p }); } catch (e) { return toast(friendly(e)); }
      toast("Perubahan diterapkan tanpa tagihan.");
      close(); onPaid?.(null);
    });
    host.querySelector('[data-act="next"]')?.addEventListener("click", () => {
      const folds = [...host.querySelectorAll("details[open]")].map((d) => d.dataset.fold);
      stopPay = mountPayment(host, ev, { guests: st.guests, shots: st.shots, unlimited: st.unlimited, keepDays: st.keepDays, endsAt: st.ends,
        onBack: () => { fresh = true; render(); folds.forEach((f) => { const d = host.querySelector(`[data-fold="${f}"]`); if (d) d.open = true; }); },
        onPaid: (o) => { close(); onPaid?.(o); } });
      box.firstElementChild.scrollTop = 0;
    });
  }
  render();
}

// Isi pesanan dalam satu baris, untuk riwayat pembayaran di Panel
export function orderTitle(o) {
  const size = o.unlimited ? "Unlimited tamu & potretan" : `${o.guests} tamu × ${o.shots}`;
  if (o.kind !== "upgrade") return `Acara ${size}`;
  const parts = [];
  if (o.list_price > o.credit) parts.push(`Upgrade ke ${size}`);
  if (o.ends_at) parts.push("Ubah jadwal selesai");
  if (o.keep_fee > 0) parts.push(`Simpan foto ${o.keep_days} hari`);
  return parts.join(" · ") || "Upgrade acara";
}
