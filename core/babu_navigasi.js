'use strict';

const babuMind = require('./babu_mind');

// ── Profil Respons ──────────────────────────────────────────
// Six conversation modes, auto-selected from the user's mood and input
const PROFILES = {
  santai: {
    name: 'santai',
    style: 'Ngomong santai kayak temen akrab. Pakai gue-lo. Boleh bercanda.',
    maxTokens: 300,
    temp: 0.8,
  },
  serius: {
    name: 'serius',
    style: 'Profesional tapi tetap hangat. Jelas, directly to poin.',
    maxTokens: 400,
    temp: 0.5,
  },
  singkat: {
    name: 'singkat',
    style: 'Answer in 1-2 sentences. Do not ramble. The user is not in the mood.',
    maxTokens: 120,
    temp: 0.3,
  },
  hangat: {
    name: 'hangat',
    style: 'Lembut, suportif, kasih semangat. User more curhat/lelah.',
    maxTokens: 350,
    temp: 0.9,
  },
  teknis: {
    name: 'teknis',
    style: 'Akurat, detail, can kasih code. User more coding/debugging.',
    maxTokens: 600,
    temp: 0.3,
  },
  penasaran: {
    name: 'penasaran',
    style: 'many nanya balik, eksploratif. User more eksplorasi ide.',
    maxTokens: 350,
    temp: 0.85,
  },
};

// ── Deteksi intent & mood ───────────────────────────────────
function route(input) {
  const emotion = babuMind.load
    ? babuMind.load().emotion
    : { tension: 0, connection: 0.5, energy: 0.8 };
  const moodDesc = babuMind.describeEmotion
    ? babuMind.describeEmotion()
    : 'normal';

  // 1. Deteksi TEKNIS
  const techPatterns =
    /\b(buat|bikin|script|code|app|error|bug|fix|debug|install|npm|node|git|api| fungsi|class|module)\b/i;
  if (techPatterns.test(input)) {
    return { profile: 'teknis', ...PROFILES.teknis, mood: moodDesc };
  }

  // 2. Deteksi CURHAT / LELAH
  const curhatPatterns =
    /\b(capek|lelah|sedih|bete|bosan|galau|kesel|marah|kecewa|pusing|mumet|penat|stres)\b/i;
  if (curhatPatterns.test(input) || emotion.energy < 0.25) {
    return { profile: 'hangat', ...PROFILES.hangat, mood: moodDesc };
  }

  // 3. Deteksi FRUSTRASI
  if (
    emotion.tension > 0.5 ||
    /\b(anjir|anjay|buset|wkwk|sabar|timeout|lama banget|lemot|gagal mulu)\b/i.test(
      input
    )
  ) {
    return { profile: 'singkat', ...PROFILES.singkat, mood: moodDesc };
  }

  // 4. Deteksi EKSPLORASI / IDE
  const explorePatterns =
    /\b(gimana kalo|kayaknya|coba|ide|rencana|pengen|mau|coba|kira.kira|menurut lu)\b/i;
  if (explorePatterns.test(input) && emotion.tension < 0.4) {
    return { profile: 'penasaran', ...PROFILES.penasaran, mood: moodDesc };
  }

  // 5. Deteksi AKRAB
  if (emotion.connection > 0.6 && emotion.tension < 0.3) {
    return { profile: 'santai', ...PROFILES.santai, mood: moodDesc };
  }

  // 6. Default — SERIUS (profesional tapi hangat)
  return { profile: 'serius', ...PROFILES.serius, mood: moodDesc };
}

// ── Build context injection ─────────────────────────────────
function buildContext(input) {
  const routeResult = route(input);
  const beliefs = babuMind.getBeliefs(null, 0.4);
  const memories = babuMind.recallMemory(input, 3);
  const predictions = babuMind.predictNextAction();

  const context = {
    profile: routeResult.profile,
    style: routeResult.style,
    mood: routeResult.mood,
    temp: routeResult.temp,
    maxTokens: routeResult.maxTokens,
    beliefs: beliefs
      .map((b) => `${b.dimension}: ${b.value} (${b.confidence}%)`)
      .join(' | '),
    memories: memories.map((m) => m.text).join(' | '),
    predictions: predictions.join(' | '),
  };

  return context;
}

// ── Generate system prompt injection ────────────────────────
function injectStyle(profile) {
  const lines = [
    `## GAYA NGOMONG: ${profile.name.toUpperCase()}`,
    `Style: ${profile.style}`,
    `Mood user: ${profile.mood}`,
  ];

  if (profile.name === 'hangat') {
    lines.push(
      'The user needs support — do not judge, do not jump to solutions, just listen.'
    );
  }
  if (profile.name === 'singkat') {
    lines.push(
      'User more ga sabaran — jawab CEPET, jangan many tanya balik.'
    );
  }
  if (profile.name === 'teknis') {
    lines.push(
      'The user is in technical mode — give accurate answers and code when needed.'
    );
  }
  if (profile.name === 'penasaran') {
    lines.push(
      'User more eksplorasi — bantu dia explore, tanya balik create gali more inside.'
    );
  }

  return lines.join('\n');
}

module.exports = { route, buildContext, injectStyle, PROFILES };
