const PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2"/></svg>';

function duration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

async function attachEarpiece(audio) {
  if (typeof audio.setSinkId !== 'function' || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const receiver = devices.find((device) => device.kind === 'audiooutput' && /earpiece|receiver|telefon|handset/i.test(device.label));
    if (receiver) await audio.setSinkId(receiver.deviceId);
  } catch {}
}

function attachProximity(audio, onChange) {
  if (!('ondeviceproximity' in window)) return () => {};
  let near = false;
  const handler = (event) => {
    const close = Number(event.value) < Number(event.min || 0) + 2;
    if (close === near) return;
    near = close;
    if (onChange) onChange(near);
    if (close) {
      audio.play().catch(() => {});
    } else if (!audio.paused) {
      audio.pause();
    }
  };
  window.addEventListener('deviceproximity', handler);
  return () => window.removeEventListener('deviceproximity', handler);
}

export function createVoiceNote(vn, options = {}) {
  const node = document.createElement('div');
  node.className = 'vn';
  node.dataset.vnId = vn.id || '';

  const audio = new Audio(vn.url);
  audio.preload = 'metadata';
  audio.className = 'vn-audio';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'vn-play';
  button.setAttribute('aria-label', 'Putar pesan suara');
  button.innerHTML = PLAY;

  const main = document.createElement('div');
  main.className = 'vn-main';

  const bars = document.createElement('div');
  bars.className = 'vn-bars';
  bars.setAttribute('role', 'slider');
  bars.setAttribute('aria-label', 'Posisi pemutaran');
  bars.tabIndex = 0;
  const wave = Array.isArray(vn.waveform) && vn.waveform.length ? vn.waveform : Array.from({ length: 48 }, () => 0.35);
  const spans = wave.map((value) => {
    const bar = document.createElement('span');
    bar.style.height = `${Math.max(12, Math.round(value * 100))}%`;
    bars.append(bar);
    return bar;
  });

  const meta = document.createElement('div');
  meta.className = 'vn-meta';
  const time = document.createElement('span');
  time.className = 'vn-time';
  time.textContent = duration(vn.durationMs || 0);
  const speed = document.createElement('button');
  speed.type = 'button';
  speed.className = 'vn-speed';
  speed.textContent = '1x';
  speed.setAttribute('aria-label', 'Kecepatan putar');
  const label = document.createElement('span');
  label.className = 'vn-label';
  label.textContent = 'Pesan suara';
  meta.append(label, time, speed);

  main.append(bars, meta);
  node.append(button, main);
  node.append(audio);

  const paint = () => {
    const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
    const active = Math.round(ratio * spans.length);
    spans.forEach((span, index) => span.classList.toggle('on', index < active));
    time.textContent = `${duration(audio.currentTime * 1000)} / ${duration((audio.duration || (vn.durationMs || 0) / 1000) * 1000)}`;
    if (bars.setAttribute) bars.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  };

  button.addEventListener('click', () => {
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  });
  audio.addEventListener('play', () => { button.innerHTML = PAUSE; button.setAttribute('aria-label', 'Jeda pesan suara'); attachEarpiece(audio); });
  audio.addEventListener('pause', () => { button.innerHTML = PLAY; button.setAttribute('aria-label', 'Putar pesan suara'); });
  audio.addEventListener('timeupdate', paint);
  audio.addEventListener('ended', () => { audio.currentTime = 0; paint(); });
  audio.addEventListener('loadedmetadata', paint);

  const seek = (event) => {
    const rect = bars.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    if (Number.isFinite(audio.duration)) audio.currentTime = ratio * audio.duration;
    paint();
  };
  bars.addEventListener('click', seek);
  bars.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 5 : -5;
    audio.currentTime = Math.min(audio.duration || 0, Math.max(0, audio.currentTime + step));
  });

  speed.addEventListener('click', () => {
    const next = audio.playbackRate === 1 ? 1.5 : audio.playbackRate === 1.5 ? 2 : 1;
    audio.playbackRate = next;
    speed.textContent = `${next}x`;
  });

  const detach = attachProximity(audio, (near) => node.classList.toggle('near', near));
  const destroy = () => { try { audio.pause(); } catch {} detach(); node.remove(); };
  if (options.transcript) node.title = options.transcript;
  return { node, audio, destroy };
}
