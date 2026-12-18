const TTS_ENDPOINT = '/api/tts';
const TOKEN_KEY = 'exelyn.web.token';

function webToken() {
  try { return localStorage.getItem(TOKEN_KEY) || new URLSearchParams(location.search).get('token') || ''; } catch { return ''; }
}

export function timeGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 4 && hour < 11) return 'Selamat pagi';
  if (hour >= 11 && hour < 15) return 'Selamat siang';
  if (hour >= 15 && hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

export function buildGreeting({ model = '', activeFile = '', busy = false, online = false } = {}) {
  const now = new Date();
  const time = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const day = now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' });
  const pick = (items) => items[Math.floor(Math.random() * items.length)];
  const greeting = pick([
    timeGreeting(now),
    timeGreeting(now),
    `Halo, ${timeGreeting(now).toLowerCase()}`,
    `${timeGreeting(now)}, semoga harimu lancar`,
  ]);
  const clock = pick([
    `Sekarang ${day}, pukul ${time}.`,
    `Hari ini ${day}, jam ${time}.`,
    `Sudah pukul ${time} di hari ${day}.`,
    `${day}, pukul ${time}.`,
  ]);
  const details = [];
  if (busy) details.push(pick([
    'Saya sedang memproses tugas, tetapi tetap bisa mendengarkan.',
    'Ada tugas yang sedang berjalan; saya tetap siap mendengar.',
    'Saya masih bekerja di latar belakang, jadi silakan bicara.',
  ]));
  if (activeFile) details.push(pick([
    `File aktif ${activeFile.split('/').pop()}.`,
    `Kita sedang membuka ${activeFile.split('/').pop()}.`,
    `Fokus kita sekarang di ${activeFile.split('/').pop()}.`,
  ]));
  if (model) details.push(pick([
    `Model ${model.replace(/\.glb$/i, '')} siap.`,
    `${model.replace(/\.glb$/i, '')} sudah dimuat.`,
    `Preview ${model.replace(/\.glb$/i, '')} siap dipakai.`,
  ]));
  else details.push(pick([
    'Belum ada model yang dimuat.',
    'Viewport masih kosong, belum ada model.',
    'Saya belum melihat model di viewport.',
  ]));
  if (!online) details.push(pick([
    'Provider AI belum terhubung.',
    'Koneksi ke provider AI belum aktif.',
    'Model AI belum tersambung, tetapi workspace tetap bisa dipakai.',
  ]));
  const question = pick([
    'Mau mulai dari mana?',
    'Apa yang ingin kita kerjakan?',
    'Ada yang bisa saya bantu?',
    'Mau lanjut ke bagian mana?',
    'Silakan bicara atau ketik.',
  ]);
  return `${greeting}. ${pick(['Saya Exelyn.', 'Exelyn di sini.', 'Saya siap membantu.'])} ${clock} ${details.join(' ')} ${question}`.replace(/\s+/g, ' ').trim();
}

export async function modelGreeting({ model = '', activeFile = '', busy = false, online = false } = {}, timeoutMs = 1000) {
  const now = new Date();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/greeting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(webToken() ? { 'x-web-token': webToken() } : {}) },
      body: JSON.stringify({
        time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        day: now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' }),
        model,
        activeFile,
        busy,
        online,
      }),
      signal: controller.signal,
    });
    if (!response.ok) return '';
    const data = await response.json();
    return String(data.text || '').trim();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export function speechText(value = '') {
  return String(value)
    .replace(/```[\s\S]*?```/g, ' kode dilampirkan di layar. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
}

export function createAssistant({ onState = () => {}, onDoubleClap = () => {}, onTranscript = () => {} } = {}) {
  let context = null;
  let micStream = null;
  let micAnalyser = null;
  let activeAnalyser = null;
  let audioSource = null;
  let clapFrame = 0;
  let enabled = false;
  let speaking = false;
  let listening = false;
  let paused = false;
  let firstClap = 0;
  let lastPeak = 0;
  let noiseFloor = 0.012;
  let recognition = null;
  let recognitionFinal = '';
  let recognitionTimer = 0;
  let recognitionSent = false;
  let speakToken = 0;

  const emit = (message) => onState({
    enabled,
    speaking,
    listening,
    message,
    analyser: activeAnalyser,
  });

  function ensureContext() {
    if (!context) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('Browser ini tidak mendukung Web Audio.');
      context = new AudioCtx();
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
    return context;
  }

  function clapTick() {
    if (!micAnalyser || !enabled) return;
    clapFrame = requestAnimationFrame(clapTick);
    const data = new Uint8Array(micAnalyser.fftSize);
    micAnalyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      const value = (data[i] - 128) / 128;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / data.length);
    const now = performance.now();
    if (!paused && !speaking && !listening) {
      if (rms > Math.max(0.11, noiseFloor * 5.5) && now - lastPeak > 110) {
        lastPeak = now;
        if (firstClap && now - firstClap > 120 && now - firstClap < 900) {
          firstClap = 0;
          emit('Tepukan terdeteksi. Asisten aktif.');
          onDoubleClap();
        } else {
          firstClap = now;
          emit('Satu tepukan. Tepuk sekali lagi.');
        }
      }
      if (rms < 0.035) noiseFloor = noiseFloor * 0.97 + rms * 0.03;
    }
  }

  async function enable() {
    if (enabled) return true;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Mikrofon tidak didukung browser ini.');
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      video: false,
    });
    ensureContext();
    const source = context.createMediaStreamSource(micStream);
    micAnalyser = context.createAnalyser();
    micAnalyser.fftSize = 1024;
    micAnalyser.smoothingTimeConstant = 0.25;
    source.connect(micAnalyser);
    activeAnalyser = micAnalyser;
    enabled = true;
    clapFrame = requestAnimationFrame(clapTick);
    emit('Asisten siap. Tepuk dua kali atau tekan mikrofon.');
    return true;
  }

  function disable() {
    enabled = false;
    if (recognition) {
      recognition.onend = null;
      try { recognition.stop(); } catch {}
      recognition = null;
    }
    listening = false;
    cancelAnimationFrame(clapFrame);
    clapFrame = 0;
    micStream?.getTracks().forEach((track) => track.stop());
    micStream = null;
    micAnalyser = null;
    activeAnalyser = null;
    emit('Asisten dinonaktifkan.');
  }

  function stopPlayback() {
    speakToken += 1;
    if (audioSource) {
      try { audioSource.stop(); } catch {}
      audioSource = null;
    }
    try { window.speechSynthesis?.cancel(); } catch {}
    speaking = false;
    activeAnalyser = micAnalyser;
  }

  function fallbackSpeak(text, resolve, reject) {
    if (!window.speechSynthesis) { reject(new Error('TTS tidak tersedia di browser ini.')); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const indonesian = voices.find((voice) => /^id[-_]ID/i.test(voice.lang));
    const female = voices.find((voice) => /^id[-_]ID/i.test(voice.lang) && /female|wanita|gadis|siti|damayanti/i.test(voice.name));
    utterance.voice = female || indonesian || voices.find((voice) => /female|wanita|zira|samantha/i.test(voice.name)) || null;
    utterance.lang = 'id-ID';
    utterance.rate = 0.98;
    utterance.pitch = 1.08;
    utterance.onstart = () => { speaking = true; emit('Berbicara…'); };
    utterance.onend = () => { speaking = false; activeAnalyser = micAnalyser; resolve(); emit('Siap mendengarkan.'); };
    utterance.onerror = (event) => { speaking = false; activeAnalyser = micAnalyser; emit('Suara browser tidak tersedia.'); reject(new Error(event.error || 'TTS gagal.')); };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  async function speak(text, options = {}) {
    const value = speechText(text);
    if (!value) return;
    stopPlayback();
    const token = speakToken;
    paused = true;
    emit('Menyiapkan suara…');
    try {
      const response = await fetch(TTS_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(webToken() ? { 'x-web-token': webToken() } : {}) },
        body: JSON.stringify({ text: value }),
      });
      if (!response.ok) throw new Error(`TTS ${response.status}`);
      const buffer = await response.arrayBuffer();
      if (token !== speakToken) return;
      const ctx = ensureContext();
      const decoded = await ctx.decodeAudioData(buffer);
      if (token !== speakToken) return;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      audioSource = source;
      activeAnalyser = analyser;
      speaking = true;
      emit('Berbicara…');
      await new Promise((resolve, reject) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (audioSource === source) audioSource = null;
          speaking = false;
          activeAnalyser = micAnalyser;
          resolve();
        };
        const timer = setTimeout(finish, Math.ceil(decoded.duration * 1000) + 1200);
        source.onended = finish;
        source.onerror = () => { clearTimeout(timer); reject(new Error('Audio gagal diputar.')); };
        source.start();
      });
      emit('Siap mendengarkan.');
      options.onEnd?.();
    } catch (error) {
      if (token !== speakToken) return;
      if (options.fallback === false) throw error;
      await new Promise((resolve, reject) => fallbackSpeak(value, resolve, reject)).catch(() => {});
      options.onEnd?.();
    } finally {
      paused = false;
    }
  }

  function listen(options = {}) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) throw new Error('Pengenalan suara tidak didukung. Silakan ketik pesan.');
    if (listening) return false;
    stopPlayback();
    recognition = new SpeechRecognition();
    recognition.lang = 'id-ID';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognitionFinal = '';
    recognitionSent = false;
    listening = true;
    paused = true;
    emit('Mendengarkan…');
    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i][0].transcript;
        if (event.results[i].isFinal) recognitionFinal += text;
        else interim += text;
      }
      if (interim) emit(`Mendengarkan… ${interim.trim()}`);
      if (recognitionFinal.trim()) {
        clearTimeout(recognitionTimer);
        recognitionTimer = setTimeout(() => {
          const value = recognitionFinal.trim();
          if (value && !recognitionSent) { recognitionSent = true; onTranscript(value); }
        }, 280);
      }
    };
    recognition.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') options.onError?.(new Error(event.error));
    };
    recognition.onend = () => {
      listening = false;
      paused = false;
      clearTimeout(recognitionTimer);
      const value = recognitionFinal.trim();
      if (value && !recognitionSent) { recognitionSent = true; onTranscript(value); }
      emit(value ? 'Pesan dikirim.' : 'Tidak ada suara. Coba lagi atau ketik.');
      options.onEnd?.(value);
    };
    recognition.start();
    return true;
  }

  function stopListening() {
    if (recognition) {
      try { recognition.stop(); } catch {}
      recognition = null;
    }
    listening = false;
    paused = false;
    emit('Berhenti mendengarkan.');
  }

  function stop() {
    stopListening();
    stopPlayback();
    paused = false;
    emit('Asisten siap.');
  }

  function dispose() {
    stop();
    disable();
  }

  return { enable, disable, speak, listen, stop, dispose, get enabled() { return enabled; }, get speaking() { return speaking; }, get listening() { return listening; } };
}
