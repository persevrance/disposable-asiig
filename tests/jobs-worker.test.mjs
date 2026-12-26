// Tes tugas terjadwal Worker (worker/jobs.js) terhadap SQL asli di PGlite, dengan R2 tiruan.
// Jalankan: npm run test:jobs
import worker from "../worker/index.js";
import { startServer, uid, mail } from "./e2e/server.mjs";

let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok   " : "  FAIL ") + m); if (!c) fails++; };
const S = await startServer(5311);
const r2 = new Map();
const env = {
  SUPABASE_URL: "http://localhost:5311", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_KEY: "service", SIGN_SECRET: "x",
  PHOTOS: {
    list: async ({ prefix, limit }) => { const k = [...r2.keys()].filter((x) => x.startsWith(prefix)); return { objects: k.slice(0, limit).map((key) => ({ key })), truncated: k.length > limit }; },
    delete: async (ks) => { for (const k of [].concat(ks)) r2.delete(k); },
  },
};
const tick = async (e = env) => { const w = []; await worker.scheduled({}, e, { waitUntil: (p) => w.push(p) }); return (await Promise.all(w))[0]; };
const count = async (sql, p) => Number((await S.q(`select count(*) n from ${sql}`, p))[0].n);
const store = (b, n, age = "0 hours") => S.q(`insert into storage.objects (bucket_id, name, metadata, created_at) values ($1, $2, '{"size": 1000}', now() - $3::interval)`, [b, n, age]);
const jwt = (n) => "Bearer e30." + Buffer.from(JSON.stringify({ sub: uid(n), email: mail(n) })).toString("base64url") + ".x";

console.log("hapus acara lewat tanggal");
{
  await tick();
  ok(await count(`events where id = $1`, [S.ev]) === 1, "acara yang belum jatuh tempo tidak disentuh");
  // File di semua tempat: foto baru (R2), foto lama tiga lapis, sampul, rekaman suara, dan R2 yang tidak tercatat
  await store("photos", `${S.ev}/${uid(3)}/${uid(90)}.jpg`);
  await store("covers", `${S.ev}/sampul.jpg`);
  await store("voices", `${S.ev}/${uid(91)}.webm`);
  r2.set(`${S.ev}/a.jpg`, 1); r2.set(`${S.ev}/tidak-tercatat.jpg`, 1); r2.set("acara-lain/b.jpg", 1);
  await S.q(`insert into r2_objects (name, size) values ($1, 1)`, [`${S.ev}/a.jpg`]);
  await S.q(`update events set purge_at = now() - interval '1 minute' where id = $1`, [S.ev]);

  const real = globalThis.fetch;
  globalThis.fetch = (u, i) => (String(u).endsWith("/object/voices") ? Promise.resolve(new Response("", { status: 500 })) : real(u, i));
  let out = await tick();
  ok(!out.hapus_acara.ok && await count(`events where id = $1`, [S.ev]) === 1, "satu file gagal dihapus: data acara dipertahankan");
  globalThis.fetch = real;

  out = await tick();
  ok(out.hapus_acara.deleted === 1 && await count(`events where id = $1`, [S.ev]) === 0, "acara terhapus");
  ok(await count(`storage.objects where name like $1`, [`${S.ev}/%`]) === 0, "tidak ada file tersisa di Supabase (termasuk foto lama dan suara)");
  ok(![...r2.keys()].some((k) => k.startsWith(S.ev)) && r2.has("acara-lain/b.jpg"), "tidak ada file tersisa di R2; acara lain aman");
  ok(await count(`r2_objects where name like $1`, [`${S.ev}/%`]) === 0, "catatan R2 ikut bersih");
  ok(await count(`audit_log where action = 'hapus_acara' and target = $1`, [S.ev]) === 1, "tercatat di log");
}

console.log("pembayaran dan notifikasi");
{
  await S.q(`update app_settings set payments_enabled = true`);
  const e = (await S.call(2, `select create_event('Bayar', 24, 100) id`))[0].id;
  const o = (await S.call(2, `select start_order($1, 100, 24, null, 'qris') o`, [e]))[0].o;
  await S.q(`select set_order_snap($1, 'tok', 'u')`, [o.id]);
  await S.q(`update orders set created_at = now() - interval '10 minutes' where id = $1`, [o.id]);
  const real = globalThis.fetch;
  globalThis.fetch = (u, i) => (String(u).includes("midtrans.com") ? Promise.resolve(Response.json({ order_id: o.id, transaction_status: "settlement", payment_type: "qris", gross_amount: `${o.amount}.00` })) : real(u, i));
  const out = await tick({ ...env, MIDTRANS_SERVER_KEY: "k" });
  globalThis.fetch = real;
  ok(out.cek_pembayaran.paid === 1 && await count(`events where id = $1 and pay_status = 'paid'`, [e]) === 1, "kabar Midtrans terlewat: acara tetap aktif dalam 10 menit");
  ok(S.hits.notify === 0 && out.notifikasi_album.due === 0, "tanpa penerima, fungsi notifikasi tidak dipanggil");
  await S.q(`insert into album_watch (event_id, user_id) values ($1, $2)`, [e, uid(3)]);
  await S.q(`insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://p/1', $1, 'k', 'a')`, [uid(3)]);
  await S.q(`update events set is_open = false where id = $1`, [e]);
  await tick();
  ok(S.hits.notify === 1, "acara ditutup: notifikasi dikirim tanpa menunggu ada yang membuka aplikasi");
}

console.log("pemantauan tugas");
{
  const jobs = async () => (await S.call(1, `select admin_jobs() j`))[0].j;
  ok(!(await jobs()).jobs.find((j) => j.name === "hapus_acara").late, "baru berhasil: tidak terlambat");
  await S.q(`update job_runs set ok_at = now() - interval '61 minutes' where name = 'hapus_acara'`);
  ok((await jobs()).jobs.find((j) => j.name === "hapus_acara").late, "lebih dari satu jam: terlambat");
  await S.q(`update app_settings set email_enabled = true`);
  await S.q(`select set_config('request.jwt.claim.sub', '', false)`); // pg_cron: tanpa pengguna
  await S.q(`select capacity_tick()`); await S.q(`select capacity_tick()`);
  ok(await count(`email_outbox where kind = 'job_late' and payload->>'name' = 'hapus_acara'`) === 1, "superadmin dikabari sekali sehari");
  await S.call(2, `select admin_jobs()`).then(() => ok(false, "ditolak"), (e) => ok(/BUKAN_SUPERADMIN/.test(e.message), "selain superadmin ditolak"));
  await S.call(2, `select purge_finish($1)`, [uid(1)]).then(() => ok(false, "ditolak"), (e) => ok(/permission denied/.test(e.message), "purge_finish tidak bisa dipanggil pengguna"));
}

console.log("file sisa acara lama");
{
  const gone = uid(77);
  await store("photos", `${gone}/${uid(3)}/${uid(92)}.jpg`, "2 days");
  await store("photos", `${gone}/baru.jpg`);
  r2.set(`${gone}/c.jpg`, 1); await S.q(`insert into r2_objects (name, size, at) values ($1, 1, now() - interval '2 days')`, [`${gone}/c.jpg`]);
  const call = (n) => worker.fetch(new Request("https://x.test/api/r2/orphans", { method: "POST", headers: { Authorization: jwt(n), "Content-Type": "application/json" }, body: "{}" }), env, {});
  ok((await call(2)).status === 403, "pembuat acara tidak bisa membersihkan");
  const r = await (await call(1)).json();
  ok(r.deleted === 2 && !r2.has(`${gone}/c.jpg`) && await count(`r2_objects where name like $1`, [`${gone}/%`]) === 0, "file sisa di Supabase dan R2 terhapus");
  ok(await count(`storage.objects where name = $1`, [`${gone}/baru.jpg`]) === 1, "file kurang dari sehari tidak disentuh");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
