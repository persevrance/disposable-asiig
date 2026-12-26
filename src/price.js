// Rumus harga TitipPotret, sama persis dengan price_quote_raw() di supabase/v2.sql.
// Dipakai untuk angka langsung di layar (halaman harga, wizard, tambah tamu); nominal yang
// ditagih tetap dihitung ulang server saat pesanan dibuat. Tanpa DOM, supaya bisa dites di Node.
// cfg: hasil price_settings() — { roll_tiers, discounts, free_guests, free_shots, min }

export function quote(cfg, guests, shots, unlimited = false) {
  // Unlimited: harga tetap, tanpa diskon jumlah tamu
  if (unlimited) return { rate: null, subtotal: cfg.price_unlimited, discount_pct: 0, volume_discount: 0, total: cfg.price_unlimited, free: false, unlimited: true };
  const tiers = cfg.roll_tiers || [];
  const rate = (tiers.find(([max]) => shots <= max) || tiers[tiers.length - 1] || [0, 0])[1];
  const band = [...(cfg.discounts || [])].sort((a, b) => b[0] - a[0]).find(([min]) => guests >= min);
  const pct = band ? band[1] : 0;
  const subtotal = guests * rate;
  const free = guests <= cfg.free_guests && shots <= cfg.free_shots;
  const total = free ? 0 : Math.max(cfg.min, Math.ceil((subtotal * (100 - pct)) / 100000) * 1000);
  return { rate, subtotal, discount_pct: pct, volume_discount: subtotal - Math.round((subtotal * (100 - pct)) / 100), total, free, unlimited: false };
}

// Biaya masa simpan foto, sama dengan keep_fee() di database
export function keepFee(cfg, days) {
  if (!cfg.payments_enabled || days <= cfg.keep_free_days) return 0;
  const maxPrice = cfg.keep_max_price ?? cfg.keep_flat;
  if (days >= cfg.keep_max_days) return maxPrice;
  if (days >= cfg.keep_flat_days) return Math.min(maxPrice, cfg.keep_flat + (days - cfg.keep_flat_days) * cfg.keep_per_day);
  return (days - cfg.keep_free_days) * cfg.keep_per_day;
}

// Biaya ubah jadwal selesai, sama dengan reschedule_fee() di database: tanggal (zona Asia/Jakarta)
// diundur N hari = N × per hari; hanya jam di hari yang sama = biaya tetap; sebelumnya tanpa jadwal = 1 hari.
// Dimajukan = gratis.
const jktDay = (d) => Math.floor((new Date(d).getTime() + 7 * 3600e3) / 86400e3);
export function rescheduleFee(cfg, oldEnd, newEnd) {
  if (!cfg.payments_enabled || !newEnd) return 0;
  if (oldEnd && new Date(newEnd) <= new Date(oldEnd)) return 0;
  const perDay = cfg.reschedule_per_day ?? 3890, sameDay = cfg.reschedule_same_day ?? 1890;
  if (!oldEnd) return perDay;
  const days = jktDay(newEnd) - jktDay(oldEnd);
  return days ? days * perDay : sameDay;
}

// Hari tambahan acara, sama dengan event_extra_days() di database: gratis sampai event_base_hours
// dari waktu mulai, lalu tiap 24 jam (dibulatkan ke atas) satu hari tambahan.
export function extraDays(cfg, start, end) {
  if (!cfg.payments_enabled || !start || !end) return 0;
  const hours = (new Date(end).getTime() - new Date(start).getTime()) / 3600e3;
  if (!(hours > 0)) return 0;
  return Math.max(0, Math.ceil((hours - (cfg.event_base_hours ?? 24)) / 24));
}
export const extraDayFee = (cfg, days) => (cfg.payments_enabled && days > 0 ? days * (cfg.extra_day_price ?? 25000) : 0);

// Biaya layanan pembayaran (biaya Midtrans + PPN) yang dibebankan ke pembeli, sama dengan pay_fee()
// di database: total T supaya T − biaya Midtrans(T) ≥ base, dibulatkan ke atas per Rp100.
// Hanya untuk simulasi di panel Keuangan; nominal sungguhan dihitung server (price_quote / start_order).
export function payFee(cfg, base, method) {
  const f = cfg.pay_fees?.[method];
  if (!(base > 0) || cfg.pay_fee_to_buyer === false || !f) return 0;
  const k = f.incl ? 1 : 1 + Number(cfg.pay_fee_tax_pct ?? 11) / 100;
  const total = (base + f.flat * k) / (1 - (f.pct / 100) * k);
  return Math.ceil(Math.round(total * 1e6) / 1e8) * 100 - base;   // pembulatan dulu: hindari sisa float
}

// Batas potretan per tamu (rentang harga tertinggi saat pembayaran aktif)
export const shotsCap = (cfg) => cfg.shots_cap || cfg.max_shots_limit || 100;

// Rentang harga potretan: [{ from, to, rate }] untuk pilihan upgrade bertahap
export function tiers(cfg) {
  return (cfg.roll_tiers || []).map(([to, rate], i, a) => ({ from: i ? a[i - 1][0] + 1 : 1, to: Math.min(to, shotsCap(cfg)), rate }))
    .filter((t) => t.from <= shotsCap(cfg));
}

// Rincian lengkap satu pesanan, bentuknya sama dengan price_quote() di database (tanpa promo dan
// biaya layanan). Dipakai semua layar yang menampilkan harga sebelum dibayar, supaya angkanya
// tidak pernah berbeda dengan layar bayar; kesamaannya dites di tests/sql.test.mjs.
// sel: { guests, shots, unlimited, keepDays, starts, ends, extraDays? }
// ev:  acara yang sudah aktif (upgrade), dengan extra_days_paid dari price_quote()
export function estimate(cfg, sel, ev = null) {
  const q = quote(cfg, sel.guests, sel.shots, sel.unlimited);
  const active = Boolean(ev && ev.pay_status !== "draft");
  // Yang sudah dimiliki acara tidak dihitung lagi, juga bila diberikan superadmin tanpa bayar
  const credit = active ? Math.max(ev.price_basis || 0, quote(cfg, ev.max_members, ev.max_shots, ev.unlimited).total) : 0;
  const keepCredit = active ? Math.max(ev.keep_basis || 0, keepFee(cfg, ev.keep_days)) : 0;
  const keep = keepFee(cfg, sel.keepDays);
  const paidDays = active ? Math.max(ev.extra_days_paid || 0, extraDays(cfg, ev.starts_at, ev.ends_at)) : 0;
  const starts = active ? ev.starts_at : sel.starts, ends = active ? sel.ends || ev.ends_at : sel.ends;
  const extra = Math.max(paidDays, sel.extraDays ?? extraDays(cfg, starts, ends));
  const extraFee = extraDayFee(cfg, extra - paidDays);
  const resched = active ? rescheduleFee(cfg, ev.ends_at, sel.ends) : 0;
  const due = Math.max(0, q.total - credit), keepDue = Math.max(0, keep - keepCredit);
  return { ...q, credit, due, promo_discount: 0, keep_days: sel.keepDays, keep_fee: keep, keep_credit: keepCredit, keep_due: keepDue,
    extra_days: extra, extra_days_paid: paidDays, extra_day_fee: extraFee, reschedule_fee: resched, ends_at: active ? sel.ends || null : null,
    amount: due + keepDue + extraFee + resched };
}

// Isi roll terbanyak dengan tarif yang sama (mis. 20 potretan -> 24): bisa dinaikkan tanpa biaya
export const sameRateUpTo = (cfg, shots) => Math.min(shotsCap(cfg), (cfg.roll_tiers || []).find(([max]) => shots <= max)?.[0] ?? shots);
// Diskon jumlah tamu berikutnya yang sudah dekat (paling jauh 20% lagi): [min_tamu, persen]
export const nextDiscount = (cfg, guests) => [...(cfg.discounts || [])].sort((a, b) => a[0] - b[0]).find(([min]) => min > guests && guests >= min * 0.8) || null;

export const rp = (n) => "Rp" + Math.round(Number(n) || 0).toLocaleString("id-ID");
