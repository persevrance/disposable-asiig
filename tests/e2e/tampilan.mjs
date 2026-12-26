// Tata letak di HP: tidak melebar, isi panel terlihat, area ketuk cukup
export default async function ({ S, ok, phone }) {
  const P = [[0, "#/"], [0, "#/harga"], [4, "#/"], [4, `#/e/${S.ev}`], [4, `#/e/${S.ev}/album`], [4, `#/e/${S.ev}/ucapan`],
    [2, "#/buat"], [2, `#/e/${S.ev}/panel`], [1, "#/admin/ringkasan"], [1, "#/admin/acara"], [1, "#/admin/keuangan"], [1, "#/admin/pengaturan"]];
  for (const width of [390, 320]) {
    const wide = [], errors = [];
    for (const [who, hash] of P) {
      const pg = await phone(who, { width });
      await pg.open(hash, 1200);
      const w = await pg.evaluate(() => document.documentElement.scrollWidth);
      if (w > width) wide.push(`${hash} ${w}`);
      errors.push(...pg.errors);
      await pg.context().close();
    }
    ok(!wide.length, `layar ${width}: tidak ada halaman yang melebar ${wide}`);
    ok(!errors.length, `layar ${width}: tanpa error JavaScript ${errors}`);
  }
  const pg = await phone(2);
  await pg.open(`#/e/${S.ev}/panel`);
  const seen = {};
  for (const t of ["undangan", "peserta", "pengaturan", "album"]) {
    await pg.click(`.subtabs [data-tab=${t}]`); await pg.waitForTimeout(400);
    seen[t] = await pg.evaluate((x) => { const p = document.querySelector(`.subpanel[data-tab=${x}]`).getBoundingClientRect(), nav = document.querySelector(".event .tabs").getBoundingClientRect(); return Math.round(((nav.top - p.top) / innerHeight) * 100); }, t);
    if (t === "undangan") ok(await pg.locator('.status-more a:has-text("Mode layar")').isVisible() && await pg.evaluate(() => { const r = document.querySelector('.status-more a').getBoundingClientRect(); return r.right <= innerWidth; }), "Mode layar terlihat utuh");
  }
  ok(["peserta", "pengaturan", "album"].every((t) => seen[t] >= 55), `isi tab panel mendapat lebih dari separuh layar ${JSON.stringify(seen)}`);
  await pg.click(".subtabs [data-tab=peserta]"); await pg.waitForSelector(".member-card");
  ok(await pg.evaluate(() => [...document.querySelectorAll('.member-card [data-act="roll"]')].every((b) => b.getBoundingClientRect().height >= 32)), "nama peserta mudah diketuk");
}
