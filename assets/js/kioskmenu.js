/* globals photoboothTools */
/**
 * Verstecktes Kiosk-Menü: 20× schnell irgendwo tippen → WLAN wechseln / Neu laden / Bildformat / Fotos löschen (Passwort) /
 * Neustart / Herunterfahren.
 * Laufen noch Uploads auf den Server (scripts/fotobox-upload.py), steht oben ihr ungefährer Fortschritt.
 * Wird nur eingebunden, wenn die Seite direkt am Gerät (localhost) läuft.
 */
(function () {
    // Touch-Kiosk am Pi: Mauszeiger ausblenden (sonst steht er nach dem Start bis zum ersten Tippen
    // mitten im Bild). Am Mac (Entwicklung) bleibt er sichtbar.
    // eslint-disable-next-line n/no-unsupported-features/node-builtins -- läuft im Browser, nicht in Node
    if (/Linux/.test(window.navigator.userAgent)) {
        document.documentElement.classList.add('kiosk-no-cursor');
    }

    const TAPS_NEEDED = 20;
    // maximaler Abstand zwischen zwei Taps, sonst beginnt das Zählen neu
    const MAX_GAP_MS = 700;
    const base = (document.querySelector('script[data-kioskmenu-base]') || {}).dataset || {};
    const basePath = base.kioskmenuBase || '/';

    // Nach dem Öffnen und nach jedem Schritt im Menü kurz keine Taps annehmen, und im Menü
    // nur Taps nach einer Pause (> MAX_GAP_MS) werten: sonst landen die Taps der Serie, die das
    // Menü geöffnet hat, gleich auf einem Menüpunkt.
    const LOCK_MS = 1000;
    // Neustart/Herunterfahren erst nach so langem Gedrückthalten
    const HOLD_MS = 2000;

    let taps = 0;
    let lastTap = 0;
    let overlay = null;
    let lockedUntil = 0;
    // Abstand dieses Taps zum vorherigen: Taps aus einer schnellen Serie zählen im Menü nicht
    let gapBeforeTap = Infinity;

    function lock() {
        lockedUntil = Date.now() + LOCK_MS;
        if (overlay) {
            overlay.classList.add('kioskmenu--locked');
            setTimeout(() => overlay && overlay.classList.remove('kioskmenu--locked'), LOCK_MS);
        }
    }

    function isLocked() {
        return Date.now() < lockedUntil || gapBeforeTap < MAX_GAP_MS;
    }

    function button(label, icon, onClick, primary) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'button kioskmenu__button' + (primary ? ' kioskmenu__button--primary' : '');
        btn.innerHTML =
            (icon ? '<span class="button--icon"><i class="fa ' + icon + '"></i></span>' : '') +
            '<span class="button--label"></span>';
        btn.querySelector('.button--label').textContent = label;
        if (onClick) {
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (isLocked()) {
                    return;
                }
                onClick();
            });
        }

        return btn;
    }

    // Knopf, der erst nach HOLD_MS Gedrückthalten auslöst (Fortschrittsbalken im Knopf);
    // Loslassen oder Wegziehen bricht ab
    function holdButton(label, icon, onDone) {
        const btn = button(label, icon, null, true);
        btn.classList.add('kioskmenu__button--hold');
        btn.style.setProperty('--hold-ms', HOLD_MS + 'ms');
        let timer = null;
        const cancel = () => {
            clearTimeout(timer);
            timer = null;
            btn.classList.remove('is-holding');
        };
        btn.addEventListener('pointerdown', (event) => {
            event.stopPropagation();
            if (isLocked() || btn.disabled) {
                return;
            }
            btn.classList.add('is-holding');
            timer = setTimeout(() => {
                timer = null;
                btn.classList.remove('is-holding');
                onDone();
            }, HOLD_MS);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach((type) => btn.addEventListener(type, cancel));

        return btn;
    }

    function close() {
        if (overlay) {
            clearInterval(overlay.uploadTimer);
            overlay.remove();
            overlay = null;
        }
    }

    function formatMb(bytes) {
        const mb = bytes / (1024 * 1024);

        return (mb >= 1000 ? (mb / 1024).toFixed(1) + ' GB' : Math.max(1, Math.round(mb)) + ' MB').replace('.', ',');
    }

    // Upload-Fortschritt (api/upload-status.php), nur sichtbar, solange noch etwas aussteht
    function refreshUpload() {
        if (!overlay) {
            return;
        }
        const box = overlay.querySelector('.kioskmenu__upload');
        photoboothTools
            .ajaxWithCsrf({ url: basePath + 'api/upload-status.php', method: 'GET', dataType: 'json' })
            .done((status) => {
                if (!overlay || !status.available || !status.pending_files) {
                    box.hidden = true;
                    return;
                }
                const files = status.pending_files === 1 ? '1 Datei' : status.pending_files + ' Dateien';
                const raw = status.pending_raw ? ', davon ' + status.pending_raw + ' RAW' : '';
                let text;
                if (status.stale) {
                    text = 'Upload angehalten: ' + files + raw + ' ausstehend (' + formatMb(status.pending_bytes) + ')';
                } else if (!status.online) {
                    text =
                        'Upload wartet auf Internet: ' +
                        files +
                        raw +
                        ' ausstehend (' +
                        formatMb(status.pending_bytes) +
                        ')';
                } else {
                    text =
                        'Upload läuft: noch ' +
                        files +
                        raw +
                        ' (' +
                        formatMb(status.pending_bytes) +
                        '), ca. ' +
                        Math.round(status.progress * 100) +
                        ' %';
                }
                box.querySelector('.kioskmenu__upload-text').textContent = text;
                box.querySelector('.kioskmenu__upload-bar span').style.width = Math.round(status.progress * 100) + '%';
                box.classList.toggle('kioskmenu__upload--waiting', !!status.stale || !status.online);
                box.hidden = false;
            })
            .fail(() => {
                if (overlay) {
                    box.hidden = true;
                }
            });
    }

    function setMessage(text) {
        overlay.querySelector('.kioskmenu__message').textContent = text;
    }

    // Sofort dasselbe Vollbild wie der Plymouth-Startbildschirm (private/splash, erzeugt von deploy.sh), damit
    // zwischen Bestätigen und dem Ende der Sitzung nicht scheinbar nichts passiert
    function powerSplash(action) {
        const splash = document.createElement('div');
        splash.className = 'kioskmenu-splash';
        splash.innerHTML =
            '<div class="kioskmenu-splash__frame"><img alt="" src="' +
            basePath +
            'private/splash/' +
            (action === 'reboot' ? 'reboot' : 'shutdown') +
            // Zeitstempel gegen den Browser-Cache: deploy.sh erzeugt die Bilder neu (z. B. andere Support-Nummer)
            '.png?t=' +
            Date.now() +
            '"><div class="kioskmenu-splash__dots"><span></span><span></span><span></span></div></div>';
        splash.addEventListener('pointerdown', (event) => event.stopPropagation());
        document.body.appendChild(splash);

        return splash;
    }

    function power(action, busyText, failText) {
        setMessage(busyText);
        overlay.querySelectorAll('button').forEach((b) => (b.disabled = true));
        const splash = powerSplash(action);
        photoboothTools
            .ajaxWithCsrf({
                url: basePath + 'api/wifi.php',
                method: 'POST',
                dataType: 'json',
                data: { action: action }
            })
            .done((data) => {
                if (!data || !data.success) {
                    splash.remove();
                    setMessage(failText);
                }
            })
            .fail(() => {
                splash.remove();
                setMessage(failText);
            });
    }

    function confirm(question, label, icon, onYes) {
        const actions = overlay.querySelector('.kioskmenu__actions');
        setMessage(question + ' Zum Bestätigen 2 Sekunden gedrückt halten.');
        actions.innerHTML = '';
        actions.append(holdButton(label, icon, onYes), button('Abbrechen', null, close));
        lock();
    }

    // Bildformat der Kamera (api/camera.php → /var/lib/fotobox/capture.conf, gilt ab dem nächsten Foto)
    function formatMenu() {
        const actions = overlay.querySelector('.kioskmenu__actions');
        setMessage('Bildformat wird geladen …');
        actions.innerHTML = '';
        const show = (data) => {
            setMessage('Bildformat der Kamera (gilt ab dem nächsten Foto)');
            actions.innerHTML = '';
            lock();
            Object.entries(data.formats).forEach(([value, label]) => {
                const current = value === data.format;
                actions.append(
                    button(
                        label,
                        current ? 'fa-check' : null,
                        () => {
                            if (current) {
                                close();
                                return;
                            }
                            setMessage('Wird gespeichert …');
                            photoboothTools
                                .ajaxWithCsrf({
                                    url: basePath + 'api/camera.php',
                                    method: 'POST',
                                    dataType: 'json',
                                    data: { format: value }
                                })
                                .done(show)
                                .fail(() => setMessage('Speichern fehlgeschlagen'));
                        },
                        current
                    )
                );
            });
            actions.append(button('Fertig', null, close));
        };
        photoboothTools
            .ajaxWithCsrf({ url: basePath + 'api/camera.php', method: 'GET', dataType: 'json' })
            .done(show)
            .fail(() => {
                setMessage('Bildformat nicht verfügbar');
                actions.append(button('Schließen', null, close, true));
            });
    }

    // Alle Fotos auf Fotobox und Speicherkarte löschen (api/wipe.php): Passwort, Übersicht, 2 s halten
    function wipeRequest(password, action, timeout) {
        return photoboothTools.ajaxWithCsrf({
            url: basePath + 'api/wipe.php',
            method: 'POST',
            dataType: 'json',
            timeout: timeout || 20000,
            data: { action: action, password: password }
        });
    }

    function wipeError(xhr, fallback) {
        return (xhr && xhr.responseJSON && xhr.responseJSON.error) || fallback;
    }

    function wipeMenu() {
        const actions = overlay.querySelector('.kioskmenu__actions');
        let password = '';
        setMessage('Passwort eingeben');
        actions.innerHTML = '';

        const display = document.createElement('div');
        display.className = 'kioskmenu__password';
        const keyboard = document.createElement('div');
        keyboard.className = 'kioskmenu__keyboard';
        const update = () => {
            display.textContent = password ? '•'.repeat(password.length) : '\u00a0';
        };
        // Tasten zählen auch schnell hintereinander, nur nicht direkt nach dem Öffnen
        const key = (label, onPress, extraClass) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'kioskmenu__key' + (extraClass ? ' ' + extraClass : '');
            btn.textContent = label;
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (Date.now() >= lockedUntil) {
                    onPress();
                }
            });
            return btn;
        };
        ['1234567890', 'qwertzuiop', 'asdfghjkl', 'yxcvbnm'].forEach((row) => {
            const rowEl = document.createElement('div');
            rowEl.className = 'kioskmenu__keyrow';
            [...row].forEach((ch) =>
                rowEl.append(
                    key(ch, () => {
                        password += ch;
                        update();
                    })
                )
            );
            if (row === 'yxcvbnm') {
                rowEl.append(
                    key(
                        '←',
                        () => {
                            password = password.slice(0, -1);
                            update();
                        },
                        'kioskmenu__key--wide'
                    )
                );
            }
            keyboard.append(rowEl);
        });
        const controls = document.createElement('div');
        controls.className = 'kioskmenu__actions';
        controls.append(
            button(
                'Weiter',
                'fa-check',
                () => {
                    if (!password) {
                        return;
                    }
                    setMessage('Wird geprüft …');
                    wipeRequest(password, 'check')
                        .done((state) => wipeOverview(password, state))
                        .fail((xhr) => {
                            password = '';
                            update();
                            setMessage(wipeError(xhr, 'Prüfen fehlgeschlagen'));
                        });
                },
                true
            ),
            button('Abbrechen', null, close)
        );
        update();
        actions.append(display, keyboard, controls);
        lock();
    }

    function wipeOverview(password, state) {
        const actions = overlay.querySelector('.kioskmenu__actions');
        actions.innerHTML = '';
        const what =
            'Auf der Fotobox: ' +
            state.photos +
            (state.photos === 1 ? ' Foto' : ' Fotos') +
            (state.raws ? ', ' + state.raws + ' RAW' : '') +
            '.';
        if (state.blocked) {
            setMessage(what + ' ' + state.blocked);
            actions.append(button('Schließen', null, close, true));
            lock();
            return;
        }
        setMessage(
            what +
                ' Alles auf der Fotobox und auf der Speicherkarte der Kamera wird gelöscht. Zum Löschen 2 Sekunden gedrückt halten.'
        );
        actions.append(
            holdButton('Alles löschen', 'fa-trash', () => {
                actions.innerHTML = '';
                setMessage('Wird gelöscht … die Speicherkarte wird geleert, bitte warten.');
                wipeRequest(password, 'wipe', 180000)
                    .done((data) => {
                        const r = data.result;
                        let text =
                            'Gelöscht: ' +
                            r.images +
                            (r.images === 1 ? ' Foto' : ' Fotos') +
                            (r.raws ? ', ' + r.raws + ' RAW' : '') +
                            (r.card_before >= 0 ? ', ' + r.card_before + ' Dateien auf der Speicherkarte' : '') +
                            '.';
                        if (!r.card_ok) {
                            text += ' Die Speicherkarte konnte nicht geleert werden – ist die Kamera an?';
                        }
                        setMessage(text);
                        actions.append(button('Fertig', null, () => window.location.reload(), true));
                        lock();
                    })
                    .fail((xhr) => {
                        setMessage(wipeError(xhr, 'Löschen fehlgeschlagen'));
                        actions.append(button('Schließen', null, close, true));
                        lock();
                    });
            }),
            button('Abbrechen', null, close)
        );
        lock();
    }

    function open() {
        if (overlay) {
            return;
        }
        overlay = document.createElement('div');
        overlay.className = 'kioskmenu';
        overlay.innerHTML =
            '<div class="kioskmenu__inner"><h2 class="kioskmenu__title">Fotobox</h2>' +
            '<div class="kioskmenu__upload" hidden><p class="kioskmenu__upload-text"></p>' +
            '<div class="kioskmenu__upload-bar"><span></span></div></div>' +
            '<p class="kioskmenu__message"></p><div class="kioskmenu__actions"></div></div>';
        const actions = overlay.querySelector('.kioskmenu__actions');
        actions.append(
            button('WLAN wechseln', 'fa-wifi', () => {
                window.location.href = basePath + 'wifi/?manual=1';
            }),
            // nach Änderungen im Adminpanel: Seite mit den neuen Einstellungen laden
            button('Neu laden', 'fa-arrows-rotate', () => window.location.reload()),
            button('Bildformat', 'fa-camera', formatMenu),
            button('Fotos löschen', 'fa-trash', wipeMenu),
            button('Neustart', 'fa-rotate-right', () =>
                confirm('Wirklich neu starten?', 'Ja, neu starten', 'fa-rotate-right', () =>
                    power('reboot', 'Fotobox startet neu …', 'Neustart fehlgeschlagen')
                )
            ),
            button('Herunterfahren', 'fa-power-off', () =>
                confirm('Wirklich herunterfahren?', 'Ja, herunterfahren', 'fa-power-off', () =>
                    power(
                        'shutdown',
                        'Fotobox fährt herunter … Strom erst trennen, wenn das Display dunkel ist.',
                        'Herunterfahren fehlgeschlagen'
                    )
                )
            ),
            button('Abbrechen', null, close, true)
        );
        overlay.addEventListener('pointerdown', (event) => event.stopPropagation());
        document.body.appendChild(overlay);
        lock();
        refreshUpload();
        overlay.uploadTimer = setInterval(refreshUpload, 2000);
    }

    document.addEventListener(
        'pointerdown',
        () => {
            const now = Date.now();
            gapBeforeTap = now - lastTap;
            lastTap = now;
            if (overlay) {
                return;
            }
            taps = gapBeforeTap > MAX_GAP_MS ? 1 : taps + 1;
            if (taps >= TAPS_NEEDED) {
                taps = 0;
                open();
            }
        },
        true
    );
})();
