const $ = (id) => document.getElementById(id);
const tabAudioEl = $('tabAudio');
const micEl = $('mic');
const formatEl = $('format');
const actionEl = $('action');
const statusTextEl = $('statusText');
const errorEl = $('error');

const DEFAULT_PREFS = { tabAudio: true, mic: false, format: 'webm' };

let state = { recording: false };
let timer = null;

function toBackground(message) {
  return chrome.runtime.sendMessage({ ...message, target: 'background' });
}

function showError(text) {
  errorEl.textContent = text || '';
}

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const p = (n) => String(n).padStart(2, '0');
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

function render() {
  document.body.classList.toggle('recording', state.recording);
  actionEl.textContent = state.recording ? 'Остановить и сохранить' : 'Начать запись';
  formatEl.disabled = state.recording;

  clearInterval(timer);
  if (state.recording) {
    tabAudioEl.checked = state.tabAudio;
    micEl.checked = state.mic;
    const tick = () => {
      statusTextEl.textContent = `Идёт запись — ${formatElapsed(Date.now() - state.startedAt)}`;
    };
    tick();
    timer = setInterval(tick, 500);
  } else {
    statusTextEl.textContent = 'Готово к записи';
    if (state.error) showError(state.error);
  }
}

function readPrefs() {
  return { tabAudio: tabAudioEl.checked, mic: micEl.checked, format: formatEl.value };
}

// Offscreen-документ не может показать запрос разрешения, поэтому доступ
// к микрофону выдаётся один раз на отдельной странице расширения.
async function ensureMicPermission() {
  const status = await navigator.permissions.query({ name: 'microphone' });
  if (status.state === 'granted') return true;
  await chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
  return false;
}

async function onOptionChange(e) {
  showError('');
  if (e.target === micEl && micEl.checked && !(await ensureMicPermission())) {
    micEl.checked = false;
  }
  const prefs = readPrefs();
  await chrome.storage.local.set({ prefs });

  if (state.recording && e.target !== formatEl) {
    const res = await toBackground({ type: 'toggle', tabAudio: prefs.tabAudio, mic: prefs.mic });
    if (res?.error) showError(res.error);
    else if (res?.micError) showError(res.micError);
  }
}

async function startRecording() {
  const prefs = readPrefs();
  if (prefs.mic && !(await ensureMicPermission())) return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('Не найдена активная вкладка');

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (e) {
    throw new Error(`Эту вкладку записать нельзя: ${e.message}`);
  }

  const res = await toBackground({ type: 'start', streamId, tabId: tab.id, ...prefs });
  if (res?.error) throw new Error(res.error);
  if (res?.micError) showError(`${res.micError}. Запись идёт без микрофона.`);
}

async function onActionClick() {
  showError('');
  actionEl.disabled = true;
  try {
    if (state.recording) {
      const res = await toBackground({ type: 'stop' });
      if (res?.error) throw new Error(res.error);
    } else {
      await startRecording();
    }
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    actionEl.disabled = false;
  }
}

async function init() {
  const [{ prefs }, { state: saved }] = await Promise.all([
    chrome.storage.local.get('prefs'),
    chrome.storage.session.get('state'),
  ]);
  const p = { ...DEFAULT_PREFS, ...prefs };
  tabAudioEl.checked = p.tabAudio;
  micEl.checked = p.mic;
  formatEl.value = p.format;
  if (saved) state = saved;
  render();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.state) {
      state = changes.state.newValue ?? { recording: false };
      render();
    }
  });

  tabAudioEl.addEventListener('change', onOptionChange);
  micEl.addEventListener('change', onOptionChange);
  formatEl.addEventListener('change', onOptionChange);
  actionEl.addEventListener('click', onActionClick);
}

init();
