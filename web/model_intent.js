// Detects when a chat prompt is asking for a 3D model so the viewport can open
// before the model answers. Kept free of DOM access so it can be unit tested.

const STRONG = [
  /\b3-?d\b/i,
  /\bsculta\b/i,
  /\bstl\b/i,
  /\bglb\b/i,
  /\bgltf\b/i,
  /\bobj\b/i,
  /\bstep\s*(file|format)\b/i,
  /\bcad\b/i,
  /\bmesh(es)?\b/i,
  /roda\s*gigi/i,
  /\bgear(s|box)?\b/i,
  /\bcasing\b/i,
  /\bbraket\b/i,
  /\bbracket\b/i,
  /\bhousing\b/i,
  /\bcoupling\b/i,
  /\bflange\b/i,
  /\bimpeller\b/i,
  /\bprintable\b/i,
  /3d\s*(print|printer|cetak)/i,
];

const CREATE = /\b(buat|buatkan|bikin|bikinin|generate|render|desain|design|create|model(modelkan|ing)?|konversi|convert|export|ekspor)\b/i;
const MODEL_WORD = /\b(model|mesin|part|komponen|objek|object|shape|bentuk)\b/i;
const NOT_3D = /\b(model\s+(ai|llm|bahasa|language|ganti|provider|openai|groq|nvidia|openrouter|data|database|db|sql|tabel|table|schema|relasi|erd)|ganti\s+model|pilih\s+model|switch\s+model)\b/i;

export function isModelIntent(text, options = {}) {
  const prompt = String(text || '').trim();
  if (!prompt) return Boolean(options.chip);
  if (options.chip) return true;
  if (NOT_3D.test(prompt)) return false;
  if (STRONG.some((pattern) => pattern.test(prompt))) return true;
  return MODEL_WORD.test(prompt) && CREATE.test(prompt);
}

export const MODEL_INTENT_KEYWORDS = STRONG;
