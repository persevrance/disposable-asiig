// Edge Function: kirim notifikasi browser "album sudah terbuka" ke tamu yang memintanya.
// Album dianggap terbuka penuh saat acara tertutup (sakelar atau jadwal selesai) atau waktu
// cuci film lewat. Dipicu aplikasi saat acara ditutup dan jadwal Worker tiap 10 menit.
// Aman dipanggil berulang: tiap penerima dikabari sekali per acara. Matikan "Verify JWT".
//
// Variabel lingkungan (Edge Functions -> Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   dari: npx web-push generate-vapid-keys
//   VAPID_SUBJECT                          mailto:alamat-anda@contoh.com
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY tersedia otomatis
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), priv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return json({ error: "VAPID belum diatur" }, 500);
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:halo@titippotret.my.id", pub, priv);

  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const waitlist = await notifyWaitlist(supa);
  const { data: rows, error } = await supa.rpc("due_album_notifications");
  if (error) return json({ error: error.message }, 500);
  if (!rows?.length) return json({ sent: 0, waitlist });

  // Maks. 200 kiriman per panggilan. Hasil dicatat per penerima (mark_push_result), jadi panggilan
  // berikutnya melanjutkan ke penerima yang belum dikabari, bukan mengulang dari awal.
  const res = new Map<string, { ok: string[]; failed: string[] }>();
  const gone: string[] = [];
  let sent = 0;
  for (const r of rows.slice(0, 200)) {
    if (!res.has(r.event_id)) res.set(r.event_id, { ok: [], failed: [] });
    const out = res.get(r.event_id)!;
    const payload = JSON.stringify({
      title: "Album sudah terbuka",
      body: `Semua foto ${r.event_name} sudah bisa dilihat. Album is now open.`,
      url: `/#/e/${r.event_id}/album`,
      tag: `album-${r.event_id}`,
    });
    try {
      await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload, { TTL: 86400 });
      out.ok.push(r.endpoint);
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number })?.statusCode;
      if (code === 404 || code === 410) gone.push(r.endpoint);   // langganan sudah tidak berlaku
      else out.failed.push(r.endpoint);                            // dicoba lagi, paling banyak 5 kali
    }
  }
  if (gone.length) await supa.rpc("drop_push", { p_endpoints: gone });
  for (const [event, x] of res) await supa.rpc("mark_push_result", { p_event: event, p_ok: x.ok, p_failed: x.failed });
  return json({ sent, left: Math.max(0, rows.length - 200), removed: gone.length, waitlist });
});

// Daftar tunggu "Kabari saya": kirim sekali saat pembuatan acara dibuka lagi.
// due_waitlist_notifications hanya berisi baris bila status efektifnya Buka.
// deno-lint-ignore no-explicit-any
async function notifyWaitlist(supa: any) {
  const { data: rows, error } = await supa.rpc("due_waitlist_notifications");
  if (error || !rows?.length) return 0;
  const users = new Set<string>();
  const gone: string[] = [];
  let sent = 0;
  for (const r of rows.slice(0, 200)) {
    users.add(r.user_id);
    const payload = JSON.stringify({
      title: "Pembuatan acara dibuka lagi",
      body: "Kamu sudah bisa membuat acara baru di TitipPotret.",
      url: "/#/admin/acara",
      tag: "creation-open",
    });
    try {
      await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload, { TTL: 86400 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number })?.statusCode;
      if (code === 404 || code === 410) gone.push(r.endpoint);
    }
  }
  const done = rows.length <= 200 ? [...users] : [...users].filter((id) => !rows.slice(200).some((r: { user_id: string }) => r.user_id === id));
  if (done.length) await supa.rpc("mark_waitlist_notified", { p_users: done });
  if (gone.length) await supa.rpc("drop_push", { p_endpoints: gone });
  return sent;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
