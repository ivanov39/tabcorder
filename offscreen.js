// Offscreen document: tab capture, audio mixing and MediaRecorder.
// Only chrome.runtime is available here, so the service worker saves the file
// and errors are reported as { key, detail } objects (key is a message name
// from _locales) to be translated by the popup.

const MIME_CANDIDATES = {
  mp4: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'],
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
};

// How often the data accumulated in memory is flushed to disk.
const FLUSH_INTERVAL_MS = 5 * 60 * 1000;

let session = null;
// Finished recordings that are still being downloaded: { url, dirName }.
let pending = [];

function appError(key, detail) {
  return { key, detail };
}

function toErrorPayload(e) {
  if (e?.key) return { key: e.key, detail: e.detail };
  return { key: 'errUnknown', detail: e?.message || String(e) };
}

// --- Temporary files (Origin Private File System) ---------------------------
// Each recording is written to its own directory as parts part-00000,
// part-00001, ... One part holds the data of one flush interval. Separate parts
// are used instead of a single appended file because createWritable() copies
// the whole existing file on every append.

// Removes directories left over from previous recordings (e.g. after a crash).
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
    // Disk storage is unavailable — the whole recording stays in memory.
    console.warn('Temporary storage is unavailable:', e);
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
    // The write failed (e.g. out of disk space) — put the data back in memory
    // in the original order; the next attempt will write it again.
    console.warn('Failed to flush the recording to disk:', e);
    s.chunks = [...chunks, ...s.chunks];
  }
}

// Flushes run strictly one after another so that parts stay in order.
function scheduleFlush(s) {
  s.flushChain = s.flushChain.then(() => flushToDisk(s));
  return s.flushChain;
}

// --- Recording ---------------------------------------------------------------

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

// Turns the microphone on or off. When turned off the device is released so
// that the system recording indicator goes out. Returns an error or null.
async function setMic(on) {
  const s = session;
  if (on && !s.micStream) {
    try {
      s.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return e.name === 'NotAllowedError'
        ? appError('errMicDenied')
        : appError('errMicUnavailable', e.message || e.name);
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
  if (session) throw appError('errAlreadyRecording');

  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const tabStream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: source },
    video: { mandatory: { ...source, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } },
  });

  const ctx = new AudioContext();
  await ctx.resume();
  const dest = ctx.createMediaStreamDestination();
  const tabSource = ctx.createMediaStreamSource(tabStream);

  // Capturing mutes the tab — route its audio back to the speakers.
  tabSource.connect(ctx.destination);

  // Tab audio reaches the recording through a gain node: 1 — recorded, 0 — not.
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
    chunks: [], // data not yet flushed to disk
    parts: [], // handles of the temporary files already written
    dir: null,
    dirName: null,
    flushChain: Promise.resolve(),
    flushTimer: null,
  };
  const s = session;
  Object.assign(s, await createTempDir());

  const micError = mic ? await setMic(true) : null;

  // The file always has an audio track (silence when all sources are off),
  // which is what allows toggling the sources while recording.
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
    s.error = appError('errRecording', e.error?.message || '');
    stop();
  };
  recorder.onstop = () => finish(s);

  // The tab was closed or the capture was interrupted — save what we have.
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
  await s.flushChain; // wait for a flush that may be running at stop time
  session = null;

  const message = { target: 'background', type: 'recorded' };
  if (s.error) message.error = s.error;

  try {
    // A File from OPFS references data on disk, so the final Blob does not
    // load the flushed parts back into memory.
    const files = await Promise.all(s.parts.map((h) => h.getFile()));
    const pieces = [...files, ...s.chunks];
    if (pieces.length) {
      const blob = new Blob(pieces, { type: mimeType.split(';')[0] });
      const url = URL.createObjectURL(blob);
      pending.push({ url, dirName: s.dirName });
      message.url = url;
      message.filename = buildFilename(mimeType);
    } else if (!message.error) {
      message.error = appError('errEmpty');
    }
  } catch (e) {
    message.error = appError('errAssemble', e.message || String(e));
  }
  if (!message.url) await removeTempDir(s.dirName);
  chrome.runtime.sendMessage(message);
}

async function toggle({ tabAudio, mic }) {
  if (!session) throw appError('errNotRecording');
  session.tabGain.gain.value = tabAudio ? 1 : 0;
  return { micError: await setMic(mic) };
}

// The file has been downloaded — release the Blob and delete the temporary files.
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
    if (!session) throw appError('errNotRecording');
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
    (e) => sendResponse({ error: toErrorPayload(e) }),
  );
  return true;
});
