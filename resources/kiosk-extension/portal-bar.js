/* global chrome */
/**
 * Leiste oben auf jeder fremden Seite im Kiosk (z. B. der Anmeldeseite eines Hotel-WLANs).
 *
 * Der Kiosk-Browser hat keine Adressleiste und keinen Zurück-Knopf. Die Leiste bietet
 * den Weg zurück zur Fotobox und springt von selbst zurück, sobald die Fotobox
 * über den Router ins Internet kommt (Anmeldung erledigt).
 */
(function () {
  if (window.top !== window || document.getElementById('fotobox-kiosk-bar')) {
    return;
  }
  const BACK_URL = 'http://localhost/wifi/?portal=done';
  const BAR_HEIGHT = 64;

  const host = document.createElement('div');
  host.id = 'fotobox-kiosk-bar';
  host.style.cssText = 'all: initial; position: fixed; inset: 0 0 auto 0; height: ' + BAR_HEIGHT + 'px; z-index: 2147483647;';
  // Shadow DOM, damit die Styles der fremden Seite die Leiste nicht verbiegen
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .bar { box-sizing: border-box; height: ${BAR_HEIGHT}px; display: flex; align-items: center; gap: 16px;
             padding: 0 16px; background: #1f2937; color: #fff; font: 20px/1.2 system-ui, sans-serif;
             box-shadow: 0 2px 8px rgba(0,0,0,.35); }
      .text { flex: 1; }
      .hint { display: block; font-size: 15px; opacity: .75; }
      button { font: inherit; font-size: 19px; padding: 10px 18px; border: 0; border-radius: 8px;
               background: #fff; color: #1f2937; }
    </style>
    <div class="bar">
      <span class="text">Anmeldung im WLAN
        <span class="hint">Bitte bestätigen – danach geht es automatisch zurück zur Fotobox.</span></span>
      <button type="button">Zurück zur Fotobox</button>
    </div>`;
  root.querySelector('button').addEventListener('click', () => {
    window.location.href = BACK_URL;
  });
  document.documentElement.appendChild(host);
  // Inhalt der Seite unter die Leiste schieben
  document.documentElement.style.setProperty('margin-top', BAR_HEIGHT + 'px', 'important');

  function check() {
    try {
      chrome.runtime.sendMessage('internet', (reply) => {
        if (reply && reply.state === 'online') {
          window.location.href = BACK_URL;
        }
      });
    } catch {
      // Erweiterung neu geladen: nichts tun, der Knopf funktioniert weiter
    }
  }
  setInterval(check, 4000);
})();
