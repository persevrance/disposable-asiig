// Buat acara (#/buat), halaman penuh empat langkah:
// 1 Acara: jenis, nama, jadwal · 2 Paket: semua yang memengaruhi harga · 3 Tampilan (opsional) ·
// 4 Periksa & bayar. Total harga selalu terlihat di bawah layar mulai langkah 2.
// Acara baru dibuat di database saat tombol bayar ditekan. Draf yang belum dibayar dibuka lagi di
// langkah 4 (renderCreate dengan draft) dan tetap bisa diubah tanpa biaya.
// Isian disimpan di sessionStorage supaya tidak hilang saat halaman dimuat ulang.
import { t, locale } from "./i18n.js";
import QRCode from "qrcode";
import { rpc, friendly } from "./supabase.js";
import { FILMS } from "./film.js";
import { uploadCover, coverUrl as coverSrc } from "./storage.js";
import { openCrop } from "./crop.js";
import { duplicateEvent, cardData, inviteLink, deleteEventFiles } from "./owner.js";
import { downloadQrCard } from "./qrcard.js";
import { creationClosedDialog } from "./admin.js";
import { priceSettings, mountPayment, cancelOpenOrders } from "./payment.js";
import { rp, shotsCap, keepFee, estimate } from "./price.js";
import { shotOptions, shotPresets } from "./shots.js";
import { priceLines, totalBar, bindTotalBar, money, sizeField, bindSizeFields, shotsInfo, guestsInfo, infoHtml, keepLine, keepChoices, keepTip, durationLine } from "./price-view.js";
import { el, esc, toast, fmtBytes, confirmDialog, actionSheet, copyText, keepPlace, ICON, fromLocalInput, toLocalInput, fmtRange } from "./ui.js";

const DRAFT = "createDraft", STEPS = 4;
const TYPES = [
  { id: "nikahan", name: "Nikahan", film: "pastel" },
  { id: "wisuda", name: "Wisuda", film: "senja" },
  { id: "ulang_tahun", name: "Ulang tahun", film: "pagi" },
  { id: "gathering", name: "Gathering", film: "asli" },
  { id: "trip", name: "Trip", film: "pagi" },
  { id: "lainnya", name: "Lainnya" },
];
const OPEN_MODES = [
  { id: "roll", name: "Per gulungan", tag: "Khas TitipPotret", desc: () => "Foto tamu terbuka begitu filmnya habis" },
  { id: "after", name: "Setelah acara selesai", desc: (d) => `Semua terbuka serentak${d.ends ? ` pukul ${hhmm(d.ends)}` : " saat acara selesai"}` },
  { id: "delay", name: "Cuci film dulu", desc: (d) => `Terbuka ${d.delayH} jam setelah acara selesai` },
  { id: "time", name: "Waktu tertentu", desc: () => "Pilih tanggal dan jam sendiri" },
  { id: "instant", name: "Langsung terlihat", desc: () => "Foto tamu tampil di album begitu dipotret, tanpa menunggu roll habis" },
];
const G_PRESETS = [5, 25, 50, 100, 200, 300];
const DELAYS = [1, 2, 3, 6, 12, 24];

const stampText = (iso) => { const d = iso ? new Date(iso) : new Date(); return `'${String(d.getFullYear()).slice(2)} ${String(d.getMonth() + 1).padStart(2, "0")} ${String(d.getDate()).padStart(2, "0")}`; };
const hhmm = (iso) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
const dayMon = (iso) => new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short" });
const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

// draft: status (my_status) acara milik sendiri yang belum dibayar
export async function renderCreate(setView, { me, draft = null } = {}) {
  let settings, quota, gate, price, can, role;
  try {
    [settings, quota, gate, price, can, role] = await Promise.all([
      rpc("get_settings"), rpc("my_event_quota").catch(() => null), rpc("creation_state").catch(() => null),
      priceSettings(true).catch(() => null), rpc("can_create_event").catch(() => false), rpc("my_role").catch(() => null),
    ]);
  } catch (e) { toast(friendly(e)); if (!draft) location.hash = "#/"; return; }
  const back = draft ? "#/" : role ? "#/admin/acara" : "#/";
  if (!draft) {
    // Belum berperan pembuat acara: beranda membuka formulir pengajuan (atau status pengajuannya)
    if (!can) { try { localStorage.setItem("intent", "create"); } catch { /* abaikan */ } location.hash = "#/"; return; }
    if (gate && !gate.bypass && gate.mode === "closed") { location.hash = back; creationClosedDialog(gate); return; }
    if (quota?.limit != null && quota.used >= quota.limit) {
      location.hash = back;
      confirmDialog({ title: "Batas acara habis", text: `Kamu sudah membuat ${quota.used} dari ${quota.limit} acara. Hubungi superadmin untuk menambahnya.`, ok: "Mengerti", cancel: "Tutup" });
      return;
    }
    if (quota?.storage_limit_mb && Number(quota.storage_bytes) >= quota.storage_limit_mb * 1048576) {
      location.hash = back;
      confirmDialog({ title: "Kuota storage penuh", text: `Acaramu memakai ${fmtBytes(quota.storage_bytes)} dari ${fmtBytes(quota.storage_limit_mb * 1048576)}. Hapus acara lama atau hubungi superadmin.`, ok: "Mengerti", cancel: "Tutup" });
      return;
    }
  }
  const isAdmin = Boolean(gate?.bypass); // hanya superadmin yang bisa menunjuk pembuat acara
  const small = Boolean(gate && !gate.bypass && gate.mode === "limited");
  const paid = Boolean(price?.payments_enabled && !gate?.bypass);
  // Batas potretan mengikuti rentang harga tertinggi saat pembayaran aktif
  const capShots = paid ? shotsCap(price) : settings.max_shots_limit;
  const maxShots = small ? Math.min(capShots, gate.max_shots) : capShots;
  const maxGuests = small ? Math.min(settings.max_members_limit, gate.max_guests) : settings.max_members_limit;
  const pc = Object.assign({ keep_free_days: 30, keep_per_day: 3000, keep_flat_days: 60, keep_flat: 200000, keep_max_days: 90, keep_max_price: 200000, price_unlimited: 999000, event_base_hours: 24, extra_day_price: 25000 }, price || {});
  const canUnlimited = (paid && !small) || Boolean(draft?.unlimited);
  const defFilm = FILMS[settings.default_film] ? settings.default_film : "asli";
  const shotCfg = price || settings, shotOpt = shotOptions(shotCfg); // isian awal dan pilihan cepat dari Pengaturan
  const limits = { guests: [1, maxGuests], shots: [1, maxShots], keepDays: [pc.keep_free_days + 1, pc.keep_max_days] };

  // Isian: dari draf di database, sesi sebelumnya, atau paket yang dipilih di halaman harga
  let preset = null, saved = null;
  if (!draft) {
    try { preset = JSON.parse(localStorage.getItem("createPreset") || "null"); localStorage.removeItem("createPreset"); } catch { /* abaikan */ }
    try { saved = JSON.parse(sessionStorage.getItem(DRAFT) || "null"); } catch { /* abaikan */ }
    if (saved && saved.v !== 2) saved = Object.assign(saved, { v: 2, step: 1 }); // isian dari alur lima langkah
  }
  const meta = me?.user_metadata || {};
  const D = Object.assign({
    v: 2, step: 1, type: "", name: "", host: meta.full_name || meta.name || "", starts: "", ends: "",
    lockStart: false, open: "roll", delayH: 2, openAt: "", keepDays: pc.keep_free_days, keepCustom: false, unlimited: false, film: defFilm, shots: Math.min(shotOpt.default, maxShots),
    creatorEmail: me?.email || "", dateStamp: true, gallery: false, front: true, filmChoice: true, inviteOnly: false, guests: Math.min(50, maxGuests),
    albumPrivate: false, showNames: true, welcome: "", slug: "", slugTouched: false,
    fromPrice: false,   // ukuran dari halaman harga: template acara tidak menimpanya
    sized: false,       // jumlah potretan sudah dipilih sendiri
  }, saved || {}, draft ? fromStatus(draft) : {}, preset ? {
    guests: Math.min(preset.guests, maxGuests), shots: Math.min(preset.shots, maxShots), unlimited: Boolean(preset.unlimited),
    ...(preset.keepDays ? { keepDays: preset.keepDays } : {}), fromPrice: true, step: 1,
  } : {});
  D.keepDays = Math.min(pc.keep_max_days, Math.max(1, D.keepDays || pc.keep_free_days));
  if (!draft && D.keepDays < pc.keep_free_days) D.keepDays = pc.keep_free_days;
  if (!keepChoices(pc).some((c) => c.days === D.keepDays)) D.keepCustom = true;
  if (!canUnlimited) D.unlimited = false;
  let eventId = draft?.event_id || null, current = draft;
  let coverFile = null, coverUrl = draft?.cover_path ? coverSrc(draft.cover_path) : "", slugState = { ok: true }, slugTimer = 0;
  let editing = false;     // membuka satu langkah dari "Periksa & bayar"
  let stopPay = () => {};
  const barState = {};
  const save = () => { if (eventId) return; try { sessionStorage.setItem(DRAFT, JSON.stringify(D)); } catch { /* abaikan */ } };
  const forget = () => { try { sessionStorage.removeItem(DRAFT); } catch { /* abaikan */ } };
  const touched = () => Boolean(D.name || D.welcome || D.starts);
  const sel = () => ({ guests: D.guests, shots: D.shots, unlimited: D.unlimited, keepDays: D.keepDays, starts: fromLocalInput(D.starts), ends: fromLocalInput(D.ends) });
  const est = () => estimate(price, sel());

  // Status acara (my_status) -> isian
  function fromStatus(e) {
    const ends = e.ends_at && new Date(e.ends_at), rev = e.reveal_at && new Date(e.reveal_at);
    const gap = ends && rev ? (rev - ends) / 3600e3 : null;
    const open = e.show_instantly ? "instant" : !rev ? "roll" : gap === 0 ? "after" : DELAYS.includes(gap) ? "delay" : "time";
    return {
      step: STEPS, type: e.event_type || "", name: e.name, host: e.host_name || "", starts: toLocalInput(e.starts_at), ends: toLocalInput(e.ends_at),
      lockStart: Boolean(e.lock_until_start), open, delayH: open === "delay" ? gap : 2, openAt: open === "time" ? toLocalInput(e.reveal_at) : "",
      keepDays: e.keep_days, unlimited: Boolean(e.unlimited), film: e.film || defFilm,
      guests: e.unlimited ? Math.min(50, maxGuests) : e.max_members, shots: e.unlimited ? Math.min(shotOpt.default, maxShots) : e.max_shots,
      dateStamp: e.date_stamp, gallery: e.allow_gallery, front: e.allow_front, filmChoice: e.allow_film_choice, inviteOnly: e.invite_only,
      albumPrivate: e.album_private, showNames: !e.hide_names, welcome: e.welcome_text || "", slug: e.slug || "", slugTouched: true, sized: true,
      creatorEmail: e.creator_email || "",
    };
  }

  const view = el(`<main class="create"></main>`);
  setView(view);

  // ---------- kerangka langkah ----------
  // bar: HTML bilah bawah. Fokus, posisi gulir, dan bagian yang terbuka dipertahankan saat digambar ulang.
  let shown = 0;
  function frame(title, body, { sub = "", bar = "", skip = false } = {}) {
    const home = D.step === 1 && !editing;
    const draw = () => { view.innerHTML = `
      <div class="cr-in">
        <div class="cr-top">
          <button type="button" class="round-btn ghost-round" data-act="${home ? "cancel" : "prev"}" aria-label="${home ? "Batal" : "Kembali"}">${home ? ICON.close : ICON.back}</button>
          ${skip ? `<button type="button" class="linklike cr-skip" data-act="skip">Lewati, pakai bawaan</button>` : ""}
          <span class="cr-count">${editing ? "Ubah pesanan" : `Langkah ${D.step} dari ${STEPS}`}</span>
        </div>
        <div class="cr-steps" aria-hidden="true">${Array.from({ length: STEPS }, (_, i) => `<i class="${i < D.step ? "on" : ""}"></i>`).join("")}</div>
        <div class="cr-title"><h1 tabindex="-1">${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>
        <form class="cr-body" novalidate>${body}</form>
        ${bar}
      </div>`; };
    if (shown === D.step) keepPlace(view, draw);
    else { draw(); window.scrollTo(0, 0); if (shown) view.querySelector("h1").focus({ preventScroll: true }); shown = D.step; }
    view.querySelector(".cr-body").onsubmit = (e) => { e.preventDefault(); next(); };
    view.querySelectorAll('[data-act="prev"]').forEach((b) => (b.onclick = () => { if (editing) return next(); readStep(); go(D.step - 1); }));
    view.querySelector('[data-act="skip"]')?.addEventListener("click", next);
    view.querySelector('[data-act="cancel"]')?.addEventListener("click", async () => {
      if (touched() && !(await confirmDialog({ title: "Batalkan pembuatan acara?", text: "Isian yang sudah ditulis akan dihapus.", ok: "Batalkan", cancel: "Lanjut mengisi", danger: true }))) return;
      forget(); location.hash = back;
    });
    view.querySelector('[data-act="next"]')?.addEventListener("click", next);
    bindTotalBar(view, barState);
  }
  function go(step, edit = false) { stopPay(); D.step = step; editing = edit; save(); render(); }
  // Bilah bawah: tombol, dan total mulai langkah 2 (jadwal ikut dihitung)
  function bottom() {
    const buttons = `${D.step > 1 && !editing ? `<button type="button" class="btn" data-act="prev">Kembali</button>` : ""}<button type="button" class="btn primary" data-act="next">${editing ? "Simpan perubahan" : "Lanjut"}</button>`;
    if (!paid || (D.step === 1 && !editing)) return totalBar({ total: null, buttons });
    const q = est();
    return totalBar({ total: money(q.amount), note: q.amount ? "belum termasuk biaya layanan" : "", lines: priceLines(price, q, D), buttons });
  }
  const f = () => view.querySelector(".cr-body").elements;
  // Pilihan bertombol di dalam form: data-set="kunci" data-v="nilai", dan sakelar data-flip="kunci"
  function bindPicks() {
    view.querySelectorAll("[data-set]").forEach((b) => (b.onclick = () => {
      const v = b.dataset.v; readStep();
      D[b.dataset.set] = v === "true" ? true : v === "false" ? false : v;
      save(); render();
    }));
    view.querySelectorAll("[data-flip]").forEach((b) => (b.onclick = () => { readStep(); D[b.dataset.flip] = !D[b.dataset.flip]; save(); render(); }));
  }
  const sw = (k, name, desc, on = D[k]) => `
    <div class="cr-toggle"><span><b>${name}</b><small>${desc}</small></span>
      <button type="button" class="switch bare" role="switch" data-flip="${k}" aria-checked="${Boolean(on)}" aria-label="${esc(name)}"><span class="knob"></span></button></div>`;
  const fold = (id, title, value, body) => `
    <details class="cr-fold" data-fold="${id}">
      <summary><span><b>${title}</b><small>${value}</small></span></summary>
      <div class="cr-fold-in">${body}</div></details>`;
  // Pesan galat di bawah kolomnya, hilang saat kolom diubah
  function fieldError(name, msg) {
    const inp = f()[name]; if (!inp) return toast(msg);
    inp.closest("details")?.setAttribute("open", "");
    const at = inp.closest("label, .slug-field") || inp;
    at.parentElement.querySelector(`.fld-err[data-for="${name}"]`)?.remove();
    const m = el(`<small class="fld-err" data-for="${name}" id="err-${name}" role="alert">${esc(msg)}</small>`);
    at.after(m);
    inp.setAttribute("aria-invalid", "true"); inp.setAttribute("aria-describedby", `err-${name}`);
    inp.addEventListener("input", () => { m.remove(); inp.removeAttribute("aria-invalid"); }, { once: true });
    inp.focus();
    at.scrollIntoView({ block: "center" });
  }

  // ---------- 1. Acara ----------
  function step1() {
    const keepSize = D.fromPrice || D.sized;
    const size = D.unlimited ? "Unlimited" : `${D.guests} tamu × ${D.shots} potretan`;
    frame("Acara apa dan kapan?", `
      ${D.fromPrice ? `<p class="cr-from" role="status">${ICON.check}<span>Paket dari halaman harga: <b>${size}</b></span></p>` : ""}
      <div class="cr-types" role="group" aria-label="Jenis acara">${TYPES.map((x) => `
        <button type="button" class="cr-pick" data-type="${x.id}" aria-pressed="${D.type === x.id}">
          <b>${x.name}</b><small>${shotOpt.types[x.id] ? (keepSize ? esc(FILMS[x.film]?.name || "") : `${Math.min(shotOpt.types[x.id], maxShots)} · ${esc(FILMS[x.film]?.name || "")}`) : "atur sendiri"}</small></button>`).join("")}
      </div>
      <label>Nama acara<input name="name" required maxlength="80" placeholder="Contoh: Wisuda Angkatan 2026" value="${esc(D.name)}" autocomplete="off" /></label>
      <div class="cr-dates">
        <label>Mulai<input type="datetime-local" name="starts" required value="${esc(D.starts)}" /></label>
        <label>Selesai<input type="datetime-local" name="ends" required value="${esc(D.ends)}" /></label>
      </div>
      <div class="pi" data-info="time"></div>
      ${isAdmin ? `<label>Email pembuat acara<input name="creatorEmail" type="email" inputmode="email" autocomplete="email" required placeholder="nama@email.com" value="${esc(D.creatorEmail)}" />
        <small class="hint">Isi email orang lain untuk menyerahkan acara ini kepadanya: ia langsung menjadi pembuat acara. Bila belum pernah login, acara diserahkan saat login pertama dengan email ini.</small></label>` : ""}
      ${fold("more", "Opsi lain", eventId ? "Nama penyelenggara" : "Nama penyelenggara, duplikat acara", `
        <label>Ditampilkan sebagai penyelenggara<input name="host" maxlength="60" placeholder="Contoh: Panitia Wisuda" value="${esc(D.host)}" /></label>
        ${eventId ? "" : `<button type="button" class="linklike cr-dup" data-act="dup">${ICON.copy} Duplikat dari acara sebelumnya</button>`}`)}`,
    { bar: bottom() });
    // Keterangan jadwal diperbarui di tempat: kolom tanggal tidak digambar ulang saat sedang diketik
    const time = () => {
      const box = view.querySelector('[data-info="time"]'); if (!box) return;
      const x = paid ? est().extra_days : 0;
      box.innerHTML = paid ? infoHtml({ line: durationLine(pc, x) }) : `<small class="pi-line">Kamera berhenti otomatis saat acara selesai.</small>`;
      box.classList.toggle("on", x > 0);
      if (editing && paid) { const q = est(); view.querySelector(".tb-num").textContent = money(q.amount); view.querySelector(".tb-lines").innerHTML = priceLines(price, q, D); }
    };
    time();
    for (const k of ["starts", "ends"]) f()[k].addEventListener("change", () => { readStep(); save(); time(); });
    view.querySelectorAll("[data-type]").forEach((b) => (b.onclick = () => {
      const x = TYPES.find((y) => y.id === b.dataset.type);
      readStep(); D.type = x.id;
      if (shotOpt.types[x.id]) { if (!keepSize) D.shots = Math.min(shotOpt.types[x.id], maxShots); D.film = FILMS[x.film] ? x.film : D.film; }
      save(); render();
    }));
    view.querySelector('[data-act="dup"]')?.addEventListener("click", async () => {
      let rows = [];
      try { rows = (await rpc("my_events")).filter((e) => e.is_owner).slice(0, 10); } catch (e) { return toast(friendly(e)); }
      if (!rows.length) return toast("Belum ada acara sebelumnya untuk diduplikat.");
      actionSheet("Duplikat dari acara", rows.map((e) => ({
        label: `${e.name}${e.starts_at ? ` · ${fmtRange(e.starts_at, e.ends_at)}` : ""}`,
        run: async () => { const id = await duplicateEvent(e); if (id) forget(); },
      })));
    });
  }

  // ---------- 2. Paket ----------
  function step2() {
    const packs = keepChoices(pc), purge = purgeIso();
    frame("Berapa orang dan berapa foto?", `
      ${canUnlimited ? `<div class="cr-seg" role="radiogroup" aria-label="Jenis paket">
        <button type="button" role="radio" aria-checked="${!D.unlimited}" data-set="unlimited" data-v="false"><b>Atur sendiri</b><small>Bayar sesuai ukuran</small></button>
        <button type="button" role="radio" aria-checked="${D.unlimited}" data-set="unlimited" data-v="true"><b>Unlimited</b><small>${rp(pc.price_unlimited)}</small></button>
      </div>` : ""}
      ${D.unlimited ? `<div class="cr-card cr-unl-on"><b>Tamu dan potretan tanpa batas</b><small class="hint">Bagikan QR ke siapa pun. Album dibuka setelah acara selesai. Diskon dan kode promo tidak berlaku.</small></div>` : `
      <div class="cr-card">
        ${sizeField({ key: "guests", label: "Jumlah tamu", value: D.guests, min: 1, max: maxGuests, presets: G_PRESETS.filter((v) => v <= maxGuests).map((v) => [v]),
          info: paid ? infoHtml(guestsInfo(pc, D.guests, D.shots, canUnlimited)) : infoHtml({ line: `Maksimal ${maxGuests} tamu${small ? " (sedang dibatasi)" : ""}.` }) })}
        ${sizeField({ key: "shots", label: "Potretan per tamu", value: D.shots, min: 1, max: maxShots, presets: shotPresets(shotCfg, maxShots),
          info: paid ? infoHtml(shotsInfo(pc, D.shots)) : infoHtml({ line: `Bebas 1–${maxShots} potretan${small ? " (sedang dibatasi)" : ""}.` }) })}
      </div>`}
      <fieldset class="cr-radios cr-keep"><legend>Simpan foto selama</legend>
        <div class="cr-opts" role="radiogroup" aria-label="Simpan foto selama">${packs.map((k) => `
          <button type="button" class="cr-pick" role="radio" data-keep="${k.days}" aria-checked="${!D.keepCustom && D.keepDays === k.days}"><b>${k.days} hari</b>${paid ? `<small>${k.fee ? `+${rp(k.fee)}` : "Gratis"}</small>` : ""}</button>`).join("")}
          <button type="button" class="cr-pick" role="radio" data-keep="custom" aria-checked="${D.keepCustom}"><b>Jumlah lain</b>${paid ? `<small>${rp(pc.keep_per_day)} per hari</small>` : ""}</button>
        </div>
        ${D.keepCustom ? sizeField({ key: "keepDays", label: "Jumlah hari", value: D.keepDays, min: limits.keepDays[0], max: limits.keepDays[1], presets: [],
          info: paid ? infoHtml({ line: D.keepDays < pc.keep_flat_days ? `${D.keepDays - pc.keep_free_days} hari × ${rp(pc.keep_per_day)} = ${rp(keepFee(pc, D.keepDays))}` : `Biaya simpan ${rp(keepFee(pc, D.keepDays))}`, tip: keepTip(pc, D.keepDays) }) : "" })
          : paid ? `<div class="pi">${infoHtml({ line: keepLine(pc) })}</div>` : ""}
        <small class="hint">Foto dihapus otomatis ${esc(longDay(purge))}. Unduh album sebelum itu.</small>
      </fieldset>
      ${paid ? `<small class="hint">Bisa tambah tamu atau potretan kapan saja, cukup bayar selisihnya.</small>` : ""}`, { bar: bottom() });
    bindPicks();
    const get = (k) => D[k], set = (k, v) => { D[k] = v; if (k === "shots") D.sized = true; save(); render(); };
    bindSizeFields(view, limits, get, set);
    view.querySelectorAll("[data-tip]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.tip;
      if (k === "keepDays") D.keepCustom = false;
      set(k, k === "unlimited" ? true : Number(b.dataset.tipV));
    }));
    view.querySelectorAll("[data-keep]").forEach((b) => (b.onclick = () => {
      const v = b.dataset.keep;
      D.keepCustom = v === "custom";
      if (v !== "custom") D.keepDays = Number(v);
      else if (packs.some((k) => k.days === D.keepDays)) D.keepDays = Math.min(limits.keepDays[1], pc.keep_free_days + 7);
      save(); render();
    }));
  }

  // ---------- jadwal turunan ----------
  function revealIso() {
    if (D.open === "after") return D.ends ? fromLocalInput(D.ends) : null;
    if (D.open === "delay") return D.ends ? new Date(new Date(fromLocalInput(D.ends)).getTime() + D.delayH * 3600e3).toISOString() : null;
    if (D.open === "time") return D.openAt ? fromLocalInput(D.openAt) : null;
    return null;
  }
  function purgeIso() {
    const base = fromLocalInput(D.ends) || fromLocalInput(D.starts) || new Date().toISOString();
    return new Date(new Date(base).getTime() + D.keepDays * 86400e3).toISOString();
  }
  const longDay = (iso) => new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
  function openText() {
    const rev = revealIso();
    return D.open === "instant" ? "Langsung terlihat" : D.open === "roll" ? "Per gulungan" : D.open === "delay" ? `Cuci film ${D.delayH} jam` : rev ? `${dayMon(rev)}, ${hhmm(rev)}` : "Setelah acara";
  }

  // ---------- 3. Tampilan (opsional) ----------
  function step3() {
    if (!D.slugTouched && !D.slug && D.name) D.slug = slugify(D.name);
    const fl = FILMS[D.film] || FILMS[defFilm], rev = revealIso(), purge = purgeIso();
    frame("Seperti apa tampilannya?", `
      <div class="cr-film">
        <div class="cr-polaroid"><span class="film-swatch fs-${esc(D.film)}" role="img" aria-label="Pratinjau efek film ${esc(fl.name)}">${D.dateStamp ? `<em>${stampText(fromLocalInput(D.starts))}</em>` : ""}</span></div>
        <div><b>Efek film: ${esc(fl.name)}</b><p>${esc(fl.desc)}</p></div>
      </div>
      <div class="cr-chips" role="group" aria-label="Efek film">${Object.entries(FILMS).map(([id, x]) => `
        <button type="button" class="cr-chip" data-set="film" data-v="${id}" aria-pressed="${D.film === id}"><span class="film-swatch fs-${id}" aria-hidden="true"></span>${esc(x.name)}</button>`).join("")}</div>
      ${fold("open", "Kapan album dibuka?", esc(openText()), `
        <div class="cr-radios" role="radiogroup" aria-label="Kapan album dibuka?">
        ${OPEN_MODES.map((m) => `
          <button type="button" class="cr-radio" role="radio" aria-checked="${D.open === m.id}" data-set="open" data-v="${m.id}" ${D.unlimited && m.id === "roll" ? 'disabled title="Tidak tersedia untuk Unlimited"' : ""}>
            <i aria-hidden="true"></i><span><b>${m.name}${m.tag ? ` <em>${m.tag}</em>` : ""}</b><small>${esc(m.desc(D))}</small></span></button>`).join("")}
        </div>
        ${D.open === "delay" ? `<label>Durasi cuci film<select name="delayH">${DELAYS.map((h) => `<option value="${h}" ${D.delayH === h ? "selected" : ""}>${h} jam setelah selesai</option>`).join("")}</select></label>` : ""}
        ${D.open === "time" ? `<label>Album dibuka pada<input type="datetime-local" name="openAt" value="${esc(D.openAt)}" /></label>` : ""}
        <div class="cr-timeline" role="list" aria-label="Garis waktu acara">
          <span role="listitem"><b>${D.starts ? hhmm(fromLocalInput(D.starts)) : "–"}</b>mulai</span>
          <span role="listitem"><b>${D.ends ? hhmm(fromLocalInput(D.ends)) : "–"}</b>kamera berhenti</span>
          <span role="listitem" class="hot"><b>${D.open === "instant" ? "langsung" : D.open === "roll" ? "per tamu" : rev ? hhmm(rev) : "–"}</b>${D.open === "instant" ? "foto langsung terbuka" : D.open === "roll" ? "film habis = terbuka" : `album dibuka${rev && D.ends && dayMon(rev) !== dayMon(fromLocalInput(D.ends)) ? ` ${dayMon(rev)}` : ""}`}</span>
          <span role="listitem"><b>${dayMon(purge)}</b>hapus otomatis</span>
        </div>`)}
      ${fold("camera", "Kamera", [D.dateStamp ? "cap tanggal" : "", D.gallery ? "galeri" : "tanpa galeri", D.front ? "kamera depan" : "", D.lockStart ? "aktif saat mulai" : ""].filter(Boolean).join(" · "), `
        <div class="cr-toggles">
          ${sw("dateStamp", "Tanda tanggal", "Cap tanggal oranye di pojok foto")}
          ${sw("gallery", "Izinkan unggah dari galeri", "Matikan agar semua foto diambil saat acara")}
          ${sw("front", "Izinkan kamera depan", "Tamu bisa selfie")}
          ${sw("filmChoice", "Tamu boleh memilih efek film", "Kalau mati, semua foto memakai efek di atas")}
          ${sw("lockStart", "Kamera aktif saat acara dimulai", `Sebelum ${D.starts ? hhmm(fromLocalInput(D.starts)) : "mulai"}, tamu yang sudah bergabung melihat hitung mundur`)}
        </div>`)}
      ${fold("privacy", "Privasi", [D.inviteOnly ? "hanya yang diundang" : "siapa pun dengan link", D.albumPrivate ? "album khusus penyelenggara" : "album untuk semua tamu"].join(" · "), `
        <span class="cr-label">Siapa yang bisa bergabung?</span>
        <div class="cr-seg" role="radiogroup" aria-label="Cara bergabung">
          <button type="button" role="radio" aria-checked="${!D.inviteOnly}" data-set="inviteOnly" data-v="false"><b>Siapa pun dengan link</b><small>Scan QR atau kode</small></button>
          <button type="button" role="radio" aria-checked="${D.inviteOnly}" data-set="inviteOnly" data-v="true"><b>Hanya yang diundang</b><small>Daftar email, diisi di Panel</small></button>
        </div>
        <span class="cr-label">Siapa yang bisa melihat album?</span>
        <div class="cr-seg two" role="radiogroup" aria-label="Akses album">
          <button type="button" role="radio" aria-checked="${!D.albumPrivate}" data-set="albumPrivate" data-v="false"><b>Semua tamu</b></button>
          <button type="button" role="radio" aria-checked="${D.albumPrivate}" data-set="albumPrivate" data-v="true"><b>Hanya penyelenggara</b></button>
        </div>
        ${D.albumPrivate ? `<small class="hint">Tamu tetap melihat fotonya sendiri.</small>` : ""}
        <div class="cr-toggles">${sw("showNames", "Tampilkan nama pemotret", "Nama muncul di bawah foto")}</div>`)}
      ${fold("cover", "Sampul dan tautan", coverUrl ? "sampul terpasang" : "belum ada sampul", `
        <div class="cr-cover">
          <div class="cr-cover-pick">
            <label class="cr-upload">${ICON.album}<span>${coverUrl ? "Ganti sampul" : "Pilih sampul"}</span><input type="file" name="cover" accept="image/*" hidden /></label>
            <small class="hint">Foto atau kartu undangan. Bisa dipotong manual.</small>
          </div>
          <div class="cr-phone" role="img" aria-label="Pratinjau layar tamu">
            <div><span class="cr-ph-cover"${coverUrl ? ` style="background-image:url('${esc(coverUrl)}')"` : ""}></span>
              <b>${esc(D.name || "Nama acara")}</b><i></i><i></i><em></em></div>
          </div>
        </div>
        <label>Pesan sambutan
          <textarea name="welcome" rows="2" maxlength="300" placeholder="Abadikan momen dari sudut pandangmu!">${esc(D.welcome)}</textarea></label>
        <label for="cr-slug">Tautan khusus</label>
        <span class="slug-field cr-slug"><span>${esc(location.host)}/</span>
          <input id="cr-slug" name="slug" maxlength="40" autocomplete="off" spellcheck="false" placeholder="wisuda2026" value="${esc(D.slug)}" aria-describedby="cr-slug-msg" /></span>
        <small id="cr-slug-msg" class="cr-slug-msg" aria-live="polite"></small>`)}`,
    { sub: "Opsional. Semua sudah diisi, jadi boleh langsung lanjut.", bar: bottom(), skip: !editing });
    bindPicks();
    const fe = f();
    for (const k of ["delayH", "openAt"]) fe[k]?.addEventListener("change", () => { readStep(); save(); render(); });
    fe.cover.onchange = async () => {
      const file = fe.cover.files[0];
      fe.cover.value = ""; // supaya file yang sama bisa dipilih lagi
      if (!file) return;
      const cropped = await openCrop(file);
      if (!cropped) return; // dibatalkan
      if (coverUrl.startsWith("blob:")) URL.revokeObjectURL(coverUrl);
      coverFile = cropped;
      coverUrl = URL.createObjectURL(cropped);
      readStep(); render();
    };
    fe.welcome.oninput = () => { D.welcome = fe.welcome.value; save(); };
    fe.slug.oninput = () => {
      const v = fe.slug.value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      if (v !== fe.slug.value) fe.slug.value = v;
      D.slug = v; D.slugTouched = true; save(); checkSlug();
    };
    checkSlug();
  }
  function checkSlug() {
    clearTimeout(slugTimer);
    const show = (cls, text) => {
      const msg = view.querySelector(".cr-slug-msg"), box = view.querySelector(".cr-slug"); if (!msg) return;
      for (const c of ["ok", "bad"]) { box.classList.toggle(c, c === cls); msg.classList.toggle(c, c === cls); }
      msg.textContent = text;
    };
    if (!D.slug) { slugState = { ok: true }; return show("", "Kosongkan bila cukup memakai kode undangan."); }
    if (eventId && D.slug === current?.slug) { slugState = { ok: true }; return show("ok", "Tautan ini sudah dipakai acaramu."); }
    show("", "Memeriksa…");
    const asked = D.slug;
    slugTimer = setTimeout(async () => {
      let r;
      try { r = await rpc("slug_available", { p_slug: asked }); } catch { slugState = { ok: true }; return show("", ""); }
      if (asked !== D.slug) return;
      // Tautan yang diisi otomatis dari nama acara dan ternyata terpakai: cukup dikosongkan
      if (!r.ok && !D.slugTouched) { D.slug = ""; slugState = { ok: true }; save(); const inp = view.querySelector("#cr-slug"); if (inp) inp.value = ""; return show("", "Kosongkan bila cukup memakai kode undangan."); }
      slugState = { ok: r.ok };
      show(r.ok ? "ok" : "bad", r.ok ? "Tersedia · kode undangan cadangan tetap dibuat" : r.reason === "taken" ? "Sudah dipakai acara lain" : "Huruf kecil, angka, dan tanda hubung, 3–40 karakter");
    }, 350);
  }

  // ---------- 4. Periksa & bayar ----------
  function reviewHtml() {
    const days = `Simpan foto ${D.keepDays} hari`;
    const row = (step, title, main, sub) => `
      <div class="rv-row"><div><small>${title}</small><b${step === 1 ? " data-raw" : ""}>${esc(main)}</b><span>${esc(sub)}</span></div>
        <button type="button" class="linklike" data-edit="${step}" aria-label="Ubah ${title}">Ubah</button></div>`;
    return `<div class="rv">
      ${row(1, "Acara", D.name, fmtRange(fromLocalInput(D.starts), fromLocalInput(D.ends)) || "Belum diatur")}
      ${row(2, "Paket", D.unlimited ? "Tamu dan potretan tanpa batas" : `${D.guests} tamu × ${D.shots} potretan`, days)}
      ${row(3, "Tampilan", FILMS[D.film]?.name || "", `Album dibuka: ${openText()}`)}
    </div>`;
  }
  function step4(resume = false) {
    editing = false;
    const isDraft = Boolean(eventId);
    if (!paid) {
      frame("Sudah benar?", reviewHtml(), { bar: totalBar({ total: null, buttons: `<button type="button" class="btn" data-act="prev">Kembali</button><button type="button" class="btn primary" data-act="create">Buat acara</button>` }) });
      bindReview(view);
      view.querySelector('[data-act="create"]').onclick = async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Membuat acara…";
        try { done(await prepare(), false); } catch (err) { toast(friendly(err), 6000); if (btn.isConnected) { btn.disabled = false; btn.textContent = "Coba lagi"; } }
      };
      return;
    }
    shown = STEPS;
    view.innerHTML = `
      <div class="cr-in">
        <div class="cr-top">
          ${isDraft ? `<a class="round-btn ghost-round" href="#/" aria-label="Kembali ke beranda">${ICON.back}</a>` : `<button type="button" class="round-btn ghost-round" data-act="prev" aria-label="Kembali">${ICON.back}</button>`}
          <span class="cr-count">${isDraft ? "Draf · belum dibayar" : `Langkah ${STEPS} dari ${STEPS}`}</span>
        </div>
        <div class="cr-steps" aria-hidden="true">${"<i class='on'></i>".repeat(STEPS)}</div>
        <div class="pay-host"></div>
      </div>`;
    window.scrollTo(0, 0);
    view.querySelector('[data-act="prev"]')?.addEventListener("click", () => go(STEPS - 1));
    const s = sel();
    stopPay = mountPayment(view.querySelector(".pay-host"), isDraft ? current : { event_id: null, name: D.name, starts_at: s.starts, ends_at: s.ends, pay_status: "draft" }, {
      guests: D.guests, shots: D.shots, unlimited: D.unlimited, keepDays: D.keepDays, resume, prepare, quiet: true,
      head: `<div class="cr-title"><h1 tabindex="-1">${isDraft ? "Selesaikan pembayaran" : "Sudah benar?"}</h1><p>${isDraft ? "Tamu baru bisa bergabung setelah acara dibayar. Pesanan masih bisa diubah." : "Periksa pesananmu sebelum membayar."}</p></div>${reviewHtml()}`,
      foot: isDraft ? `<button type="button" class="linklike rv-del" data-act="delete">Hapus draf</button>` : "",
      onDraw: bindReview,
      onPaid: async (order, ev) => done((await rpc("my_status", { p_event: ev.event_id }).catch(() => []))[0] || ev, Boolean(order)),
    });
  }
  function bindReview(root) {
    root.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => go(Number(b.dataset.edit), true)));
    root.querySelector('[data-act="delete"]')?.addEventListener("click", removeDraft);
  }
  async function removeDraft() {
    if (!(await confirmDialog({ title: "Hapus draf acara?", text: `“${D.name}” dan pengaturannya dihapus. Belum ada pembayaran yang tercatat lunas untuk draf ini.`, ok: "Hapus draf", danger: true }))) return;
    try {
      await cancelOpenOrders(eventId);
      await deleteEventFiles(eventId, current?.cover_path);
      await rpc("delete_event", { p_event: eventId });
      stopPay(); toast("Draf dihapus."); location.hash = "#/";
    } catch (e) { toast(friendly(e)); }
  }

  // ---------- simpan isian langkah yang tampil ----------
  function readStep() {
    const fe = view.querySelector(".cr-body")?.elements;
    if (!fe) return;
    if (fe.name) D.name = fe.name.value;
    if (fe.host) D.host = fe.host.value;
    if (fe.creatorEmail) D.creatorEmail = fe.creatorEmail.value.trim();
    if (fe.starts) D.starts = fe.starts.value;
    if (fe.ends) D.ends = fe.ends.value;
    if (fe.delayH) D.delayH = Number(fe.delayH.value);
    if (fe.openAt) D.openAt = fe.openAt.value;
    for (const k of ["guests", "shots", "keepDays"]) if (fe[k]) D[k] = Math.min(limits[k][1], Math.max(limits[k][0], Math.round(Number(fe[k].value) || limits[k][0])));
    if (fe.welcome) D.welcome = fe.welcome.value;
  }
  // [kolom, pesan] untuk isian yang belum benar di langkah ini
  function invalid(step) {
    if (step === 1) {
      const s = fromLocalInput(D.starts), e = fromLocalInput(D.ends);
      if (!D.name.trim()) return ["name", "Isi nama acara."];
      if (!s) return ["starts", "Isi waktu mulai acara."];
      if (!e) return ["ends", "Isi waktu selesai acara."];
      if (new Date(e) <= new Date(s)) return ["ends", "Waktu selesai harus setelah waktu mulai."];
      if (new Date(e) <= new Date()) return ["ends", "Waktu selesai harus di masa depan."];
      if (isAdmin && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(D.creatorEmail)) return ["creatorEmail", "Isi email pembuat acara yang valid."];
    }
    if (step === 3) {
      if (D.open === "time" && !D.openAt) return ["openAt", "Pilih waktu album dibuka."];
      if (D.slug && !slugState.ok) return ["slug", "Tautan khusus belum bisa dipakai. Ubah atau kosongkan."];
    }
    return null;
  }
  async function next() {
    readStep();
    const bad = invalid(D.step);
    if (bad) return fieldError(...bad);
    // Unlimited: mode album "per gulungan" tidak berlaku (gulungan tidak pernah habis)
    if (D.unlimited && D.open === "roll") D.open = "after";
    save();
    if (!editing) { if (D.step < STEPS) go(D.step + 1); return; }
    if (eventId) {
      const btn = view.querySelector('[data-act="next"]');
      btn.disabled = true; btn.textContent = "Menyimpan…";
      try { await cancelOpenOrders(eventId); await persist(); }
      catch (e) { toast(friendly(e), 6000); if (btn.isConnected) { btn.disabled = false; btn.textContent = "Simpan perubahan"; } return; }
    }
    go(STEPS);
  }

  // ---------- simpan ke database ----------
  // Kirim semua isian ke acara yang sudah ada; draf bebas diubah tanpa biaya
  async function persist() {
    await rpc("set_event", { p_event: eventId, p_patch: {
      name: D.name.trim(), film: D.film, invite_only: D.inviteOnly, unlimited: Boolean(D.unlimited), keep_days: D.keepDays,
      ...(D.unlimited ? {} : { max_members: D.guests, max_shots: D.shots }),
      starts_at: fromLocalInput(D.starts), ends_at: fromLocalInput(D.ends),
      reveal_at: revealIso(), purge_at: purgeIso(), welcome_text: D.welcome,
      hide_names: !D.showNames, allow_film_choice: D.filmChoice, event_type: D.type || null,
      host_name: D.host, album_private: D.albumPrivate, date_stamp: D.dateStamp,
      allow_gallery: D.gallery, allow_front: D.front, lock_until_start: Boolean(D.lockStart && D.starts),
      show_instantly: D.open === "instant",
      ...(isAdmin && D.creatorEmail ? { creator_email: D.creatorEmail } : {}),
    } });
    if ((D.slug || "") !== (current?.slug || "")) {
      try { await rpc("set_event", { p_event: eventId, p_patch: { slug: D.slug } }); }
      catch (e) { if (D.slugTouched) toast(`Tautan khusus tidak tersimpan: ${friendly(e)} Atur lagi dari Panel.`, 6000); D.slug = ""; }
    }
    if (coverFile) {
      try {
        const path = `${eventId}/${crypto.randomUUID()}.jpg`;
        await uploadCover(path, coverFile);
        await rpc("set_cover", { p_event: eventId, p_path: path });
        coverFile = null;
      } catch { toast("Sampul gagal diunggah. Pasang lagi dari Panel.", 5000); }
    }
    current = (await rpc("my_status", { p_event: eventId }))[0];
    return current;
  }
  // Tepat sebelum membayar: buat acaranya (sekali saja), atau pakai draf yang sudah tersimpan
  async function prepare() {
    if (eventId) return current;
    const bad = [1, 3].find((s) => invalid(s));
    if (bad) { const why = invalid(bad)[1]; go(bad, true); throw new Error(why); }
    eventId = await rpc("create_event", {
      p_name: D.name.trim(), p_max_shots: D.shots, p_max_members: D.guests,
      p_invite_only: D.inviteOnly, p_film: D.film,
      p_unlimited: Boolean(D.unlimited && canUnlimited), p_keep_days: D.keepDays,
      p_starts_at: fromLocalInput(D.starts), p_ends_at: fromLocalInput(D.ends),
    });
    forget();
    // Muat ulang atau kembali dari aplikasi pembayaran: langsung ke draf ini, bukan formulir kosong
    history.replaceState(null, "", `#/e/${eventId}`);
    try { await persist(); }
    catch (e) {
      toast("Acara dibuat, tetapi sebagian pengaturan gagal disimpan: " + friendly(e), 6000);
      current = (await rpc("my_status", { p_event: eventId }))[0];
    }
    return current;
  }

  // ---------- Acaramu sudah siap! ----------
  function done(st, wasPaid) {
    stopPay();
    history.replaceState(null, "", "#/buat");   // supaya tautan ke acara di bawah selalu membuka halamannya
    const link = inviteLink(st);
    const pretty = link.replace(/^https?:\/\//, "");
    view.innerHTML = `
      <div class="cr-in cr-done">
        <div class="cr-confetti" aria-hidden="true"></div>
        <div class="cr-done-head">
          <span class="tag ok">${wasPaid ? "Pembayaran diterima" : st.pay_status === "paid" ? "Lunas" : "Aktif"} · ${st.unlimited ? "Tamu dan potretan tanpa batas" : `${st.max_members} tamu × ${st.max_shots} potretan`}</span>
          <h1>Acaramu sudah siap!</h1>
          <p>Bagikan ke tamu sebelum acara dimulai.</p>
        </div>
        <div class="cr-qr card">
          <canvas class="qr" aria-label="Kode QR acara"></canvas>
          <div class="copy-row"><code>${esc(pretty)}</code><button type="button" class="btn small" data-act="copy">${ICON.copy} Salin</button></div>
          <small class="hint">Kode cadangan <b>${esc(st.join_code)}</b></small>
        </div>
        <div class="cr-share">
          <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(t("Yuk ikut memotret di {n}! Buka {link}", { n: st.name, link }))}">${ICON.chat} Kirim ke WhatsApp</a>
          <button type="button" class="btn" data-act="card">${ICON.printer} Cetak kartu QR</button>
        </div>
        <div class="cr-actions">
          <a class="btn primary" href="#/e/${st.event_id}/panel">Ke panel acara</a>
          <a class="btn" href="#/e/${st.event_id}">Coba sebagai tamu</a>
        </div>
      </div>`;
    QRCode.toCanvas(view.querySelector(".qr"), link, { width: 200, margin: 1 }).catch(() => {});
    view.querySelector('[data-act="copy"]').onclick = () => copyText(link, { done: "Link undangan disalin." });
    view.querySelector('[data-act="card"]').onclick = () => downloadQrCard(cardData(st)).catch((e) => toast(friendly(e)));
    window.scrollTo(0, 0);
  }

  function render() { [step1, step2, step3, step4][D.step - 1](); }
  if (D.step < 1 || D.step > STEPS) D.step = 1;
  // Draf lama atau hasil duplikat bisa belum punya jadwal: isi dulu
  if (draft) { if (invalid(1)) { D.step = 1; editing = true; render(); } else step4(true); } else render();
  return () => stopPay();
}
