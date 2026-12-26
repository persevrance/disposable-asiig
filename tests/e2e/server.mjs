// Backend tiruan untuk tes browser: SQL asli aplikasi di PGlite, dilayani ala PostgREST/Storage.
// Hanya untuk tes lokal; tidak pernah dipakai produksi.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import http from "node:http";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
export const uid = (n) => `00000000-0000-0000-0000-0000000000${n.toString(16).padStart(2, "0")}`;
export const PEOPLE = ["Yoga Admin", "Sari Wulandari", "Budi Santoso", "Citra Ayu Permatasari", "Dewi Lestari Kusumaningrum",
  "Eko", "Fajar Nugroho", "Gita", "Hendra Wijaya", "Indah", "Joko Prabowo"];
export const mail = (n) => `${PEOPLE[n - 1].split(" ")[0].toLowerCase()}@contoh.id`;

export async function startServer(port = 5300) {
  const db = new PGlite();
  await db.exec(read("tests/sql.test.mjs").match(/const stub = `([\s\S]*?)`;/)[1]);
  await db.exec(read("supabase/schema.sql"));
  for (const [i, n] of PEOPLE.entries())
    await db.query(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at, last_sign_in_at) values ($1, $2, $3, now(), now())`,
      [uid(i + 1), mail(i + 1), { full_name: n }]);
  await db.exec(read("supabase/v2.sql"));
  await db.exec(`insert into user_roles (email, role) values ('${mail(1)}', 'superadmin'), ('${mail(2)}', 'creator');
    update app_settings set payments_enabled = true;
    grant usage on schema public, auth to anon; grant execute on all functions in schema auth to anon`);

  const q = (sql, p = []) => db.query(sql, p).then((r) => r.rows);
  let chain = Promise.resolve();
  const lock = (f) => (chain = chain.then(f, f));   // satu koneksi: identitas pemanggil tidak boleh tertukar
  async function as(who, f) {
    const email = who ? (await q(`select email from auth.users where id = $1`, [who]))[0]?.email : null;
    await q(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
      [who || "", JSON.stringify(who ? { sub: who, email } : {})]);
    await db.exec(`set role ${who ? "authenticated" : "anon"}`);
    try { return await f(); } finally { await db.exec("reset role"); }
  }
  const call = (n, sql, p) => lock(() => as(uid(n), () => q(sql, p)));

  // Data contoh: satu pernikahan, 10 peserta, beberapa foto
  const ev = (await call(2, `select create_event('Pernikahan Sari & Bima', 12, 40) id`))[0].id;
  await q(`update events set pay_status = 'paid', show_instantly = true where id = $1`, [ev]);
  const code = (await q(`select join_code from events where id = $1`, [ev]))[0].join_code;
  for (let i = 3; i <= 11; i++) {
    await call(i, `select join_event($1)`, [code]);
    for (let j = 0; j < (i % 4) + 2; j++) {
      const r = (await call(i, `select * from reserve_shot($1, gen_random_uuid(), null)`, [ev]))[0];
      for (const p of [r.o_file_path, r.o_thumb_path, r.o_medium_path])
        await q(`insert into storage.objects (bucket_id, name, metadata) values ('photos', $1, '{"size": 300000}')`, [p]);
      await call(i, `select confirm_shot($1)`, [r.o_photo_id]);
    }
  }
  await call(3, `select add_message($1, 'Selamat menempuh hidup baru, Sari dan Bima!')`, [ev]);

  const H = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  const hits = { notify: 0 };
  const server = http.createServer(async (req, res) => {
    const send = (c, b, type = "application/json") => { res.writeHead(c, { ...H, "content-type": type }); res.end(type === "application/json" ? JSON.stringify(b) : b); };
    if (req.method === "OPTIONS") return send(200, {});
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const path = new URL(req.url, "http://x").pathname;
    let who = null, m;
    const service = req.headers.apikey === "service";   // kunci service_role: tanpa batasan peran
    try { who = JSON.parse(Buffer.from((req.headers.authorization || "").split(".")[1], "base64url")).sub || null; } catch { /* tamu */ }

    if ((m = path.match(/^\/rest\/v1\/rpc\/(\w+)/))) return lock(async () => {
      const args = body.length ? JSON.parse(body) : {}, names = Object.keys(args);
      const defs = await q(`select p.proretset s, coalesce(p.proargnames, '{}') n,
          (select array_agg(format_type(x, null) order by o) from unnest(p.proargtypes) with ordinality u(x, o)) t
          from pg_proc p where proname = $1 and pronamespace = 'public'::regnamespace`, [m[1]]);
      const d = defs.find((x) => names.every((k) => x.n.includes(k)));
      if (!d) return send(404, { code: "PGRST202", message: m[1] });
      const type = (k) => d.t[d.n.indexOf(k)];
      try {
        const run = (f) => (service ? f() : as(who, f));
        const rows = await run(() => q(`select ${d.s ? "*" : "x"} from ${m[1]}(${names.map((k, i) => `${k} => $${i + 1}::${type(k)}`).join(", ")}) x`,
          names.map((k) => (type(k) === "jsonb" ? JSON.stringify(args[k]) : args[k]))));
        send(200, d.s ? rows : rows[0]?.x ?? null);
      } catch (e) { send(400, { code: "P0001", message: e.message }); }
    });
    if (/^\/storage\/v1\/object\/sign\/\w+$/.test(path))
      return send(200, JSON.parse(body).paths.map((p) => ({ path: p, signedURL: `/img/${p}?t=1`, error: null })));
    if ((m = path.match(/^\/storage\/v1\/object\/(photos|covers|voices)\/(.+)$/)) && req.method === "POST") {
      await lock(() => q(`insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3) on conflict do nothing`, [m[1], decodeURIComponent(m[2]), { size: body.length }]));
      return send(200, { Key: m[2] });
    }
    if ((m = path.match(/^\/storage\/v1\/object\/(photos|covers|voices)$/)) && req.method === "DELETE") {
      const { prefixes } = JSON.parse(body);
      await lock(() => q(`delete from storage.objects where bucket_id = $1 and name = any($2)`, [m[1], prefixes]));
      return send(200, []);
    }
    if (path === "/functions/v1/notify-album") { hits.notify++; return send(200, { sent: 0 }); }
    if (path.includes("/img/")) {
      let h = 0; for (const c of path.replace(/_\w+\.jpg/, "")) h = (h * 31 + c.charCodeAt(0)) % 360;
      return send(200, `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="hsl(${h},35%,45%)"/><circle cx="300" cy="330" r="130" fill="hsl(${h},40%,75%)"/></svg>`, "image/svg+xml");
    }
    send(200, {});
  });
  await new Promise((r) => server.listen(port, r));
  return { db, hits, as, lock, q: (s, p) => lock(() => q(s, p)), call, ev, code, close: () => server.close() };
}
