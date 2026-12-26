// Bahasa Inggris: jalur penyelenggara (buat acara, bayar, Panel, Mode layar) tanpa sisa teks Indonesia
const ID = /\b(yang|dan|atau|untuk|dari|dengan|acara|tamu|foto|potretan|belum|sudah|tidak|bisa|akan|saat|setelah|sebelum|hari|jam|kode|unduh|simpan|hapus|ubah|bayar|semua|peserta|undangan|pengaturan|pilih|isi|mulai|selesai|biaya|sekarang|tambah|ganti|kirim|buat|lihat|cari|urut|tutup|kembali|lanjut|gratis|kamu|sampul|tautan|jadwal|metode|pesanan|memuat|menunggu|ringkasan)\b/i;
export default async function ({ S, ok, phone }) {
  const left = new Map();
  const scan = async (pg, where) => {
    await pg.waitForTimeout(500);
    const rows = await pg.evaluate(() => {
      const out = [], skip = ".status-name, .top-event, .cam-title h1, .gb-body, .gb-head b, .home-event b, .pay-event b, .rv [data-raw], .mc-main small, .mc-row .linklike, .roll-head, .cr-phone b, .slug-field, code, .code, .link, #toast, style, script";
      const vis = (e) => e.offsetParent !== null || e.tagName === "OPTION";
      const w = document.createTreeWalker(document.body, 4);
      while (w.nextNode()) { const e = w.currentNode.parentElement, s = w.currentNode.data.trim(); if (s && e.tagName !== "TEXTAREA" && vis(e) && !e.closest(skip)) out.push(s); }
      document.querySelectorAll("[placeholder], [aria-label]").forEach((e) => { if (vis(e) && !e.closest(skip)) out.push(e.placeholder || "", e.getAttribute("aria-label") || ""); });
      return out;
    });
    for (const s of rows) if (ID.test(s)) left.set(s, where);
  };
  const pg = await phone(2, { locale: "en-US" });
  await S.q(`update app_settings set payments_enabled = true`);
  const next = () => pg.click('[data-act="next"]');
  await pg.open("#/buat");
  ok(/What's the event, and when\?/.test(await pg.innerText("body")), "buat acara berbahasa Inggris");
  const unfold = async (where) => { await pg.evaluate(() => document.querySelectorAll("details[data-fold]").forEach((d) => (d.open = true))); await scan(pg, where); };
  await unfold("langkah 1"); await next(); await scan(pg, "langkah 1 kosong");
  await pg.click('[data-type="nikahan"]'); await pg.fill('[name="name"]', "Garden Wedding");
  await pg.fill('[name="starts"]', "2027-05-01T10:00"); await pg.fill('[name="ends"]', "2027-05-02T20:00"); await unfold("langkah 1 isi");
  await next(); await scan(pg, "langkah 2"); await pg.fill("#sz-shots", "20"); await pg.press("#sz-shots", "Tab"); await pg.fill("#sz-guests", "45"); await pg.press("#sz-guests", "Tab");
  await pg.click('[data-act="lines"]'); await scan(pg, "saran dan rincian"); await pg.click('[data-keep="custom"]'); await scan(pg, "simpan custom");
  await pg.click('[data-set="unlimited"][data-v="true"]'); await scan(pg, "unlimited"); await pg.click('[data-set="unlimited"][data-v="false"]');
  await next(); await unfold("langkah 3");
  for (const m of ["delay", "time", "after", "instant"]) { await pg.click(`[data-set="open"][data-v="${m}"]`); await scan(pg, `album ${m}`); }
  await next(); await pg.waitForSelector(".tb-num"); await unfold("periksa dan bayar");
  ok(/Payment method/.test(await pg.innerText("body")), "layar pembayaran berbahasa Inggris");
  await pg.click('[data-act="pay"]'); await pg.waitForTimeout(1500);   // tanpa Worker: acara tersimpan sebagai draf
  await pg.open("#/"); await scan(pg, "beranda draf");
  const draft = (await S.q(`select id from events where name = 'Garden Wedding'`))[0].id;
  await pg.open(`#/e/${draft}`); await scan(pg, "draf");
  await pg.click('[data-edit="2"]'); await scan(pg, "ubah draf");

  await pg.open(`#/e/${S.ev}/panel`);
  for (const t of ["undangan", "peserta", "pengaturan", "album"]) {
    await pg.click(`.subtabs [data-tab=${t}]`); await pg.waitForTimeout(400);
    await pg.evaluate(() => { document.querySelectorAll("details").forEach((d) => (d.open = true)); document.querySelectorAll(".m-fold").forEach((d) => d.openFold?.()); });
    await scan(pg, `panel ${t}`);
  }
  const dialog = async (open, where) => { await open(); await pg.waitForTimeout(500); await scan(pg, where); await pg.keyboard.press("Escape"); await pg.waitForTimeout(200); };
  await pg.click(".subtabs [data-tab=undangan]");
  await dialog(() => pg.click('[data-act="toggle-open"]'), "tutup acara");
  await dialog(() => pg.click('[data-act="rotate"]'), "ganti kode");
  await pg.click('[data-act="upgrade"]'); await pg.waitForSelector(".upgrade"); await unfold("upgrade"); await pg.click(".pay-x"); await pg.waitForTimeout(1200);
  await pg.click(".subtabs [data-tab=peserta]"); await pg.waitForSelector(".member-card");
  await dialog(() => pg.click(".member-card >> nth=1 >> .mc-menu"), "menu peserta");
  await dialog(() => pg.click('.member-card >> nth=1 >> [data-act="roll"]'), "gulungan");
  await pg.open(`#/e/${S.ev}/layar`); await scan(pg, "mode layar");
  ok(!left.size, `tidak ada sisa teks Indonesia (${left.size})`);
  for (const [s, w] of left) console.log(`       [${w}] ${s.slice(0, 220)}`);
  ok(!pg.errors.length, `tanpa error JavaScript ${pg.errors}`);
  // Isi pengguna tidak diterjemahkan
  await S.q(`update events set name = 'Wisuda' where id = $1`, [S.ev]);
  await pg.open(`#/e/${S.ev}/panel`);
  ok((await pg.innerText(".status-name")) === "Wisuda" && (await pg.inputValue('form.settings [name="name"]')) === "Wisuda", "nama acara tetap seperti yang ditulis");
}
