/**
 * Bildschirmtastatur für fremde Seiten im Kiosk (z. B. WLAN-Anmeldeseiten mit Name/E-Mail).
 *
 * Der Kiosk hat keine Systemtastatur. Sobald auf der Seite ein Textfeld den Fokus
 * bekommt, erscheint unten diese Tastatur; Tipps auf die Tasten nehmen dem Feld den
 * Fokus nicht weg, der Text wird wie echte Eingabe eingefügt (execCommand insertText,
 * löst die üblichen input-Events aus).
 */
(function () {
  if (window.top !== window || document.getElementById('fotobox-kiosk-keyboard')) {
    return;
  }

  const TEXT_TYPES = ['text', 'email', 'password', 'search', 'tel', 'url', 'number', ''];
  const LAYOUTS = {
    lower: ['1234567890', 'qwertzuiopü', 'asdfghjklöä', 'yxcvbnm'],
    upper: ['1234567890', 'QWERTZUIOPÜ', 'ASDFGHJKLÖÄ', 'YXCVBNM'],
    symbols: ['!"§$%&/()=', '?@#+*-_.,;', ':<>[]{}\\|~', '\'^°€`´ß'],
  };

  let layout = 'lower';
  let target = null;

  function isEditable(el) {
    if (!el || el.disabled || el.readOnly) {
      return false;
    }
    if (el.isContentEditable || el.tagName === 'TEXTAREA') {
      return true;
    }

    return el.tagName === 'INPUT' && TEXT_TYPES.includes((el.getAttribute('type') || '').toLowerCase());
  }

  const host = document.createElement('div');
  host.id = 'fotobox-kiosk-keyboard';
  host.style.cssText = 'all: initial; position: fixed; inset: auto 0 0 0; z-index: 2147483647; display: none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .kb { box-sizing: border-box; padding: 10px 8px 12px; background: #1f2937; box-shadow: 0 -2px 10px rgba(0,0,0,.35);
            font: 22px/1 system-ui, sans-serif; user-select: none; -webkit-user-select: none; touch-action: manipulation; }
      .row { display: flex; justify-content: center; gap: 6px; margin-top: 6px; }
      button { flex: 0 1 76px; height: 58px; border: 0; border-radius: 8px; background: #f3f4f6; color: #111827;
               font: inherit; padding: 0; }
      button:active { background: #d1d5db; }
      .wide { flex-basis: 110px; background: #9ca3af; }
      .space { flex-basis: 340px; }
      .on { background: #fbbf24; }
      .go { flex-basis: 150px; background: #c9a24a; color: #fff; }
    </style>
    <div class="kb"></div>`;
  const board = root.querySelector('.kb');

  function insert(text) {
    if (!target) {
      return;
    }
    target.focus();
    // wie echte Tastatureingabe, damit auch Seiten mit Frameworks (React usw.) den Wert mitbekommen
    if (!document.execCommand('insertText', false, text)) {
      target.value += text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function backspace() {
    if (!target) {
      return;
    }
    target.focus();
    if (!document.execCommand('delete', false)) {
      target.value = target.value.slice(0, -1);
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function enter() {
    if (!target) {
      return;
    }
    const form = target.form;
    // zum nächsten Feld springen, solange noch eins im Formular kommt; sonst abschicken
    if (form) {
      const fields = Array.from(form.elements).filter(isEditable);
      const next = fields[fields.indexOf(target) + 1];
      if (next) {
        next.focus();

        return;
      }
      hide();
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.submit();
      }

      return;
    }
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  }

  function key(label, action, cls) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (cls) {
      button.className = cls;
    }
    // auf pointerdown reagieren und den Standard verhindern: so bleibt der Fokus im Textfeld
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      action();
    });
    button.addEventListener('mousedown', (event) => event.preventDefault());

    return button;
  }

  function row(buttons) {
    const el = document.createElement('div');
    el.className = 'row';
    buttons.forEach((b) => el.appendChild(b));
    board.appendChild(el);
  }

  function render() {
    board.textContent = '';
    LAYOUTS[layout].forEach((chars, index) => {
      const buttons = Array.from(chars).map((char) =>
        key(char, () => {
          insert(char);
          if (layout === 'upper') {
            layout = 'lower';
            render();
          }
        })
      );
      if (index === 3) {
        buttons.unshift(
          key(
            '⇧',
            () => {
              layout = layout === 'upper' ? 'lower' : 'upper';
              render();
            },
            'wide' + (layout === 'upper' ? ' on' : '')
          )
        );
        buttons.push(key('⌫', backspace, 'wide'));
      }
      row(buttons);
    });
    const isEmail = target && (target.getAttribute('type') || '').toLowerCase() === 'email';
    row([
      key(
        layout === 'symbols' ? 'abc' : '#+=',
        () => {
          layout = layout === 'symbols' ? 'lower' : 'symbols';
          render();
        },
        'wide'
      ),
      key('@', () => insert('@')),
      key(isEmail ? '.de' : '-', () => insert(isEmail ? '.de' : '-')),
      key(' ', () => insert(' '), 'space'),
      key('.com', () => insert('.com'), 'wide'),
      key('.', () => insert('.')),
      key('Fertig', hide, 'wide'),
      key('↵', enter, 'go'),
    ]);
  }

  function show(el) {
    target = el;
    layout = 'lower';
    render();
    host.style.display = 'block';
    // Seite unten freiräumen, damit das Feld nicht hinter der Tastatur verschwindet
    requestAnimationFrame(() => {
      document.documentElement.style.setProperty('padding-bottom', host.offsetHeight + 'px', 'important');
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }

  function hide() {
    host.style.display = 'none';
    document.documentElement.style.removeProperty('padding-bottom');
    if (target) {
      target.blur();
    }
    target = null;
  }

  document.addEventListener(
    'focusin',
    (event) => {
      if (isEditable(event.target)) {
        show(event.target);
      }
    },
    true
  );
  document.addEventListener(
    'focusout',
    () => {
      // kurz warten: beim Wechsel ins nächste Feld kommt gleich wieder focusin
      setTimeout(() => {
        if (!isEditable(document.activeElement)) {
          hide();
        }
      }, 150);
    },
    true
  );

  document.documentElement.appendChild(host);
})();
