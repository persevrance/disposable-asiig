// Perjalanan tamu: undangan, kode salah, kembali ke album, sesi login, dan izin kamera
export default async function ({ S, ok, phone, bodyText, launch }) {
  const hour = 3600;
  let pg = await phone(4);
  await pg.open(`?kode=${S.code}`);
  ok(/Setuju dan mulai memotret/.test(await bodyText(pg)) && /Pernikahan Sari/.test(await bodyText(pg)), "tautan undangan membuka persetujuan acara");
  await pg.click('[data-act="yes"]'); await pg.waitForTimeout(2500);
  ok(await pg.locator(".shutter").count() === 1, "setuju: langsung ke kamera");

  await pg.open("#/");
  await pg.fill("#join-code", "zzzzzz"); await pg.click(".home-join button.primary"); await pg.waitForTimeout(600);
  let tx = await bodyText(pg);
  ok(/Kode ZZZZZZ tidak ditemukan/.test(tx) && !/Setuju dan mulai/.test(tx), "kode salah: pesan di bawah isian, tanpa halaman undangan");
  await pg.open("?kode=ZZZZZZ");
  tx = await bodyText(pg);
  ok(/Kode ZZZZZZ tidak ditemukan/.test(tx) && !/Setuju dan mulai/.test(tx), "tautan dengan kode salah: sama");

  // HP lain, login kemarin: acara tetap terlihat dan album bisa dibuka
  pg = await phone(4, { loginAgo: 26 * hour });
  await pg.open("#/");
  ok(/Pernikahan Sari/.test(await bodyText(pg)), "tamu di HP lain, login 26 jam lalu: acaranya ada di beranda");
  pg = await phone(4, { loginAgo: 31 * 24 * hour });
  await pg.open("#/");
  ok(/Masuk/.test(await bodyText(pg)) && !/Pernikahan Sari/.test(await bodyText(pg)), "tamu login 31 hari lalu: diminta login ulang");
  pg = await phone(2, { loginAgo: 13 * hour });
  await pg.open("#/");
  ok(!/Pernikahan Sari/.test(await bodyText(pg)), "pembuat acara: tetap login ulang setelah 12 jam");

  // Album yang tidak dilihat tidak memakai server
  pg = await phone(4);
  await pg.clock.install();
  let n = 0;
  await pg.route("**/rpc/get_album", (r) => { n++; r.continue(); });
  await pg.goto("about:blank"); await pg.goto(`http://localhost:5199/#/e/${S.ev}/album`);
  await pg.clock.runFor(3000); await new Promise((r) => setTimeout(r, 1500));
  const hide = (h) => pg.evaluate((x) => { Object.defineProperty(document, "hidden", { value: x, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, h);
  await hide(true);
  const before = n;
  await pg.clock.runFor(10 * 60000);
  ok(n === before, "album di latar belakang 10 menit: tidak ada permintaan");
  await hide(false); await new Promise((r) => setTimeout(r, 1000));
  ok(n > before, "dibuka lagi: foto terbaru langsung dimuat");

  // Panduan izin kamera sesuai HP
  const b = await launch(["--deny-permission-prompts"]);
  for (const [name, ua, want] of [
    ["Android", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36", /ikon di kiri alamat situs/],
    ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1", /"aA"/]]) {
    pg = await phone(4, { b, camera: false, ua });
    await pg.open(`#/e/${S.ev}`, 2500);
    ok(want.test(await bodyText(pg)), `izin kamera ditolak di ${name}: panduannya sesuai`);
  }
  await b.close();
}
