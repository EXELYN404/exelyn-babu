const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export async function createHandTracker({ video, canvas, deviceId = '', onGesture = () => {}, onStatus = () => {} }) {
  onStatus('Memuat model hand tracking…');
  const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.55,
  });
  let landmarker;
  try {
    landmarker = await HandLandmarker.createFromOptions(vision, options('GPU'));
  } catch {
    landmarker = await HandLandmarker.createFromOptions(vision, options('CPU'));
  }
  onStatus('Meminta izin kamera…');
  const videoConstraints = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } };
  if (deviceId) videoConstraints.deviceId = { exact: deviceId };
  else videoConstraints.facingMode = 'user';
  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const ctx = canvas.getContext('2d');
  let frame = 0;
  let lastVideoTime = -1;
  let lastPalm = null;
  let lastPalmAt = 0;
  let prevPinch = null;
  let lastSwipe = 0;
  let fistSince = 0;
  let lastReset = 0;
  let lastLabel = '';

  function draw(landmarks) {
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    if (!landmarks) return;
    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.strokeStyle = 'rgba(255,255,255,.72)';
    ctx.fillStyle = 'rgba(255,255,255,.95)';
    ctx.lineWidth = Math.max(2, width / 280);
    for (const [a, b] of CONNECTIONS) {
      ctx.beginPath();
      ctx.moveTo(landmarks[a].x * width, landmarks[a].y * height);
      ctx.lineTo(landmarks[b].x * width, landmarks[b].y * height);
      ctx.stroke();
    }
    for (const point of landmarks) {
      ctx.beginPath();
      ctx.arc(point.x * width, point.y * height, Math.max(2.4, width / 170), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function label(value) {
    if (value === lastLabel) return;
    lastLabel = value;
    onStatus(value);
  }

  function step() {
    frame = requestAnimationFrame(step);
    if (video.readyState < 2 || !video.videoWidth) return;
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    let result;
    try { result = landmarker.detectForVideo(video, performance.now()); } catch { return; }
    const landmarks = result?.landmarks?.[0];
    draw(landmarks);
    if (!landmarks) {
      prevPinch = null;
      lastPalm = null;
      fistSince = 0;
      label('Tangan tidak terlihat');
      return;
    }
    const now = performance.now();
    const scale = Math.max(0.001, distance(landmarks[0], landmarks[9]));
    const pinch = distance(landmarks[4], landmarks[8]) / scale;
    const extended = [8, 12, 16, 20].filter((tip, index) => {
      const pip = [6, 10, 14, 18][index];
      return distance(landmarks[tip], landmarks[0]) > distance(landmarks[pip], landmarks[0]) * 1.12;
    }).length;
    const palm = { x: (landmarks[0].x + landmarks[5].x + landmarks[9].x + landmarks[13].x + landmarks[17].x) / 5, y: (landmarks[0].y + landmarks[5].y + landmarks[9].y + landmarks[13].y + landmarks[17].y) / 5 };

    if (pinch < 0.58) {
      if (prevPinch != null) {
        const factor = Math.exp((pinch - prevPinch) * 6.5);
        if (Math.abs(factor - 1) > 0.004) onGesture({ type: 'zoom', factor: clamp(factor, 0.88, 1.12) });
      }
      prevPinch = pinch;
      lastPalm = null;
      fistSince = 0;
      label('Cubit · zoom');
      return;
    }
    prevPinch = null;

    if (extended <= 1) {
      if (!fistSince) fistSince = now;
      lastPalm = null;
      if (now - fistSince > 650 && now - lastReset > 1800) {
        lastReset = now;
        fistSince = 0;
        onGesture({ type: 'reset' });
        label('Kepal · reset tampilan');
      } else {
        label('Kepal · tahan untuk reset');
      }
      return;
    }
    fistSince = 0;

    if (extended >= 3) {
      if (lastPalm && lastPalmAt) {
        const dt = Math.max(16, now - lastPalmAt);
        const dx = lastPalm.x - palm.x;
        const dy = palm.y - lastPalm.y;
        const speed = Math.abs(dx) / (dt / 1000);
        if (Math.abs(dx) > 0.18 && speed > 0.65 && now - lastSwipe > 1000) {
          lastSwipe = now;
          const value = dx > 0 ? 'real' : 'holo';
          onGesture({ type: 'mode', value });
          label(dx > 0 ? 'Usap kanan · Realistic' : 'Usap kiri · Hologram');
        } else if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
          onGesture({ type: 'orbit', dx: dx * 4.8, dy: dy * 3.6 });
          label('Telapak · putar model');
        }
      }
      lastPalm = palm;
      lastPalmAt = now;
      return;
    }

    lastPalm = null;
    label('Angkat telapak atau cubit');
  }

  frame = requestAnimationFrame(step);
  onStatus('Kamera aktif · cubit, telapak, usap, kepal');

  function dispose() {
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((track) => track.stop());
    try { landmarker.close(); } catch {}
  }

  return { dispose };
}
