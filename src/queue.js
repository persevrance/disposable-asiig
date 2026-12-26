// Antrean potretan di IndexedDB: foto disimpan di HP dulu, baru dikirim.
// Tiap foto mencatat pemiliknya (userId): akun lain di HP yang sama tidak mengirim atau
// melihatnya. Foto yang ditolak server tidak dihapus, tetapi ditandai (failed = kode alasan)
// sampai pemotretnya menyimpan, mencoba lagi, atau membuangnya sendiri.
import { createStore, get, set, del, keys } from "idb-keyval";
import { supabase } from "./supabase.js";

const store = createStore("titippotret", "antrean");

export async function myId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id || null;
}

async function mine() {
  const me = await myId();
  if (!me) return [];
  const all = await Promise.all((await keys(store)).map((k) => get(k, store)));
  // Antrean dari versi lama belum mencatat pemilik: dianggap milik akun yang sedang login
  return all.filter((j) => j && (!j.userId || j.userId === me)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export const queue = {
  put: (job) => set(job.id, job, store),
  get: (id) => get(id, store),
  delete: (id) => del(id, store),
  mine,
  waiting: async () => (await mine()).filter((j) => !j.failed),
  failed: async () => (await mine()).filter((j) => j.failed),
  async forEvent(eventId) { return (await mine()).filter((j) => j.eventId === eventId && !j.failed); },
};
