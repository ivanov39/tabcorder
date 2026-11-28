// Service worker: хранит состояние, управляет offscreen-документом и сохраняет файл.
// Сама запись живёт в offscreen.html — он не выгружается, пока идёт запись.

const OFFSCREEN_URL = 'offscreen.html';
const IDLE_STATE = { recording: false };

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
    justification: 'Запись видео и звука вкладки, а также микрофона',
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

async function start({ streamId, tabId, tabAudio, mic, format }) {
  const state = await getState();
  if (state.recording) throw new Error('Запись уже идёт');

  await ensureOffscreen();
  const res = await toOffscreen({ type: 'start', streamId, tabAudio, mic, format });
  if (res?.error) {
    await closeOffscreenIfIdle();
    throw new Error(res.error);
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
    if (res?.error) throw new Error(res.error);
  } catch (e) {
    // Offscreen-документ пропал (например, упал) — сбрасываем состояние.
    await setState(IDLE_STATE);
    throw e;
  }
  // Состояние сбросится, когда offscreen пришлёт сообщение 'recorded'.
}

async function toggle({ tabAudio, mic }) {
  const state = await getState();
  if (!state.recording) return {};
  const res = await toOffscreen({ type: 'toggle', tabAudio, mic });
  if (res?.error) throw new Error(res.error);
  await setState({ ...state, tabAudio, mic: mic && !res.micError });
  return { micError: res.micError };
}

// Offscreen закончил запись (по кнопке «Стоп» или потому что вкладку закрыли).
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
    await setState({ ...IDLE_STATE, error: `Не удалось сохранить файл: ${e.message || e}` });
    await releaseOffscreen();
  }
}

// Освобождает Blob и временные файлы записи, затем закрывает offscreen-документ.
async function releaseOffscreen() {
  try {
    await toOffscreen({ type: 'release' });
  } catch {}
  await closeOffscreenIfIdle();
}

const handlers = { start, stop, toggle, recorded };

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'background') return;
  const handler = handlers[msg.type];
  if (!handler) return;
  handler(msg).then(
    (res) => sendResponse(res ?? {}),
    (e) => sendResponse({ error: e?.message || String(e) }),
  );
  return true;
});

// Blob записи живёт в offscreen-документе, поэтому закрываем его только после
// того, как файл полностью сохранён.
chrome.downloads.onChanged.addListener(async (delta) => {
  const st = delta.state?.current;
  if (st !== 'complete' && st !== 'interrupted') return;
  const { downloadId } = await chrome.storage.session.get('downloadId');
  if (delta.id !== downloadId) return;
  await chrome.storage.session.remove('downloadId');
  await releaseOffscreen();
});
