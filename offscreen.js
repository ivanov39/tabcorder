// Offscreen-документ: захват вкладки, микширование звука и MediaRecorder.
// Здесь доступен только chrome.runtime, поэтому файл сохраняет service worker.

const MIME_CANDIDATES = {
  mp4: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'],
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
};

let session = null;
let lastBlobUrl = null;

function pickMimeType(format) {
  const order = format === 'mp4' ? ['mp4', 'webm'] : ['webm', 'mp4'];
  for (const key of order) {
    const type = MIME_CANDIDATES[key].find((t) => MediaRecorder.isTypeSupported(t));
    if (type) return type;
  }
  return '';
}

function buildFilename(mimeType) {
  const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp =
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  return `tab-recording-${stamp}.${ext}`;
}

// Включает/выключает микрофон. При выключении устройство освобождается,
// чтобы погас системный индикатор записи. Возвращает текст ошибки или null.
async function setMic(on) {
  const s = session;
  if (on && !s.micStream) {
    try {
      s.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return e.name === 'NotAllowedError'
        ? 'Нет доступа к микрофону'
        : `Микрофон недоступен: ${e.message || e.name}`;
    }
    s.micSource = s.ctx.createMediaStreamSource(s.micStream);
    s.micSource.connect(s.dest);
  } else if (!on && s.micStream) {
    s.micSource.disconnect();
    s.micStream.getTracks().forEach((t) => t.stop());
    s.micStream = null;
    s.micSource = null;
  }
  return null;
}

async function start({ streamId, tabAudio, mic, format }) {
  if (session) throw new Error('Запись уже идёт');

  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const tabStream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: source },
    video: { mandatory: { ...source, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } },
  });

  const ctx = new AudioContext();
  await ctx.resume();
  const dest = ctx.createMediaStreamDestination();
  const tabSource = ctx.createMediaStreamSource(tabStream);

  // Захват глушит вкладку — возвращаем её звук в колонки.
  tabSource.connect(ctx.destination);

  // В запись звук вкладки идёт через gain: 1 — пишем, 0 — нет.
  const tabGain = ctx.createGain();
  tabGain.gain.value = tabAudio ? 1 : 0;
  tabSource.connect(tabGain).connect(dest);

  session = { ctx, dest, tabStream, tabGain, micStream: null, micSource: null, chunks: [] };
  const s = session;

  const micError = mic ? await setMic(true) : null;

  // Аудиодорожка есть в файле всегда (при выключенных источниках — тишина),
  // поэтому источники можно переключать прямо во время записи.
  const recStream = new MediaStream([
    ...tabStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);
  const mimeType = pickMimeType(format);
  const recorder = new MediaRecorder(recStream, mimeType ? { mimeType } : undefined);
  s.recorder = recorder;

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) s.chunks.push(e.data);
  };
  recorder.onerror = (e) => {
    s.error = e.error?.message || 'Ошибка записи';
    stop();
  };
  recorder.onstop = () => finish(s);

  // Вкладку закрыли или захват прервался — сохраняем то, что успели записать.
  tabStream.getVideoTracks()[0].addEventListener('ended', () => stop());

  recorder.start(1000);
  return { micError };
}

function stop() {
  if (session?.recorder && session.recorder.state !== 'inactive') {
    session.recorder.stop();
  }
}

async function finish(s) {
  const mimeType = s.recorder.mimeType || 'video/webm';
  s.tabStream.getTracks().forEach((t) => t.stop());
  s.micStream?.getTracks().forEach((t) => t.stop());
  await s.ctx.close().catch(() => {});
  session = null;

  const message = { target: 'background', type: 'recorded' };
  if (s.error) message.error = s.error;

  if (s.chunks.length) {
    const blob = new Blob(s.chunks, { type: mimeType.split(';')[0] });
    if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
    lastBlobUrl = URL.createObjectURL(blob);
    message.url = lastBlobUrl;
    message.filename = buildFilename(mimeType);
  } else if (!message.error) {
    message.error = 'Запись пуста';
  }
  chrome.runtime.sendMessage(message);
}

async function toggle({ tabAudio, mic }) {
  if (!session) throw new Error('Запись не идёт');
  session.tabGain.gain.value = tabAudio ? 1 : 0;
  return { micError: await setMic(mic) };
}

function release() {
  if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
  lastBlobUrl = null;
}

const handlers = {
  start,
  toggle,
  stop: async () => {
    if (!session) throw new Error('Запись не идёт');
    stop();
  },
  release: async () => release(),
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;
  const handler = handlers[msg.type];
  if (!handler) return;
  handler(msg).then(
    (res) => sendResponse(res ?? {}),
    (e) => sendResponse({ error: e?.message || String(e) }),
  );
  return true;
});
