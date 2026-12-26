// Pilihan jatah potretan: pilihan cepat, angka berlabel "klasik", dan isian awal tiap jenis acara.
// Diatur superadmin di Dashboard → Pengaturan (app_settings.shot_options); ini nilai bawaannya.
import { t } from "./i18n.js";

export const SHOT_DEFAULTS = {
  presets: [12, 24, 27, 36, 50], classic: 27, default: 24,
  types: { nikahan: 36, wisuda: 24, ulang_tahun: 24, gathering: 12, trip: 36 },
};
export const SHOT_TYPES = [["nikahan", "Nikahan"], ["wisuda", "Wisuda"], ["ulang_tahun", "Ulang tahun"], ["gathering", "Gathering"], ["trip", "Trip"]];

// cfg: hasil price_settings() atau get_settings()
export function shotOptions(cfg) {
  const o = cfg?.shot_options || {};
  const d = SHOT_DEFAULTS;
  return {
    presets: o.presets?.length ? o.presets : d.presets,
    classic: "classic" in o ? o.classic : d.classic,
    default: o.default || d.default,
    types: Object.fromEntries(SHOT_TYPES.map(([id]) => [id, o.types?.[id] || d.types[id]])),
  };
}
// [[angka, label], ...] yang masih di dalam batas
export function shotPresets(cfg, max, above = 0) {
  const o = shotOptions(cfg);
  return o.presets.filter((v) => v > above && v <= max).map((v) => [v, v === o.classic ? t("{n} · klasik", { n: v }) : String(v)]);
}
// "12, 24 27" -> [12, 24, 27]; null bila tidak valid
export function parsePresets(text) {
  const parts = String(text).split(/[\s,;]+/).filter(Boolean);
  if (!parts.length || parts.some((p) => !/^\d+$/.test(p))) return null;
  const list = [...new Set(parts.map(Number))].sort((a, b) => a - b);
  return list.length <= 8 && list.every((v) => v >= 1 && v <= 500) ? list : null;
}
