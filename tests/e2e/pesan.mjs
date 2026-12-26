// Pemesanan paket: harga sama di semua layar, draf bisa diubah, pesanan bisa dilanjutkan, upgrade
const num = (s) => Number(String(s).replace(/\D/g, ""));
export default async function ({ S, ok, phone, bodyText }) {
  await S.q(`update app_settings set payments_enabled = true, midtrans_client_key = 'SB-Mid-client-xxxxxxxx'`);
  await S.q(`insert into promo_codes (code, kind, value) values ('HEMAT10', 'percent', 10) on conflict do nothing`);
  // Worker pembayaran tiruan: harga dan status tetap dari SQL asli
  const wire = async (pg, n) => {
    await pg.route("**/snap/snap.js", (r) => r.fulfill({ contentType: "text/javascript", body: "window.snap = { pay: (t, cb) => { window.__cb = cb; } }" }));
    await pg.route("**/api/pay/*", async (r) => {
      const b = r.request().postDataJSON(), route = r.request().url().split("/").pop();
      try {
        if (route === "checkout") {
          const o = (await S.call(n, `select start_order($1, $2, $3, $4, $5, $6, $7, $8) o`, [b.event_id, b.guests ?? null, b.shots ?? null, b.promo, b.method, b.unlimited, b.keep_days, b.ends_at]))[0].o;
          if (o.status === "pending") await S.q(`update orders set snap_token = 'tok' where id = $1`, [o.id]);
          return r.fulfill({ json: { ...o, snap_token: "tok" } });
        }
        if (route === "status") return r.fulfill({ json: (await S.call(n, `select order_status($1) o`, [b.order_id]))[0].o });
        await S.q(`update orders set status = 'expired' where event_id = $1 and status = 'pending'`, [b.event_id]);
        r.fulfill({ json: { closed: 1 } });
      } catch (e) { r.fulfill({ status: 400, json: { error: e.message } }); }
    });
    return pg;
  };
  const pg = await wire(await phone(2), 2);
  const next = async () => { await pg.click('[data-act="next"]'); await pg.waitForTimeout(350); };
  const total = async () => num(await pg.innerText(".tb-num"));
  const wait = () => pg.waitForSelector(".pay-wait");

  // Halaman harga -> buat acara: paket tidak berubah walau memilih template
  await pg.open("#/harga"); await pg.click('[data-g="100"]'); await pg.click('[data-r="24"]');
  const shown = num(await pg.innerText(".pr-sum"));
  await pg.click('[data-act="create"]'); await pg.waitForTimeout(1500);
  await pg.click('[data-type="nikahan"]');
  await next();
  ok(/Isi nama acara/.test(await pg.innerText(".fld-err")) && await pg.evaluate(() => document.activeElement.name === "name"), "isian kosong: pesan di bawah kolom dan fokus ke sana");
  await pg.fill('[name="name"]', "Uji Pesan"); await pg.fill('[name="starts"]', "2027-05-01T10:00"); await pg.fill('[name="ends"]', "2027-05-01T20:00");
  await next();
  ok(await pg.inputValue("#sz-shots") === "24" && await total() === shown, `paket dari halaman harga tidak ditimpa template (Rp${shown})`);
  await pg.fill("#sz-shots", "20"); await pg.press("#sz-shots", "Tab"); await pg.waitForTimeout(200);
  ok(/per potretan/.test(await pg.innerText('[data-info="shots"]')) && /Naikkan ke 24/.test(await pg.innerText('[data-tip="shots"]')), "keterangan harga per potretan dan saran isi roll");
  await pg.click('[data-tip="shots"]');
  await pg.click('[data-step="guests"][data-by="1"]'); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.activeElement?.dataset.step === "guests"), "tombol + tetap terfokus setelah ditekan");
  await pg.click('[data-step="guests"][data-by="-1"]');
  const step2 = await total();
  await next(); await next(); await pg.waitForSelector('[data-act="pay"]');
  const fee = num(await pg.innerText(".tb-note"));
  ok(await total() === step2 + fee && num(await pg.innerText('[data-act="pay"]')) === step2 + fee, `total bayar = total langkah 2 + biaya layanan (${step2} + ${fee})`);
  ok(await pg.evaluate(() => document.querySelector('[data-act="pay"]').getBoundingClientRect().bottom <= innerHeight), "tombol bayar terlihat tanpa menggulir");
  ok((await S.q(`select count(*) n from events where name = 'Uji Pesan'`))[0].n == 0, "acara belum dibuat sebelum tombol bayar ditekan");

  // Promo, bayar, lalu halaman dimuat ulang: pesanan yang sama dilanjutkan
  await pg.click(".pay-promo-fold summary"); await pg.fill("#pay-promo", "SALAH"); await pg.click(".pay-promo button"); await pg.waitForSelector("#promo-err");
  ok(await pg.evaluate(() => getComputedStyle(document.querySelector("#promo-err")).color !== getComputedStyle(document.querySelector(".pay-legal")).color), "kode promo salah: pesan berwarna galat");
  await pg.fill("#pay-promo", "hemat10"); await pg.click(".pay-promo button"); await pg.waitForFunction(() => /HEMAT10/.test(document.querySelector(".tb-lines").textContent));
  const promoTotal = await total();
  await pg.click('[data-act="pay"]'); await wait();
  const id = (await S.q(`select id from events where name = 'Uji Pesan'`))[0].id;
  const first = (await S.q(`select id, amount from orders where event_id = $1`, [id]))[0];
  ok(first.amount === promoTotal && promoTotal < step2, "nominal pesanan = total di layar, termasuk promo");
  await pg.open(`#/e/${id}/panel`, 2500);
  let tx = await bodyText(pg);
  ok(/Menunggu pembayaran/.test(tx) && tx.includes(first.id) && /HEMAT10/.test(tx), "dibuka lagi: pesanan dan promonya dilanjutkan");

  // Waktu habis
  await S.q(`update orders set expires_at = now() + interval '32 seconds' where id = $1`, [first.id]);
  await pg.open(`#/e/${id}`, 1500);
  await S.q(`update orders set expires_at = now() - interval '1 minute' where id = $1`, [first.id]);
  await pg.evaluate(() => window.__cb?.onClose?.());
  await pg.click('[data-act="check"]'); await pg.waitForFunction(() => /Waktu pembayaran habis/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
  ok(/Waktu pembayaran habis/.test(await bodyText(pg)) && await pg.locator('[data-act="reopen"]').count() === 0, "waktu habis: langsung ditawarkan pembayaran baru");
  await pg.click('[data-act="change"]'); await pg.waitForSelector('[data-act="pay"]');

  // Draf diubah tanpa menghapus: tamu dikurangi, potretan dikurangi
  await pg.click('[data-edit="2"]'); await pg.waitForTimeout(300);
  await pg.click('[data-pick="guests"][data-v="50"]'); await pg.click('[data-pick="shots"][data-v="12"]'); const edited = await total();
  await next(); await pg.waitForSelector('[data-act="pay"]');
  const ev = (await S.q(`select max_members, max_shots from events where id = $1`, [id]))[0];
  ok(ev.max_members === 50 && ev.max_shots === 12 && await total() === edited + num(await pg.innerText(".tb-note")) && edited < step2, "ubah pesanan: draf yang sama diperbarui dan totalnya ikut turun");
  await pg.click('[data-act="pay"]'); await wait();
  const o2 = (await S.q(`select id, amount from orders where event_id = $1 and status = 'pending'`, [id]))[0];
  await S.q(`select midtrans_notify($1, 'settlement', null, 'qris', $2)`, [o2.id, o2.amount]);
  await pg.waitForFunction(() => /Acaramu sudah siap/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
  ok(/Acaramu sudah siap/.test(await bodyText(pg)) && await pg.locator("canvas.qr").count() === 1, "lunas dari draf: layar QR siap dibagikan");
  await pg.click('text=Ke panel acara'); await pg.waitForSelector(".status-card");

  // Upgrade
  const open = async () => { await pg.waitForSelector('[data-act="upgrade"]:not([hidden])'); await pg.click('[data-act="upgrade"]'); await pg.waitForSelector(".upgrade"); };
  await open();
  await pg.click('[data-fold="ends"] summary'); await pg.fill("#up-ends", "2027-05-04T20:00"); await pg.dispatchEvent("#up-ends", "change"); await pg.waitForTimeout(250);
  ok(await pg.evaluate(() => { const m = document.querySelector(".modal-card"); return m.scrollWidth <= m.clientWidth; }), "dialog upgrade tidak melebar");
  const up = await total();
  await next(); await pg.waitForSelector('.pay-dialog [data-act="pay"]');
  ok(await total() === up + num(await pg.innerText(".tb-note")) && up > 75000, `upgrade jadwal: harga sama di layar pilihan dan layar bayar (${up})`);
  await pg.click('.pay-dialog [data-act="back"]'); await pg.fill("#up-ends", "2027-05-01T18:00"); await pg.dispatchEvent("#up-ends", "change"); await pg.waitForTimeout(250);
  ok(await total() === 0 && /tanpa biaya/.test(await pg.innerText('.upgrade [data-act="next"]')), "jadwal dimajukan: gratis");
  await pg.click('[data-act="ends-reset"]'); await pg.click('[data-fold="size"] summary'); await pg.fill("#sz-guests", "120"); await pg.press("#sz-guests", "Tab"); await pg.waitForTimeout(200);
  await next(); await pg.waitForSelector('.pay-dialog [data-act="pay"]'); await pg.click('.pay-dialog [data-act="pay"]'); await wait();
  await pg.mouse.click(195, 4); await pg.waitForTimeout(300);
  ok(await pg.locator(".pay-wait").count() === 1, "sentuhan di luar dialog tidak menutup pembayaran");
  await pg.click(".pay-x"); await pg.waitForSelector(".pending-pay:not([hidden])");
  ok(/Upgrade ke 120 tamu × 12/.test(await pg.innerText(".pending-pay")), "Panel: pembayaran yang menunggu tampil di atas");
  await pg.click(".pending-pay button"); await wait();
  const o3 = (await S.q(`select id from orders where event_id = $1 and status = 'pending'`, [id]))[0].id;
  ok((await bodyText(pg)).includes(o3), "Lanjutkan pembayaran membuka pesanan yang sama");
  await pg.click(".pay-x");

  // Acara buatan superadmin (tidak pernah dibayar): hanya selisihnya yang ditagih
  const gift = (await S.call(1, `select create_event('Hadiah', 12, 80, false, null, false, 30, '2027-05-01T10:00+07', '2027-05-01T20:00+07') id`))[0].id;
  const boss = await wire(await phone(1), 1);
  await boss.open(`#/e/${gift}/panel`); await boss.waitForSelector('[data-act="upgrade"]:not([hidden])'); await boss.click('[data-act="upgrade"]'); await boss.waitForSelector(".upgrade");
  const bar = async () => [num(await boss.innerText(".tb-num")), await boss.locator(".tb-lines > div").count()];
  ok((await bar()).join() === "0,0", "acara tanpa pembayaran: sebelum ada perubahan totalnya Rp0 tanpa rincian");
  await boss.click('[data-fold="keep"] summary'); await boss.click('.upgrade [data-keep] >> nth=1'); await boss.waitForTimeout(200);
  const add = num(await boss.innerText('.upgrade [data-keep][aria-checked="true"] small'));
  ok((await bar()).join() === `${add},1`, `perpanjang simpan: hanya selisihnya (${add})`);
  if (process.env.SHOT) await boss.screenshot({ path: process.env.SHOT + "/gift.png" });
  await boss.click('[data-act="gift"]'); await boss.waitForTimeout(300); await boss.click('.modal:last-of-type .dialog-actions .btn:not(.ghost), .modal:last-of-type .btn.primary >> nth=-1'); await boss.waitForTimeout(900);
  const gr = (await S.q(`select keep_days, purge_at::date - ends_at::date d, (select count(*) from orders where event_id = $1) n from events where id = $1`, [gift]))[0];
  ok(gr.keep_days > 30 && Number(gr.d) === gr.keep_days && Number(gr.n) === 0, `superadmin: terapkan tanpa bayar, tanggal hapus ikut (${gr.keep_days} hari)`);
  await boss.open(`#/e/${gift}/panel`); await boss.click(".subtabs [data-tab=pengaturan]"); await boss.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
  ok(await boss.locator('[name="purge_at"]').count() === 0 && /Foto dihapus otomatis/.test(await boss.innerText(".purge-note")), "Pengaturan: tanggal hapus hanya keterangan, tanpa isian");
  const at = boss.locator('[name="reveal_at"]');
  const off = await at.isVisible(); await boss.check('[name="reveal"]'); const on = await at.isVisible(); await boss.uncheck('[name="reveal"]');
  ok(!off && on && !(await at.isVisible()), "Mode cuci film: isian waktu hanya tampil saat dinyalakan");
  if (process.env.SHOT) { await boss.locator(".purge-note").scrollIntoViewIfNeeded(); await boss.screenshot({ path: process.env.SHOT + "/purge.png" }); }
  ok(!(await pg.locator('[data-act="gift"]').count()) && !boss.errors.length, `pembuat acara tidak melihat tombol tanpa bayar ${boss.errors}`);

  // Unlimited dan ukuran gratis
  await pg.open("#/buat"); await pg.fill('[name="name"]', "Uji Unlimited"); await pg.fill('[name="starts"]', "2027-06-01T10:00"); await pg.fill('[name="ends"]', "2027-06-01T20:00"); await next();
  await pg.click('[data-set="unlimited"][data-v="true"]'); await next(); await pg.click('[data-act="skip"]'); await pg.waitForSelector('[data-act="pay"]');
  tx = await bodyText(pg);
  ok(/Tamu dan potretan tanpa batas/.test(tx) && !/100 potretan|5000/.test(tx) && await pg.locator("#pay-promo").count() === 0, "Unlimited: tanpa angka batas teknis dan tanpa kolom promo");
  await pg.click('[data-edit="2"]'); await pg.click('[data-set="unlimited"][data-v="false"]'); await pg.click('[data-pick="guests"][data-v="5"]'); await next(); await pg.waitForSelector('[data-act="pay"]');
  ok(/Gratis/.test(await pg.innerText(".tb-num")) && /Buat acara/.test(await pg.innerText('[data-act="pay"]')), "ukuran gratis: tombol Buat acara");
  await pg.click('[data-act="pay"]'); await pg.waitForFunction(() => /Acaramu sudah siap/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
  ok((await S.q(`select pay_status from events where name = 'Uji Unlimited'`))[0]?.pay_status === "free", "ukuran gratis langsung aktif");

  // Hak akses dan layar sempit
  await pg.open("#/buat");
  ok(await pg.locator('[name="creatorEmail"]').count() === 0, "pembuat acara tidak melihat isian email pembuat acara");
  const adm = await wire(await phone(1), 1); await adm.open("#/buat");
  ok(await adm.locator('[name="creatorEmail"]').count() === 1, "superadmin melihat isian email pembuat acara");
  await adm.fill('[name="name"]', "Uji Admin"); await adm.fill('[name="starts"]', "2027-06-01T10:00"); await adm.fill('[name="ends"]', "2027-06-01T20:00");
  for (let i = 0; i < 3; i++) { await adm.click('[data-act="next"]'); await adm.waitForTimeout(300); }
  await adm.click('[data-act="create"]'); await adm.waitForFunction(() => /Acaramu sudah siap/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
  ok(/Acaramu sudah siap/.test(await bodyText(adm)), "superadmin: membuat acara tanpa pembayaran");
  const small = await wire(await phone(2, { width: 320 }), 2); const wide = [];
  await small.open("#/buat"); await small.click('[data-fold="more"] summary');
  await small.fill('[name="name"]', "Sempit"); await small.fill('[name="starts"]', "2027-06-01T10:00"); await small.fill('[name="ends"]', "2027-06-03T20:00");
  for (let i = 1; i <= 4; i++) {
    await small.waitForTimeout(500); await small.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
    const w = await small.evaluate(() => document.documentElement.scrollWidth); if (w > 320) wide.push(`langkah ${i}: ${w}`);
    if (i < 4) await small.click('[data-act="next"]');
  }
  ok(!wide.length, `layar 320: pemesanan tidak melebar ${wide}`);
  ok(![...pg.errors, ...adm.errors, ...small.errors].length, `tanpa error JavaScript ${[...pg.errors, ...adm.errors, ...small.errors]}`);
}
