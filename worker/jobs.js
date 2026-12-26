// Tugas terjadwal Worker (wrangler.jsonc "triggers", tiap 10 menit). Jadwalnya ikut terpasang
// setiap deploy, jadi tidak bisa hilang diam-diam. Tiap tugas berdiri sendiri: satu gagal tidak
// menghentikan yang lain, dan hasilnya dicatat lewat job_report (Dashboard -> Tugas otomatis).
//
// Batas paket gratis: 50 permintaan keluar per jalan, jadi tiap tugas mengerjakan sedikit lalu
// melanjutkan sisanya di jalan berikutnya.

import { reconcile } from "./pay.js";

const BUCKETS = ["photos", "covers", "voices"];
const EVENTS_PER_RUN = 2;
const FILES_PER_RUN = 300;

export async function runJobs(env, h) {
  const ctx = { env, h, service: (fn, args) => service(env, h, fn, args) };
  const out = {};
  for (const [name, job] of Object.entries(JOBS)) {
    let ok = true, detail;
    try { detail = await job(ctx); } catch (e) { ok = false; detail = { error: String(e?.message || e).slice(0, 300) }; }
    out[name] = { ok, ...detail };
    await ctx.service("job_report", { p_name: name, p_ok: ok, p_detail: detail || {} }).catch(() => {});
  }
  return out;
}

export async function service(env, h, fn, args = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { ...h.serviceHeaders(env), "Content-Type": "application/json" }, body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

const JOBS = {
  cek_pembayaran: ({ env, h }) => reconcile(env, h),
  notifikasi_album: notifyAlbums,
  hapus_acara: purgeEvents,
};

// ---------- notifikasi album terbuka ----------
// Pengirimnya Edge Function notify-album; dipanggil hanya bila ada yang perlu dikabari.
async function notifyAlbums({ env, h, service }) {
  const due = await service("push_due_count");
  if (!due) return { due: 0 };
  const res = await fetch(`${env.SUPABASE_URL}/functions/v1/notify-album`, {
    method: "POST", headers: { ...h.serviceHeaders(env), "Content-Type": "application/json" }, body: "{}",
  });
  if (!res.ok) throw new Error(`notify-album: ${res.status} ${(await res.text()).slice(0, 150)}`);
  return { due, ...(await res.json().catch(() => ({}))) };
}

// ---------- hapus acara yang lewat tanggal ----------
// Urutannya tetap: semua file dulu (R2, foto lama, sampul, suara), baru baris acara. purge_finish
// menolak selama masih ada file, jadi acara tidak pernah terhapus dengan foto yang tertinggal.
async function purgeEvents({ env, h, service }) {
  if (!env.PHOTOS) throw new Error("R2_BELUM_SIAP");
  const due = await service("purge_due", { p_limit: EVENTS_PER_RUN });
  const done = [];
  let waiting = 0;
  for (const ev of due || []) {
    const r2 = await clearR2(env, `${ev.event_id}/`);
    const rows = await service("purge_files", { p_event: ev.event_id, p_limit: FILES_PER_RUN });
    for (const bucket of BUCKETS) await removeStored(env, h, bucket, rows.filter((r) => r.bucket === bucket).map((r) => r.path));
    if (r2.left || !(await service("purge_finish", { p_event: ev.event_id, p_files: r2.deleted + rows.length }))) { waiting++; continue; }
    await clearR2(env, `${ev.event_id}/`); // unggahan yang sempat masuk di sela penghapusan
    done.push(ev.name);
  }
  return { deleted: done.length, waiting, events: done };
}

// Isi R2 dibaca langsung dari bucket, bukan dari catatan database yang bisa ketinggalan
async function clearR2(env, prefix) {
  let deleted = 0;
  for (let i = 0; i < 5; i++) {
    const page = await env.PHOTOS.list({ prefix, limit: 1000 });
    if (!page.objects.length) return { deleted, left: false };
    await env.PHOTOS.delete(page.objects.map((o) => o.key));
    deleted += page.objects.length;
    if (!page.truncated) return { deleted, left: false };
  }
  return { deleted, left: true };
}

export async function removeStored(env, h, bucket, paths) {
  if (!paths.length) return;
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${bucket}`, {
    method: "DELETE", headers: { ...h.serviceHeaders(env), "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }),
  });
  if (!res.ok) throw new Error(`Gagal menghapus file ${bucket}: ${res.status}`);
}

// ---------- file tanpa acara (tombol superadmin, /api/r2/orphans) ----------
export async function removeOrphans(env, h, jwt) {
  const rows = await h.rpc(env, jwt, "admin_orphans", { p_limit: 500 }); // menolak selain superadmin
  const of = (b) => rows.filter((r) => r.bucket === b).map((r) => r.path);
  for (const b of BUCKETS) await removeStored(env, h, b, of(b));
  const r2 = of("r2");
  if (r2.length) { await env.PHOTOS.delete(r2); await service(env, h, "r2_forget", { p_paths: r2 }); }
  return { deleted: rows.length };
}
