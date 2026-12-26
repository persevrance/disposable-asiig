// Foto yang ditolak server (mis. masa tenggang acara lewat): selalu diberitahukan ke pemotretnya,
// dengan pilihan simpan ke galeri, coba kirim lagi, atau buang.
import { queue } from "./queue.js";
import { send, UNSENT_EVENT } from "./shoot.js";
import { friendly } from "./supabase.js";
import { el, esc, modal, toast, confirmDialog, download, safeName, fmtDate, ICON } from "./ui.js";
import { t } from "./i18n.js";

const REASON = {
  ACARA_TUTUP: "Acara sudah ditutup sebelum foto ini terkirim.",
  FILM_HABIS: "Jatah potretanmu di acara ini sudah habis.",
  BUKAN_PESERTA: "Akun ini bukan peserta aktif acara, atau acaranya sudah dihapus.",
  AKUN_DIBLOKIR: "Akunmu diblokir.",
};

async function saveToPhone(jobs) {
  const files = jobs.map((j) => new File([j.photo], `${safeName(j.eventName, "TitipPotret")}-${j.id.slice(0, 6)}.jpg`, { type: "image/jpeg" }));
  // iPhone/Android: lembar berbagi punya "Simpan gambar" (langsung ke galeri)
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return true; } catch (e) { if (e?.name === "AbortError") return false; }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    download(url, f.name);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return true;
}

export async function openUnsent() {
  const { box, close } = modal(`<div class="unsent"><h3>${t("Foto belum terkirim")}</h3>
    <p class="hint">${t("Foto ini masih aman di HP ini. Simpan ke galeri supaya tidak hilang.")}</p>
    <div class="unsent-list"></div>
    <div class="dialog-actions"><button type="button" class="btn" data-act="close">${t("Tutup")}</button><button type="button" class="btn primary" data-act="all">${t("Simpan semua ke galeri")}</button></div></div>`);
  const list = box.querySelector(".unsent-list");
  let urls = [];
  const free = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
  async function draw() {
    const jobs = await queue.failed();
    free();
    if (!jobs.length) { close(); return; }
    list.replaceChildren(...jobs.map((j) => {
      const url = URL.createObjectURL(j.thumb || j.photo);
      urls.push(url);
      const row = el(`<div class="unsent-row"><img src="${url}" alt="${t("Foto belum terkirim")}" />
        <div><b>${esc(j.eventName || t("Acara"))}</b><small>${esc(fmtDate(new Date(j.createdAt).toISOString()))}</small>
        <p>${esc(t(REASON[j.failed] || "Foto ditolak server."))}</p>
        <div class="row"><button type="button" class="btn small" data-act="save">${t("Simpan")}</button>
        <button type="button" class="btn small ghost" data-act="retry">${t("Coba lagi")}</button>
        <button type="button" class="btn small ghost danger" data-act="drop">${t("Buang")}</button></div></div></div>`);
      row.querySelector('[data-act="save"]').onclick = () => saveToPhone([j]);
      row.querySelector('[data-act="retry"]').onclick = async (e) => {
        e.currentTarget.disabled = true;
        try { await send(j.id); toast(t("Foto terkirim.")); } catch (err) { toast(friendly(err)); }
        draw();
      };
      row.querySelector('[data-act="drop"]').onclick = async () => {
        if (!(await confirmDialog({ title: t("Buang foto ini?"), text: t("Foto dihapus dari HP ini dan tidak bisa dikembalikan."), ok: t("Buang"), danger: true }))) return;
        await queue.delete(j.id);
        window.dispatchEvent(new Event(UNSENT_EVENT));
        draw();
      };
      return row;
    }));
  }
  box.querySelector('[data-act="close"]').onclick = close;
  box.querySelector('[data-act="all"]').onclick = async () => saveToPhone(await queue.failed());
  draw();
}

// Bilah pemberitahuan tetap di atas halaman mana pun selama masih ada foto yang gagal
let bar = null;
async function refresh() {
  let n = 0;
  try { n = (await queue.failed()).length; } catch { /* penyimpanan diblokir */ }
  if (!n) { bar?.remove(); bar = null; return; }
  if (!bar) {
    bar = el(`<button type="button" class="unsent-bar" role="status">${ICON.bell}<span></span><b>${t("Lihat")}</b></button>`);
    bar.onclick = openUnsent;
    document.body.prepend(bar);
  }
  bar.querySelector("span").textContent = t("{n} foto belum terkirim dan masih tersimpan di HP.", { n });
}
export function watchUnsent() {
  window.addEventListener(UNSENT_EVENT, refresh);
  refresh();
}
export const refreshUnsent = refresh;
