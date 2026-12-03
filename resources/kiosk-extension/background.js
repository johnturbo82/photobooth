/* global chrome */
/* eslint-disable n/no-unsupported-features/node-builtins -- läuft im Browser, nicht in Node */
/**
 * Fragt für die Leiste auf fremden Seiten (portal-bar.js) bei der Fotobox nach,
 * ob die Box schon ins Internet kommt. Aus dem Service Worker, weil eine Anfrage
 * von der fremden Seite an localhost vom Browser blockiert würde.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message !== 'internet') {
    return false;
  }
  fetch('http://localhost/api/wifi.php?action=internet', { cache: 'no-store' })
    .then((response) => response.json())
    .then((data) => sendResponse({ state: data.state || 'unknown' }))
    .catch(() => sendResponse({ state: 'unknown' }));
  // Antwort kommt asynchron
  return true;
});
