// Foto yang dipotret tanpa sinyal tidak boleh hilang atau tertukar akun
export default async function ({ S, ok, phone, bodyText, shots, offline, online }) {
  let pg = await phone(4);
  let st = await offline(pg);
  const cam = `#/e/${S.ev}`;
  const before = await shots(4);
  await pg.open(cam, 3000);
  for (let i = 0; i < 2; i++) { await pg.click(".shutter"); await pg.waitForTimeout(1800); }
  const box = await pg.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { t: r("#toast"), s: r(".shutter") }; });
  ok(box.t.bottom <= box.s.top, "pesan di kamera tidak menutupi tombol rana");
  await S.q(`update events set is_open = false where id = $1`, [S.ev]);
  await online(pg, st);
  ok((await shots(4)) === before + 2, "acara ditutup sebelum sinyal kembali: foto tetap masuk album");

  // Lewat masa tenggang: ditolak, tetapi tetap di HP dan tamu diberi tahu
  await S.q(`update events set is_open = true where id = $1`, [S.ev]);
  st.on = true;
  await pg.open(cam, 3000);
  await pg.click(".shutter"); await pg.waitForTimeout(1800);
  await S.q(`update events set is_open = false where id = $1`, [S.ev]);
  await S.q(`update events set closed_at = now() - interval '49 hours' where id = $1`, [S.ev]);
  await online(pg, st);
  ok(/1 foto belum terkirim/.test(await bodyText(pg)), "foto yang ditolak diberitahukan ke tamu");
  await pg.click(".unsent-bar"); await pg.waitForSelector(".unsent-row");
  const dl = pg.waitForEvent("download", { timeout: 5000 }).catch(() => null);
  await pg.evaluate(() => { navigator.canShare = undefined; });
  await pg.click('.unsent-row [data-act="save"]');
  ok(await dl, "foto yang ditolak bisa disimpan");
  await S.q(`update events set is_open = true where id = $1`, [S.ev]);
  await pg.click('.unsent-row [data-act="retry"]'); await pg.waitForTimeout(1500);
  ok((await shots(4)) === before + 3 && !(await pg.locator(".unsent-bar").count()), "coba lagi setelah acara dibuka: foto terkirim");
  ok(!pg.errors.length, `tanpa error JavaScript ${pg.errors}`);

  // HP dipakai bergantian: antrean Citra tidak terkirim sebagai Dewi
  st.on = true;
  await pg.open(cam, 3000);
  await pg.click(".shutter"); await pg.waitForTimeout(1800);
  const dewi = await shots(5);
  await pg.login(5); st.on = false;
  await pg.open("#/", 2500);
  ok((await shots(5)) === dewi && (await shots(4)) === before + 3, "antrean tidak terkirim atas nama akun lain");
  await pg.login(4);
  await pg.open("#/", 2500);
  ok((await shots(4)) === before + 4, "antrean terkirim saat pemiliknya login lagi");
}
