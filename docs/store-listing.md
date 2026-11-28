# Chrome Web Store: тексты для карточки и панели разработчика

Тексты для полей Chrome Web Store Developer Dashboard.

## Store listing

### Название (до 75 символов)

Берётся из манифеста (`extName` в `_locales/*/messages.json`); короткое имя `Tabcorder` —
из `extShortName`.

- **EN:** Tabcorder — Tab Screen Video Recorder with Audio & Mic
- **RU:** Tabcorder — запись видео с экрана вкладки со звуком и микрофоном

### Краткое описание (Summary, до 132 символов)

Берётся из манифеста (`extDescription` в `_locales/*/messages.json`).

- **EN:** Records tab video, tab audio and the microphone. Keeps recording when you switch to other tabs.
- **RU:** Запись видео вкладки, её звука и микрофона. Работает и при переключении на другие вкладки.

### Подробное описание — English

```text
Tabcorder records a browser tab — its picture, its sound and, if you want, your microphone — into a video file on your computer. Start the recording and keep working: it continues when you switch to other tabs or windows.

Features
• Records the tab video at up to 1920×1080, 30 frames per second.
• Records the tab sound and your microphone into one audio track.
• Tab sound and microphone can be turned on and off separately — even while recording.
• The tab keeps playing through your speakers while it is recorded.
• Saves to MP4 or WebM.
• Long recordings are safe: data is moved from memory to temporary files every 5 minutes.
• Lost the recorded tab? Click the extension icon while recording and the browser switches back to it.
• If you close the recorded tab, the recording is stopped and saved automatically.
• No account, no watermark, no time limit.

How to use
1. Open the tab you want to record and click the extension icon.
2. Choose the audio sources and the file format.
3. Click "Start recording". A REC badge appears on the icon.
4. Click the icon again and press "Stop and save". The file appears in your downloads folder.

Privacy
Everything stays on your device. The extension makes no network requests and sends nothing to the developer or anyone else. The microphone is used only if you enable it and allow access in the browser.

About the install warning
Chrome shows the warning "Read and change all your data on all websites" for every extension that can capture a tab. Tabcorder uses this access only to capture the picture and sound of the tab you choose to record, and only after you start a recording.

Limitations
• Chrome's internal pages (chrome://) and the Chrome Web Store cannot be recorded.
• Frames may stop if the whole browser window is minimized.
```

### Подробное описание — Русский

```text
Tabcorder записывает вкладку браузера — изображение, звук и, если нужно, ваш микрофон — в видеофайл на компьютере. Запустите запись и продолжайте работать: она не прерывается при переключении на другие вкладки и окна.

Возможности
• Запись видео вкладки до 1920×1080, 30 кадров в секунду.
• Звук вкладки и микрофон записываются в одну аудиодорожку.
• Звук вкладки и микрофон включаются и выключаются по отдельности — даже во время записи.
• Во время записи звук вкладки продолжает играть в колонках.
• Сохранение в MP4 или WebM.
• Длинные записи не переполняют память: каждые 5 минут данные сбрасываются во временные файлы.
• Потеряли записываемую вкладку? Нажмите на значок расширения во время записи — браузер переключится на неё.
• Если закрыть записываемую вкладку, запись остановится и сохранится сама.
• Без регистрации, водяных знаков и ограничений по времени.

Как пользоваться
1. Откройте вкладку, которую нужно записать, и нажмите на значок расширения.
2. Выберите источники звука и формат файла.
3. Нажмите «Начать запись». На значке появится метка REC.
4. Снова нажмите на значок и выберите «Остановить и сохранить». Файл появится в папке загрузок.

Конфиденциальность
Все данные остаются на вашем устройстве. Расширение не выполняет сетевых запросов и ничего не отправляет ни разработчику, ни кому-либо ещё. Микрофон используется, только если вы включили его и разрешили доступ в браузере.

О предупреждении при установке
Chrome показывает предупреждение «Просмотр и изменение ваших данных на всех сайтах» для любого расширения, которое умеет захватывать вкладку. Tabcorder использует этот доступ только для захвата изображения и звука вкладки, которую вы решили записать, и только после запуска записи.

Ограничения
• Служебные страницы Chrome (chrome://) и Chrome Web Store записать нельзя.
• Если свернуть всё окно браузера, кадры могут перестать поступать.
```

### Прочие поля

- **Category:** Tools (или Workflow & Planning → Tools, в зависимости от текущего списка категорий).
- **Language:** English; русскую версию описания добавить как локализацию карточки.

## Privacy practices

Поля заполняются на английском.

### Single purpose description

```text
Tabcorder has a single purpose: recording the video and audio of the browser tab chosen by the user (optionally mixed with the user's microphone) into a video file saved locally on the user's computer.
```

### Permission justification

**tabCapture**

```text
Required for the core feature: capturing the video and audio stream of the tab the user chose to record. Capture starts only after the user opens the extension popup on that tab and clicks "Start recording".
```

**offscreen**

```text
The recording runs in an offscreen document: it holds the captured MediaStream, mixes tab and microphone audio with Web Audio and runs MediaRecorder. A service worker cannot use these APIs, and the popup closes when the user switches tabs, so an offscreen document is the only way to keep recording while the user works in other tabs.
```

**downloads**

```text
Used to save the finished recording as a video file to the user's downloads folder (chrome.downloads.download with a blob URL created by the extension) and to detect when saving has finished so that temporary files can be deleted. The extension does not read, open or manage any other downloads.
```

**storage**

```text
Stores the user's settings (tab audio on/off, microphone on/off, file format) in chrome.storage.local and the current recording status (recording flag, start time) in chrome.storage.session so that the popup can show the correct state. No other data is stored.
```

**activeTab** (только если разрешение останется в манифесте)

```text
Grants temporary access to the tab on which the user clicked the extension icon, so that this tab — and only this tab — can be captured for recording.
```

### Remote code

Выбрать **No, I am not using remote code**. Весь код находится в пакете расширения.

### Data usage

- **Типы собираемых данных:** не отмечать ни одного. Расширение не собирает и не передаёт
  данные: запись создаётся и остаётся на устройстве пользователя. Это трактовка: правила
  называют «обработкой» и локальный захват содержимого страниц. Осторожный вариант — отметить
  **Website content** и пояснить в политике, что данные обрабатываются только локально.
- **Подтверждения (отметить все три):**
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.

### Privacy policy URL

Публичный адрес страницы с текстом из `docs/privacy-policy.md` (русская версия —
`docs/privacy-policy.ru.md`). Перед публикацией подставьте контактный e-mail.
