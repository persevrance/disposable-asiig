// Halaman harga publik (#/harga), bisa dibuka tanpa login. Angka dari price_settings()
// dan rumus src/price.js, jadi selalu sama dengan yang ditagih saat membuat acara.
import { supabase, rpc, friendly } from "./supabase.js";
import { rp, shotsCap, estimate } from "./price.js";
import { priceLines, shotsInfo, guestsInfo, infoHtml, keepLine, keepChoices, durationLine, money } from "./price-view.js";
import { el, esc, toast, brandLockup } from "./ui.js";
import { t, langSwitch, bindLangSwitch } from "./i18n.js";

const G_PRESETS = [5, 25, 50, 100, 200, 300];
const R_PRESETS = [[12, "12"], [24, "24"], [27, "27 · klasik"], [36, "36"], [50, "50"]];

export async function renderPricing(setView, { loggedIn }) {
  const view = el(`
    <div class="landing pricing-page">
      <header class="lp-nav">
        <a class="lp-logo" href="#/" aria-label="TitipPotret">${brandLockup(42)}</a>
        <nav aria-label="${t("Navigasi utama")}">
          <a class="lp-link" href="#/">${t("Beranda")}</a>
          <a class="lp-link" href="#/harga" aria-current="page">${t("Harga")}</a>
          ${langSwitch()}
        </nav>
        ${loggedIn ? "" : `<button type="button" class="btn lp-outline" data-act="login">${t("Masuk")}</button>`}
      </header>
      <section class="pr-hero">
        <h1>${t("Bayar sesuai acaramu.")}</h1>
        <p class="pr-lead"></p>
      </section>
      <div class="pr-body"><p class="hint">${t("Memuat harga…")}</p></div>
    </div>`);
  setView(view);
  bindLangSwitch(view);
  const login = async () => {
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin } });
    if (error) toast(friendly(error));
  };
  view.querySelector('[data-act="login"]')?.addEventListener("click", login);

  let cfg;
  try { cfg = await rpc("price_settings"); }
  catch (e) { view.querySelector(".pr-body").innerHTML = `<p class="hint">${esc(friendly(e))}</p>`; return; }
  view.querySelector(".pr-lead").textContent = t("Tentukan sendiri jumlah tamu dan isi roll filmnya. Bayar sekali per acara, tanpa langganan. Sampai {n} tamu gratis.", { n: cfg.free_guests });
  const maxG = Math.min(cfg.max_members_limit, 2000), maxR = shotsCap(cfg);
  const st = { g: Math.min(50, maxG), r: Math.min(24, maxR), unlimited: false, keepDays: cfg.keep_free_days, days: 0 };

  view.querySelector(".pr-body").innerHTML = `
    <section class="pr-calc">
      <div class="pr-pick card">
        <div class="cr-seg" role="radiogroup" aria-label="${t("Jenis paket")}">
          <button type="button" role="radio" data-unl="false"><b>${t("Atur sendiri")}</b><small>${t("Bayar sesuai ukuran")}</small></button>
          <button type="button" role="radio" data-unl="true"><b>Unlimited</b><small>${rp(cfg.price_unlimited)}</small></button>
        </div>
        <div class="pr-field" data-size-only>
          <div class="pr-row"><label for="pr-g">${t("Jumlah tamu")}</label><output class="pr-big" data-out="g"></output></div>
          <input id="pr-g" type="range" min="1" max="${maxG}" step="1" />
          <div class="chips" role="group" aria-label="${t("Jumlah tamu")}">${G_PRESETS.filter((v) => v <= maxG).map((v) => `<button type="button" class="chip" data-g="${v}">${v}</button>`).join("")}</div>
          <div class="pi" data-info="g"></div>
        </div>
        <div class="pr-field" data-size-only>
          <div class="pr-row"><label for="pr-r">${t("Isi roll per tamu")}</label><span><output class="pr-big" data-out="r"></output> <small>${t("potretan")}</small></span></div>
          <input id="pr-r" type="range" min="1" max="${maxR}" step="1" />
          <div class="chips" role="group" aria-label="${t("Isi roll per tamu")}">${R_PRESETS.filter(([v]) => v <= maxR).map(([v, l]) => `<button type="button" class="chip" data-r="${v}">${esc(t(l))}</button>`).join("")}</div>
          <div class="pi" data-info="r"></div>
        </div>
        <div class="pr-field">
          <b class="pr-label" id="pr-keep">${t("Simpan foto")}</b>
          <div class="cr-opts" role="radiogroup" aria-labelledby="pr-keep">${keepChoices(cfg).map((k) => `<button type="button" class="cr-pick" role="radio" data-keep="${k.days}"><b>${t("{d} hari", { d: k.days })}</b><small>${k.fee ? `+${rp(k.fee)}` : t("Gratis")}</small></button>`).join("")}</div>
          <div class="pi">${infoHtml({ line: keepLine(cfg) })}</div>
        </div>
        <div class="pr-field">
          <div class="pr-row"><label for="pr-d">${t("Lama acara")}</label>
            <select id="pr-d">${[0, 1, 2, 3, 4, 6].map((d) => `<option value="${d}">${t("Sampai {n} jam", { n: (cfg.event_base_hours ?? 24) + d * 24 })}</option>`).join("")}</select></div>
          <div class="pi" data-info="d"></div>
        </div>
      </div>
      <div class="pr-total" aria-live="polite">
        <span class="pr-k">${t("Total untuk acaramu")}</span>
        <b class="pr-sum"></b>
        <span class="pr-per"></span>
        <div class="pr-lines"></div>
        <button type="button" class="btn pr-cta" data-act="create">${t("Buat acara dengan pengaturan ini")}</button>
        <small>${t("Belum termasuk biaya layanan pembayaran. Bisa tambah tamu atau potretan nanti, cukup bayar selisihnya.")}</small>
      </div>
    </section>
    <section class="pr-how">
      <h2>${t("Cara harga dihitung")}</h2>
      <div class="pr-cards">
        <div class="card"><b>${t("Tarif per tamu, sesuai isi roll")}</b><small class="hint">${t("Angka kecil: harga setara per potretan bila rollnya penuh.")}</small>
          ${cfg.roll_tiers.map(([max, p], i) => `<div class="pr-line"><span>${i ? cfg.roll_tiers[i - 1][0] + 1 : 1}–${max} ${t("potretan")} <small>${t("sekitar {x}", { x: rp(p / max) })}</small></span><b>${rp(p)}</b></div>`).join("")}</div>
        <div class="card"><b>${t("Makin ramai, makin murah")}</b>
          ${cfg.discounts.length ? cfg.discounts.map(([min, p], i) => `<div class="pr-line"><span>${min}${cfg.discounts[i + 1] ? `–${cfg.discounts[i + 1][0] - 1}` : "+"} ${t("tamu")}</span><b class="ok-text">−${p}%</b></div>`).join("") : `<p class="hint">–</p>`}</div>
        <div class="card"><b>${t("Aturan kecil")}</b>
          <p>${t("Gratis untuk {g} tamu dengan roll sampai {r}.", { g: cfg.free_guests, r: cfg.free_shots })}</p>
          <p>${t("Pembayaran minimum {m}, dibulatkan ke atas per Rp1.000.", { m: rp(cfg.min) })}</p>
          <p>${t("Harga untuk acara sampai {h} jam dari waktu mulai. Lebih dari itu {x} per hari tambahan.", { h: cfg.event_base_hours ?? 24, x: rp(cfg.extra_day_price ?? 25000) })}</p>
          <p>${t("Semua fitur termasuk di setiap acara.")}</p></div>
        <div class="card pr-unl"><b>${t("Unlimited tamu & potretan")}</b>
          <span class="pr-unl-price">${rp(cfg.price_unlimited)}</span>
          <p>${t("Tanpa batas tamu dan potretan, harga tetap tanpa diskon. Album dibuka setelah acara selesai.")}</p></div>
        <div class="card"><b>${t("Masa simpan foto")}</b>
          <div class="pr-line"><span>${t("Sampai {d} hari", { d: cfg.keep_free_days })}</span><b>${t("Gratis")}</b></div>
          <div class="pr-line"><span>${t("{a}–{b} hari", { a: cfg.keep_free_days + 1, b: cfg.keep_flat_days - 1 })}</span><b>${t("{x}/hari", { x: rp(cfg.keep_per_day) })}</b></div>
          ${(cfg.keep_max_price ?? cfg.keep_flat) > cfg.keep_flat && cfg.keep_max_days > cfg.keep_flat_days
            ? `<div class="pr-line"><span>${t("{d} hari", { d: cfg.keep_flat_days })}</span><b>${rp(cfg.keep_flat)}</b></div>
          <div class="pr-line"><span>${t("{d} hari", { d: cfg.keep_max_days })}</span><b>${rp(cfg.keep_max_price)}</b></div>`
            : `<div class="pr-line"><span>${t("{a}–{b} hari", { a: cfg.keep_flat_days, b: cfg.keep_max_days })}</span><b>${rp(cfg.keep_flat)}</b></div>`}
          <p>${t("Setelah masa simpan, foto dihapus otomatis.")}</p></div>
      </div>
    </section>
    <section class="pr-faq">
      <h2>${t("Pertanyaan umum")}</h2>
      ${[
        ["Bisa pilih jumlah tamu yang tidak bulat, misalnya 37?", "Bisa. Jumlah tamu dan isi roll bebas diatur, harganya langsung dihitung ulang."],
        ["Kalau tamunya ternyata lebih banyak?", "Tambah tamu atau potretan kapan saja dari panel acara. Kamu cukup membayar selisihnya, dan tamu yang sudah masuk tidak terganggu."],
        ["Apakah tamu perlu membayar atau memasang aplikasi?", "Tidak. Tamu cukup scan QR dan masuk dengan akun Google."],
        ["Metode pembayarannya apa saja?", "QRIS, e-wallet, dan virtual account bank lewat Midtrans."],
      ].map(([q, a]) => `<details class="card"><summary>${t(q)}</summary><p>${t(a)}</p></details>`).join("")}
      <p class="hint pr-legal"><a href="/syarat.html">${t("Syarat layanan")}</a> · <a href="/pengembalian-dana.html">${t("Kebijakan pengembalian dana")}</a> · <a href="/privacy.html">${t("Kebijakan privasi")}</a></p>
    </section>`;

  const gIn = view.querySelector("#pr-g"), rIn = view.querySelector("#pr-r");
  function render() {
    gIn.value = st.g; rIn.value = st.r;
    view.querySelector('[data-out="g"]').textContent = st.g;
    view.querySelector('[data-out="r"]').textContent = st.r;
    view.querySelectorAll("[data-g]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.g) === st.g)));
    view.querySelectorAll("[data-r]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.r) === st.r)));
    view.querySelectorAll("[data-unl]").forEach((b) => b.setAttribute("aria-checked", String((b.dataset.unl === "true") === st.unlimited)));
    view.querySelectorAll("[data-keep]").forEach((b) => b.setAttribute("aria-checked", String(Number(b.dataset.keep) === st.keepDays)));
    view.querySelectorAll("[data-size-only]").forEach((x) => { x.hidden = st.unlimited; });
    view.querySelector('[data-info="g"]').innerHTML = infoHtml(guestsInfo(cfg, st.g, st.r));
    view.querySelector('[data-info="r"]').innerHTML = infoHtml(shotsInfo(cfg, st.r));
    view.querySelector('[data-info="d"]').innerHTML = infoHtml({ line: durationLine(cfg, st.days) });
    const q = estimate(cfg, { guests: st.g, shots: st.r, unlimited: st.unlimited, keepDays: st.keepDays, extraDays: st.days });
    view.querySelector(".pr-sum").textContent = money(q.amount);
    view.querySelector(".pr-per").textContent = !q.amount ? t("Cocok untuk mencoba bersama teman dekat.") : st.unlimited ? t("Tamu dan potretan tanpa batas") : t("sekitar {x} per tamu", { x: rp(q.amount / st.g) });
    view.querySelector(".pr-lines").innerHTML = priceLines(cfg, q, { guests: st.g, shots: st.r });
  }
  gIn.oninput = () => { st.g = Number(gIn.value); render(); };
  rIn.oninput = () => { st.r = Number(rIn.value); render(); };
  view.querySelector(".pr-calc").addEventListener("click", (e) => {
    const g = e.target.closest("[data-g]"), r = e.target.closest("[data-r]");
    const u = e.target.closest("[data-unl]"), k = e.target.closest("[data-keep]"), tip = e.target.closest("[data-tip]");
    if (u) st.unlimited = u.dataset.unl === "true";
    if (k) st.keepDays = Number(k.dataset.keep);
    if (tip) { const v = tip.dataset.tipV; if (tip.dataset.tip === "guests") st.g = Number(v); else if (tip.dataset.tip === "shots") st.r = Number(v); else st.unlimited = true; }
    if (g) st.g = Number(g.dataset.g);
    if (r) st.r = Number(r.dataset.r);
    if (g || r || u || k || tip) render();
  });
  view.querySelector("#pr-d").onchange = (e) => { st.days = Number(e.target.value); render(); };
  // Buat acara dengan ukuran ini: ke #/buat (router meminta login Google bila perlu)
  view.querySelector('[data-act="create"]').onclick = () => {
    try { localStorage.setItem("createPreset", JSON.stringify({ guests: st.g, shots: st.r, unlimited: st.unlimited, keepDays: st.keepDays })); }
    catch { /* penyimpanan diblokir: halaman memakai angka bawaan */ }
    location.hash = "#/buat";
  };
  render();
}
