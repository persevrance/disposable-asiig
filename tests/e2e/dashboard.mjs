// Dashboard superadmin: navigasi di tiap ukuran layar, dan pilihan potretan dari Pengaturan
export default async function ({ S, ok, phone }) {
  const pg = await phone(1);
  const size = (width, height = 844) => pg.setViewportSize({ width, height });
  const seen = (sel) => pg.locator(sel).isVisible();
  const PAGES = ["ringkasan", "acara", "pembuatan", "moderasi", "keuangan", "pengguna", "privasi", "pengaturan", "log"];

  await size(1440, 900); await pg.open("#/admin/ringkasan");
  ok(await seen(".admin-side") && !(await seen(".admin-bar")) && !(await seen(".admin-head")), "layar lebar: sidebar, tanpa bilah bawah");
  const opened = [];
  for (const t of PAGES) {
    await pg.click(`.admin-side [data-nav="${t}"]`); await pg.waitForTimeout(500);
    const r = await pg.evaluate((x) => [location.hash.endsWith(x), document.querySelector('.admin-side [aria-current="page"]')?.dataset.nav === x, document.documentElement.scrollWidth <= innerWidth], t);
    if (r.every(Boolean)) opened.push(t);
  }
  ok(opened.length === 9, `sidebar membuka kesembilan halaman tanpa melebar (${opened.length})`);
  await pg.click(".side-account"); ok(await seen(".account-menu"), "menu akun terbuka dari sidebar"); await pg.keyboard.press("Escape");
  await size(1440, 420);
  ok(await pg.evaluate(() => { const s = document.querySelector(".admin-side"); s.scrollTop = 9999; return document.querySelector(".side-account").getBoundingClientRect().bottom <= innerHeight + 1; }), "sidebar bisa digulir di layar pendek");

  for (const w of [768, 390, 320]) {
    await size(w); await pg.open("#/admin/ringkasan");
    const bar = await pg.evaluate(() => [...document.querySelectorAll(".admin-bar > *")].map((b) => { const r = b.getBoundingClientRect(), s = b.querySelector("span:not(.nav-count)"); return r.height >= 44 && r.right <= innerWidth && s.scrollWidth <= s.parentElement.clientWidth; }));
    ok(bar.length === 5 && bar.every(Boolean) && !(await seen(".admin-side")), `layar ${w}: bilah bawah berisi lima tombol yang utuh`);
  }
  await size(390); await pg.open("#/admin/ringkasan");
  await pg.click('[data-act="nav-more"]');
  ok(await pg.locator(".more-menu [data-nav]").count() === 5, "Lainnya berisi lima halaman selebihnya");
  await pg.click('.more-menu [data-nav="pengaturan"]'); await pg.waitForTimeout(900);
  ok(await pg.locator(".modal").count() === 0 && await pg.evaluate(() => document.querySelector('[data-act="nav-more"]').classList.contains("on")), "memilih menu menutup daftar dan menandai Lainnya");

  // Potretan: 12 menjadi klasik, isian awal ikut berubah
  await size(1440, 900); await pg.open("#/admin/pengaturan");
  await pg.fill('[name="shot_presets"]', "12, abc"); ok(await seen("#shot-err"), "pilihan cepat yang salah langsung diberi tahu");
  await pg.fill('[name="shot_presets"]', "30 12, 24"); await pg.click('[data-classic="12"]');
  await pg.fill('[name="shot_nikahan"]', "12"); await pg.fill('[name="shot_default"]', "30");
  await pg.click("text=Simpan pengaturan"); await pg.waitForSelector(".modal");
  const diff = await pg.innerText(".modal");
  ok(/27 klasik/.test(diff) && /12 klasik, 24, 30/.test(diff) && (diff.match(/→/g) || []).length <= 1, "ringkasan perubahan hanya menyebut potretan");
  await pg.click(".modal .btn.primary, .modal .dialog-actions .btn:not(.ghost)"); await pg.waitForTimeout(700);
  const o = (await S.q(`select shot_options o from app_settings`))[0].o;
  ok(o.classic === 12 && o.presets.join() === "12,24,30" && o.types.nikahan === 12 && o.default === 30, "pilihan potretan tersimpan");
  await pg.click("text=Simpan pengaturan"); await pg.waitForTimeout(300);
  ok(await pg.locator(".modal").count() === 0, "disimpan lagi tanpa perubahan: tidak ada yang dikirim");
  await pg.open("#/admin/log");
  ok(/pilihan potretan 12 klasik/.test(await pg.innerText("body")), "perubahan tercatat di Log dengan bahasa yang jelas");

  const host = await phone(2);
  await host.open("#/buat"); ok(/12 · /.test(await host.innerText('[data-type="nikahan"]')), "jenis acara memakai isian awal baru");
  await host.fill('[name="name"]', "Klasik"); await host.fill('[name="starts"]', "2027-06-01T10:00"); await host.fill('[name="ends"]', "2027-06-01T20:00");
  await host.click('[data-act="next"]'); await host.waitForSelector("#sz-shots");
  ok(await host.inputValue("#sz-shots") === "30" && (await host.locator('[data-pick="shots"]').allInnerTexts()).join() === "12 · klasik,24,30", "buat acara: pilihan cepat, klasik, dan bawaan baru");
  await host.open("#/harga");
  ok((await host.locator("[data-r]").allInnerTexts()).join() === "12 · klasik,24,30" && await host.innerText('[data-out="r"]') === "30", "halaman harga ikut berubah");
  await S.q(`update app_settings set shot_options = default`);
  ok(![...pg.errors, ...host.errors].length, `tanpa error JavaScript ${[...pg.errors, ...host.errors]}`);
}
