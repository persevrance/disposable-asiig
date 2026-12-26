// Alur potret: simpan di HP -> pesan jatah -> unggah -> konfirmasi
import { rpc, errorCode } from "./supabase.js";
import { uploadPhoto } from "./storage.js";
import { queue, myId } from "./queue.js";
import { pingAlbum } from "./realtime.js";

// Kode error yang berarti server menolak potretan ini. Fotonya tetap disimpan di HP dan
// ditandai gagal supaya tamu bisa menyimpannya ke galeri (src/unsent.js).
const FINAL = ["FILM_HABIS", "ACARA_TUTUP", "BUKAN_PESERTA", "AKUN_DIBLOKIR"];
export const UNSENT_EVENT = "titippotret:unsent"; // ada perubahan pada daftar foto yang gagal
const changed = () => window.dispatchEvent(new Event(UNSENT_EVENT));

// film: efek film yang dipakai (dicatat di server untuk penampil foto)
export async function shoot(eventId, { photo, medium, thumb }, film = null, eventName = "") {
  const id = crypto.randomUUID(); // client_shot_id
  await queue.put({ id, userId: await myId(), eventId, eventName, photo, medium, thumb, film, createdAt: Date.now() });
  navigator.storage?.persist?.().catch(() => {}); // minta browser tidak menghapus antrean saat memori penuh
  return send(id);
}

const inFlight = new Map(); // id -> Promise: satu foto tidak dikirim dua kali bersamaan
// Dipakai juga untuk kirim ulang. Mengembalikan seq jika berhasil.
export function send(id) {
  if (!inFlight.has(id)) inFlight.set(id, sendOnce(id).finally(() => inFlight.delete(id)));
  return inFlight.get(id);
}

async function sendOnce(id) {
  const job = await queue.get(id);
  if (!job) return null;
  const me = await myId();
  if (job.userId && job.userId !== me) return null; // milik akun lain di HP ini
  let r;
  try {
    const data = await reserve(job);
    r = data[0];
    if (!job.reserved || job.failed) await queue.put({ ...job, userId: me, reserved: true, failed: null }); // jatah sudah terpotong
  } catch (e) {
    const code = errorCode(e);
    if (FINAL.includes(code)) { await queue.put({ ...job, userId: me, failed: code }); changed(); }
    throw e;
  }
  await uploadPhoto(r.o_thumb_path, job.thumb);
  // Potretan yang diantre sebelum v2 belum punya versi sedang: pakai thumbnail
  if (r.o_medium_path) await uploadPhoto(r.o_medium_path, job.medium || job.thumb);
  await uploadPhoto(r.o_file_path, job.photo);
  await rpc("confirm_shot", { p_photo: r.o_photo_id });
  await queue.delete(id); // selesai, hapus dari HP
  if (job.failed) changed();
  pingAlbum(job.eventId); // album yang sedang terbuka memuat ulang
  return r.o_seq;
}

// Umur foto (detik) dikirim supaya potretan sebelum acara tutup tetap diterima walau tiba terlambat.
// Database yang belum diperbarui belum mengenal p_age / p_film: ulangi tanpa itu.
async function reserve(job) {
  const base = { p_event: job.eventId, p_client_shot: job.id };
  const film = { ...base, p_film: job.film || null };
  const age = Math.max(0, Math.round((Date.now() - (job.createdAt || Date.now())) / 1000));
  for (const args of [{ ...film, p_age: age }, film]) {
    try { return await rpc("reserve_shot", args); } catch (e) { if (e?.code !== "PGRST202") throw e; }
  }
  return rpc("reserve_shot", base);
}

let flushing = null;
// Kirim semua isi antrean (saat aplikasi dibuka dan saat koneksi kembali)
export function flushQueue() {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    for (const j of await queue.waiting()) {
      try { if (await send(j.id)) sent++; } catch { /* sinyal: dicoba lagi nanti; ditolak: sudah ditandai gagal */ }
    }
    return sent;
  })().finally(() => { flushing = null; });
  return flushing;
}
