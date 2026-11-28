const $ = (id) => document.getElementById(id);
const tabAudioEl = $('tabAudio');
const micEl = $('mic');
const formatEl = $('format');
const actionEl = $('action');
const statusTextEl = $('statusText');
const errorEl = $('error');

const DEFAULT_PREFS = { tabAudio: true, mic: false, format: 'mp4' };

let state = { recording: false };
let timer = null;

function toBackground(message) {
  return chrome.runtime.sendMessage({ ...message, target: 'background' });
}

function showError(err) {
  errorEl.textContent = formatError(err);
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
  actionEl.textContent = t(state.recording ? 'btnStop' : 'btnStart');
  formatEl.disabled = state.recording;

  clearInterval(timer);
  if (state.recording) {
    tabAudioEl.checked = state.tabAudio;
    micEl.checked = state.mic;
    const tick = () => {
      statusTextEl.textContent = t('statusRecording', [
        formatElapsed(Date.now() - state.startedAt),
      ]);
    };
    tick();
    timer = setInterval(tick, 500);
  } else {
    statusTextEl.textContent = t('statusReady');
    if (state.error) showError(state.error);
  }
}

function readPrefs() {
  return { tabAudio: tabAudioEl.checked, mic: micEl.checked, format: formatEl.value };
}

// The offscreen document cannot show a permission prompt, so microphone access
// is granted once on a separate extension page.
async function ensureMicPermission() {
  const status = await navigator.permissions.query({ name: 'microphone' });
  if (status.state === 'granted') return true;
  await chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
  return false;
}

// While recording, opening the popup brings the recorded tab to the front.
// Within the same window the popup stays open; focusing another window closes it.
async function focusRecordedTab() {
  if (!state.recording || state.tabId == null) return;
  try {
    const tab = await chrome.tabs.get(state.tabId);
    if (!tab.active) await chrome.tabs.update(tab.id, { active: true });
    const win = await chrome.windows.getCurrent();
    if (tab.windowId !== win.id) await chrome.windows.update(tab.windowId, { focused: true });
  } catch {
    // The recorded tab no longer exists — nothing to switch to.
  }
}

async function onOptionChange(e) {
  showError(null);
  if (e.target === micEl && micEl.checked && !(await ensureMicPermission())) {
    micEl.checked = false;
  }
  const prefs = readPrefs();
  await chrome.storage.local.set({ prefs });

  if (state.recording && e.target !== formatEl) {
    const res = await toBackground({ type: 'toggle', tabAudio: prefs.tabAudio, mic: prefs.mic });
    showError(res?.error || res?.micError);
  }
}

async function startRecording() {
  const prefs = readPrefs();
  if (prefs.mic && !(await ensureMicPermission())) return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw { key: 'errNoActiveTab' };

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (e) {
    throw { key: 'errCannotCapture', detail: e.message };
  }

  const res = await toBackground({ type: 'start', streamId, tabId: tab.id, ...prefs });
  if (res?.error) throw res.error;
  if (res?.micError) {
    showError(`${formatError(res.micError)} ${t('noteWithoutMic')}`);
  }
}

async function onActionClick() {
  showError(null);
  actionEl.disabled = true;
  try {
    if (state.recording) {
      const res = await toBackground({ type: 'stop' });
      if (res?.error) throw res.error;
    } else {
      await startRecording();
    }
  } catch (e) {
    showError(e);
  } finally {
    actionEl.disabled = false;
  }
}

async function init() {
  localizePage();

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
  focusRecordedTab();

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
