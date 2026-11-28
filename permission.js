const messageEl = document.getElementById('message');
const retryEl = document.getElementById('retry');

async function request() {
  retryEl.hidden = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());

    const { prefs } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, mic: true } });

    messageEl.textContent =
      'Доступ выдан. Закройте эту страницу, вернитесь на нужную вкладку и начните запись.';
  } catch (e) {
    messageEl.textContent =
      e.name === 'NotFoundError'
        ? 'Микрофон не найден. Подключите его и повторите попытку.'
        : 'Доступ к микрофону не выдан. Если запрос не появляется, разрешите микрофон ' +
          'через значок слева от адресной строки и повторите попытку.';
    retryEl.hidden = false;
  }
}

retryEl.addEventListener('click', request);
request();
