const messageEl = document.getElementById('message');
const retryEl = document.getElementById('retry');

async function request() {
  retryEl.hidden = true;
  messageEl.textContent = t('permPrompt');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());

    const { prefs } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, mic: true } });

    messageEl.textContent = t('permGranted');
  } catch (e) {
    messageEl.textContent = t(e.name === 'NotFoundError' ? 'permNotFound' : 'permDenied');
    retryEl.hidden = false;
  }
}

localizePage();
retryEl.addEventListener('click', request);
request();
