// Renders one store screenshot: scene.html?shot=<1..5>&lang=<en|ru>
// The popup shown in the scene is the extension's real popup.html, loaded into
// an iframe with a stub of the chrome.* API and the real _locales messages.

const POPUP_SCALE = 1.5;
const ELAPSED_MS = (12 * 60 + 34) * 1000 + 400; // timer shows 12:34

const SHOTS = {
  1: { activeTab: 0, recording: false, popup: true, mic: false },
  2: { activeTab: 0, recording: true, popup: true, mic: false },
  3: { activeTab: 1, recording: true, popup: false, callout: true },
  4: { activeTab: 0, recording: true, popup: true, mic: true, highlight: true },
  5: { activeTab: 0, recording: false, popup: false, download: true },
};

const TEXT = {
  en: {
    tabs: ['Product demo', 'Meeting notes'],
    addresses: ['example.com/watch/product-demo', 'example.com/notes'],
    callout: 'Still recording the first tab',
    fileMeta: '186 MB • Done',
    captions: {
      1: ['Record any browser tab', 'Video, tab sound and your microphone — in one file'],
      2: ['One click to start', 'A timer and the REC badge show that recording is on'],
      3: ['Keeps recording in the background', 'Switch tabs and keep working — nothing is interrupted'],
      4: ['Control sound on the fly', 'Turn tab sound and microphone on or off, even mid-recording'],
      5: ['Saved straight to your computer', 'MP4 or WebM. Nothing is uploaded anywhere'],
    },
  },
  ru: {
    tabs: ['Демо продукта', 'Заметки со встречи'],
    addresses: ['example.com/watch/product-demo', 'example.com/notes'],
    callout: 'Запись первой вкладки продолжается',
    fileMeta: '186 МБ • Готово',
    captions: {
      1: ['Записывайте любую вкладку', 'Видео, звук вкладки и микрофон — в одном файле'],
      2: ['Запуск в один клик', 'Таймер и метка REC показывают, что запись идёт'],
      3: ['Запись продолжается в фоне', 'Переключайте вкладки и работайте — запись не прервётся'],
      4: ['Управляйте звуком на ходу', 'Включайте и выключайте звук вкладки и микрофон прямо во время записи'],
      5: ['Файл сразу на вашем компьютере', 'MP4 или WebM. Ничего никуда не отправляется'],
    },
  },
};

const params = new URLSearchParams(location.search);
const lang = params.get('lang') === 'ru' ? 'ru' : 'en';
const shotId = SHOTS[params.get('shot')] ? params.get('shot') : '1';
const shot = SHOTS[shotId];
const text = TEXT[lang];
const $ = (id) => document.getElementById(id);

// Minimal chrome.* stub, serialized into the popup frame before its scripts run.
function chromeStub(messages, uiLang, state, prefs) {
  const ok = async () => ({});
  window.chrome = {
    i18n: {
      getMessage(key, subs) {
        let message = messages[key]?.message || '';
        [].concat(subs || []).forEach((s, i) => {
          message = message.split('$' + (i + 1)).join(s);
        });
        return message;
      },
      getUILanguage: () => uiLang,
    },
    storage: {
      local: { get: async () => ({ prefs }), set: ok },
      session: { get: async () => ({ state }) },
      onChanged: { addListener() {} },
    },
    runtime: { sendMessage: ok, getURL: (path) => path },
    tabs: {
      get: async () => ({ id: 1, active: true, windowId: 1 }),
      update: ok,
      query: async () => [{ id: 1 }],
      create: ok,
    },
    windows: { getCurrent: async () => ({ id: 1 }), update: ok },
    tabCapture: { getMediaStreamId: async () => 'stream' },
  };
}

async function renderPopup() {
  const base = new URL('../', location.href).href;
  const [html, messages] = await Promise.all([
    fetch(base + 'popup.html').then((r) => r.text()),
    fetch(`${base}_locales/${lang}/messages.json`).then((r) => r.json()),
  ]);

  const prefs = { tabAudio: true, mic: shot.mic, format: 'mp4' };
  const state = shot.recording
    ? { recording: true, startedAt: Date.now() - ELAPSED_MS, tabId: 1, tabAudio: true, mic: shot.mic }
    : { recording: false };
  const args = [messages, lang, state, prefs].map((a) => JSON.stringify(a)).join(', ');
  const inject = `<base href="${base}"><script>(${chromeStub})(${args});<\/script>`;

  const frame = $('popup');
  const wrap = $('popupWrap');
  wrap.hidden = false;
  await new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
    // A function replacement keeps "$" sequences in the injected code literal.
    frame.srcdoc = html.replace('<head>', () => '<head>' + inject);
  });
  // Let popup.js finish its async init and render.
  await new Promise((resolve) => setTimeout(resolve, 300));

  const doc = frame.contentDocument;
  // Freeze the blinking record dot so that every render looks the same.
  doc.head.insertAdjacentHTML('beforeend', '<style>* { animation: none !important; }</style>');
  const width = doc.body.offsetWidth;
  const height = doc.documentElement.scrollHeight;
  frame.style.width = width + 'px';
  frame.style.height = height + 'px';
  frame.style.transform = `scale(${POPUP_SCALE})`;
  wrap.style.width = width * POPUP_SCALE + 'px';
  wrap.style.height = height * POPUP_SCALE + 'px';

  if (shot.highlight) {
    const rows = doc.querySelectorAll('label.row');
    const first = rows[0].getBoundingClientRect();
    const last = rows[rows.length - 1].getBoundingClientRect();
    const pad = 5;
    const box = $('highlight');
    box.style.left = (first.left - pad) * POPUP_SCALE + 'px';
    box.style.top = (first.top - pad / 2) * POPUP_SCALE + 'px';
    box.style.width = (first.width + pad * 2) * POPUP_SCALE + 'px';
    box.style.height = (last.bottom - first.top + pad) * POPUP_SCALE + 'px';
    box.hidden = false;
  }
}

async function main() {
  document.documentElement.lang = lang;
  const [headline, sub] = text.captions[shotId];
  $('headline').textContent = headline;
  $('sub').textContent = sub;
  $('tabTitle0').textContent = text.tabs[0];
  $('tabTitle1').textContent = text.tabs[1];
  $('address').textContent = text.addresses[shot.activeTab];

  for (const el of document.querySelectorAll('[data-tab]')) {
    el.classList.toggle('active', Number(el.dataset.tab) === shot.activeTab);
  }
  for (const el of document.querySelectorAll('[data-page]')) {
    el.classList.toggle('active', Number(el.dataset.page) === shot.activeTab);
  }

  $('capture').hidden = !shot.recording;
  $('badge').hidden = !shot.recording;

  if (shot.callout) {
    $('callout').textContent = text.callout;
    $('callout').hidden = false;
  }
  if (shot.download) {
    $('fileMeta').textContent = text.fileMeta;
    $('download').hidden = false;
  }
  if (shot.popup) await renderPopup();

  document.title = 'ready';
}

main().catch((e) => {
  document.title = 'error';
  document.body.insertAdjacentText('afterbegin', String(e));
});
