// Shared localization helpers for extension pages (popup, permission page).

function t(key, subs) {
  return chrome.i18n.getMessage(key, subs) || key;
}

// Fills every element marked with data-i18n="<message key>".
function localizePage() {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
}

// Errors travel between contexts as { key, detail } because the offscreen
// document has no access to chrome.i18n; they are translated here.
function formatError(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err.key) return t(err.key, err.detail ? [String(err.detail)] : []);
  return t('errUnknown', [err.message || String(err)]);
}
