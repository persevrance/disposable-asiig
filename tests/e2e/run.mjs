// Tes alur utama di browser sungguhan (Chrome, ukuran HP) memakai backend tiruan.
// Jalankan: npm run test:e2e   (CHROME_PATH bila Chrome tidak di lokasi umum)
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { existsSync } from "node:fs";
import { startServer, uid, mail, PEOPLE } from "./server.mjs";

process.env.VITE_SUPABASE_URL = "http://localhost:5300";
process.env.VITE_SUPABASE_ANON_KEY = "x";
const S = await startServer(5300);
const vite = await createServer({ server: { port: 5199 }, logLevel: "error" });
await vite.listen();
const BASE = "http://localhost:5199/";
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
const launch = (extra = []) => chromium.launch({ executablePath: chrome, args: ["--no-sandbox", "--use-fake-device-for-media-stream", ...extra] });
const browser = await launch(["--use-fake-ui-for-media-stream"]);

let fails = 0;
const ok = (c, msg) => { console.log((c ? "  ok   " : "  FAIL ") + msg); if (!c) fails++; };
export const session = (n, loginAgo = 0) => {
  const now = Math.floor(Date.now() / 1000), at = now - loginAgo;
  const jwt = "e30." + Buffer.from(JSON.stringify({ sub: uid(n), email: mail(n), iat: at, exp: now + 36000, amr: [{ method: "oauth", timestamp: at }] })).toString("base64url") + ".c2ln";
  return JSON.stringify({ access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 36000, expires_at: now + 36000,
    user: { id: uid(n), email: mail(n), aud: "authenticated", app_metadata: {}, user_metadata: { full_name: PEOPLE[n - 1] }, last_sign_in_at: new Date(at * 1000).toISOString() } });
};
const KEY = "sb-localhost-auth-token";
async function phone(n, { width = 390, locale = "id-ID", b = browser, camera = true, loginAgo = 0, ua } = {}) {
  const cx = await b.newContext({ viewport: { width, height: 844 }, locale, timezoneId: "Asia/Jakarta", hasTouch: true, isMobile: true, permissions: camera ? ["camera"] : [], ...(ua ? { userAgent: ua } : {}) });
  const pg = await cx.newPage();
  pg.errors = [];
  pg.on("pageerror", (e) => pg.errors.push(e.message));
  await pg.goto(BASE + "syarat.html");
  if (n) await pg.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, session(n, loginAgo)]);
  pg.open = async (hash, ms = 1500) => { await pg.goto("about:blank"); await pg.goto(BASE + hash); await pg.waitForTimeout(ms); };
  pg.login = (m) => pg.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, session(m)]);
  return pg;
}
const bodyText = (pg) => pg.evaluate(() => document.body.innerText);
const shots = async (n) => Number((await S.q(`select count(*) n from photos where event_id = $1 and user_id = $2 and status = 'ready'`, [S.ev, uid(n)]))[0].n);
const offline = async (pg) => { const st = { on: true }; await pg.route("**/rest/v1/rpc/reserve_shot", (r) => (st.on ? r.abort() : r.continue())); return st; };
const online = async (pg, st) => { st.on = false; await pg.evaluate(() => dispatchEvent(new Event("online"))); await pg.waitForTimeout(2000); };
const T = { S, ok, phone, bodyText, shots, offline, online, uid, launch, BASE };

try {
  for (const f of process.argv[2] ? process.argv.slice(2) : ["foto-offline", "tamu", "tampilan", "pesan", "dashboard", "inggris"]) {
    console.log(`\n== ${f}`);
    await (await import(`./${f}.mjs`)).default(T);
  }
} catch (e) { ok(false, `berhenti: ${e.stack}`); }
await browser.close(); await vite.close(); S.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
