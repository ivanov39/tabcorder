// Offscreen-документ: захват вкладки, микширование звука и MediaRecorder.
// Здесь доступен только chrome.runtime, поэтому файл сохраняет service worker.

const MIME_CANDIDATES = {
  mp4: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'],
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
};

// Раз в столько миллисекунд накопленные в памяти данные сбрасываются на диск.
const FLUSH_INTERVAL_MS = 5 * 60 * 1000;

let session = null;
// Готовые записи, которые ещё скачиваются: { url, dirName }.
let pending = [];

// --- Временные файлы (Origin Private File System) ---------------------------
// Каждая запись пишется в свой каталог частями part-00000, part-00001, ...
// Одна часть = данные за один интервал сброса. Отдельные части вместо одного
// дописываемого файла — потому что createWritable() при дозаписи каждый раз
// копирует весь существующий файл.

// Удаляет каталоги, оставшиеся от прошлых записей (например, после сбоя).
async function removeStaleDirs(root) {
  for await (const name of root.keys()) {
    if (pending.some((p) => p.dirName === name)) continue;
    await root.removeEntry(name, { recursive: true }).catch(() => {});
  }
}

async function createTempDir() {
  try {
    const root = await navigator.storage.getDirectory();
    await removeStaleDirs(root);
    const dirName = `rec-${Date.now()}`;
    const dir = await root.getDirectoryHandle(dirName, { create: true });
    return { dir, dirName };
  } catch (e) {
    // Диск недоступен — запись целиком останется в памяти.
    console.warn('Временное хранилище недоступно:', e);
    return { dir: null, dirName: null };
  }
}

async function removeTempDir(dirName) {
  if (!dirName) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(dirName, { recursive: true });
  } catch {}
}

async function flushToDisk(s) {
  if (!s.dir || !s.chunks.length) return;
  const chunks = s.chunks;
  s.chunks = [];
  try {
    const name = `part-${String(s.parts.length).padStart(5, '0')}`;
    const handle = await s.dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(new Blob(chunks));
    await writable.close();
    s.parts.push(handle);
  } catch (e) {
    // Не удалось записать (например, кончилось место) — возвращаем данные
    // в память в исходном порядке, следующая попытка запишет их снова.
    console.warn('Не удалось сбросить запись на диск:', e);
    s.chunks = [...chunks, ...s.chunks];
  }
}

// Сбросы выполняются строго по очереди, чтобы части не перепутались.
function scheduleFlush(s) {
  s.flushChain = s.flushChain.then(() => flushToDisk(s));
  return s.flushChain;
}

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

  session = {
    ctx,
    dest,
    tabStream,
    tabGain,
    micStream: null,
    micSource: null,
    chunks: [], // данные, ещё не сброшенные на диск
    parts: [], // хэндлы уже записанных временных файлов
    dir: null,
    dirName: null,
    flushChain: Promise.resolve(),
    flushTimer: null,
  };
  const s = session;
  Object.assign(s, await createTempDir());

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
  s.flushTimer = setInterval(() => scheduleFlush(s), FLUSH_INTERVAL_MS);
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
  clearInterval(s.flushTimer);
  await s.flushChain; // дожидаемся сброса, если он шёл в момент остановки
  session = null;

  const message = { target: 'background', type: 'recorded' };
  if (s.error) message.error = s.error;

  try {
    // File из OPFS ссылается на данные на диске, поэтому итоговый Blob
    // не загружает сброшенные части обратно в память.
    const files = await Promise.all(s.parts.map((h) => h.getFile()));
    const pieces = [...files, ...s.chunks];
    if (pieces.length) {
      const blob = new Blob(pieces, { type: mimeType.split(';')[0] });
      const url = URL.createObjectURL(blob);
      pending.push({ url, dirName: s.dirName });
      message.url = url;
      message.filename = buildFilename(mimeType);
    } else if (!message.error) {
      message.error = 'Запись пуста';
    }
  } catch (e) {
    message.error = `Не удалось собрать запись: ${e.message || e}`;
  }
  if (!message.url) await removeTempDir(s.dirName);
  chrome.runtime.sendMessage(message);
}

async function toggle({ tabAudio, mic }) {
  if (!session) throw new Error('Запись не идёт');
  session.tabGain.gain.value = tabAudio ? 1 : 0;
  return { micError: await setMic(mic) };
}

// Файл скачан — освобождаем Blob и удаляем временные файлы.
async function release() {
  const done = pending;
  pending = [];
  for (const { url, dirName } of done) {
    URL.revokeObjectURL(url);
    await removeTempDir(dirName);
  }
}

const handlers = {
  start,
  toggle,
  stop: async () => {
    if (!session) throw new Error('Запись не идёт');
    stop();
  },
  release,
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
