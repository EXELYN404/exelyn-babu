import { useEffect, useRef } from 'preact/hooks';
import Glyph from './glyphs.jsx';

export function VoiceWave({ analyser, active, listening }) {
  const canvas = useRef(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return undefined;
    const ctx = element.getContext('2d');
    let frame = 0;
    let tick = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      tick += 0.08;
      const ratio = window.devicePixelRatio || 1;
      const width = element.clientWidth || 1;
      const height = element.clientHeight || 1;
      if (element.width !== Math.floor(width * ratio) || element.height !== Math.floor(height * ratio)) {
        element.width = Math.floor(width * ratio);
        element.height = Math.floor(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const bars = 34;
      const gap = 2;
      const barWidth = Math.max(1, (width - gap * (bars - 1)) / bars);
      let data = null;
      if (analyser && active) {
        data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
      }
      ctx.fillStyle = listening ? 'rgba(150,232,255,.95)' : 'rgba(185,240,255,.82)';
      for (let i = 0; i < bars; i += 1) {
        let level = 0;
        if (data && data.length) {
          const index = Math.floor((i / bars) * data.length * 0.72);
          level = data[index] / 255;
        } else if (active) {
          level = 0.18 + Math.abs(Math.sin(tick + i * 0.62)) * 0.42;
        } else {
          level = 0.1 + Math.abs(Math.sin(tick * 0.35 + i * 0.4)) * 0.08;
        }
        const barHeight = Math.max(2, level * height * 0.9);
        const x = i * (barWidth + gap);
        const y = (height - barHeight) / 2;
        ctx.globalAlpha = active ? 0.95 : 0.42;
        ctx.fillRect(x, y, barWidth, barHeight);
      }
      ctx.globalAlpha = 1;
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [analyser, active, listening]);
  return <canvas ref={canvas} class="ex-voice-wave" aria-hidden="true" />;
}

export function VoiceDock({ state, onEnable, onTalk, onStop, onTest, onDisable }) {
  const enabled = Boolean(state.enabled);
  const speaking = Boolean(state.speaking);
  const listening = Boolean(state.listening);
  const label = !enabled
    ? 'Asisten suara'
    : speaking
      ? 'Exelyn berbicara'
      : listening
        ? 'Mendengarkan…'
        : 'Siap · tepuk 2x';
  return (
    <div class={`ex-voice ${speaking ? 'is-speaking' : ''} ${listening ? 'is-listening' : ''} ${enabled ? 'is-on' : ''}`}>
      <div class="ex-voice-status">
        <i />
        <div><span>{label}</span><small>{state.message || (enabled ? 'Ucapkan atau ketik jawaban Anda' : 'Klik Aktifkan untuk memulai')}</small></div>
      </div>
      <VoiceWave analyser={state.analyser} active={speaking || listening} listening={listening} />
      <div class="ex-voice-actions">
        {!enabled ? <button type="button" class="is-wide" onClick={onEnable} title="Aktifkan asisten suara"><Glyph name="mic" size={15} /><span>Aktifkan</span></button> : null}
        {enabled ? <button type="button" class={listening ? 'is-active' : ''} onClick={onTalk} title="Bicara"><Glyph name="mic" size={15} /></button> : null}
        <button type="button" onClick={onTest} title="Tes suara" disabled={!enabled}><Glyph name="play" size={13} /></button>
        {enabled ? <button type="button" onClick={speaking || listening ? onStop : onDisable} title={speaking || listening ? 'Hentikan' : 'Matikan asisten'}><Glyph name={speaking || listening ? 'stop' : 'close'} size={13} /></button> : null}
      </div>
    </div>
  );
}
