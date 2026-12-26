// Dashboard: #/admin/<tab>. Superadmin melihat semua tab;
// pembuat acara hanya tab Acara (acaranya sendiri), yang menjadi pusat kerjanya.
import { supabase, rpc, friendly } from "./supabase.js";
import { themeSwitch, bindThemeSwitch } from "./theme.js";
import { FILMS, filmName } from "./film.js";
import { RESOLUTIONS, deleteEventFiles, duplicateEvent, cardData } from "./owner.js";
import { coverUrl, removeFiles, removeVoices, r2Health, migrateToR2, removeOrphans, setStorageBackend, clearThumbCache } from "./storage.js";
import { pingAlbum } from "./realtime.js";
import { kickNotify, setVapidKey, joinCreationWaitlist } from "./push.js";
import { downloadQrCard } from "./qrcard.js";
import { renderReports } from "./moderation.js";
import { openPayment, PAY_CHANNELS, DEFAULT_PAY_CHANNELS } from "./payment.js";
import { quote, rp, payFee } from "./price.js";
import { SHOT_DEFAULTS, SHOT_TYPES, shotOptions, parsePresets } from "./shots.js";

// Metode yang punya tarif Midtrans sendiri (app_settings.pay_fees)
const FEE_METHODS = [["qris", "QRIS"], ["gopay", "GoPay"], ["shopeepay", "ShopeePay"], ["va", "Virtual account"]];
import {
  el, esc, toast, fmtDate, fmtBytes, confirmDialog, foldOnPhone, typeToConfirm, actionSheet, modal, copyText, ICON,
  fmtRange, fromLocalInput, toLocalInput, downloadCsv, brandLockup, initial,
} from "./ui.js";

// Menu superadmin, dikelompokkan. Layar lebar: sidebar. HP dan tablet: BAR di bawah layar + "Lainnya".
const GROUPS = [
  ["", [["ringkasan", "Ringkasan", "gridTab"]]],
  ["Acara", [["acara", "Acara", "calendar"], ["pembuatan", "Pembuatan acara", "plus"], ["moderasi", "Moderasi", "flag"]]],
  ["Bisnis", [["keuangan", "Keuangan", "wallet"], ["pengguna", "Pengguna & peran", "people"]]],
  ["Sistem", [["privasi", "Privasi", "shield"], ["pengaturan", "Pengaturan", "panelTab"], ["log", "Log", "clock"]]],
];
const TABS = GROUPS.flatMap(([, items]) => items);
const BAR = ["ringkasan", "acara", "keuangan", "moderasi"];
const CREATOR_TABS = ["acara"];
const ALIASES = { peran: "pengguna" }; // tautan lama
const PAGE = 25;

export async function renderAdmin(app, tab, { setView, me }) {
  let role = null;
  try { role = await rpc("my_role"); } catch { /* ditangani di bawah */ }
  if (role !== "superadmin" && role !== "creator") {
    toast("Dashboard hanya untuk superadmin dan pembuat acara.");
    location.hash = "#/";
    return;
  }
  tab = ALIASES[tab] || tab;
  const tabs = role === "superadmin" ? TABS : TABS.filter(([t]) => CREATOR_TABS.includes(t));
  if (!tabs.some(([t]) => t === tab)) tab = tabs[0][0];
  const superadmin = role === "superadmin";
  const label = (t, n) => (t === "acara" && !superadmin ? "Acara saya" : n);
  const meta = me?.user_metadata || {};
  const who = meta.full_name || meta.name || me?.email || "";
  // Header: terang untuk pembuat acara, gelap untuk superadmin (desain TitipPotret)
  const link = ([t, n, icon]) => `<a href="#/admin/${t}" data-nav="${t}" class="${t === tab ? "on" : ""}" ${t === tab ? 'aria-current="page"' : ""}>${ICON[icon]}<span>${esc(n)}</span></a>`;
  const groups = (items) => GROUPS.map(([g, list]) => [g, list.filter(([t]) => items(t))]).filter(([, list]) => list.length)
    .map(([g, list]) => `<div class="side-group"${g ? ` role="group" aria-label="${g}"` : ""}>${g ? `<span class="side-lbl" aria-hidden="true">${g}</span>` : ""}${list.map(link).join("")}</div>`).join("");
  const inMore = superadmin && !BAR.includes(tab);
  const view = el(`
    <div class="admin-shell${superadmin ? " has-side" : ""}">
      ${superadmin ? `<aside class="admin-side">
        <div class="side-brand"><a class="admin-logo" href="#/" aria-label="TitipPotret, kembali ke beranda">${brandLockup(32, { dark: true })}</a><span class="admin-badge">Superadmin</span></div>
        <nav class="side-nav" aria-label="Navigasi dashboard">${groups(() => true)}</nav>
        <button type="button" class="side-account" data-act="account" aria-haspopup="dialog"><span class="avatar-btn" aria-hidden="true">${initial(who)}</span><span><b>${esc(who)}</b><small>Akun dan tema</small></span></button>
      </aside>` : ""}
      <header class="admin-head${superadmin ? " dark" : ""}">
        <div class="admin-head-in">
          <a class="admin-logo" href="#/" aria-label="TitipPotret, kembali ke beranda">${brandLockup(34, { dark: superadmin })}</a>
          ${superadmin ? `<span class="admin-badge">Superadmin</span>` : ""}
          ${superadmin ? "" : `<nav class="admin-nav" aria-label="Navigasi dashboard">
            ${tabs.map(([t, n]) => `<a href="#/admin/${t}" class="${t === tab ? "on" : ""}" ${t === tab ? 'aria-current="page"' : ""}>${label(t, n)}</a>`).join("")}
          </nav>`}
          <button type="button" class="avatar-btn" data-act="account" aria-label="Akun: ${esc(who)}" aria-haspopup="dialog">${initial(who)}</button>
        </div>
      </header>
      <main class="page admin wide">
        <div class="admin-title">
          <div><h1>${esc(label(tab, tabs.find(([t]) => t === tab)[1]))}</h1><span class="admin-sub"></span></div>
          <div class="admin-title-actions"></div>
        </div>
        <div class="admin-body"><p class="hint">Memuat…</p></div>
      </main>
      ${superadmin ? `<nav class="admin-bar" aria-label="Menu dashboard">
        ${BAR.map((t) => link(TABS.find(([x]) => x === t))).join("")}
        <button type="button" data-act="nav-more" class="${inMore ? "on" : ""}" aria-haspopup="dialog">${ICON.more}<span>Lainnya</span></button>
      </nav>` : ""}
    </div>`);
  setView(view);
  const body = view.querySelector(".admin-body");
  // Menu akun: kembali ke beranda, tema tampilan, keluar
  const account = () => {
    const { box, close } = modal(`
      <div class="account-menu">
        <div class="am-head"><span class="avatar-btn">${initial(who)}</span><div><b>${esc(who)}</b><small>${esc(me?.email || "")}</small></div></div>
        <div class="sheet-actions">
          <a class="btn" href="#/">${ICON.back} Ke beranda</a>
          <button class="btn danger" data-act="logout">Keluar</button>
        </div>
        <div class="am-row"><span>Tema</span>${themeSwitch()}</div>
      </div>`);
    bindThemeSwitch(box);
    box.querySelector('a[href="#/"]').addEventListener("click", close);
    box.querySelector('[data-act="logout"]').onclick = async () => {
      close();
      try { localStorage.removeItem(`joined:${me?.id}`); } catch { /* abaikan */ }  // sama seperti keluar dari beranda
      await clearThumbCache();
      await supabase.auth.signOut();
      location.hash = "#/";
    };
  };
  view.querySelectorAll('[data-act="account"]').forEach((b) => (b.onclick = account));
  // Angka yang menunggu tindakan di menu: laporan foto, pengajuan pembuat acara, permintaan data
  const counts = {};
  const count = (n) => `<span class="nav-count" aria-label="${n} menunggu">${n}</span>`;
  const mark = (root) => root.querySelectorAll("[data-nav]").forEach((a) => {
    a.querySelector(".nav-count")?.remove();
    if (counts[a.dataset.nav] > 0) a.insertAdjacentHTML("beforeend", count(counts[a.dataset.nav]));
  });
  // HP: menu di luar bilah bawah, dengan kelompok yang sama seperti sidebar
  view.querySelector('[data-act="nav-more"]')?.addEventListener("click", () => {
    const { box, close } = modal(`<div class="more-menu"><div class="mm-head"><h3>Menu lainnya</h3><button type="button" class="btn ghost icon-btn" data-act="close" aria-label="Tutup">${ICON.close}</button></div><nav aria-label="Menu lainnya">${groups((t) => !BAR.includes(t))}</nav></div>`);
    box.classList.add("bottom");
    mark(box);
    box.addEventListener("click", (e) => { if (e.target.closest("a, [data-act=close]")) close(); });
  });
  if (superadmin) rpc("admin_overview").then((o) => {
    Object.assign(counts, { moderasi: o.reports_open, pengguna: o.creator_requests_open, privasi: o.data_requests_open, pembuatan: o.events_review });
    mark(view);
    const rest = Object.entries(counts).reduce((a, [t, n]) => a + (BAR.includes(t) ? 0 : n || 0), 0);
    if (rest) view.querySelector('[data-act="nav-more"]').insertAdjacentHTML("beforeend", count(rest));
  }).catch(() => {});
  const render = { ringkasan, acara, pembuatan, keuangan, pengguna, moderasi, privasi, pengaturan, log }[tab];
  try { await render(body, me, role); }
  catch (e) { body.replaceChildren(el(`<p class="hint">${esc(friendly(e))}</p>`)); }
}

// ---------- Pembantu tampilan ----------
const stat = (label, value, sub, cls = "") => `
  <div class="stat ${cls}"><b>${Number(value).toLocaleString("id-ID")}</b><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const funnelRow = (label, n, of, cls = "") => `
  <div class="funnel-row"><span>${label}</span><div class="bar ${cls}"><span style="width:${pct(n, of)}%"></span></div><b>${n}</b></div>`;

// Tombol pilihan (saring)
function chips(options, value, onChange, label) {
  const n = el(`<div class="chips" role="group" aria-label="${esc(label)}">
    ${options.map(([v, t]) => `<button type="button" class="chip" data-v="${v}" aria-pressed="${v === value}">${esc(t)}</button>`).join("")}
  </div>`);
  n.onclick = (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    n.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
    onChange(b.dataset.v);
  };
  return n;
}

function pagerEl(total, offset, onPage, size = PAGE) {
  const from = total ? offset + 1 : 0;
  const to = Math.min(offset + size, total);
  const n = el(`
    <div class="pager">
      <span>${from}–${to} dari ${Number(total).toLocaleString("id-ID")}</span>
      <div class="row tight">
        <button class="btn small" data-p="-1" ${offset <= 0 ? "disabled" : ""}>‹ Sebelumnya</button>
        <button class="btn small" data-p="1" ${to >= total ? "disabled" : ""}>Berikutnya ›</button>
      </div>
    </div>`);
  n.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => onPage(Math.max(0, offset + Number(b.dataset.p) * size))));
  return n;
}

async function deleteEventFully(eventId, coverPath) {
  if (coverPath === undefined) coverPath = (await rpc("my_status", { p_event: eventId }))[0]?.cover_path;
  await deleteEventFiles(eventId, coverPath);
  await rpc("delete_event", { p_event: eventId });
}

// ---------- Pembuatan acara ditutup (dilihat penyelenggara) ----------
export function creationClosedDialog(gate) {
  const reopen = gate.reopen_at ? fmtDate(gate.reopen_at) : "";
  const { box, close } = modal(`
    <div class="dialog creation-closed">
      <span class="cc-icon" aria-hidden="true">${ICON.calendar}</span>
      <h3>Pembuatan acara baru sedang ditutup</h3>
      <p>${esc(gate.message || "Kapasitas sedang penuh. Kami akan membuka lagi secepatnya.")}</p>
      ${reopen ? `<p class="hint">Dibuka lagi otomatis: <b>${esc(reopen)}</b></p>` : ""}
      <ul class="cc-list">
        <li>${ICON.check}Acara yang sudah kamu buat tetap berjalan normal.</li>
        <li>${ICON.check}Tamu tetap bisa bergabung dan memotret di acara yang ada.</li>
        <li>${ICON.check}Pengaturan acara tetap bisa diubah, kecuali menambah tamu atau roll.</li>
      </ul>
      <button type="button" class="btn primary" data-act="notify">${ICON.bell} ${gate.waiting ? "Kamu akan dikabari" : "Kabari saya saat dibuka"}</button>
      <button type="button" class="btn ghost" data-act="close">Tutup</button>
    </div>`);
  const btn = box.querySelector('[data-act="notify"]');
  btn.disabled = Boolean(gate.waiting);
  box.querySelector('[data-act="close"]').onclick = close;
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const pushed = await joinCreationWaitlist();
      btn.innerHTML = `${ICON.bell} Kamu akan dikabari`;
      toast(pushed ? "Kami kirim notifikasi saat pembuatan acara dibuka lagi." : "Tercatat. Notifikasi belum aktif di perangkat ini, jadi cek lagi nanti.", 5000);
    } catch (e) { toast(friendly(e)); btn.disabled = false; }
  };
}

// ---------- Ringkasan: perlu perhatian, berlangsung, angka ----------
const ERROR_KINDS = {
  DENIED: "Izin kamera ditolak", NOT_HTTPS: "Bukan HTTPS", IN_APP: "Browser bawaan aplikasi",
  UNSUPPORTED: "Browser tidak mendukung", NO_CAMERA: "Kamera tidak ada", BUSY: "Kamera dipakai aplikasi lain",
  OTHER: "Lainnya", BLACK_VIEWFINDER: "Jendela bidik hitam", DARK_FRAMES: "Gambar kamera gelap",
  SHOT_FAILED: "Potretan gagal diproses",
};
// Ringkas user agent menjadi "iPhone · Safari"
function shortUA(ua = "") {
  const dev = (ua.match(/iPhone|iPad|Android [\d.]+|Windows|Mac OS X|Linux/) || ["?"])[0];
  const br = (ua.match(/Instagram|FBAV|WhatsApp|Line\/|SamsungBrowser|CriOS|FxiOS|EdgA?|Firefox|Chrome|Safari/) || ["?"])[0];
  const names = { CriOS: "Chrome", FxiOS: "Firefox", FBAV: "Facebook", "Line/": "LINE", Edg: "Edge", EdgA: "Edge" };
  return `${dev} · ${names[br] || br}`;
}

async function ringkasan(body) {
  const [o, overdue, errors, live, trends, jobs] = await Promise.all([
    rpc("admin_overview"), rpc("admin_overdue_events"),
    rpc("admin_client_errors", { p_limit: 500 }), rpc("admin_live_events"),
    rpc("admin_trends", { p_days: 30 }).catch(() => []),
    rpc("admin_jobs").catch(() => null), // database lama belum punya fungsinya
  ]);
  // Dua tempat penyimpanan, masing-masing dengan kuotanya. Foto baru masuk ke yang aktif.
  const MB = 1024 * 1024;
  const r2Active = o.storage_backend === "r2";
  const sb = { name: "Supabase Storage", used: Number(o.photo_bytes) + Number(o.cover_bytes) + Number(o.voice_bytes || 0),
    quota: Number(o.storage_quota_mb || 1024) * MB, active: !r2Active };
  const r2 = { name: "Cloudflare R2", used: Number(o.r2_bytes || 0), quota: Number(o.r2_quota_mb || 10240) * MB, active: r2Active };
  for (const x of [sb, r2]) x.pct = Math.min(100, (x.used / x.quota) * 100);
  const act = r2Active ? r2 : sb;
  const photoBytes = Number(o.photo_bytes) + Number(o.r2_bytes || 0);
  const avg = o.photos ? photoBytes / o.photos : 0;
  const left = avg ? Math.max(0, Math.floor((act.quota - act.used) / avg)) : null;
  const showR2 = r2Active || Number(o.r2_files) > 0;

  // Hal yang perlu ditindak, urut dari yang paling mendesak
  const items = [];
  for (const x of showR2 ? [sb, r2] : [sb]) {
    if (x.pct <= 85) continue;
    items.push([`${x.name} terpakai ${x.pct.toFixed(0)}%`,
      x.active
        ? (left !== null ? `Cukup untuk sekitar ${left.toLocaleString("id-ID")} foto lagi. Turunkan resolusi, hapus acara lama, atau naikkan kuota.` : "Turunkan resolusi, hapus acara lama, atau naikkan kuota.")
        : "Foto baru tidak lagi disimpan di sini. Pindahkan foto lama atau hapus acara lama.",
      `<a class="btn small" href="#/admin/pengaturan">Pengaturan</a>`]);
  }
  const meter = (x) => `
        <div class="storage-row${x.active ? " active" : ""}">
          <div class="storage-head"><b>${x.name}</b>${x.active ? `<span class="tag ok">foto baru di sini</span>` : ""}
            <span>${fmtBytes(x.used)} dari ${fmtBytes(x.quota)} (${x.pct.toFixed(1)}%)</span></div>
          <div class="meter" role="img" aria-label="${x.name} terpakai ${x.pct.toFixed(0)} persen"><span style="width:${x.pct.toFixed(1)}%" class="${x.pct > 85 ? "hot" : ""}"></span></div>
        </div>`;
  // Kapasitas: meter yang melewati 75% (sekarang atau perkiraan), status pembuatan acara
  const MODE_TEXT = { limited: "dibatasi (hanya acara kecil)", closed: "ditutup" };
  const modeNote = o.creation_mode && o.creation_mode !== "open"
    ? ` Pembuatan acara ${MODE_TEXT[o.creation_mode]}${o.creation_mode_auto ? " otomatis" : ""}.` : "";
  let capItems = 0;
  if (o.capacity && o.capacity_warn) for (const m of o.capacity.meters) {
    const peak = Math.max(Number(m.pct) || 0, Number(m.proj_pct) || 0);
    if (peak < 75) continue;
    capItems++;
    items.push([`${METERS[m.key]?.name || m.key} ${Number(m.pct).toFixed(0)}%`,
      `Perkiraan ${Number(m.proj_pct).toFixed(0)}% setelah acara terjadwal.${modeNote}`,
      `<a class="btn small" href="#/admin/pembuatan">Kapasitas</a>`, peak >= 90 ? "crit" : "mid"]);
  }
  if (!capItems && modeNote) items.push([`Pembuatan acara ${MODE_TEXT[o.creation_mode]}`,
    "Acara yang ada tetap berjalan. Buka lagi dari halaman Pembuatan acara bila kapasitas sudah cukup.",
    `<a class="btn small" href="#/admin/pembuatan">Pembuatan acara</a>`, "info"]);
  if (o.events_review > 0) items.push([`${o.events_review} acara besar perlu ditinjau`,
    "Pastikan kapasitas pada tanggalnya sebelum acara aktif.",
    `<a class="btn small" href="#/admin/pembuatan">Tinjau</a>`, "mid"]);
  if (o.reports_open > 0) items.push([`${o.reports_open} foto dilaporkan tamu`,
    "Tinjau dan sembunyikan bila perlu. Foto otomatis disembunyikan setelah tiga laporan.",
    `<a class="btn small" href="#/admin/moderasi">Moderasi</a>`]);
  if (o.data_requests_open > 0) items.push([`${o.data_requests_open} permintaan hapus data`,
    "Permintaan dari pengguna (UU PDP). Proses atau tolak dengan alasan.",
    `<a class="btn small" href="#/admin/privasi">Privasi</a>`]);
  if (o.creator_requests_open > 0) items.push([`${o.creator_requests_open} pengajuan pembuat acara`,
    "Hubungi lewat WhatsApp bila perlu, lalu setujui atau tolak dengan alasan.",
    `<a class="btn small" href="#/admin/pengguna">Tinjau</a>`]);
  if (overdue.length) items.push([`${overdue.length} acara lewat tanggal hapus`,
    overdue.slice(0, 3).map((e) => e.name).join(", ") + (overdue.length > 3 ? ", …" : ""),
    `<button class="btn small danger" data-act="purge">Hapus sekarang</button>`]);
  if (o.stuck_pending > 0) items.push([`${o.stuck_pending} foto tertahan lebih dari 1 jam`,
    "Biasanya HP peserta kehilangan sinyal. Jika peserta sudah pulang, lepas dari Panel acara → Peserta.",
    `<a class="btn small" href="#/admin/acara">Lihat acara</a>`]);
  if (o.camera_errors_24h >= 5) items.push([`${o.camera_errors_24h} kegagalan kamera dalam 24 jam`,
    "Cek jenis masalah, perangkat, dan browsernya di daftar bawah.",
    `<button class="btn small" data-act="to-errors">Lihat daftar</button>`]);
  if (o.creators_at_limit > 0) items.push([`${o.creators_at_limit} pembuat acara mencapai batas acara`,
    "Mereka tidak bisa membuat acara baru sampai batasnya ditambah.",
    `<a class="btn small" href="#/admin/pengguna">Pengguna & peran</a>`]);

  const late = (jobs?.jobs || []).filter((j) => j.late), lost = (jobs?.db || []).filter((j) => !j.ok);
  if (late.length || lost.length) items.unshift([`Tugas otomatis berhenti: ${[...late, ...lost].map((j) => JOB_NAMES[j.name]?.[0] || j.name).join(", ")}`,
    "Lihat kartu Tugas otomatis di bawah untuk waktu terakhir berhasil dan sebabnya.",
    `<button class="btn small" data-act="to-jobs">Lihat</button>`, "crit"]);

  const view = el(`
    <div>
      ${items.length ? `
      <div class="card attention">
        <h3>Perlu perhatian</h3>
        <ul class="attention-list">${items.map(([t, s, a, lv]) => {
          // Tingkat: kritis (laporan, permintaan data), sedang (tertahan, kamera, tanggal hapus, storage), info
          const LV = { crit: ["crit", "Kritis"], mid: ["mid", "Sedang"], info: ["info", "Info"] };
          const lvl = lv ? LV[lv] : /dilaporkan|hapus data/.test(t) ? LV.crit : /batas acara/.test(t) ? LV.info : LV.mid;
          return `<li class="att-${lvl[0]}"><span class="att-tag">${lvl[1]}</span><div><b>${esc(t)}</b><small>${esc(s)}</small></div>${a}</li>`;
        }).join("")}</ul>
      </div>` : `
      <div class="card all-good"><b>Semua aman.</b> Tidak ada yang perlu ditindak saat ini.</div>`}

      ${live.length ? `
      <div class="card">
        <h3><span class="live-dot" aria-hidden="true"></span>Sedang berlangsung</h3>
        <div class="live-list">${live.map((e) => `
          <div class="live-item">
            <div><b>${esc(e.name)}</b><small>${esc(e.owner_name)} · ${e.photos_hour} foto dalam 1 jam · film habis ${e.rolls_done}/${e.members} · terakhir ${esc(fmtDate(e.last_photo_at))}</small></div>
            <a class="btn small" href="#/e/${e.event_id}/panel">Kelola</a>
          </div>`).join("")}</div>
      </div>` : ""}

      <div class="stats">
        ${stat("Pengguna", o.users, o.banned ? `${o.banned} diblokir` : "")}
        ${stat("Acara", o.events, `${o.events_open} terbuka`)}
        ${stat("Foto", o.photos, o.pending ? `${o.pending} belum terunggah` : "")}
        ${stat("Unduhan", o.downloads, "", "m-hide")}
        ${stat("Pembuat acara", o.creators, `${o.superadmins} superadmin`, "m-hide")}
        ${stat("Gagal kamera", o.camera_errors_24h, "24 jam terakhir")}
      </div>

      ${trends.length ? `
      <div class="card trends-card">
        <h3>Tren ${trends.length} hari terakhir</h3>
        <p class="hint">Dari data yang masih tersimpan; acara yang sudah dihapus tidak terhitung. Arahkan kursor atau ketuk batang untuk angka per hari.</p>
        <div class="trend-grid"></div>
        <details class="trend-table"><summary>Lihat sebagai tabel</summary>
          <div class="table-scroll"><table>
            <thead><tr><th>Tanggal</th><th class="num">Foto</th><th class="num">Acara aktif</th><th class="num">Pengguna baru</th><th class="num">Storage baru</th></tr></thead>
            <tbody>${[...trends].reverse().map((r) => `<tr><td>${esc(fmtDay(r.day))}</td><td class="num">${r.photos}</td><td class="num">${r.active_events}</td><td class="num">${r.users}</td><td class="num">${fmtBytes(r.bytes)}</td></tr>`).join("")}</tbody>
          </table></div>
        </details>
      </div>` : ""}

      ${o.members_total !== undefined ? `
      <div class="card journey-card">
        <h3>Perjalanan tamu, semua acara</h3>
        <div class="funnel">
          ${funnelRow("Masuk", o.members_total, Math.max(o.members_total, 1))}
          ${funnelRow("Memotret", o.shooters_total, Math.max(o.members_total, 1))}
          ${funnelRow("Film habis", o.rolls_total, Math.max(o.members_total, 1), "mint")}
          ${funnelRow("Mengunduh", o.downloaders_total, Math.max(o.members_total, 1))}
        </div>
      </div>` : ""}

      <div class="card storage-card">
        <h3>Storage</h3>
        ${meter(sb)}
        <p class="hint">Foto ${fmtBytes(o.photo_bytes)}, sampul ${fmtBytes(o.cover_bytes)}${Number(o.voice_bytes) ? `, rekaman suara ${fmtBytes(o.voice_bytes)}` : ""}</p>
        ${showR2 ? `${meter(r2)}<p class="hint">${Number(o.r2_files || 0).toLocaleString("id-ID")} file foto</p>` : ""}
        ${left !== null ? `<p class="hint">Rata-rata ${fmtBytes(avg)} per foto (3 ukuran). Sisa di ${act.name} cukup untuk sekitar <b>${left.toLocaleString("id-ID")}</b> foto lagi.</p>` : ""}
      </div>

      ${jobs ? `
      <div class="card jobs-card">
        <h3>Tugas otomatis</h3>
        <ul class="attention-list">${[...jobs.jobs.map((j) => ({ ...j, bad: j.late, at: j.ok_at })), ...(jobs.db || []).map((j) => ({ ...j, bad: !j.ok, at: j.last_at, detail: {} }))].map((j) => `
          <li class="att-${j.bad ? "crit" : "ok"}"><span class="att-tag">${j.bad ? "Berhenti" : "Jalan"}</span><div><b>${esc(JOB_NAMES[j.name]?.[0] || j.name)}</b>
            <small>${esc(JOB_NAMES[j.name]?.[1] || "")} ${j.at ? `Terakhir berhasil ${esc(fmtDate(j.at))}.` : "Belum pernah berjalan."}${j.detail?.error ? ` Galat: ${esc(j.detail.error)}` : ""}</small></div></li>`).join("")}</ul>
        ${jobs.orphans?.files ? `<p class="hint">${Number(jobs.orphans.files).toLocaleString("id-ID")} file (${fmtBytes(jobs.orphans.bytes)}) masih tersimpan padahal acaranya sudah dihapus.</p>
        <button class="btn small danger" data-act="orphans">Hapus file sisa</button>` : `<p class="hint">Tidak ada file sisa dari acara yang sudah dihapus.</p>`}
      </div>` : ""}

      <div class="card errors-card">
        <h3>Kegagalan kamera 30 hari terakhir</h3>
        ${errors.length ? `
        <div class="table-scroll"><table class="stack">
          <thead><tr><th>Waktu</th><th>Masalah</th><th>Peserta · acara</th><th>Perangkat</th></tr></thead>
          <tbody></tbody>
        </table></div>
        <div class="errors-pager"></div>` : `<p class="hint">Belum ada laporan. Laporan dikirim otomatis saat kamera peserta gagal dibuka atau menampilkan gambar hitam.</p>`}
      </div>
    </div>`);
  body.replaceChildren(view);
  // Kegagalan kamera: semua laporan (disimpan 30 hari) sudah dimuat, dibagi per halaman di sini
  const ERR_PAGE = 5;
  const showErrors = (offset) => {
    view.querySelector(".errors-card tbody").innerHTML = errors.slice(offset, offset + ERR_PAGE).map((r) => `
            <tr>
              <td data-label="Waktu"><small>${esc(fmtDate(r.at))}</small></td>
              <td><b>${esc(ERROR_KINDS[r.kind] || r.kind)}</b>${r.detail ? `<details><summary>Detail</summary><code>${esc(r.detail)}</code></details>` : ""}</td>
              <td data-label="Peserta"><small>${esc(r.user_name || "-")}<br>${esc(r.event_name || "-")}</small></td>
              <td data-label="Perangkat"><small>${esc(shortUA(r.ua))}</small></td>
            </tr>`).join("");
    if (errors.length > ERR_PAGE) view.querySelector(".errors-pager").replaceChildren(pagerEl(errors.length, offset, (o) => {
      showErrors(o);
      view.querySelector(".errors-card").scrollIntoView({ block: "start" });
    }, ERR_PAGE));
  };
  if (errors.length) showErrors(0);
  foldOnPhone(view.querySelector(".trends-card"));
  foldOnPhone(view.querySelector(".journey-card"), `${o.members_total} masuk`);
  foldOnPhone(view.querySelector(".storage-card"), left !== null ? `sisa ±${left.toLocaleString("id-ID")} foto` : "");
  foldOnPhone(view.querySelector(".jobs-card"), late.length || lost.length ? "ada yang berhenti" : jobs?.orphans?.files ? `${jobs.orphans.files} file sisa` : "semua jalan");
  foldOnPhone(view.querySelector(".errors-card"), errors.length ? `${errors.length} laporan` : "tidak ada");
  const grid = view.querySelector(".trend-grid");
  if (grid) {
    grid.append(
      trendChart("Foto masuk per hari", trends, "photos", (v) => `${v} foto`),
      trendChart("Acara aktif per hari", trends, "active_events", (v) => `${v} acara`),
      trendChart("Pengguna baru per hari", trends, "users", (v) => `${v} pengguna`),
      trendChart("Storage bertambah per hari", trends, "bytes", (v) => fmtBytes(v)),
    );
  }
  view.querySelector('[data-act="to-errors"]')?.addEventListener("click", () => {
    const card = view.querySelector(".errors-card");
    card.openFold?.();
    card.scrollIntoView({ block: "start" });
  });
  view.querySelector('[data-act="to-jobs"]')?.addEventListener("click", () => {
    const card = view.querySelector(".jobs-card");
    card.openFold?.();
    card.scrollIntoView({ block: "start" });
  });
  view.querySelector('[data-act="orphans"]')?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    if (!(await typeToConfirm({ title: `Hapus ${jobs.orphans.files} file sisa?`, text: "File ini milik acara yang sudah dihapus dan tidak bisa dibuka siapa pun. Penghapusan permanen.", expect: "HAPUS", ok: "Hapus file" }))) return;
    btn.disabled = true;
    try {
      let n = 0, r;
      do { r = await removeOrphans(); n += r.deleted; } while (r.deleted && n < jobs.orphans.files);
      toast(`${n} file dihapus.`);
    } catch (e) { toast(friendly(e)); }
    ringkasan(body);
  });
  const purge = view.querySelector('[data-act="purge"]');
  if (purge) purge.onclick = async () => {
    const ok = await typeToConfirm({
      title: `Hapus ${overdue.length} acara?`,
      text: "Semua foto dan data acara yang sudah lewat tanggal hapus akan dihapus permanen.",
      expect: "HAPUS", ok: "Hapus semua",
    });
    if (!ok) return;
    purge.disabled = true;
    let n = 0;
    for (const e of overdue) {
      try { await deleteEventFully(e.event_id, e.cover_path); n++; }
      catch (err) { toast(friendly(err)); }
    }
    toast(`${n} acara dihapus.`);
    ringkasan(body);
  };
}

const JOB_NAMES = {
  hapus_acara: ["Hapus acara lewat tanggal", "Foto, sampul, suara, lalu data acara."],
  cek_pembayaran: ["Cek pembayaran tertunda", "Mencocokkan pesanan dengan Midtrans."],
  notifikasi_album: ["Notifikasi album terbuka", "Mengabari tamu yang memintanya."],
  "pengaman-kapasitas": ["Pengaman kapasitas", "Membatasi pembuatan acara saat hampir penuh."],
  "email-urgent-ulang": ["Email langsung", "Mengulang email penting yang gagal."],
  "email-ringkasan-jam": ["Email ringkasan per jam", ""],
  "email-ringkasan-hari": ["Email ringkasan harian", ""],
};

// ---------- Grafik tren: batang satu seri per metrik (small multiples) ----------
const fmtDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short" });

export function trendChart(title, rows, key, fmt) {
  const vals = rows.map((r) => Number(r[key]) || 0);
  const total = vals.reduce((a, b) => a + b, 0);
  const max = Math.max(...vals, 1);
  const W = 300, H = 96, top = 6, base = H - 2;
  const slot = W / vals.length, bw = Math.min(24, Math.max(2, slot - 2)); // 2px celah antarbatang
  const r = Math.min(4, bw / 2);
  // Batang dengan ujung atas membulat dan dasar persegi
  const bar = (i, v) => {
    const h = v ? Math.max(2, ((base - top) * v) / max) : 0;
    if (!h) return "";
    const x = i * slot + (slot - bw) / 2, y = base - h, rr = Math.min(r, h);
    return `<path class="tc-bar" data-i="${i}" d="M${x},${base}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + bw - rr}Q${x + bw},${y} ${x + bw},${y + rr}V${base}Z"/>`;
  };
  const sumText = key === "bytes" ? fmtBytes(total) : total.toLocaleString("id-ID");
  const n = el(`
    <figure class="trend">
      <figcaption><span>${esc(title)}</span><b>${esc(sumText)}</b></figcaption>
      <div class="tc-plot">
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}: total ${esc(sumText)} dalam ${vals.length} hari, tertinggi ${esc(fmt(max))}">
          <line class="tc-grid" x1="0" x2="${W}" y1="${top}" y2="${top}"/>
          <line class="tc-axis" x1="0" x2="${W}" y1="${base}" y2="${base}"/>
          ${vals.map((v, i) => bar(i, v)).join("")}
        </svg>
        <span class="tc-max">${esc(fmt(max))}</span>
        <div class="tc-tip" hidden></div>
      </div>
      <div class="tc-x"><span>${esc(fmtDay(rows[0].day))}</span><span>${esc(fmtDay(rows[rows.length - 1].day))}</span></div>
    </figure>`);
  // Hover/ketuk: area sasaran selebar slot (lebih besar dari batangnya)
  const plot = n.querySelector(".tc-plot"), tip = n.querySelector(".tc-tip"), svgEl = n.querySelector("svg");
  const showAt = (clientX) => {
    const rect = svgEl.getBoundingClientRect();
    const i = Math.max(0, Math.min(vals.length - 1, Math.floor(((clientX - rect.left) / rect.width) * vals.length)));
    n.querySelectorAll(".tc-bar").forEach((b) => b.classList.toggle("dim", Number(b.dataset.i) !== i));
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(fmt(vals[i]))}</b><span>${esc(fmtDay(rows[i].day))}</span>`;
    const x = ((i + 0.5) / vals.length) * rect.width;
    tip.style.left = `${Math.max(40, Math.min(rect.width - 40, x))}px`;
  };
  plot.addEventListener("pointermove", (e) => showAt(e.clientX));
  plot.addEventListener("pointerdown", (e) => showAt(e.clientX));
  plot.addEventListener("pointerleave", () => { tip.hidden = true; n.querySelectorAll(".tc-bar.dim").forEach((b) => b.classList.remove("dim")); });
  return n;
}

// ---------- Moderasi: laporan foto dari semua acara ----------
async function moderasi(body) {
  const view = el(`
    <div>
      <div class="card">
        <h3 class="with-icon">${ICON.shield}<span>Laporan foto</span></h3>
        <p class="hint">Laporan dari tamu di semua acara, dikelompokkan per foto. Pemilik acara juga melihat laporan acaranya di Panel → Album. Foto otomatis disembunyikan setelah tiga laporan dari orang berbeda.</p>
        <div class="report-list"><p class="hint">Memuat…</p></div>
      </div>
    </div>`);
  body.replaceChildren(view);
  const rows = await rpc("list_reports", { p_event: null });
  await renderReports(view.querySelector(".report-list"), rows, { showEvent: true });
}

// ---------- Privasi: permintaan hapus data (UU PDP) ----------
const KIND = { photos: "Hapus foto di satu acara", account: "Hapus akun" };
async function privasi(body) {
  const st = { status: "open" };
  const view = el(`
    <div>
      <div class="card">
        <h3 class="with-icon">${ICON.shield}<span>Permintaan hapus data</span></h3>
        <p class="hint">Dikirim pengguna dari beranda (Data & privasi). Proses menghapus file dan data terkait secara permanen; tolak bila perlu dengan alasan yang terlihat oleh pengguna.</p>
        <div class="filter-slot"></div>
        <div class="req-list" style="margin-top:.75rem"><p class="hint">Memuat…</p></div>
      </div>
    </div>`);
  body.replaceChildren(view);
  const list = view.querySelector(".req-list");
  view.querySelector(".filter-slot").append(chips([["open", "Menunggu"], ["done", "Selesai"], ["rejected", "Ditolak"], ["all", "Semua"]],
    st.status, (v) => { st.status = v; load(); }, "Saring permintaan"));

  async function process(r) {
    const account = r.kind === "account";
    if (account && r.owned_events) {
      await confirmDialog({ title: "Akun ini masih memiliki acara", text: `${r.user_name || r.email} memiliki ${r.owned_events} acara. Hapus acaranya dulu dari tab Acara, atau tolak permintaan dengan alasan.`, ok: "Mengerti", cancel: "Tutup" });
      return;
    }
    const ok = await typeToConfirm({
      title: account ? `Hapus akun ${r.email}?` : `Hapus foto ${r.user_name || r.email}?`,
      text: account ? `Akun, ${r.photos} foto, unduhan, favorit, dan ucapannya dihapus permanen.`
                    : `${r.photos} foto dan ucapannya di acara “${r.event_name}” dihapus permanen.`,
      expect: "HAPUS", ok: "Hapus permanen",
    });
    if (!ok) return;
    try {
      const paths = await rpc("admin_request_paths", { p_request: r.id });
      const photos = paths.filter((x) => x.bucket === "photos").map((x) => x.path);
      const voices = paths.filter((x) => x.bucket === "voices").map((x) => x.path);
      if (photos.length) await removeFiles(photos);
      if (voices.length) await removeVoices(voices);
      await rpc("admin_process_request", { p_request: r.id, p_action: "done", p_reply: account ? "Akun dan datamu sudah dihapus." : "Fotomu sudah dihapus." });
      toast("Permintaan selesai diproses.");
      load();
    } catch (e) { toast(friendly(e)); }
  }
  async function reject(r) {
    const { box, close } = modal(`
      <form class="dialog">
        <h3>Tolak permintaan</h3>
        <p>${esc(r.email || "")} · ${esc(KIND[r.kind])}</p>
        <label>Alasan (terlihat oleh pengguna) <textarea name="reply" rows="3" maxlength="300" required></textarea></label>
        <div class="dialog-actions"><button type="button" class="btn ghost" data-act="no">Batal</button><button class="btn primary">Tolak</button></div>
      </form>`);
    box.querySelector('[data-act="no"]').onclick = close;
    box.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      try { await rpc("admin_process_request", { p_request: r.id, p_action: "reject", p_reply: e.target.elements.reply.value }); close(); load(); }
      catch (err) { toast(friendly(err)); }
    };
  }
  async function load() {
    let rows;
    try { rows = await rpc("admin_data_requests", { p_status: st.status }); }
    catch (e) { list.replaceChildren(el(`<p class="hint">${esc(friendly(e))}</p>`)); return; }
    if (!rows.length) { list.replaceChildren(el(`<p class="hint">Tidak ada permintaan.</p>`)); return; }
    list.replaceChildren(...rows.map((r) => {
      const n = el(`
        <article class="report-item">
          <div class="report-main">
            <b>${esc(KIND[r.kind])}${r.event_name ? ` · ${esc(r.event_name)}` : ""}</b>
            <small>${esc(r.user_name || "akun terhapus")} · ${esc(r.email || "")} · ${esc(fmtDate(r.created_at))}</small>
            <small>${r.photos} foto${r.kind === "account" ? ` · memiliki ${r.owned_events} acara` : ""}</small>
            ${r.note ? `<p class="report-notes">“${esc(r.note)}”</p>` : ""}
            ${r.status !== "open" ? `<small><span class="tag ${r.status === "done" ? "ok" : "bad"}">${r.status === "done" ? "Selesai" : "Ditolak"}</span> ${esc(fmtDate(r.done_at))}${r.reply ? ` · ${esc(r.reply)}` : ""}</small>` : `
            <div class="row tight wrap">
              <button class="btn small danger" data-a="done">Proses (hapus permanen)</button>
              <button class="btn small ghost" data-a="reject">Tolak…</button>
            </div>`}
          </div>
        </article>`);
      n.querySelector('[data-a="done"]')?.addEventListener("click", () => process(r));
      n.querySelector('[data-a="reject"]')?.addEventListener("click", () => reject(r));
      return n;
    }));
  }
  await load();
}

// ---------- Pembuatan acara: status Buka / Hanya acara kecil / Tutup, kapasitas, antrean ----------
// Status hanya menahan acara BARU (dan penambahan tamu/roll). Acara yang sudah dibuat atau
// berlangsung, tamu yang bergabung, dan potretan tidak pernah dihentikan olehnya.
const CREATION_MODES = {
  open:    { label: "Buka",        title: "Menerima semua acara", badge: "Terbuka",  tone: "open",
             desc: "Semua akun pembuat acara bisa membuat acara sesuai batas global dan kuotanya." },
  limited: { label: "Hanya kecil", title: "Hanya acara kecil",    badge: "Dibatasi", tone: "limited",
             desc: "Akun tetap bisa membuat acara sampai batas tamu dan roll di bawah. Di atas itu wizard menolak dengan keterangan." },
  closed:  { label: "Tutup",       title: "Pembuatan acara ditutup", badge: "Ditutup", tone: "closed",
             desc: "Tidak ada acara baru yang bisa dibuat, dan tamu atau roll acara yang ada tidak bisa ditambah. Pesan di bawah ditampilkan ke penyelenggara." },
};
// Keterangan mengikuti batas yang sedang dipakai (Anggaran kapasitas), bukan nama paket yang ditulis mati
const METERS = {
  storage:   { name: "Storage foto", bytes: true, note: (m) => (m.backend === "r2"
    ? "Cloudflare R2, tempat foto baru. Lewat batas gratis tetap jalan, kelebihannya ditagih per GB"
    : "Supabase Storage, tempat foto baru. Unggahan gagal bila penuh") },
  database:  { name: "Database", bytes: true, note: (m) => (Number(m.cap) <= 536870912 ? "Batas Supabase Free (500 MB). Lewat batas, database hanya bisa dibaca" : "Batas paket Supabase kamu") },
  mau:       { name: "Pengguna aktif 30 hari", note: (m) => `Login dalam 30 hari. Batas ${Number(m.cap) <= 50000 ? "Supabase Free" : "paket Supabase kamu"}; angka tagihan resmi ada di dasbor Supabase` },
  r2_writes: { name: "Operasi tulis R2 bulan ini", note: () => "Gratis sampai 1 juta per bulan; tiap foto = 3 operasi. Lewat batas ditagih, tidak berhenti" },
  worker:    { name: "Request Worker hari ini", note: (m) => `Foto hari ini × request per foto; perkiraan = hari terjadwal terpadat. ${Number(m.cap) <= 100000 ? "Workers Free: 100.000 per hari, reset pukul 07.00 WIB" : "Batas harian yang kamu tetapkan"}` },
  realtime:  { name: "Koneksi realtime puncak", note: () => "60% peserta acara terbuka sampai 150 tamu; perkiraan = hari terjadwal terpadat. Lewat batas, album tetap jalan dengan muat ulang tiap 15 detik" },
};
const fmtPct = (p) => { const n = Number(p) || 0; return n > 0 && n < 1 ? "<1%" : `${n.toFixed(0)}%`; };
const capLevel = (m) => {
  const p = Math.max(Number(m.pct) || 0, Number(m.proj_pct) || 0);
  return p >= 90 ? ["Kritis", "bad"] : p >= 75 ? ["Waspada", "warn"] : ["Aman", "ok"];
};
const fmtNum = (n) => Number(n).toLocaleString("id-ID", { maximumFractionDigits: 0 });
const fmtMeter = (key, v) => (METERS[key]?.bytes ? fmtBytes(Number(v)) : fmtNum(v));

async function pembuatan(body) {
  try { await rpc("capacity_tick"); } catch { /* jadwal buka lagi tetap dihitung di creation_state */ }
  const c = await rpc("admin_capacity");
  const st = { mode: c.mode, filter: "all" };
  const auto = c.mode_auto ? " Dipasang otomatis oleh pengaman kapasitas." : "";

  const view = el(`
    <div class="creation">
      <section class="card mode-card" aria-labelledby="h-mode">
        <div class="mode-top">
          <div class="mode-text">
            <span class="mode-badge"></span>
            <h2 id="h-mode" class="mode-title"></h2>
            <p class="mode-desc"></p>
          </div>
          <div class="mode-radios" role="radiogroup" aria-label="Status pembuatan acara">
            ${Object.entries(CREATION_MODES).map(([id, m]) => `<button type="button" role="radio" data-mode="${id}">${m.label}</button>`).join("")}
          </div>
        </div>
        <div class="date-row mode-limited">
          <label>Maks. tamu per acara baru<input type="number" name="max_guests" min="1" max="5000" value="${c.max_guests}" /></label>
          <label>Maks. roll per tamu<input type="number" name="max_shots" min="1" max="500" value="${c.max_shots}" /></label>
        </div>
        <div class="mode-closed">
          <label>Pesan untuk penyelenggara<input type="text" name="message" maxlength="300" placeholder="Kapasitas penuh untuk minggu ini. Kami buka lagi Senin." value="${esc(c.message || "")}" /></label>
          <label>Buka lagi otomatis (opsional)<input type="datetime-local" name="reopen_at" value="${c.reopen_at ? toLocalInput(c.reopen_at) : ""}" /></label>
        </div>
        <div class="row tight wrap mode-actions">
          <button type="button" class="btn primary" data-act="save-mode">Simpan status</button>
          <span class="hint">${c.waitlist ? `${fmtNum(c.waitlist)} akun menunggu kabar "dibuka lagi".` : ""}</span>
        </div>
        <p class="hint">Acara yang sudah dibuat atau sedang berlangsung tidak terpengaruh. Tamu tetap bisa bergabung dan memotret.</p>
      </section>

      <section class="card" aria-labelledby="h-cap">
        <div class="sec-head">
          <h2 id="h-cap">Kapasitas sistem</h2>
          <span class="hint">Diperbarui ${esc(fmtDate(c.at))} · termasuk ${fmtNum(c.scheduled_events)} acara terjadwal 30 hari ke depan (${fmtNum(c.scheduled_photos)} foto perkiraan)</span>
        </div>
        <div class="cap-grid">${c.meters.map((m) => {
          const meta = METERS[m.key] || { name: m.key, note: () => "" };
          const [lv, tone] = capLevel(m);
          const pct = Math.min(100, Number(m.pct) || 0), proj = Math.min(100, Number(m.proj_pct) || 0);
          return `
          <div class="cap-card ${tone}">
            <div class="cap-head"><b>${esc(meta.name)}${m.estimate ? ` <small class="est">perkiraan</small>` : ""}</b><span class="tag ${tone}">${lv}</span></div>
            <span class="cap-val">${fmtMeter(m.key, m.used)} <small>/ ${fmtMeter(m.key, m.cap)}</small></span>
            <div class="cap-bar" role="img" aria-label="${esc(meta.name)}: ${pct.toFixed(0)}% terpakai, perkiraan ${proj.toFixed(0)}%">
              <span class="now" style="width:${pct}%"></span><span class="proj" style="left:${pct}%;width:${Math.max(0, proj - pct)}%"></span>
            </div>
            <small>${fmtPct(m.pct)} sekarang · ${fmtPct(m.proj_pct)} perkiraan. ${esc(meta.note(m))}</small>
          </div>`;
        }).join("")}</div>
        <div class="cap-legend">
          <span><i class="now"></i>Terpakai sekarang</span>
          <span><i class="proj"></i>Perkiraan setelah acara terjadwal</span>
          <span>Waspada mulai 75%, kritis mulai 90%</span>
        </div>
        <p class="hint">Request Worker dan koneksi realtime tidak tercatat di database, jadi meternya dihitung dari model (bertanda "perkiraan"); angka pastinya ada di dasbor Cloudflare dan Supabase. Album acara di atas 150 tamu memakai muat ulang berkala, bukan realtime. Melewati batas gratis R2 atau koneksi realtime tidak menutup pembuatan acara.</p>
        <details class="advanced">
          <summary>Anggaran kapasitas</summary>
          <form class="settings cap-settings">
            <div class="date-row">
              <label>Pengaman storage R2 (GB, batas biaya)<input type="number" name="capacity_storage_gb" min="1" max="1000000" value="${c.settings.capacity_storage_gb}" /></label>
              <label>Batas database (GB)<input type="number" name="capacity_db_gb" min="0.1" step="0.1" max="100000" value="${c.settings.capacity_db_gb}" /></label>
            </div>
            <div class="date-row">
              <label>Batas MAU<input type="number" name="capacity_mau" min="100" max="100000000" value="${c.settings.capacity_mau}" /></label>
              <label>Operasi tulis R2 per bulan<input type="number" name="capacity_r2_writes" min="1000" max="2000000000" value="${c.settings.capacity_r2_writes}" /></label>
            </div>
            <div class="date-row">
              <label>Rata-rata ukuran foto (MB, 3 ukuran)<input type="number" name="photo_mb_estimate" min="0.1" max="50" step="0.01" value="${c.settings.photo_mb_estimate}" /></label>
              <label>Tinjau acara mulai (tamu)<input type="number" name="review_guests" min="1" max="5000" value="${c.settings.review_guests}" /></label>
            </div>
            <div class="date-row">
              <label>Batas koneksi realtime<input type="number" name="capacity_realtime" min="10" max="1000000" value="${c.settings.capacity_realtime}" /></label>
              <label>Request Worker per hari<input type="number" name="capacity_worker_req" min="1000" max="100000000000" value="${c.settings.capacity_worker_req}" /></label>
            </div>
            <label>Request Worker per foto (model)<input type="number" name="worker_req_per_photo" min="1" max="10000" value="${c.settings.worker_req_per_photo}" /></label>
            <p class="hint">Perkiraan per acara = tamu × roll × 70% × ukuran foto. Acara juga masuk "Perlu ditinjau" bila perkiraannya lebih dari 5% pengaman storage. Setelah naik paket (Supabase Pro atau Workers Paid), sesuaikan angka di sini.</p>
            <button class="btn small" type="submit">Simpan anggaran</button>
          </form>
        </details>
      </section>

      <section class="card" aria-labelledby="h-auto">
        <h2 id="h-auto">Pengaman otomatis</h2>
        <div class="auto-rules">${[
          ["capacity_auto_warn", "Peringatan ke superadmin", "Tampilkan di Perlu perhatian pada Ringkasan saat satu batas melewati 75%."],
          ["capacity_auto_limit", "Batasi otomatis di 85%", 'Ganti ke "Hanya acara kecil" saat perkiraan pemakaian melewati 85%.'],
          ["capacity_auto_close", "Tutup otomatis di 95%", "Hentikan pembuatan acara saat perkiraan pemakaian melewati 95%."],
        ].map(([k, name, desc]) => `
          <div class="auto-rule">
            <span><b>${name}</b><small>${desc}</small></span>
            <button type="button" class="switch bare" role="switch" data-rule="${k}" aria-checked="${Boolean(c.settings[k])}" aria-label="${name}"><span class="knob"></span></button>
          </div>`).join("")}</div>
        <p class="hint">Diperiksa tiap 5 menit oleh jadwal <code>pengaman-kapasitas</code> (supabase/cron.sql) dan setiap halaman ini dibuka. Pengaman tidak pernah membuka lagi pembuatan acara sendiri; gunakan jadwal buka lagi.</p>
      </section>

      <section class="card" aria-labelledby="h-queue">
        <div class="sec-head">
          <h2 id="h-queue">Acara baru dan terjadwal</h2>
        </div>
        <div class="queue-filter"></div>
        <div class="table-scroll"><table class="queue-table">
          <thead><tr><th>Acara</th><th>Tanggal</th><th class="num">Tamu × roll</th><th class="num">Perkiraan storage</th><th>Status</th><th><span class="sr-only">Aksi</span></th></tr></thead>
          <tbody></tbody>
        </table></div>
      </section>
    </div>`);
  body.replaceChildren(view);
  const f = (n) => view.querySelector(`[name="${n}"]`);
  const worst = Math.max(0, ...c.meters.map((m) => Number(m.pct) || 0));
  foldOnPhone(view.querySelector('[aria-labelledby="h-cap"]'), `tertinggi ${fmtPct(worst)}`);
  foldOnPhone(view.querySelector('[aria-labelledby="h-auto"]'));

  function showMode() {
    const m = CREATION_MODES[st.mode];
    const card = view.querySelector(".mode-card");
    card.dataset.tone = m.tone;
    view.querySelector(".mode-badge").textContent = m.badge;
    view.querySelector(".mode-title").textContent = m.title;
    view.querySelector(".mode-desc").textContent = m.desc + (st.mode === c.mode ? auto : "");
    view.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === st.mode)));
    view.querySelector(".mode-limited").hidden = st.mode !== "limited";
    view.querySelector(".mode-closed").hidden = st.mode !== "closed";
  }
  view.querySelector(".mode-radios").onclick = (e) => {
    const b = e.target.closest("[data-mode]"); if (!b) return;
    st.mode = b.dataset.mode; showMode();
  };
  view.querySelector(".mode-radios").onkeydown = (e) => {
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const ids = Object.keys(CREATION_MODES), d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : ids.length - 1;
    st.mode = ids[(ids.indexOf(st.mode) + d) % ids.length]; showMode();
    view.querySelector(`[data-mode="${st.mode}"]`).focus();
  };
  showMode();

  view.querySelector('[data-act="save-mode"]').onclick = async (e) => {
    const btn = e.currentTarget;   // e.currentTarget kosong lagi setelah await
    const reopen = st.mode === "closed" ? fromLocalInput(f("reopen_at").value) : null;
    if (st.mode === "closed" && c.mode !== "closed") {
      const yes = await confirmDialog({
        title: "Tutup pembuatan acara baru?",
        text: "Tombol Buat acara diganti pesan penutupan untuk semua pembuat acara. Acara yang sudah ada tetap berjalan normal, tetapi tamu dan roll-nya tidak bisa ditambah. Akun yang menekan \"Kabari saya\" mendapat notifikasi saat dibuka lagi.",
        ok: "Ya, tutup sekarang", danger: true,
      });
      if (!yes) return;
    }
    btn.disabled = true;
    try {
      await rpc("set_creation_mode", {
        p_mode: st.mode,
        p_message: st.mode === "closed" ? f("message").value : (st.mode === "limited" ? c.message : null),
        p_reopen_at: reopen,
        p_max_guests: st.mode === "limited" ? Number(f("max_guests").value) : null,
        p_max_shots: st.mode === "limited" ? Number(f("max_shots").value) : null,
      });
      // Dibuka lagi: kabari daftar tunggu lewat Edge Function notify-album
      if (st.mode === "open" && c.mode !== "open") kickNotify(true);
      toast("Status pembuatan acara disimpan.");
      pembuatan(body);
    } catch (err) { toast(friendly(err)); btn.disabled = false; }
  };

  view.querySelector(".cap-settings").onsubmit = async (e) => {
    e.preventDefault();
    const patch = {};
    for (const k of ["capacity_storage_gb", "capacity_db_gb", "capacity_mau", "capacity_r2_writes", "review_guests",
      "capacity_realtime", "capacity_worker_req", "worker_req_per_photo"]) patch[k] = Number(f(k).value);
    patch.photo_mb_estimate = Number(f("photo_mb_estimate").value);
    try { await rpc("admin_set_settings", { p_patch: patch }); toast("Anggaran disimpan."); pembuatan(body); }
    catch (err) { toast(friendly(err)); }
  };

  view.querySelector(".auto-rules").onclick = async (e) => {
    const b = e.target.closest("[data-rule]"); if (!b) return;
    const on = b.getAttribute("aria-checked") !== "true";
    b.setAttribute("aria-checked", String(on));
    try { await rpc("admin_set_settings", { p_patch: { [b.dataset.rule]: on } }); }
    catch (err) { b.setAttribute("aria-checked", String(!on)); toast(friendly(err)); }
  };

  // Antrean: acara yang perlu ditinjau dulu, lalu yang terjadwal
  const tbody = view.querySelector(".queue-table tbody");
  const statusOf = (q) => q.needs_review ? ["Perlu ditinjau", "warn"]
    : q.is_open ? ["Terbuka", "ok"]
    : q.starts_at && new Date(q.starts_at) > new Date() ? ["Terjadwal", ""]
    : ["Selesai", ""];
  function renderQueue() {
    const rows = c.queue.filter((q) => st.filter === "all" || (st.filter === "review" ? q.needs_review : !q.needs_review && q.starts_at && new Date(q.starts_at) > new Date()));
    tbody.innerHTML = rows.length ? rows.map((q) => {
      const [label, tone] = statusOf(q);
      return `<tr>
        <td><b>${esc(q.name)}</b><br><small class="hint">${esc(q.owner_name || "")}${q.photos ? ` · ${fmtNum(q.photos)} foto` : ""}</small></td>
        <td>${q.starts_at ? esc(fmtDate(q.starts_at)) : "<span class=\"hint\">Belum berjadwal</span>"}</td>
        <td class="num">${fmtNum(q.max_members)} × ${q.max_shots}</td>
        <td class="num">${fmtBytes(Number(q.est_bytes))}</td>
        <td><span class="tag ${tone}">${label}</span></td>
        <td class="row tight">
          ${q.needs_review ? `<button type="button" class="btn small primary" data-review="${q.id}">Tandai sudah ditinjau</button>` : ""}
          <a class="btn small" href="#/e/${q.id}/panel">Kelola</a>
        </td></tr>`;
    }).join("") : `<tr><td colspan="6" class="hint">Tidak ada acara di daftar ini.</td></tr>`;
  }
  view.querySelector(".queue-filter").append(chips(
    [["all", "Semua"], ["review", `Perlu ditinjau (${c.queue.filter((q) => q.needs_review).length})`], ["scheduled", "Terjadwal"]],
    st.filter, (v) => { st.filter = v; renderQueue(); }, "Saring acara"));
  tbody.onclick = async (e) => {
    const b = e.target.closest("[data-review]"); if (!b) return;
    b.disabled = true;
    try {
      await rpc("review_event", { p_event: b.dataset.review });
      const q = c.queue.find((x) => x.id === b.dataset.review); if (q) q.needs_review = false;
      toast("Acara ditandai sudah ditinjau.");
      renderQueue();
    } catch (err) { toast(friendly(err)); b.disabled = false; }
  };
  renderQueue();
}

// ---------- Keuangan: pembayaran Midtrans, harga, kode promo, pesanan ----------
const ORDER_STATUS = { pending: ["Menunggu", "warn"], paid: ["Lunas", "ok"], expired: ["Kedaluwarsa", ""], failed: ["Gagal", "bad"], refunded: ["Dikembalikan", "bad"] };
const SIM_SIZES = [[5, 24], [20, 12], [37, 30], [50, 24], [100, 36], [250, 27]];

// Aturan yang sama dengan valid_price_steps() di database; pesan untuk superadmin, bukan galat teknis
function checkPriceRows(tiers, disc) {
  const whole = (n) => Number.isInteger(n);
  if (!tiers.length) return "Isi paling sedikit satu tarif roll.";
  for (const [max, rate] of tiers) {
    if (!whole(max) || max < 1 || max > 500) return `Batas roll harus bilangan bulat 1–500 (sekarang: ${max || "kosong"}).`;
    if (!whole(rate) || rate < 0) return `Tarif roll sampai ${max} potretan harus bilangan bulat Rp0 ke atas.`;
  }
  for (const [min, pct] of disc) {
    if (!whole(min) || min < 1 || min > 5000) return `Jumlah tamu pada diskon harus bilangan bulat 1–5000 (sekarang: ${min || "kosong"}).`;
    if (!whole(pct) || pct < 0 || pct > 90) return `Diskon untuk ${min}+ tamu harus persen bulat 0–90 (sekarang: ${Number.isNaN(pct) ? "kosong" : pct}).`;
  }
  const dup = (a) => a.some((x, i) => a.findIndex((y) => y[0] === x[0]) !== i);
  if (dup(tiers)) return "Ada dua rentang roll dengan batas yang sama. Hapus salah satunya.";
  if (dup(disc)) return "Ada dua diskon dengan jumlah tamu yang sama. Hapus salah satunya.";
  return null;
}

async function keuangan(body) {
  const [fin, cfg, promos, health] = await Promise.all([
    rpc("admin_orders", { p_status: "all", p_limit: 50 }), rpc("get_settings"), rpc("admin_promos"),
    fetch("/api/pay/health", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const S = fin.summary;
  const st = { status: "all", q: "", offset: 0, tiers: cfg.price_roll_tiers.map((x) => x.slice()), disc: cfg.price_discounts.map((x) => x.slice()) };
  const webhook = `${location.origin}/api/pay/webhook`;
  const chans = new Set(Array.isArray(cfg.pay_channels) ? cfg.pay_channels : DEFAULT_PAY_CHANNELS);

  const view = el(`
    <div class="finance">
      <div class="stats">
        ${stat("Pendapatan hari ini", 0)}${stat("Pendapatan 30 hari", 0)}${stat("Total pendapatan", 0, "", "lead")}
        ${S.issues ? stat("Perlu ditindak", S.issues, "bayar ganda / acara terhapus") : ""}${stat("Pesanan menunggu", S.pending, "", S.pending ? "" : "m-hide")}${stat("Acara draf", S.drafts, "belum dibayar", S.drafts ? "" : "m-hide")}
      </div>
      ${S.no_mode && cfg.midtrans_production ? `<div class="card fin-note"><p>${rp(S.no_mode_sum)} dari total pendapatan berasal dari ${S.no_mode} pesanan lama tanpa catatan mode. Bila itu transaksi uji, buka Rincian pesanan lalu ketuk <b>Tandai transaksi uji</b>.</p></div>` : ""}

      <section class="card" aria-labelledby="h-mid">
        <h3 id="h-mid">Pembayaran Midtrans</h3>
        <div class="auto-rules">
          <div class="auto-rule"><span><b>Aktifkan pembayaran</b><small>Mati = semua acara gratis seperti sebelumnya. Hidup = acara di atas batas gratis tersimpan sebagai draf sampai dibayar.</small></span>
            <button type="button" class="switch bare" role="switch" data-flag="payments_enabled" aria-checked="${cfg.payments_enabled}" aria-label="Aktifkan pembayaran"><span class="knob"></span></button></div>
          <div class="auto-rule"><span><b>Mode produksi</b><small>Mati = sandbox (uang tidak sungguhan). Harus sama dengan rahasia <code>MIDTRANS_PRODUCTION</code> di Worker.</small></span>
            <button type="button" class="switch bare" role="switch" data-flag="midtrans_production" aria-checked="${cfg.midtrans_production}" aria-label="Mode produksi"><span class="knob"></span></button></div>
        </div>
        <form class="settings mid-form">
          <label>Client Key Midtrans (publik)
            <input name="midtrans_client_key" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Mid-client-…" value="${esc(cfg.midtrans_client_key || "")}" /></label>
          <button class="btn small" type="submit">Simpan Client Key</button>
        </form>
        <div class="mid-health">
          <b>Worker pembayaran</b>
          ${health ? `<span class="tag ${health.ok ? "ok" : "bad"}">${health.ok ? "Siap" : "Belum lengkap"}</span>
            <small>Server Key ${health.server_key ? "✓" : "✗"} · Signature Key ${health.signature_key ? "✓" : "memakai Server Key"} · Supabase service ${health.service ? "✓" : "✗"} · ${health.production ? "produksi" : "sandbox"}${health.production !== cfg.midtrans_production ? ` · <b class="danger-text">mode berbeda dengan pengaturan di atas</b>` : ""}</small>`
            : `<span class="tag bad">Tidak terjangkau</span><small>Route /api/pay belum ada di Worker yang berjalan (deploy ulang Worker).</small>`}
        </div>
        <p class="hint">Server Key dan Signature Secret Key disimpan sebagai rahasia Worker, bukan di sini. Isi <b>Payment Notification URL</b> di dasbor Midtrans (Settings → Payment) dengan:</p>
        <div class="copy-row"><code>${esc(webhook)}</code><button type="button" class="btn small" data-act="copy-hook">${ICON.copy} Salin</button></div>
      </section>

      <section class="card" aria-labelledby="h-chan">
        <h3 id="h-chan">Metode pembayaran</h3>
        <p class="hint">Yang hidup tampil di layar Pembayaran. Nyalakan hanya metode yang sudah aktif di dasbor Midtrans (Payment Methods); yang belum aktif akan gagal saat dibayar. Virtual account tampil bila minimal satu bank hidup.</p>
        <div class="chan-groups">${[...new Set(PAY_CHANNELS.map((c) => c.group))].map((g) => `
          <fieldset class="chan-group"><legend>${esc(g)}</legend><div class="auto-rules">
            ${PAY_CHANNELS.filter((c) => c.group === g).map((c) => `
              <div class="auto-rule"><span><b>${esc(c.name)}</b></span>
                <button type="button" class="switch bare" role="switch" data-chan="${c.id}" aria-checked="${chans.has(c.id)}" aria-label="${esc(c.name)}"><span class="knob"></span></button></div>`).join("")}
          </div></fieldset>`).join("")}</div>
        <fieldset class="fee-set"><legend>Biaya Midtrans ditanggung pembeli</legend>
          <div class="auto-rules">
            <div class="auto-rule"><span><b>Tambahkan biaya layanan pembayaran</b><small>Hidup = biaya Midtrans dan PPN-nya ditambahkan ke tagihan sebagai "Biaya layanan pembayaran", sehingga yang masuk ke TitipPotret utuh sesuai harga. Mati = biaya dipotong dari pendapatan.</small></span>
              <button type="button" class="switch bare" role="switch" data-fee-flag aria-checked="${cfg.pay_fee_to_buyer !== false}" aria-label="Tambahkan biaya layanan pembayaran"><span class="knob"></span></button></div>
          </div>
          <p class="hint">Samakan dengan tarif di dasbor Midtrans (Payment Methods). Centang "termasuk PPN" bila Midtrans menyebut tarifnya sudah termasuk pajak (GoPay dan ShopeePay); yang lain ditambah PPN di bawah.</p>
          <div class="table-scroll"><table class="fee-table">
            <thead><tr><th>Metode</th><th class="num">Persen (%)</th><th class="num">Tetap (Rp)</th><th>Termasuk PPN</th><th class="num">Harga Rp100.000 →</th></tr></thead>
            <tbody>${FEE_METHODS.map(([id, name]) => { const f = cfg.pay_fees?.[id] || { pct: 0, flat: 0, incl: false }; return `
              <tr data-fee="${id}"><td>${esc(name)}</td>
                <td class="num"><input type="number" name="fee_pct_${id}" min="0" max="20" step="0.01" value="${f.pct}" aria-label="Persen biaya ${esc(name)}" /></td>
                <td class="num"><input type="number" name="fee_flat_${id}" min="0" max="100000" step="1" value="${f.flat}" aria-label="Biaya tetap ${esc(name)}" /></td>
                <td><input type="checkbox" name="fee_incl_${id}" ${f.incl ? "checked" : ""} aria-label="Tarif ${esc(name)} sudah termasuk PPN" /></td>
                <td class="num fee-sim"></td></tr>`; }).join("")}</tbody>
          </table></div>
          <div class="date-row">
            <label>PPN atas biaya Midtrans (%)<input type="number" name="pay_fee_tax_pct" min="0" max="30" step="0.01" value="${cfg.pay_fee_tax_pct ?? 11}" /></label>
          </div>
          <p class="hint">Tagihan dihitung supaya <i>tagihan − biaya Midtrans − PPN</i> tidak kurang dari harga, lalu dibulatkan ke atas per Rp100. Berlaku untuk pesanan baru.</p>
          <button type="button" class="btn small primary" data-act="save-fees">Simpan biaya</button>
        </fieldset>
      </section>

      <div class="price-grid">
        <section class="card" aria-labelledby="h-price">
          <h3 id="h-price">Harga</h3>
          <p class="hint">Berlaku untuk pesanan baru. Acara yang sudah dibayar tidak berubah.</p>
          <fieldset><legend>Tarif per tamu menurut isi roll</legend><div class="tier-rows"></div>
            <button type="button" class="linklike" data-add="tiers">+ Tambah rentang</button></fieldset>
          <fieldset><legend>Diskon jumlah tamu</legend><div class="disc-rows"></div>
            <button type="button" class="linklike" data-add="disc">+ Tambah diskon</button></fieldset>
          <fieldset><legend>Aturan umum</legend>
            <div class="date-row">
              <label>Gratis sampai (tamu)<input type="number" name="price_free_guests" min="0" max="5000" value="${cfg.price_free_guests}" /></label>
              <label>Gratis jika roll maksimal<input type="number" name="price_free_shots" min="0" max="500" value="${cfg.price_free_shots}" /></label>
            </div>
            <div class="date-row">
              <label>Pembayaran minimum (Rp)<input type="number" name="price_min" min="0" step="1000" value="${cfg.price_min}" /></label>
              <label>Acara gratis aktif per akun<input type="number" name="free_events_per_user" min="0" max="1000" value="${cfg.free_events_per_user}" /></label>
            </div>
            <label>Batas waktu bayar (menit)<input type="number" name="payment_window_min" min="5" max="1440" value="${cfg.payment_window_min}" /></label>
          </fieldset>
          <fieldset><legend>Paket Unlimited tamu & potretan</legend>
            <div class="date-row">
              <label>Harga Unlimited (Rp)<input type="number" name="price_unlimited" min="0" step="1000" value="${cfg.price_unlimited}" /></label>
              <label>Perkiraan foto per acara (kapasitas)<input type="number" name="unlimited_est_photos" min="1" value="${cfg.unlimited_est_photos}" /></label>
            </div>
            <p class="hint">Harga tetap, tanpa diskon jumlah tamu dan kode promo. Perkiraan foto dipakai meter kapasitas dan tinjauan acara besar.</p>
          </fieldset>
          <fieldset><legend>Masa simpan foto</legend>
            <div class="date-row">
              <label>Gratis sampai (hari)<input type="number" name="keep_free_days" min="1" max="3650" value="${cfg.keep_free_days}" /></label>
              <label>Biaya per hari di atasnya (Rp)<input type="number" name="keep_per_day" min="0" step="500" value="${cfg.keep_per_day}" /></label>
            </div>
            <div class="date-row">
              <label>Paket mulai (hari)<input type="number" name="keep_flat_days" min="1" max="3650" value="${cfg.keep_flat_days}" /></label>
              <label>Harga paket (Rp)<input type="number" name="keep_flat" min="0" step="1000" value="${cfg.keep_flat}" /></label>
            </div>
            <div class="date-row">
              <label>Masa simpan maksimal (hari)<input type="number" name="keep_max_days" min="1" max="3650" value="${cfg.keep_max_days}" /></label>
              <label>Harga masa simpan maksimal (Rp)<input type="number" name="keep_max_price" min="0" step="1000" value="${cfg.keep_max_price ?? cfg.keep_flat}" /></label>
            </div>
            <p class="hint">Foto dihapus otomatis setelah masa simpan. Di antara hari gratis dan hari paket dihitung per hari. Mulai hari paket: harga paket ditambah biaya per hari, paling mahal harga maksimal. Di hari maksimal memakai harga maksimal.</p>
          </fieldset>
          <fieldset><legend>Ubah jadwal selesai acara</legend>
            <div class="date-row">
              <label>Geser tanggal, per hari (Rp)<input type="number" name="reschedule_per_day" min="0" step="10" value="${cfg.reschedule_per_day ?? 3890}" /></label>
              <label>Ganti jam di hari yang sama (Rp)<input type="number" name="reschedule_same_day" min="0" step="10" value="${cfg.reschedule_same_day ?? 1890}" /></label>
            </div>
            <p class="hint">Berlaku untuk acara yang sudah aktif, lewat Upgrade acara. Diundur 2 hari = 2 × biaya per hari; dimajukan gratis. Draf bebas diubah tanpa biaya.</p>
          </fieldset>
          <fieldset><legend>Durasi acara</legend>
            <div class="date-row">
              <label>Termasuk dalam harga (jam dari mulai)<input type="number" name="event_base_hours" min="1" max="720" value="${cfg.event_base_hours ?? 24}" /></label>
              <label>Biaya per hari tambahan (Rp)<input type="number" name="extra_day_price" min="0" step="500" value="${cfg.extra_day_price ?? 25000}" /></label>
            </div>
            <p class="hint">Acara lebih lama dari batas ini dikenai biaya per 24 jam tambahan (dibulatkan ke atas): 30 jam = 1 hari tambahan, 50 jam = 2 hari. Hari yang sudah dibayar tidak ditagih lagi.</p>
          </fieldset>
          <button type="button" class="btn primary" data-act="save-price">Simpan harga</button>
        </section>
        <aside class="card sim-card" aria-labelledby="h-sim">
          <h3 id="h-sim">Simulasi harga</h3>
          <p class="hint">Berubah langsung saat tarif diubah.</p>
          <div class="sim-rows"></div>
          <small class="hint">Rumus: tamu × tarif roll × (1 − diskon), dibulatkan ke atas per Rp1.000, minimal sesuai aturan umum.</small>
        </aside>
      </div>

      <section class="card" aria-labelledby="h-promo">
        <h3 id="h-promo">Kode promo</h3>
        <div class="table-scroll"><table class="promo-table">
          <thead><tr><th>Kode</th><th>Potongan</th><th>Terpakai</th><th>Berlaku</th><th>Status</th><th><span class="sr-only">Aksi</span></th></tr></thead>
          <tbody></tbody>
        </table></div>
        <details class="advanced promo-new">
          <summary>Buat atau ubah kode</summary>
          <form class="settings promo-form" novalidate>
            <div class="date-row">
              <label>Kode<input name="code" required maxlength="30" placeholder="PERDANA" autocomplete="off" /></label>
              <label>Jenis<select name="kind"><option value="percent">Persen</option><option value="amount">Nominal (Rp)</option></select></label>
            </div>
            <div class="date-row">
              <label>Nilai<input type="number" name="value" min="1" required placeholder="10" /></label>
              <label>Potongan maksimum (Rp, untuk persen)<input type="number" name="max_discount" min="1" placeholder="Tanpa batas" /></label>
            </div>
            <div class="date-row">
              <label>Kuota pemakaian<input type="number" name="max_uses" min="1" placeholder="Tanpa batas" /></label>
              <label>Berlaku sampai<input type="date" name="expires_at" /></label>
            </div>
            <label>Khusus domain email (opsional)<input name="email_domain" placeholder="kampus.ac.id" autocomplete="off" /></label>
            <label class="check"><input type="checkbox" name="active" checked /> Aktif</label>
            <button class="btn small primary" type="submit">Simpan kode</button>
          </form>
        </details>
      </section>

      <section class="card orders-card" aria-labelledby="h-orders">
        <div class="sec-head"><h3 id="h-orders">Pesanan</h3><button type="button" class="btn small" data-act="csv">${ICON.download} CSV</button></div>
        <div class="toolbar"><input type="search" placeholder="Cari no. pesanan, acara, atau email" aria-label="Cari pesanan" /></div>
        <div class="order-filter"></div>
        <div class="table-scroll"><table class="order-table">
          <thead><tr><th>Pesanan</th><th>Acara</th><th class="num">Tamu × roll</th><th class="num">Nominal</th><th>Metode</th><th>Status</th><th class="m-more"></th></tr></thead>
          <tbody></tbody>
        </table></div>
        <div class="order-pager"></div>
      </section>
    </div>`);
  body.replaceChildren(view);
  // Angka rupiah di kartu statistik
  const statEls = view.querySelectorAll(".stats .stat b");
  [S.revenue_today, S.revenue_30d, S.revenue_total].forEach((v, i) => (statEls[i].textContent = rp(v)));
  const fv = (n) => view.querySelector(`[name="${n}"]`);

  view.querySelector('[data-act="copy-hook"]').onclick = () => copyText(webhook, { done: "URL notifikasi disalin." });
  view.querySelectorAll("[data-flag]").forEach((b) => (b.onclick = async () => {
    const on = b.getAttribute("aria-checked") !== "true";
    if (b.dataset.flag === "midtrans_production" && on && !(await confirmDialog({ title: "Pindah ke mode produksi?", text: "Pembayaran berikutnya memakai uang sungguhan. Pastikan rahasia Worker sudah memakai Server Key produksi dan MIDTRANS_PRODUCTION=true.", ok: "Pindah ke produksi", danger: true }))) return;
    b.setAttribute("aria-checked", String(on));
    try { await rpc("admin_set_settings", { p_patch: { [b.dataset.flag]: on } }); toast("Tersimpan."); }
    catch (err) { b.setAttribute("aria-checked", String(!on)); toast(friendly(err)); }
  }));
  // Toggle metode pembayaran: simpan seluruh daftar kanal yang hidup
  view.querySelectorAll("[data-chan]").forEach((b) => (b.onclick = async () => {
    const id = b.dataset.chan, on = !chans.has(id);
    if (!on && chans.size === 1) return toast("Minimal satu metode pembayaran harus aktif.");
    const flip = (v) => { v ? chans.add(id) : chans.delete(id); b.setAttribute("aria-checked", String(v)); };
    flip(on);   // langsung, supaya klik cepat di toggle lain memakai daftar terbaru
    try {
      await rpc("admin_set_settings", { p_patch: { pay_channels: PAY_CHANNELS.map((c) => c.id).filter((c) => chans.has(c)) } });
      toast(`${PAY_CHANNELS.find((c) => c.id === id).name} ${on ? "diaktifkan" : "dinonaktifkan"}.`);
    } catch (err) { flip(!on); toast(friendly(err)); }
  }));
  // ---- Biaya Midtrans ditanggung pembeli ----
  const feeCfg = () => ({
    pay_fee_to_buyer: view.querySelector("[data-fee-flag]").getAttribute("aria-checked") === "true",
    pay_fee_tax_pct: Number(fv("pay_fee_tax_pct").value) || 0,
    pay_fees: Object.fromEntries(FEE_METHODS.map(([id]) => [id, {
      pct: Number(fv(`fee_pct_${id}`).value) || 0, flat: Math.round(Number(fv(`fee_flat_${id}`).value) || 0),
      incl: fv(`fee_incl_${id}`).checked }])),
  });
  const renderFeeSim = () => {
    const c = { ...feeCfg(), pay_fee_to_buyer: true };
    view.querySelectorAll("[data-fee]").forEach((tr) => {
      const fee = payFee(c, 100000, tr.dataset.fee);
      tr.querySelector(".fee-sim").textContent = `${rp(100000 + fee)} (+${rp(fee)})`;
    });
  };
  const feeSet = view.querySelector(".fee-set");
  feeSet.addEventListener("input", renderFeeSim);
  feeSet.querySelector("[data-fee-flag]").onclick = async (e) => {
    const b = e.currentTarget, on = b.getAttribute("aria-checked") !== "true";
    b.setAttribute("aria-checked", String(on));
    try { await rpc("admin_set_settings", { p_patch: { pay_fee_to_buyer: on } }); toast(on ? "Biaya layanan ditambahkan ke tagihan." : "Biaya Midtrans dipotong dari pendapatan."); }
    catch (err) { b.setAttribute("aria-checked", String(!on)); toast(friendly(err)); }
  };
  feeSet.querySelector('[data-act="save-fees"]').onclick = async (e) => {
    const btn = e.currentTarget, c = feeCfg();
    if (Object.values(c.pay_fees).some((f) => f.pct < 0 || f.pct > 20 || f.flat < 0 || f.flat > 100000)) return toast("Persen 0–20 dan biaya tetap Rp0–Rp100.000.", 6000);
    btn.disabled = true;
    try { await rpc("admin_set_settings", { p_patch: { pay_fee_tax_pct: c.pay_fee_tax_pct, pay_fees: c.pay_fees } }); toast("Biaya disimpan."); }
    catch (err) { toast(friendly(err), 6000); }
    btn.disabled = false;
  };
  renderFeeSim();
  view.querySelector(".mid-form").onsubmit = async (e) => {
    e.preventDefault();
    try { await rpc("admin_set_settings", { p_patch: { midtrans_client_key: fv("midtrans_client_key").value } }); toast("Client Key disimpan."); }
    catch (err) { toast(friendly(err)); }
  };

  // ---- Harga: baris tarif dan diskon, simulasi langsung ----
  const priceCfg = () => ({
    roll_tiers: st.tiers.filter((r) => r.every(Number.isFinite)), discounts: st.disc.filter((r) => r.every(Number.isFinite)),
    free_guests: Number(fv("price_free_guests").value) || 0, free_shots: Number(fv("price_free_shots").value) || 0,
    min: Number(fv("price_min").value) || 0,
  });
  function renderPriceRows() {
    view.querySelector(".tier-rows").innerHTML = st.tiers.map(([max, v], i) => `
      <div class="price-row">
        <span>${i ? st.tiers[i - 1][0] + 1 : 1}–</span>
        <label><span class="sr-only">Batas roll</span><input type="number" min="1" max="500" data-t="tiers" data-i="${i}" data-k="0" value="${max}" /></label>
        <span>potretan</span>
        <label>Rp<input type="number" min="0" step="100" data-t="tiers" data-i="${i}" data-k="1" value="${v}" aria-label="Tarif roll sampai ${max}" /></label>
        ${st.tiers.length > 1 ? `<button type="button" class="round-btn ghost-round" data-del="tiers" data-i="${i}" aria-label="Hapus rentang">${ICON.close}</button>` : ""}
      </div>`).join("");
    view.querySelector(".disc-rows").innerHTML = st.disc.length ? st.disc.map(([min, v], i) => `
      <div class="price-row">
        <span>Mulai</span>
        <label><span class="sr-only">Jumlah tamu minimum</span><input type="number" min="1" max="5000" data-t="disc" data-i="${i}" data-k="0" value="${min}" /></label>
        <span>tamu</span>
        <label><input type="number" min="0" max="90" data-t="disc" data-i="${i}" data-k="1" value="${v}" aria-label="Diskon mulai ${min} tamu" />%</label>
        <button type="button" class="round-btn ghost-round" data-del="disc" data-i="${i}" aria-label="Hapus diskon">${ICON.close}</button>
      </div>`).join("") : `<p class="hint">Tanpa diskon jumlah tamu.</p>`;
    renderSim();
  }
  function renderSim() {
    const c = priceCfg();
    view.querySelector(".sim-rows").innerHTML = SIM_SIZES.map(([g, r]) => {
      const q = quote(c, g, r);
      return `<div class="sim-row"><span>${g} tamu × ${r} potretan</span><b>${q.total ? rp(q.total) : "Gratis"}</b></div>`;
    }).join("");
  }
  const priceCard = view.querySelector(".price-grid");
  priceCard.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.t) st[t.dataset.t][Number(t.dataset.i)][Number(t.dataset.k)] = t.value === "" ? NaN : Number(t.value);
    renderSim();
  });
  priceCard.addEventListener("change", (e) => { if (e.target.dataset.k === "0") renderPriceRows(); });
  priceCard.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]"), del = e.target.closest("[data-del]");
    if (add) {
      const arr = st[add.dataset.add], last = arr[arr.length - 1];
      arr.push(add.dataset.add === "tiers" ? [Math.min(500, (last?.[0] || 0) + 12), (last?.[1] || 1000) + 500] : [(last?.[0] || 0) + 100, Math.min(90, (last?.[1] || 0) + 5)]);
      renderPriceRows();
    }
    if (del) { st[del.dataset.del].splice(Number(del.dataset.i), 1); renderPriceRows(); }
  });
  view.querySelector('[data-act="save-price"]').onclick = async (e) => {
    const btn = e.currentTarget;   // e.currentTarget kosong lagi setelah await
    const problem = checkPriceRows(st.tiers, st.disc);
    if (problem) return toast(problem, 6000);
    // Urutkan supaya baris yang ditambah di tengah tetap diterima
    st.tiers.sort((a, b) => a[0] - b[0]); st.disc.sort((a, b) => a[0] - b[0]);
    renderPriceRows();
    const patch = { price_roll_tiers: st.tiers, price_discounts: st.disc };
    for (const k of ["price_free_guests", "price_free_shots", "price_min", "free_events_per_user", "payment_window_min",
      "price_unlimited", "unlimited_est_photos", "keep_free_days", "keep_per_day", "keep_flat_days", "keep_flat", "keep_max_days", "keep_max_price",
      "reschedule_per_day", "reschedule_same_day", "event_base_hours", "extra_day_price"]) patch[k] = Number(fv(k).value);
    if (patch.keep_flat_days <= patch.keep_free_days || patch.keep_max_days < patch.keep_free_days) return toast("Atur masa simpan: hari paket harus lebih dari hari gratis, dan maksimal tidak kurang dari hari gratis.", 6000);
    if (patch.keep_max_price < patch.keep_flat) return toast("Harga masa simpan maksimal tidak boleh lebih murah dari harga paket.", 6000);
    btn.disabled = true;
    try { await rpc("admin_set_settings", { p_patch: patch }); toast("Harga disimpan."); }
    catch (err) { toast(friendly(err), 6000); }
    btn.disabled = false;
  };
  renderPriceRows();

  // ---- Kode promo ----
  let promoRows = promos;
  const promoForm = view.querySelector(".promo-form");
  function renderPromos() {
    view.querySelector(".promo-table tbody").innerHTML = promoRows.length ? promoRows.map((p) => {
      const expired = p.expires_at && new Date(p.expires_at) <= new Date();
      const full = p.max_uses && p.used >= p.max_uses;
      const [label, tone] = !p.active ? ["Nonaktif", ""] : expired ? ["Kedaluwarsa", ""] : full ? ["Habis", "warn"] : ["Aktif", "ok"];
      return `<tr>
        <td><code>${esc(p.code)}</code>${p.email_domain ? `<br><small class="hint">khusus @${esc(p.email_domain)}</small>` : ""}</td>
        <td>${p.kind === "percent" ? `${p.value}%${p.max_discount ? ` · maks. ${rp(p.max_discount)}` : ""}` : rp(p.value)}</td>
        <td>${p.used}${p.max_uses ? `/${p.max_uses}` : ""}</td>
        <td>${p.expires_at ? esc(fmtDate(p.expires_at)) : "Tanpa batas"}</td>
        <td><span class="tag ${tone}">${label}</span></td>
        <td class="row tight"><button type="button" class="btn small" data-edit="${esc(p.code)}">Ubah</button>
          <button type="button" class="btn small" data-toggle="${esc(p.code)}">${p.active ? "Nonaktifkan" : "Aktifkan"}</button></td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="hint">Belum ada kode promo.</td></tr>`;
  }
  const promoPayload = (p) => ({ code: p.code, kind: p.kind, value: p.value, max_discount: p.max_discount ?? "", max_uses: p.max_uses ?? "", expires_at: p.expires_at ?? "", email_domain: p.email_domain ?? "", active: p.active });
  async function savePromo(p) {
    await rpc("admin_save_promo", { p });
    promoRows = await rpc("admin_promos");
    renderPromos();
  }
  view.querySelector(".promo-table").onclick = async (e) => {
    const ed = e.target.closest("[data-edit]"), tg = e.target.closest("[data-toggle]");
    const p = promoRows.find((x) => x.code === (ed || tg)?.dataset.edit || x.code === (ed || tg)?.dataset.toggle);
    if (!p) return;
    if (tg) { try { await savePromo({ ...promoPayload(p), active: !p.active }); } catch (err) { toast(friendly(err)); } return; }
    const fe = promoForm.elements;
    fe.code.value = p.code; fe.kind.value = p.kind; fe.value.value = p.value;
    fe.max_discount.value = p.max_discount ?? ""; fe.max_uses.value = p.max_uses ?? "";
    fe.expires_at.value = p.expires_at ? toLocalInput(p.expires_at).slice(0, 10) : "";
    fe.email_domain.value = p.email_domain || ""; fe.active.checked = p.active;
    view.querySelector(".promo-new").open = true; fe.code.focus();
  };
  promoForm.onsubmit = async (e) => {
    e.preventDefault();
    const fe = promoForm.elements;
    const code = fe.code.value.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return toast("Kode 3–30 huruf besar, angka, - atau _.");
    if (!(Number(fe.value.value) > 0)) return toast("Isi nilai potongan.");
    if (fe.kind.value === "percent" && Number(fe.value.value) > 100) return toast("Persen maksimal 100.");
    try {
      await savePromo({
        code, kind: fe.kind.value, value: Number(fe.value.value), max_discount: fe.max_discount.value, max_uses: fe.max_uses.value,
        expires_at: fe.expires_at.value ? new Date(fe.expires_at.value + "T23:59:59").toISOString() : "",
        email_domain: fe.email_domain.value.trim().replace(/^@/, ""), active: fe.active.checked,
      });
      promoForm.reset(); toast("Kode promo disimpan.");
    } catch (err) { toast(friendly(err)); }
  };
  renderPromos();

  // ---- Pesanan ----
  const tbody = view.querySelector(".order-table tbody");
  async function loadOrders() {
    const r = st.offset === 0 && st.status === "all" && !st.q && fin ? fin : await rpc("admin_orders", { p_status: st.status, p_search: st.q || null, p_limit: PAGE, p_offset: st.offset });
    renderOrders(r);
  }
  function renderOrders(r) {
    tbody.innerHTML = r.rows.length ? r.rows.map((o) => {
      const [label, tone] = ORDER_STATUS[o.status] || [o.status, ""];
      const issue = { ganda: "Bayar ganda", acara_dihapus: "Acara sudah dihapus" }[o.issue];
      const live = cfg.midtrans_production && o.status === "paid" && o.amount;
      const acts = [
        ...(o.issue ? [`<button type="button" class="btn small" data-done="${esc(o.id)}">Tandai selesai</button>`] : []),
        ...(live && o.production == null ? [`<button type="button" class="btn small" data-mode="${esc(o.id)}">Tandai transaksi uji</button>`] : [])].join(" ");
      return `<tr>
        <td class="o-extra" data-label="No. pesanan"><code>${esc(o.id)}</code><br><small class="hint">${esc(fmtDate(o.paid_at || o.created_at))}</small></td>
        <td class="o-event">${o.event_id ? `<a href="#/e/${o.event_id}/panel">${esc(o.event_name)}</a>` : esc(o.event_name)}<br><small class="hint">${esc(o.user_name || "")} ${esc(o.user_email || "")}</small></td>
        <td class="num o-extra" data-label="Tamu × roll">${o.kind === "upgrade" ? "+ " : ""}${o.unlimited ? "Unlimited" : `${o.guests} × ${o.shots}`}${o.keep_fee ? `<br><small class="hint">simpan ${o.keep_days} hari +${rp(o.keep_fee)}</small>` : ""}${o.extra_day_fee ? `<br><small class="hint">hari tambahan +${rp(o.extra_day_fee)}</small>` : ""}</td>
        <td class="num o-amount"><b>${rp(o.amount)}</b>${o.pay_fee ? `<br><small class="hint">biaya layanan ${rp(o.pay_fee)}</small>` : ""}${o.promo_code ? `<br><small class="hint">${esc(o.promo_code)} −${rp(o.promo_discount)}</small>` : ""}${o.credit ? `<br><small class="hint">selisih dari ${rp(o.list_price)}</small>` : ""}${o.refunded_amount ? `<br><small class="hint">dikembalikan ${rp(o.refunded_amount)}</small>` : ""}</td>
        <td class="o-extra" data-label="Metode">${esc(o.payment_type || "–")}${o.production === false ? ` <small class="hint">uji</small>` : ""}${acts ? `<div class="o-acts">${acts}</div>` : ""}</td>
        <td class="o-status"><span class="tag ${tone}">${label}</span>${issue ? ` <span class="tag bad">${issue}</span>` : ""} <small class="hint m-more-inline">${esc(fmtDate(o.paid_at || o.created_at))}</small></td>
        <td class="m-more"><button type="button" class="linklike" data-more-order aria-expanded="false">Rincian</button></td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="hint">Belum ada pesanan.</td></tr>`;
    tbody.querySelectorAll("[data-more-order]").forEach((b) => (b.onclick = () => {
      const open = b.closest("tr").classList.toggle("open");
      b.setAttribute("aria-expanded", String(open));
      b.textContent = open ? "Tutup" : "Rincian";
    }));
    const act = (sel, fn, dlg) => tbody.querySelectorAll(sel).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog(dlg))) return;
      try { await fn(b); toast("Tersimpan."); keuangan(body); } catch (e) { toast(friendly(e)); }
    }));
    act("[data-done]", (b) => rpc("admin_order_done", { p_order: b.dataset.done }),
      { title: "Tandai selesai?", text: "Pakai ini bila dananya tidak perlu dikembalikan. Nominalnya lalu dihitung sebagai pendapatan. Bila dana dikembalikan lewat Midtrans, status berubah sendiri.", ok: "Tandai selesai" });
    act("[data-mode]", (b) => rpc("admin_order_mode", { p_order: b.dataset.mode, p_production: false }),
      { title: "Tandai transaksi uji?", text: "Pesanan ini dikeluarkan dari pendapatan. Acaranya tidak berubah.", ok: "Tandai uji" });
    view.querySelector(".order-pager").replaceChildren(pagerEl(Number(r.total), st.offset, (o) => { st.offset = o; loadOrders(); }));
  }
  // HP: pendapatan dan pesanan dulu; pengaturan pembayaran dan harga dilipat
  const onChans = PAY_CHANNELS.filter((c) => chans.has(c.id)).length;
  foldOnPhone(view.querySelector('[aria-labelledby="h-mid"]'), `${cfg.payments_enabled ? "Aktif" : "Mati"} · ${cfg.midtrans_production ? "produksi" : "sandbox"}`);
  foldOnPhone(view.querySelector('[aria-labelledby="h-chan"]'), `${onChans} hidup`);
  foldOnPhone(view.querySelector('[aria-labelledby="h-price"]'));
  view.querySelectorAll('[aria-labelledby="h-price"] > fieldset').forEach((s) => foldOnPhone(s));
  foldOnPhone(view.querySelector('[aria-labelledby="h-sim"]'));
  foldOnPhone(view.querySelector('[aria-labelledby="h-promo"]'), `${promos.length} kode`);
  view.querySelector(".order-filter").append(chips([["all", "Semua"], ["paid", "Lunas"], ["pending", "Menunggu"], ["expired", "Kedaluwarsa"], ["failed", "Gagal"], ["refunded", "Dikembalikan"], ...(S.issues ? [["issue", "Perlu ditindak"]] : [])],
    "all", (v) => { st.status = v; st.offset = 0; loadOrders().catch((e) => toast(friendly(e))); }, "Saring pesanan"));
  let qTimer = 0;
  view.querySelector('.finance input[type="search"]').oninput = (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { st.q = e.target.value.trim(); st.offset = 0; loadOrders().catch((err) => toast(friendly(err))); }, 300);
  };
  view.querySelector('[data-act="csv"]').onclick = async () => {
    try {
      const r = await rpc("admin_orders", { p_status: st.status, p_search: st.q || null, p_limit: 200, p_offset: 0 });
      downloadCsv(`pesanan-${new Date().toISOString().slice(0, 10)}.csv`,
        ["No. pesanan", "Acara", "Email", "Jenis", "Tamu", "Roll", "Harga daftar", "Kredit", "Promo", "Potongan", "Nominal", "Biaya layanan", "Dikembalikan", "Status", "Perlu ditindak", "Mode", "Metode", "Dibuat", "Lunas"],
        r.rows.map((o) => [o.id, o.event_name, o.user_email || "", o.kind, o.guests, o.shots, o.list_price, o.credit, o.promo_code || "", o.promo_discount, o.amount, o.pay_fee || 0, o.refunded_amount || 0, o.status, o.issue || "", o.production == null ? "" : o.production ? "produksi" : "uji", o.payment_type || "", o.created_at, o.paid_at || ""]));
    } catch (err) { toast(friendly(err)); }
  };
  renderOrders(fin);
}

// ---------- Acara ----------
async function acara(body, me, role) {
  const admin = role === "superadmin";
  const st = { q: "", status: "all", sort: admin ? "created" : "activity", offset: 0 };
  const selected = new Set();
  const canCreate = await rpc("can_create_event").catch(() => false);

  const view = el(`
    <div>
      <div class="toolbar">
        <input type="search" placeholder="${admin ? "Cari nama acara, pemilik, email, atau kode" : "Cari nama acara atau kode"}" aria-label="Cari acara" />
        <select aria-label="Urutkan">
          <option value="created">Terbaru dibuat</option>
          <option value="activity">Aktivitas terakhir</option>
          <option value="date">Jadwal acara</option>
          <option value="photos">Foto terbanyak</option>
          <option value="members">Peserta terbanyak</option>
          ${admin ? `<option value="bytes">Ukuran terbesar</option>` : ""}
          <option value="name">Nama (A–Z)</option>
        </select>
        <button class="btn small" data-act="csv">${ICON.download} CSV</button>
        ${canCreate ? `<a class="btn small primary" href="#/buat" data-act="create">${ICON.plus} Buat acara</a>` : ""}
      </div>
      <div class="filter-slot"></div>
      <div class="bulk-slot" style="margin-top:.75rem"></div>
      <div class="results" style="margin-top:.75rem"><p class="hint">Memuat…</p></div>
    </div>`);
  body.replaceChildren(view);
  const results = view.querySelector(".results");
  const search = view.querySelector('input[type="search"]');
  const sortSel = view.querySelector("select");
  sortSel.value = st.sort;
  // Tombol Buat acara pindah ke baris judul (kanan), seperti desain "Acara saya"
  const createBtn = view.querySelector('[data-act="create"]');
  if (createBtn) {
    createBtn.className = "btn primary";
    body.closest(".admin-shell")?.querySelector(".admin-title-actions")?.append(createBtn);
  }
  const sub = body.closest(".admin-shell")?.querySelector(".admin-sub");
  // Ekspor semua acara sesuai saringan sekarang (maks. 2.000 baris)
  view.querySelector('[data-act="csv"]').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    try {
      const all = [];
      for (let off = 0; off < 2000; off += 200) {
        const part = await rpc("admin_events", { p_search: st.q || null, p_status: st.status, p_sort: st.sort, p_limit: 200, p_offset: off });
        all.push(...part);
        if (part.length < 200) break;
      }
      downloadCsv(`acara-${new Date().toISOString().slice(0, 10)}`, [
        ["name", "Acara"], ["owner_name", "Pemilik"], ["owner_email", "Email pemilik"], ["join_code", "Kode"],
        [(e) => (e.is_open ? "terbuka" : "ditutup"), "Status"], [(e) => fmtDate(e.starts_at), "Mulai"], [(e) => fmtDate(e.ends_at), "Selesai"],
        ["members", "Peserta"], ["max_members", "Maks. peserta"], ["shooters", "Memotret"], ["rolls_done", "Film habis"],
        ["downloaders", "Mengunduh"], ["photos", "Foto"], ["pending", "Tertahan"], [(e) => Math.round(Number(e.bytes) / 1048576), "Ukuran (MB)"],
        ["reports", "Laporan"], [(e) => fmtDate(e.created_at), "Dibuat"], [(e) => fmtDate(e.last_photo_at), "Foto terakhir"],
      ], all);
    } catch (e) { toast(friendly(e)); }
    finally { b.disabled = false; }
  };
  view.querySelector(".filter-slot").append(chips(
    [["all", "Semua"], ["live", "Berlangsung"], ["scheduled", "Terjadwal"], ["done", "Selesai"], ["reported", "Ada laporan"], ...(admin ? [["overdue", "Lewat tanggal hapus"]] : [])],
    st.status, (v) => { st.status = v; st.offset = 0; load(); }, "Saring status"));
  let timer;
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { st.q = search.value.trim(); st.offset = 0; load(); }, 300); };
  sortSel.onchange = () => { st.sort = sortSel.value; st.offset = 0; load(); };

  let rows = [];
  async function load() {
    try {
      rows = await rpc("admin_events", { p_search: st.q || null, p_status: st.status, p_sort: st.sort, p_limit: PAGE, p_offset: st.offset });
    } catch (e) { results.replaceChildren(el(`<p class="hint">${esc(friendly(e))}</p>`)); return; }
    const total = rows[0]?.total_count ?? 0;
    if (sub) sub.textContent = `${Number(total)} acara · ${sortSel.selectedOptions[0]?.textContent.toLowerCase() || ""}`;
    if (!rows.length) {
      results.replaceChildren(el(`<p class="hint">${!st.q && st.status === "all"
        ? (canCreate ? "Belum ada acara. Ketuk Buat acara untuk memulai." : "Belum ada acara.")
        : "Tidak ada acara yang cocok."}</p>`));
      renderBulk();
      return;
    }
    results.replaceChildren(admin ? tableView() : cardView(), pagerEl(Number(total), st.offset, (o) => { st.offset = o; load(); }));
    renderBulk();
  }

  // Superadmin: tabel dengan pilihan untuk aksi massal
  function tableView() {
    const n = el(`
      <div class="card table-scroll" style="padding:.25rem .5rem">
        <table class="stack event-table">
          <thead><tr>
            <th class="pick"><input type="checkbox" data-pick-all aria-label="Pilih semua di halaman ini" /></th>
            <th>Acara</th><th>Status</th><th class="num">Peserta</th><th class="num">Film habis</th>
            <th class="num">Foto</th><th class="num">Ukuran</th><th>Aktivitas</th><th></th>
          </tr></thead>
          <tbody>${rows.map((e) => `
            <tr data-id="${e.event_id}" class="${selected.has(e.event_id) ? "selected" : ""}">
              <td class="pick"><input type="checkbox" data-pick="${e.event_id}" ${selected.has(e.event_id) ? "checked" : ""} aria-label="Pilih ${esc(e.name)}" /></td>
              <td><a href="#/e/${e.event_id}/panel"><b>${esc(e.name)}</b></a><br><small>${esc(e.owner_name)} · ${esc(e.owner_email || "")}</small>
                ${e.starts_at || e.ends_at ? `<br><small>${esc(fmtRange(e.starts_at, e.ends_at))}</small>` : ""}</td>
              <td><span class="tag ${e.is_open ? "ok" : ""}">${e.is_open ? "Terbuka" : "Ditutup"}</span>
                ${e.reports ? `<br><span class="tag warn">${e.reports} dilaporkan</span>` : ""}
                ${e.pay_status === "draft" ? `<br><span class="tag bad">Belum dibayar</span>` : ""}
                ${e.purge_at && new Date(e.purge_at) <= new Date() ? `<br><span class="tag bad">lewat tanggal hapus</span>` : ""}</td>
              <td class="num" data-label="Peserta">${e.members}/${e.max_members}</td>
              <td class="num m-hide" data-label="Film habis">${e.rolls_done}</td>
              <td class="num" data-label="Foto">${e.photos}${e.pending ? ` <small>(${e.pending} tertahan)</small>` : ""}</td>
              <td class="num" data-label="Ukuran">${fmtBytes(e.bytes)}</td>
              <td class="m-hide" data-label="Aktivitas"><small>${esc(fmtDate(e.last_photo_at) || "-")}</small></td>
              <td class="actions"><button class="btn small ghost icon-btn" data-more="${e.event_id}" aria-label="Aksi untuk ${esc(e.name)}">⋯</button></td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>`);
    const all = n.querySelector("[data-pick-all]");
    all.checked = rows.every((e) => selected.has(e.event_id));
    all.onchange = () => {
      rows.forEach((e) => (all.checked ? selected.add(e.event_id) : selected.delete(e.event_id)));
      n.querySelectorAll("[data-pick]").forEach((c) => { c.checked = all.checked; c.closest("tr").classList.toggle("selected", all.checked); });
      renderBulk();
    };
    n.querySelectorAll("[data-pick]").forEach((c) => (c.onchange = () => {
      if (c.checked) selected.add(c.dataset.pick); else selected.delete(c.dataset.pick);
      c.closest("tr").classList.toggle("selected", c.checked);
      all.checked = rows.every((e) => selected.has(e.event_id));
      renderBulk();
    }));
    n.querySelectorAll("[data-more]").forEach((b) => (b.onclick = () => eventMenu(rows.find((e) => e.event_id === b.dataset.more))));
    return n;
  }

  // Pembuat acara: kartu dengan status langsung
  function cardView() {
    const n = el(`<div class="event-cards">${rows.map((e) => `
      <article class="event-card" data-id="${e.event_id}">
        <div class="ec-cover"${e.cover_path ? ` style="background-image:url('${esc(coverUrl(e.cover_path))}')"` : ""}>
          ${statusBadge(e)}
          ${e.reports ? `<a class="ec-report" href="#/e/${e.event_id}/panel">${e.reports} dilaporkan</a>` : ""}
        </div>
        <div class="ec-body">
          <div class="ec-title">
            <h2>${esc(e.name)}</h2>
            <span>${esc(fmtRange(e.starts_at, e.ends_at) || `Dibuat ${fmtDate(e.created_at)}`)}</span>
          </div>
          <div class="ec-bars">
            <div class="ec-row"><b>Peserta</b><span>${e.members} / ${e.max_members}</span></div>
            <div class="bar thin coral"><span style="width:${pct(e.members, e.max_members)}%"></span></div>
            <div class="ec-row"><b>Gulungan habis</b><span>${e.rolls_done} / ${e.members}</span></div>
            <div class="bar thin mint"><span style="width:${pct(e.rolls_done, e.members)}%"></span></div>
          </div>
          <small class="ec-meta">Kode ${esc(e.join_code)} · ${e.photos} foto${e.pending ? ` · <b>${e.pending} tertahan</b>` : ""} · ${fmtBytes(e.bytes)}</small>
          <div class="ec-actions">
            ${e.pay_status === "draft" ? `<button class="btn primary" data-pay="${e.event_id}">Bayar</button>` : ""}
            <a class="btn ec-dark" href="#/e/${e.event_id}/panel">Kelola</a>
            <a class="btn" href="#/e/${e.event_id}/album">Album</a>
            <button class="round-btn" data-more="${e.event_id}" aria-label="Menu lainnya untuk ${esc(e.name)}: bagikan, duplikat, hapus">${ICON.more}</button>
          </div>
        </div>
      </article>`).join("")}</div>`);
    n.querySelectorAll("[data-more]").forEach((b) => (b.onclick = () => eventMenu(rows.find((e) => e.event_id === b.dataset.more))));
    n.querySelectorAll("[data-pay]").forEach((b) => (b.onclick = async () => {
      const st = (await rpc("my_status", { p_event: b.dataset.pay }).catch(() => []))[0];
      if (st) openPayment(st, { onPaid: () => load() });
    }));
    return n;
  }

  // Lencana status pada sampul: Berlangsung / Terjadwal / Selesai
  function statusBadge(e) {
    const now = new Date();
    if (e.pay_status === "draft") return `<span class="ec-badge coral">Draf · belum dibayar</span>`;
    if (e.is_open && e.starts_at && new Date(e.starts_at) > now) return `<span class="ec-badge sky">Terjadwal</span>`;
    if (e.is_open) return `<span class="ec-badge mint">Berlangsung</span>`;
    return `<span class="ec-badge grape">Selesai · album terbuka</span>`;
  }

  function eventMenu(e) {
    actionSheet(e.name, [
      { label: "Salin link undangan", run: () => copyText(`${location.origin}/?kode=${e.join_code}`, { done: "Link undangan disalin." }) },
      { label: e.is_open ? "Tutup acara" : "Buka acara", run: () => setOpen([e], !e.is_open) },
      { label: "Kartu QR siap cetak", run: () => downloadQrCard(cardData(e)).catch((err) => toast(friendly(err))) },
      { label: "Mode layar (proyektor)", run: () => { location.hash = `#/e/${e.event_id}/layar`; } },
      { label: "Duplikat acara…", run: () => duplicateEvent(e) },
      { label: "Hapus acara…", danger: true, run: async () => {
        const ok = await typeToConfirm({
          title: "Hapus acara dan semua foto?",
          text: `${e.photos} foto dan seluruh data acara dihapus permanen. Unduh album dulu bila perlu.`,
          expect: e.name, ok: "Hapus acara",
        });
        if (ok) removeEvents([e]);
      } },
    ]);
  }

  async function setOpen(list, open) {
    let n = 0;
    for (const e of list) {
      try {
        await rpc("set_event", { p_event: e.event_id, p_patch: { is_open: open } }); n++;
        if (!open) pingAlbum(e.event_id, "closed");
      }
      catch (err) { toast(friendly(err)); }
    }
    toast(`${n} acara ${open ? "dibuka" : "ditutup"}.`);
    if (!open) kickNotify(true);
    load();
  }
  async function removeEvents(list) {
    let n = 0;
    for (const e of list) {
      try { await deleteEventFully(e.event_id); selected.delete(e.event_id); n++; }
      catch (err) { toast(friendly(err)); }
    }
    toast(`${n} acara dihapus.`);
    load();
  }

  function renderBulk() {
    const slot = view.querySelector(".bulk-slot");
    if (!admin || !selected.size) { slot.replaceChildren(); return; }
    const list = () => rows.filter((e) => selected.has(e.event_id));
    const bar = el(`
      <div class="bulk-bar" role="region" aria-label="Aksi untuk acara terpilih">
        <span>${selected.size} dipilih</span>
        <button class="btn small" data-b="close">Tutup</button>
        <button class="btn small" data-b="open">Buka</button>
        <button class="btn small danger" data-b="delete">Hapus…</button>
        <button class="btn small ghost" data-b="clear">Batal pilih</button>
      </div>`);
    bar.querySelector('[data-b="close"]').onclick = () => setOpen(list(), false);
    bar.querySelector('[data-b="open"]').onclick = () => setOpen(list(), true);
    bar.querySelector('[data-b="clear"]').onclick = () => { selected.clear(); load(); };
    bar.querySelector('[data-b="delete"]').onclick = async () => {
      const l = list();
      const photos = l.reduce((a, e) => a + e.photos, 0);
      const ok = await typeToConfirm({
        title: `Hapus ${l.length} acara?`,
        text: `${photos} foto dan seluruh data ${l.length} acara dihapus permanen.`,
        expect: "HAPUS", ok: "Hapus semua",
      });
      if (ok) removeEvents(l);
    };
    slot.replaceChildren(bar);
  }

  await load();
}

// ---------- Pengguna & peran (tab Peran digabung ke sini) ----------
const roleName = (r) => (r === "superadmin" ? "Superadmin" : r === "creator" ? "Pembuat acara" : "");
const roleTag = (r) => (r ? `<span class="tag ${r === "superadmin" ? "hot" : ""}">${roleName(r)}</span>` : "");
const limitText = (r) => (r.event_limit === null || r.event_limit === undefined
  ? `${r.events_created ?? 0} acara dibuat · tanpa batas`
  : `${r.events_created ?? 0} dari ${r.event_limit} acara${r.events_created >= r.event_limit ? " · habis" : ""}`) +
  (r.storage_bytes !== undefined || r.storage_limit_mb
    ? ` · storage ${r.storage_bytes !== undefined ? fmtBytes(r.storage_bytes) : "?"}${r.storage_limit_mb ? ` dari ${fmtBytes(r.storage_limit_mb * 1048576)}` : ""}`
    : "");

// ---------- Pengajuan menjadi pembuat acara ----------
// Kartu di atas tab Pengguna & peran: pengajuan terbuka (setujui / tolak + hubungi via WhatsApp),
// riwayat yang sudah diputuskan di bawah lipatan.
const waLink = (phone, name, event) =>
  `https://wa.me/${encodeURIComponent(phone)}?text=${encodeURIComponent(`Halo ${name || ""}, kami dari TitipPotret tentang pengajuan pembuat acara untuk "${event}".`)}`;
const waShow = (p) => `0${String(p).replace(/^62/, "")}`.replace(/(\d{4})(\d{4})(\d+)/, "$1 $2 $3");

async function loadCreatorRequests(slot, onChange) {
  let rows = [];
  try { rows = await rpc("admin_creator_requests", { p_status: "all" }); } catch { slot.replaceChildren(); return; }
  const open = rows.filter((r) => r.status === "open");
  const done = rows.filter((r) => r.status !== "open").slice(0, 20);
  if (!rows.length) { slot.replaceChildren(); return; }
  const item = (r) => `
    <li class="cr-item${r.status === "open" ? "" : " done"}" data-id="${r.id}">
      <div class="cr-main">
        <div class="cr-who"><b>${esc(r.user_name || r.email)}</b><small>${esc(r.email)}</small></div>
        <div class="cr-event"><b>${esc(r.event_name)}</b>
          <small>${[r.event_date ? esc(new Date(r.event_date + "T00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })) : "", r.guests ? `±${r.guests} tamu` : "", `diajukan ${esc(fmtDate(r.created_at))}`].filter(Boolean).join(" · ")}</small></div>
        ${r.note ? `<p class="cr-note">${esc(r.note)}</p>` : ""}
        ${r.status === "open" ? "" : `<small class="cr-result"><span class="tag ${r.status === "approved" ? "ok" : "bad"}">${r.status === "approved" ? "disetujui" : "ditolak"}</span>${r.reply ? ` ${esc(r.reply)}` : ""}</small>`}
      </div>
      <div class="cr-actions">
        <a class="btn small wa" href="${waLink(r.phone, r.user_name, r.event_name)}" target="_blank" rel="noopener">WhatsApp ${esc(waShow(r.phone))}</a>
        ${r.status === "open" ? `<button class="btn small primary" data-act="approve">Setujui</button>
        <button class="btn small ghost danger" data-act="reject">Tolak</button>` : ""}
      </div>
    </li>`;
  const card = el(`
    <div class="card creator-reqs">
      <h3>Pengajuan pembuat acara ${open.length ? `<span class="tab-count">${open.length}</span>` : ""}</h3>
      ${open.length ? `<ul class="cr-list">${open.map(item).join("")}</ul>` : `<p class="hint">Tidak ada pengajuan yang menunggu.</p>`}
      ${done.length ? `<details class="cr-history"><summary>Riwayat (${done.length})</summary><ul class="cr-list">${done.map(item).join("")}</ul></details>` : ""}
    </div>`);
  card.querySelectorAll('[data-act="approve"]').forEach((b) => (b.onclick = async () => {
    const r = rows.find((x) => String(x.id) === b.closest("[data-id]").dataset.id);
    if (!(await confirmDialog({ title: `Setujui ${r.user_name || r.email}?`, text: `${r.email} menjadi pembuat acara dengan batas bawaan dari Pengaturan.`, ok: "Setujui" }))) return;
    try { await rpc("admin_resolve_creator_request", { p_request: r.id, p_approve: true }); toast("Pengajuan disetujui."); loadCreatorRequests(slot, onChange); onChange?.(); }
    catch (e) { toast(friendly(e)); }
  }));
  card.querySelectorAll('[data-act="reject"]').forEach((b) => (b.onclick = () => {
    const r = rows.find((x) => String(x.id) === b.closest("[data-id]").dataset.id);
    const { box, close } = modal(`
      <form class="dialog">
        <h3>Tolak pengajuan ${esc(r.user_name || r.email)}?</h3>
        <label>Alasan (ditampilkan ke pengaju)
          <textarea name="reply" rows="3" maxlength="500" required autofocus placeholder="Contoh: Mohon lengkapi tanggal dan jumlah tamu."></textarea></label>
        <div class="dialog-actions"><button type="button" class="btn ghost" data-act="cancel">Batal</button><button class="btn danger-fill">Tolak</button></div>
      </form>`);
    box.querySelector('[data-act="cancel"]').onclick = close;
    box.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const reply = e.target.elements.reply.value.trim();
      if (!reply) { toast("Tulis alasan penolakan."); return; }
      try { await rpc("admin_resolve_creator_request", { p_request: r.id, p_approve: false, p_reply: reply }); close(); toast("Pengajuan ditolak."); loadCreatorRequests(slot, onChange); }
      catch (err) { toast(friendly(err)); }
    };
  }));
  slot.replaceChildren(card);
}

async function pengguna(body, me) {
  const st = { q: "", filter: "all", offset: 0 };
  const view = el(`
    <div>
      <div class="creator-req-slot"></div>
      <form class="card add-role">
        <h3>Beri peran lewat email</h3>
        <p class="hint">Pembuat acara bisa membuat dan mengelola acaranya sendiri. Superadmin bisa mengelola semuanya. Email tidak harus sudah pernah login.</p>
        <div class="row">
          <input name="email" type="email" placeholder="email@gmail.com" aria-label="Email" required />
          <select name="role" aria-label="Peran"><option value="creator">Pembuat acara</option><option value="superadmin">Superadmin</option></select>
          <button class="btn primary">Simpan</button>
        </div>
        <label class="limit-field" style="margin-top:.75rem">Batas jumlah acara (kosongkan = tanpa batas)
          <input name="limit" type="number" min="0" max="10000" placeholder="Tanpa batas" /></label>
      </form>
      <div class="pending-roles"></div>
      <div class="toolbar"><input type="search" placeholder="Cari nama atau email" aria-label="Cari pengguna" /></div>
      <div class="filter-slot"></div>
      <div class="results" style="margin-top:.75rem"><p class="hint">Memuat…</p></div>
    </div>`);
  body.replaceChildren(view);
  const results = view.querySelector(".results");
  loadCreatorRequests(view.querySelector(".creator-req-slot"), () => refresh());

  // Ubah peran / batas / blokir
  async function setRole(email, role, limit) {
    try {
      await rpc("admin_set_role", { p_email: email, p_role: role });
      if (limit !== undefined) await rpc("admin_set_event_limit", { p_email: email, p_limit: limit });
      toast("Tersimpan.");
      refresh();
      return true;
    } catch (e) { toast(friendly(e)); return false; }
  }
  function roleMenu(title, r, extra = []) {
    actionSheet(title, [
      ...(r.role !== "creator" ? [{ label: "Jadikan pembuat acara", run: () => setRole(r.email, "creator") }] : []),
      ...(r.role !== "superadmin" ? [{ label: "Jadikan superadmin", run: async () => {
        if (await confirmDialog({ title: `Jadikan ${r.email} superadmin?`, text: "Superadmin bisa mengelola semua acara, pengguna, dan pengaturan.", ok: "Jadikan superadmin" }))
          setRole(r.email, "superadmin");
      } }] : []),
      ...(r.role === "creator" ? [{ label: "Atur batas acara…", run: async () => { if (await limitDialog(r)) refresh(); } }] : []),
      ...(r.role === "creator" ? [{ label: "Atur kuota storage…", run: async () => { if (await storageDialog(r)) refresh(); } }] : []),
      ...(r.role ? [{ label: "Cabut peran", danger: true, run: async () => {
        if (await confirmDialog({ title: `Cabut peran ${r.email}?`, text: "Acara yang sudah dibuatnya tetap ada.", ok: "Cabut peran", danger: true }))
          setRole(r.email, null);
      } }] : []),
      ...extra,
    ]);
  }

  // Peran untuk email yang belum pernah login (tidak muncul di daftar pengguna)
  async function loadPending() {
    const box = view.querySelector(".pending-roles");
    try {
      const roles = (await rpc("admin_roles")).filter((r) => !r.user_name);
      if (!roles.length) { box.replaceChildren(); return; }
      const card = el(`
        <div class="card">
          <h3>Menunggu login pertama</h3>
          <p class="hint">Peran sudah diberikan, tetapi pemilik email belum pernah masuk.</p>
          <div class="table-scroll"><table class="stack"><tbody>${roles.map((r) => `
            <tr>
              <td><b>${esc(r.email)}</b> ${roleTag(r.role)}${r.role === "creator" ? `<br><small>${limitText(r)}</small>` : ""}</td>
              <td><small>ditambahkan ${esc(fmtDate(r.added_at))}${r.added_by ? ` oleh ${esc(r.added_by)}` : ""}</small></td>
              <td class="actions"><button class="btn small ghost icon-btn" data-email="${esc(r.email)}" aria-label="Aksi untuk ${esc(r.email)}">⋯</button></td>
            </tr>`).join("")}</tbody></table></div>
        </div>`);
      card.querySelectorAll("[data-email]").forEach((b) => (b.onclick = () => {
        const r = roles.find((x) => x.email === b.dataset.email);
        roleMenu(r.email, r);
      }));
      box.replaceChildren(card);
    } catch { box.replaceChildren(); }
  }

  async function load() {
    let rows;
    try {
      rows = await rpc("admin_users", { p_search: st.q || null, p_filter: st.filter, p_limit: PAGE, p_offset: st.offset });
    } catch (e) { results.replaceChildren(el(`<p class="hint">${esc(friendly(e))}</p>`)); return; }
    if (!rows.length) { results.replaceChildren(el(`<p class="hint">Tidak ada pengguna yang cocok.</p>`)); return; }
    const table = el(`
      <div class="card table-scroll" style="padding:.25rem .5rem">
        <table class="stack">
          <thead><tr><th>Pengguna</th><th>Aktivitas</th><th>Login terakhir</th><th></th></tr></thead>
          <tbody>${rows.map((u) => `
            <tr class="${u.banned ? "blocked" : ""}">
              <td><b>${esc(u.name)}</b> ${roleTag(u.role)} ${u.banned ? `<span class="tag bad">diblokir</span>` : ""}
                <br><small>${esc(u.email)}</small>${u.role === "creator" ? `<span class="m-hide"><br><small>${limitText(u)}</small></span>` : ""}</td>
              <td data-label="Aktivitas"><small>${u.events_owned} acara dibuat · ${u.events_joined} diikuti · ${u.photos} foto</small></td>
              <td class="m-hide" data-label="Login terakhir"><small>${esc(fmtDate(u.last_sign_in_at) || "-")}</small></td>
              <td class="actions">${u.user_id === me.id ? `<small>Kamu</small>` :
                `<button class="btn small ghost icon-btn" data-user="${u.user_id}" aria-label="Aksi untuk ${esc(u.name)}">⋯</button>`}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>`);
    table.querySelectorAll("[data-user]").forEach((b) => (b.onclick = () => {
      const u = rows.find((x) => x.user_id === b.dataset.user);
      roleMenu(u.name, u, [{
        label: u.banned ? "Pulihkan akun" : "Blokir akun…", danger: !u.banned,
        run: async () => {
          if (!u.banned && !(await confirmDialog({
            title: `Blokir ${u.name}?`,
            text: "Akun tidak bisa masuk acara, memotret, atau melihat album di seluruh aplikasi.",
            ok: "Blokir", danger: true,
          }))) return;
          try { await rpc("admin_ban", { p_user: u.user_id, p_banned: !u.banned }); load(); }
          catch (e) { toast(friendly(e)); }
        },
      }]);
    }));
    results.replaceChildren(table, pagerEl(Number(rows[0].total_count), st.offset, (o) => { st.offset = o; load(); }));
  }
  const refresh = () => { loadPending(); load(); };

  view.querySelector(".filter-slot").append(chips(
    [["all", "Semua"], ["superadmin", "Superadmin"], ["creator", "Pembuat acara"], ["none", "Tanpa peran"], ["banned", "Diblokir"]],
    st.filter, (v) => { st.filter = v; st.offset = 0; load(); }, "Saring pengguna"));
  let timer;
  view.querySelector('input[type="search"]').oninput = (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { st.q = e.target.value.trim(); st.offset = 0; load(); }, 300);
  };
  const form = view.querySelector("form");
  foldOnPhone(form);
  const syncLimit = () => { form.querySelector(".limit-field").hidden = form.elements.role.value !== "creator"; };
  form.elements.role.onchange = syncLimit;
  syncLimit();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = form.elements;
    const raw = f.limit.value.trim();
    const limit = f.role.value === "creator" && raw !== "" ? Number(raw) : undefined;
    if (await setRole(f.email.value.trim(), f.role.value, limit)) { f.email.value = ""; f.limit.value = ""; }
  };
  refresh();
}

// Dialog atur batas acara satu pembuat acara. Resolve true jika tersimpan.
function limitDialog(r) {
  return new Promise((resolve) => {
    let saved = false;
    const { box, close } = modal(`
      <form class="dialog">
        <h3>Batas acara</h3>
        <p>${esc(r.email)}</p>
        <label>Maks. acara yang boleh dibuat
          <input name="limit" type="number" min="0" max="10000" placeholder="Tanpa batas" value="${r.event_limit ?? ""}" autofocus /></label>
        <label>Acara yang sudah dibuat
          <input name="used" type="number" min="0" value="${r.events_created ?? 0}" /></label>
        <p class="hint">Kosongkan batas untuk tanpa batas. Hitungan tidak berkurang saat acara dihapus; ubah angkanya (misalnya ke 0) untuk memberi jatah baru.</p>
        <div class="dialog-actions">
          <button type="button" class="btn ghost" data-act="no">Batal</button>
          <button class="btn primary">Simpan</button>
        </div>
      </form>`, { onClose: () => resolve(saved) });
    const f = box.querySelector("form");
    box.querySelector('[data-act="no"]').onclick = close;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const limit = f.elements.limit.value.trim();
      const used = f.elements.used.value.trim();
      try {
        await rpc("admin_set_event_limit", {
          p_email: r.email,
          p_limit: limit === "" ? null : Number(limit),
          p_used: used === "" ? null : Number(used),
        });
        toast("Batas acara tersimpan.");
        saved = true;
        close();
      } catch (err) { toast(friendly(err)); }
    };
  });
}

// Dialog kuota storage satu pembuat acara (MB). Resolve true jika tersimpan.
function storageDialog(r) {
  return new Promise((resolve) => {
    let saved = false;
    const { box, close } = modal(`
      <form class="dialog">
        <h3>Kuota storage</h3>
        <p>${esc(r.email)}${r.storage_bytes !== undefined ? ` · terpakai ${fmtBytes(r.storage_bytes)}` : ""}</p>
        <label>Maks. storage semua acaranya (MB)
          <input name="mb" type="number" min="1" max="10000000" placeholder="Tanpa batas" value="${r.storage_limit_mb ?? ""}" autofocus /></label>
        <p class="hint">Kosongkan untuk tanpa batas. Saat kuota penuh, ia tidak bisa membuat acara baru; acara yang sedang berjalan tetap bisa dipakai memotret. 1024 MB = 1 GB.</p>
        <div class="dialog-actions">
          <button type="button" class="btn ghost" data-act="no">Batal</button>
          <button class="btn primary">Simpan</button>
        </div>
      </form>`, { onClose: () => resolve(saved) });
    const f = box.querySelector("form");
    box.querySelector('[data-act="no"]').onclick = close;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = f.elements.mb.value.trim();
      try {
        await rpc("admin_set_storage_limit", { p_email: r.email, p_mb: v === "" ? null : Number(v) });
        toast("Kuota storage tersimpan.");
        saved = true;
        close();
      } catch (err) { toast(friendly(err)); }
    };
  });
}

// ---------- Pengaturan global ----------
async function pengaturan(body) {
  const s = await rpc("get_settings");
  const shots = shotOptions(s), shotReady = Boolean(s.shot_options); // kolomnya ada setelah v2.sql terbaru dijalankan
  s.shot_options = shots;
  const view = el(`
    <form class="card settings">
      <h3>Pengaturan global</h3>
      <p class="hint">Berlaku untuk semua acara. Resolusi dan mirror bisa ditimpa per acara dari Panel acara.</p>

      <fieldset><legend>Batas</legend>
        <label>Maks. potretan per peserta (batas untuk pembuat acara)
          <input type="number" name="max_shots_limit" min="1" max="500" value="${s.max_shots_limit}" /></label>
        <label>Maks. peserta per acara
          <input type="number" name="max_members_limit" min="1" max="5000" value="${s.max_members_limit}" /></label>
      </fieldset>

      <fieldset class="shot-set" ${shotReady ? "" : "disabled"}><legend>Potretan per peserta</legend>
        ${shotReady ? "" : `<p class="hint bad">Belum bisa diubah: jalankan supabase/v2.sql terbaru dulu.</p>`}
        <label>Pilihan cepat
          <input name="shot_presets" inputmode="numeric" autocomplete="off" aria-describedby="shot-err shot-hint" value="${shots.presets.join(", ")}" /></label>
        <p class="hint bad" id="shot-err" role="alert" hidden></p>
        <p class="hint" id="shot-hint">Pisahkan dengan koma, paling banyak 8 angka. Tampil di buat acara, upgrade, dan halaman harga. Angka di atas batas maksimal tidak ditampilkan.</p>
        <div class="shot-classic"><span class="shot-lbl" id="shot-cl">Label “klasik” untuk</span>
          <div class="chips" role="radiogroup" aria-labelledby="shot-cl"></div></div>
        <div class="shot-grid" role="group" aria-label="Terisi otomatis saat membuat acara">
          <span class="shot-lbl">Terisi otomatis saat membuat acara</span>
          ${SHOT_TYPES.map(([id, n]) => `<label>${n}<input type="number" name="shot_${id}" min="1" max="500" required value="${shots.types[id]}" /></label>`).join("")}
          <label>Lainnya<input type="number" name="shot_default" min="1" max="500" required value="${shots.default}" /></label>
        </div>
        <p class="hint">Pembuat acara tetap bisa menggantinya. Angka awal menentukan harga pertama yang mereka lihat. Acara yang sudah dibuat tidak berubah.</p>
      </fieldset>

      <fieldset><legend>Batas bawaan pembuat acara baru</legend>
        <label>Maks. acara yang boleh dibuat
          <input type="number" name="creator_event_limit" min="0" max="10000" placeholder="Tanpa batas" value="${s.creator_event_limit ?? ""}" /></label>
        <label>Kuota storage (MB)
          <input type="number" name="creator_storage_mb" min="1" max="10000000" placeholder="Tanpa batas" value="${s.creator_storage_mb ?? ""}" /></label>
        <p class="hint">Diberikan saat seseorang dijadikan pembuat acara. Batas orang yang sudah punya peran tidak berubah; atur satu per satu di Pengguna & peran.</p>
      </fieldset>

      <fieldset><legend>Foto</legend>
        <label>Resolusi foto (sisi terpanjang)
          <select name="photo_max_side">${RESOLUTIONS.map((r) => `<option value="${r}" ${r === s.photo_max_side ? "selected" : ""}>${r} px${resNote(r)}</option>`).join("")}</select></label>
        <p class="hint">Resolusi sebenarnya dibatasi kamera dan browser HP. Safari iPhone biasanya memberi 1920–4032 px. Semakin tinggi, semakin cepat storage penuh.</p>
        <label>Kualitas JPEG: <b class="qv">${s.jpeg_quality}</b>
          <input type="range" name="jpeg_quality" min="60" max="95" step="1" value="${s.jpeg_quality}" /></label>
        <label>Efek film bawaan acara baru
          <select name="default_film">${Object.entries(FILMS).map(([id, f]) => `<option value="${id}" ${id === s.default_film ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select></label>
      </fieldset>

      <fieldset><legend>Penyimpanan foto</legend>
        <label>Lokasi foto baru
          <select name="storage_backend">
            <option value="supabase" ${s.storage_backend !== "r2" ? "selected" : ""}>Supabase Storage</option>
            <option value="r2" ${s.storage_backend === "r2" ? "selected" : ""}>Cloudflare R2</option>
          </select></label>
        <div class="date-row quota-row">
          <label data-quota="supabase">Kuota Supabase (MB) <span class="tag ok quota-active">dipakai foto baru</span>
            <input type="number" name="storage_quota_mb" min="100" max="1000000" value="${s.storage_quota_mb}" /></label>
          <label data-quota="r2">Kuota R2 (MB) <span class="tag ok quota-active">dipakai foto baru</span>
            <input type="number" name="r2_quota_mb" min="100" max="10000000" value="${s.r2_quota_mb ?? 10240}" /></label>
        </div>
        <p class="hint">Dipakai meter storage dan perkiraan sisa foto di Ringkasan. Supabase gratis 1024 MB (Pro 102400 MB); R2 gratis 10240 MB (10 GB), lebih dari itu dibayar per GB.</p>
        <p class="hint r2-status">Memeriksa Worker R2…</p>
        <div class="row tight wrap">
          <button type="button" class="btn small" data-act="migrate" disabled>Pindahkan foto lama ke R2</button>
        </div>
        <p class="hint migrate-progress" hidden></p>
      </fieldset>

      <fieldset><legend>Notifikasi album</legend>
        <label>Kunci publik VAPID
          <input name="vapid_public_key" maxlength="200" placeholder="Kosong = notifikasi mati" value="${esc(s.vapid_public_key || "")}" autocomplete="off" spellcheck="false" /></label>
        <p class="hint">Dari <code>npx web-push generate-vapid-keys</code>. Kunci privat disimpan di Secrets Edge Function <code>notify-album</code>, bukan di sini.</p>
      </fieldset>

      <fieldset><legend>Notifikasi email</legend>
        <label class="check"><input type="checkbox" name="email_enabled" ${s.email_enabled ? "checked" : ""}/> Kirim notifikasi email</label>
        <label>Batas email per hari
          <input type="number" name="email_daily_cap" min="0" max="10000" value="${s.email_daily_cap ?? 90}" /></label>
        <p class="hint">Kabar penting (pembayaran, foto disembunyikan otomatis, kapasitas ditutup) dikirim langsung. Kabar lain digabung jadi ringkasan per jam atau harian. Bila batas ini tercapai, ringkasan ditunda ke hari berikutnya; email langsung tetap terkirim. Resend gratis 100 email/hari. Pemasangan: README bagian 6.</p>
      </fieldset>

      <fieldset><legend>Kamera</legend>
        <label class="check"><input type="checkbox" name="flash_enabled" ${s.flash_enabled ? "checked" : ""}/> Tampilkan tombol flash</label>
        <label class="check"><input type="checkbox" name="mirror_preview" ${s.mirror_preview ? "checked" : ""}/> Cerminkan jendela bidik kamera depan (seperti cermin)</label>
        <label class="check"><input type="checkbox" name="mirror_photo" ${s.mirror_photo ? "checked" : ""}/> Cerminkan hasil foto kamera depan</label>
        <p class="hint">Hasil foto biasanya tidak dicerminkan, supaya tulisan di foto terbaca normal.</p>
      </fieldset>

      <p class="hint">Terakhir diubah ${esc(fmtDate(s.updated_at))}</p>
      <div class="row">
        <button class="btn primary">Simpan pengaturan</button>
        <button type="button" class="btn ghost" data-act="defaults">Kembalikan ke bawaan</button>
      </div>
    </form>`);
  body.replaceChildren(view);
  const f = view.elements;
  view.querySelectorAll(":scope > fieldset").forEach((s) => foldOnPhone(s));
  f.jpeg_quality.oninput = () => { view.querySelector(".qv").textContent = f.jpeg_quality.value; };
  // Pilihan cepat potretan: angka yang diketik langsung menjadi pilihan label klasik
  let classic = shots.classic;
  const shotErr = view.querySelector("#shot-err"), clBox = view.querySelector(".shot-classic .chips");
  const drawClassic = () => {
    const list = parsePresets(f.shot_presets.value);
    shotErr.hidden = Boolean(list); shotErr.textContent = list ? "" : "Isi 1 sampai 8 angka antara 1 dan 500, misalnya 12, 24, 36.";
    f.shot_presets.toggleAttribute("aria-invalid", !list);
    if (!list) return;
    if (!list.includes(classic)) classic = null;
    clBox.innerHTML = [...list, null].map((v) => `<button type="button" class="chip" role="radio" data-classic="${v ?? ""}" aria-checked="${v === classic}" aria-pressed="${v === classic}">${v ?? "Tanpa label"}</button>`).join("");
  };
  drawClassic();
  f.shot_presets.addEventListener("input", drawClassic);
  clBox.onclick = (e) => {
    const b = e.target.closest("[data-classic]"); if (!b) return;
    classic = b.dataset.classic ? Number(b.dataset.classic) : null;
    drawClassic(); clBox.querySelector('[aria-checked="true"]').focus();
  };
  const optNum = (v) => (v.trim() === "" ? null : Number(v));
  const read = () => ({
    max_shots_limit: Number(f.max_shots_limit.value),
    max_members_limit: Number(f.max_members_limit.value),
    shot_options: { presets: parsePresets(f.shot_presets.value), classic, default: Number(f.shot_default.value), types: Object.fromEntries(SHOT_TYPES.map(([id]) => [id, Number(f[`shot_${id}`].value)])) },
    storage_quota_mb: Number(f.storage_quota_mb.value),
    r2_quota_mb: Number(f.r2_quota_mb.value),
    creator_event_limit: optNum(f.creator_event_limit.value),
    creator_storage_mb: optNum(f.creator_storage_mb.value),
    photo_max_side: Number(f.photo_max_side.value),
    jpeg_quality: Number(f.jpeg_quality.value),
    default_film: f.default_film.value,
    flash_enabled: f.flash_enabled.checked,
    mirror_preview: f.mirror_preview.checked,
    mirror_photo: f.mirror_photo.checked,
    storage_backend: f.storage_backend.value,
    vapid_public_key: f.vapid_public_key.value.trim() || null,
    email_enabled: f.email_enabled.checked,
    email_daily_cap: Number(f.email_daily_cap.value),
  });
  // Tandai kuota yang dipakai foto baru, ikut pilihan lokasi
  const syncQuota = () => view.querySelectorAll("[data-quota]").forEach((l) => l.classList.toggle("active", l.dataset.quota === f.storage_backend.value));
  f.storage_backend.addEventListener("change", syncQuota);
  syncQuota();
  // R2: status Worker dan pemindahan foto lama
  const statusEl = view.querySelector(".r2-status");
  const migrateBtn = view.querySelector('[data-act="migrate"]');
  let r2ok = false;
  r2Health().then((h) => {
    r2ok = Boolean(h.ok);
    statusEl.innerHTML = h.ok
      ? `<span class="tag ok">Worker R2 siap</span> Foto lama tetap terbaca dan disalin ke R2 saat dibuka; tombol di bawah memindahkan semuanya sekaligus.`
      : `<span class="tag bad">Worker R2 belum siap</span> ${h.r2 === false ? "Bucket R2 belum terpasang di Worker. " : ""}${h.service === false || h.sign === false || h.supabase === false ? "Rahasia Worker belum lengkap (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY, SIGN_SECRET). " : ""}Lihat README bagian R2.`;
    migrateBtn.disabled = !h.ok;
    if (!h.ok) [...f.storage_backend.options].find((o) => o.value === "r2").disabled = s.storage_backend !== "r2";
  });
  migrateBtn.onclick = async () => {
    const prog = view.querySelector(".migrate-progress");
    migrateBtn.disabled = true; prog.hidden = false;
    let total = 0;
    try {
      for (;;) {
        const r = await migrateToR2(20);
        total += r.moved;
        prog.textContent = `Dipindahkan ${total} file, sisa ${r.remaining}…`;
        if (!r.remaining || !r.moved) break;
      }
      prog.textContent = `Selesai: ${total} file dipindahkan ke R2.`;
    } catch (e) { prog.textContent = `Berhenti: ${friendly(e)}. Ketuk lagi untuk melanjutkan.`; }
    migrateBtn.disabled = false;
  };
  // Isi formulir dengan nilai bawaan (belum disimpan sampai tombol Simpan)
  view.querySelector('[data-act="defaults"]').onclick = () => {
    for (const [k, v] of Object.entries(SETTING_DEFAULTS)) {
      const input = f[k];
      if (input.type === "checkbox") input.checked = v; else input.value = v ?? "";
    }
    f.jpeg_quality.oninput();
    f.shot_presets.value = SHOT_DEFAULTS.presets.join(", "); classic = SHOT_DEFAULTS.classic; drawClassic();
    f.shot_default.value = SHOT_DEFAULTS.default;
    for (const [id] of SHOT_TYPES) f[`shot_${id}`].value = SHOT_DEFAULTS.types[id];
    syncQuota();
    toast("Nilai bawaan diisi. Periksa lalu Simpan.");
  };
  view.onsubmit = async (e) => {
    e.preventDefault();
    const next = read();
    if (!next.shot_options.presets) { const d = view.querySelector(".shot-set"); d.classList.add("open"); f.shot_presets.focus(); return; }
    const same = (a, b) => (b && typeof b === "object" ? JSON.stringify(a) === JSON.stringify(b) : a === b);
    const changed = Object.keys(next).filter((k) => !same(s[k] ?? null, next[k]));
    if (!changed.length) { toast("Tidak ada perubahan."); return; }
    if (next.storage_backend === "r2" && s.storage_backend !== "r2" && !r2ok) { toast("Worker R2 belum siap. Lengkapi pemasangan dulu (README bagian R2)."); return; }
    if (!(await changesDialog(changed.map((k) => [SETTING_LABELS[k] || k, settingText(k, s[k]), settingText(k, next[k])])))) return;
    try {
      await rpc("admin_set_settings", { p_patch: Object.fromEntries(changed.map((k) => [k, next[k]])) });
      Object.assign(s, next);
      setStorageBackend(s.storage_backend);
      setVapidKey(s.vapid_public_key);
      toast("Pengaturan tersimpan.");
    } catch (err) { toast(friendly(err)); }
  };
}

// Nilai bawaan di supabase/v2.sql (app_settings)
const SETTING_DEFAULTS = {
  max_shots_limit: 100, max_members_limit: 300, storage_quota_mb: 1024, r2_quota_mb: 10240,
  creator_event_limit: null, creator_storage_mb: null,
  photo_max_side: 2560, jpeg_quality: 88, default_film: "senja",
  flash_enabled: true, mirror_preview: true, mirror_photo: false,
  storage_backend: "supabase", vapid_public_key: null,
  email_enabled: false, email_daily_cap: 90,
};
const SETTING_LABELS = {
  max_shots_limit: "Maks. potretan per peserta", max_members_limit: "Maks. peserta per acara",
  storage_quota_mb: "Kuota Supabase (MB)", r2_quota_mb: "Kuota R2 (MB)", creator_event_limit: "Batas acara pembuat baru",
  creator_storage_mb: "Kuota storage pembuat baru (MB)", photo_max_side: "Resolusi foto",
  jpeg_quality: "Kualitas JPEG", default_film: "Efek film bawaan", flash_enabled: "Tombol flash",
  mirror_preview: "Cermin jendela bidik", mirror_photo: "Cermin hasil foto",
  storage_backend: "Lokasi foto baru", vapid_public_key: "Kunci VAPID",
  email_enabled: "Notifikasi email", email_daily_cap: "Batas email per hari", shot_options: "Potretan per peserta",
};
const shotText = (o) => `${o.presets.map((v) => (v === o.classic ? `${v} klasik` : v)).join(", ")}; awal ${[...SHOT_TYPES.map(([id, n]) => `${n} ${o.types[id]}`), `Lainnya ${o.default}`].join(", ")}`;
function settingText(k, v) {
  if (k === "shot_options") return shotText(v);
  if (k === "storage_backend") return v === "r2" ? "Cloudflare R2" : "Supabase Storage";
  if (k === "vapid_public_key") return v ? `${String(v).slice(0, 10)}…` : "kosong (notifikasi mati)";
  if (v === null || v === undefined || v === "") return "tanpa batas";
  if (typeof v === "boolean") return v ? "nyala" : "mati";
  if (k === "default_film") return filmName(v);
  if (k === "photo_max_side") return `${v} px`;
  return String(v);
}
// Ringkasan perubahan sebelum disimpan. rows: [label, lama, baru]
function changesDialog(rows) {
  return new Promise((resolve) => {
    let ok = false;
    const { box, close } = modal(`
      <div class="dialog">
        <h3>Simpan ${rows.length} perubahan?</h3>
        <p>Berlaku untuk semua acara yang tidak punya pengaturan sendiri.</p>
        <ul class="changes">${rows.map(([l, a, b]) => `<li><span>${esc(l)}</span><span><s>${esc(a)}</s> → <b>${esc(b)}</b></span></li>`).join("")}</ul>
        <div class="dialog-actions">
          <button class="btn ghost" data-act="no">Batal</button>
          <button class="btn primary" data-act="yes" autofocus>Simpan</button>
        </div>
      </div>`, { onClose: () => resolve(ok) });
    box.querySelector('[data-act="no"]').onclick = close;
    box.querySelector('[data-act="yes"]').onclick = () => { ok = true; close(); };
  });
}
// Perkiraan kasar ukuran per foto (3 ukuran, kualitas ~88)
const resNote = (r) => ({ 1280: " · ±0,4 MB/foto", 1600: " · ±0,6 MB/foto", 2048: " · ±1 MB/foto",
  2560: " · ±1,5 MB/foto", 3264: " · ±2,4 MB/foto", 4096: " · ±3,5 MB/foto" })[r] || "";

// ---------- Log: kalimat yang terbaca, bisa disaring ----------
const ACTIONS = {
  buat_acara: "Membuat acara", ubah_acara: "Mengubah acara", hapus_acara: "Menghapus acara",
  ubah_sampul: "Mengubah sampul", ganti_kode: "Mengganti kode undangan", blokir_peserta: "Memblokir peserta", pulihkan_peserta: "Memulihkan peserta",
  ubah_peran: "Mengubah peran", ubah_batas_acara: "Mengubah batas acara",
  ubah_pengaturan: "Mengubah pengaturan global", blokir_akun: "Memblokir akun", pulihkan_akun: "Memulihkan akun",
  ubah_batas_storage: "Mengubah kuota storage", moderasi: "Menindak laporan foto",
  permintaan_data: "Memproses permintaan data", pesanan_selesai: "Menandai pesanan selesai", mode_pesanan: "Mengubah mode pesanan",
};
const MODERATION = { hide: "menyembunyikan foto yang dilaporkan", block: "menyembunyikan foto dan memblokir pemotret", dismiss: "mengabaikan laporan foto" };
const FIELDS = {
  name: "nama", creator_email: "pembuat acara", max_shots: "jatah", max_members: "batas peserta",
  max_shots_limit: "batas potretan", max_members_limit: "batas peserta", storage_quota_mb: "kuota Supabase (MB)", r2_quota_mb: "kuota R2 (MB)",
  jpeg_quality: "kualitas JPEG", creator_event_limit: "batas acara bawaan", creator_storage_mb: "kuota storage bawaan (MB)",
};
function describeChange(k, v) {
  const onOff = (on, off) => (v ? on : off);
  switch (k) {
    case "is_open": return onOff("membuka acara", "menutup acara");
    case "hide_names": return onOff("menyembunyikan nama pengunggah", "menampilkan nama pengunggah");
    case "allow_film_choice": return onOff("mengizinkan tamu memilih film", "melarang tamu memilih film");
    case "invite_only": return onOff("hanya untuk undangan", "terbuka untuk semua yang punya kode");
    case "flash_enabled": return onOff("menampilkan tombol flash", "menyembunyikan tombol flash");
    case "mirror_preview": return v === null ? "cermin jendela bidik ikut global" : onOff("mencerminkan jendela bidik", "tidak mencerminkan jendela bidik");
    case "mirror_photo": return v === null ? "cermin foto ikut global" : onOff("mencerminkan hasil foto", "tidak mencerminkan hasil foto");
    case "film": case "default_film": return `film ${filmName(v)}`;
    case "reveal_at": return v ? `cuci film ${fmtDate(v)}` : "tanpa cuci film";
    case "purge_at": return v ? `rencana hapus ${fmtDate(v)}` : "tanpa rencana hapus";
    case "photo_max_side": return v ? `resolusi ${v} px` : "resolusi ikut global";
    case "shot_options": return `pilihan potretan ${shotText(shotOptions({ shot_options: v }))}`;
    case "welcome_text": return "mengubah kalimat sambutan";
    case "starts_at": return v ? `mulai ${fmtDate(v)}` : "tanpa waktu mulai";
    case "ends_at": return v ? `selesai ${fmtDate(v)}` : "tanpa waktu selesai";
    default: return `${FIELDS[k] || k} ${v ?? "-"}`;
  }
}
function describe(r) {
  const d = r.detail || {};
  const t = r.target_label || r.target || "";
  const patch = () => Object.entries(d).map(([k, v]) => describeChange(k, v)).join(", ");
  switch (r.action) {
    case "buat_acara": return `membuat acara “${d.name || t}”`;
    case "ubah_pembuatan_acara": {
      const m = { open: "Buka", limited: "Hanya acara kecil", closed: "Tutup" }[r.target] || r.target;
      return `${d.auto ? "pengaman otomatis " : ""}mengubah status pembuatan acara menjadi ${m}${d.auto === "jadwal" ? " (jadwal buka lagi)" : d.peak ? ` (perkiraan ${Math.round(d.peak)}%)` : ""}`;
    }
    case "tinjau_acara": return `menandai acara “${t}” sudah ditinjau`;
    case "bayar_acara": return `membayar ${rp(d.amount)} untuk acara “${d.name || t}” (${d.kind === "upgrade" ? "upgrade" : "baru"} ${d.unlimited ? "Unlimited" : `${d.guests} tamu × ${d.shots}`}${d.keep_days ? `, simpan ${d.keep_days} hari` : ""}, ${d.order})`;
    case "refund_acara": return `pengembalian dana ${rp(d.amount)} untuk acara “${d.name || t}” (${d.order})`;
    case "kode_promo": return `menyimpan kode promo ${r.target}`;
    case "ubah_status_bayar": return `mengubah status bayar acara “${t}” menjadi ${({ free: "gratis", draft: "draf", paid: "lunas" })[d.status] || d.status}`;
    case "hapus_acara": return `menghapus acara “${d.name || t}”${d.files !== undefined ? ` (${d.files} file)` : ""}`;
    case "ganti_kode": return `mengganti kode undangan acara “${t}”`;
    case "ubah_sampul": return `${d.path ? "mengganti" : "menghapus"} sampul acara “${t}”`;
    case "ubah_acara": return `mengubah acara “${t}”: ${patch()}`;
    case "blokir_peserta": return `memblokir ${r.user_label || "peserta"} di acara “${t}”`;
    case "pulihkan_peserta": return `memulihkan ${r.user_label || "peserta"} di acara “${t}”`;
    case "ubah_peran": return d.role ? `menjadikan ${r.target} ${roleName(d.role).toLowerCase()}${d.via === "pembayaran" ? ` (otomatis setelah pembayaran ${d.order})` : d.via === "acara" ? " (ditunjuk sebagai pembuat acara)" : ""}` : `mencabut peran ${r.target}`;
    case "ubah_batas_acara": return `mengatur batas acara ${r.target}: ${d.limit === null || d.limit === undefined ? "tanpa batas" : `${d.limit} acara`}${d.used !== null && d.used !== undefined ? `, hitungan ${d.used}` : ""}`;
    case "ubah_pengaturan": return `mengubah pengaturan global: ${patch()}`;
    case "blokir_akun": return `memblokir akun ${t}`;
    case "pulihkan_akun": return `memulihkan akun ${t}`;
    case "permintaan_data": return `${d.action === "reject" ? "menolak" : "memproses"} permintaan ${d.kind === "account" ? "hapus akun" : "hapus foto"} ${d.email || ""}`;
    case "ubah_batas_storage": return `mengatur kuota storage ${r.target}: ${d.mb ? `${d.mb} MB` : "tanpa batas"}`;
    case "moderasi": return `${MODERATION[d.action] || "menindak laporan foto"} di acara “${t}”${r.user_label && d.action === "block" ? ` (${r.user_label})` : ""}`;
    default: return `${r.action} ${t}`;
  }
}

async function log(body) {
  const st = { action: "", actor: "", since: "7", offset: 0 };
  const view = el(`
    <div>
      <div class="toolbar">
        <select aria-label="Jenis aktivitas" data-action>
          <option value="">Semua aktivitas</option>
          ${Object.entries(ACTIONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}
        </select>
        <select aria-label="Rentang waktu" data-since>
          <option value="1">24 jam terakhir</option>
          <option value="7" selected>7 hari terakhir</option>
          <option value="30">30 hari terakhir</option>
          <option value="">Semua waktu</option>
        </select>
        <input type="search" placeholder="Cari email pelaku" aria-label="Cari email pelaku" />
        <button class="btn small" data-act="csv">${ICON.download} CSV</button>
      </div>
      <div class="card">
        <ul class="audit"></ul>
        <p class="hint empty-log" hidden>Tidak ada aktivitas yang cocok.</p>
        <button class="btn small" data-act="more" hidden>Muat lebih banyak</button>
      </div>
    </div>`);
  body.replaceChildren(view);
  const list = view.querySelector(".audit");
  const more = view.querySelector('[data-act="more"]');

  async function load(append = false) {
    if (!append) st.offset = 0;
    const since = st.since ? new Date(Date.now() - Number(st.since) * 86400000).toISOString() : null;
    let rows;
    try {
      rows = await rpc("admin_audit", { p_limit: 50, p_offset: st.offset, p_action: st.action || null, p_actor: st.actor || null, p_since: since });
    } catch (e) { toast(friendly(e)); return; }
    const html = rows.map((r) => `
      <li>
        <small>${esc(fmtDate(r.at))}</small>
        <div><b>${esc(r.actor_email || "sistem")}</b> ${esc(describe(r))}</div>
      </li>`).join("");
    if (append) list.insertAdjacentHTML("beforeend", html); else list.innerHTML = html;
    st.offset += rows.length;
    const total = Number(rows[0]?.total_count ?? st.offset);
    view.querySelector(".empty-log").hidden = list.children.length > 0;
    more.hidden = st.offset >= total;
  }
  view.querySelector("[data-action]").onchange = (e) => { st.action = e.target.value; load(); };
  view.querySelector("[data-since]").onchange = (e) => { st.since = e.target.value; load(); };
  let timer;
  view.querySelector('input[type="search"]').oninput = (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { st.actor = e.target.value.trim(); load(); }, 300);
  };
  more.onclick = () => load(true);
  // Ekspor log sesuai saringan (maks. 5.000 baris)
  view.querySelector('[data-act="csv"]').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    try {
      const since = st.since ? new Date(Date.now() - Number(st.since) * 86400000).toISOString() : null;
      const all = [];
      for (let off = 0; off < 5000; off += 200) {
        const part = await rpc("admin_audit", { p_limit: 200, p_offset: off, p_action: st.action || null, p_actor: st.actor || null, p_since: since });
        all.push(...part);
        if (part.length < 200) break;
      }
      downloadCsv(`log-${new Date().toISOString().slice(0, 10)}`, [
        [(r) => new Date(r.at).toISOString(), "Waktu (UTC)"], ["actor_email", "Pelaku"], [(r) => ACTIONS[r.action] || r.action, "Aktivitas"],
        [(r) => describe(r), "Keterangan"], ["target", "Target"], [(r) => JSON.stringify(r.detail || {}), "Detail"],
      ], all);
    } catch (e) { toast(friendly(e)); }
    finally { b.disabled = false; }
  };
  await load();
}
