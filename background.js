// Service worker: keeps the state, manages the offscreen document and saves the file.
// The recording itself lives in offscreen.html, which stays loaded while recording.
//
// Errors are passed around as { key, detail } objects, where key is a message
// name from _locales; the popup translates them.

const OFFSCREEN_URL = 'offscreen.html';
const IDLE_STATE = { recording: false };

function appError(key, detail) {
  return { key, detail };
}

function toErrorPayload(e) {
  if (e?.key) return { key: e.key, detail: e.detail };
  return { key: 'errUnknown', detail: e?.message || String(e) };
}

async function getState() {
  const { state } = await chrome.storage.session.get('state');
  return state ?? IDLE_STATE;
}

async function setState(state) {
  await chrome.storage.session.set({ state });
  await chrome.action.setBadgeText({ text: state.recording ? 'REC' : '' });
  if (state.recording) {
    await chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
  }
}

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  return contexts.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA'],
    justification: 'Recording tab video, tab audio and the microphone',
  });
}

async function closeOffscreenIfIdle() {
  const state = await getState();
  if (state.recording) return;
  if (await hasOffscreen()) await chrome.offscreen.closeDocument();
}

function toOffscreen(message) {
  return chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
}

// Releases the recording Blob and its temporary files, then closes the offscreen document.
async function releaseOffscreen() {
  try {
    await toOffscreen({ type: 'release' });
  } catch {}
  await closeOffscreenIfIdle();
}

async function start({ streamId, tabId, tabAudio, mic, format }) {
  const state = await getState();
  if (state.recording) throw appError('errAlreadyRecording');

  await ensureOffscreen();
  const res = await toOffscreen({ type: 'start', streamId, tabAudio, mic, format });
  if (res?.error) {
    await closeOffscreenIfIdle();
    throw res.error;
  }

  await setState({
    recording: true,
    startedAt: Date.now(),
    tabId,
    tabAudio,
    mic: mic && !res.micError,
  });
  return { micError: res.micError };
}

async function stop() {
  try {
    const res = await toOffscreen({ type: 'stop' });
    if (res?.error) throw res.error;
  } catch (e) {
    // The offscreen document is gone (e.g. crashed) — reset the state.
    await setState(IDLE_STATE);
    throw e;
  }
  // The state is reset when the offscreen document sends 'recorded'.
}

async function toggle({ tabAudio, mic }) {
  const state = await getState();
  if (!state.recording) return {};
  const res = await toOffscreen({ type: 'toggle', tabAudio, mic });
  if (res?.error) throw res.error;
  await setState({ ...state, tabAudio, mic: mic && !res.micError });
  return { micError: res.micError };
}

// The offscreen document finished recording (Stop was pressed or the tab was closed).
async function recorded({ url, filename, error }) {
  await setState(error ? { ...IDLE_STATE, error } : IDLE_STATE);
  if (!url) {
    await closeOffscreenIfIdle();
    return;
  }
  try {
    const downloadId = await chrome.downloads.download({ url, filename, saveAs: false });
    await chrome.storage.session.set({ downloadId });
  } catch (e) {
    await setState({ ...IDLE_STATE, error: appError('errSaveFailed', e?.message || String(e)) });
    await releaseOffscreen();
  }
}

const handlers = { start, stop, toggle, recorded };

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'background') return;
  const handler = handlers[msg.type];
  if (!handler) return;
  handler(msg).then(
    (res) => sendResponse(res ?? {}),
    (e) => sendResponse({ error: toErrorPayload(e) }),
  );
  return true;
});

// The recording Blob lives in the offscreen document, so it is closed only
// after the file has been fully saved.
chrome.downloads.onChanged.addListener(async (delta) => {
  const st = delta.state?.current;
  if (st !== 'complete' && st !== 'interrupted') return;
  const { downloadId } = await chrome.storage.session.get('downloadId');
  if (delta.id !== downloadId) return;
  await chrome.storage.session.remove('downloadId');
  await releaseOffscreen();
});
