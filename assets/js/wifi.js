/* globals photoboothTools */
/**
 * WLAN-Auswahl beim Kiosk-Start (wifi/index.php).
 *
 * Router-Modus (api/wifi.php meldet mode "router"): Der WISP-Router sucht und verbindet
 * die Netze, "Mobiles Netz verwenden" schaltet ihn auf die SIM-Karte, und verlangt ein
 * WLAN eine Anmeldung, wird die Anmeldeseite im Kiosk geöffnet.
 */
(function () {
    const AUTO_CONTINUE_SECONDS = 5;
    // ohne Eingabe geht es auch ohne WLAN irgendwann weiter, damit die Box nie hängen bleibt
    const IDLE_CONTINUE_SECONDS = 90;
    const API = '../api/wifi.php';

    const root = document.querySelector('.wifi');
    const startUrl = root.dataset.startUrl || '/';
    const el = (id) => document.getElementById(id);

    let countdownTimer = null;
    let idleTimer = null;
    let selectedSsid = null;
    let selectedBssid = '';
    let routerMode = false;
    let portalUrl = null;
    // sobald jemand tippt, nicht mehr automatisch weiterspringen
    let userInteracted = false;
    let statusPoll = null;

    function goToStart() {
        window.location.href = startUrl;
    }

    function setStatus(text) {
        el('wifi-status').textContent = text;
    }

    function show(id, visible) {
        el(id).hidden = !visible;
    }

    function resetIdleTimer() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(goToStart, IDLE_CONTINUE_SECONDS * 1000);
    }

    function stopCountdown() {
        clearInterval(countdownTimer);
        countdownTimer = null;
        show('wifi-auto', false);
    }

    function startCountdown(ssid, ip, hostname) {
        setStatus('Verbunden');
        el('wifi-info-ssid').textContent = ssid;
        el('wifi-info-ip').textContent = ip || '–';
        el('wifi-info-hostname').textContent = hostname || '–';
        show('wifi-picker', false);
        show('wifi-auto', true);
        let remaining = AUTO_CONTINUE_SECONDS;
        el('wifi-countdown').textContent = remaining;
        countdownTimer = setInterval(() => {
            remaining -= 1;
            el('wifi-countdown').textContent = remaining;
            if (remaining <= 0) {
                clearInterval(countdownTimer);
                goToStart();
            }
        }, 1000);
    }

    function busy(text) {
        el('wifi-busy-text').textContent = text;
        show('wifi-busy', Boolean(text));
    }

    function uplinkLabel(status) {
        return status.uplink === 'mobile' ? 'Mobilfunk' : status.ssid || '–';
    }

    // ---- Anmeldeseite (Captive Portal) ----

    function showPortal(ssid, url) {
        stopCountdown();
        portalUrl = url;
        setStatus('Anmeldung erforderlich');
        el('wifi-portal-ssid').textContent = ssid || 'Dieses WLAN';
        show('wifi-picker', false);
        show('wifi-portal', true);
    }

    function hidePortal() {
        show('wifi-portal', false);
    }

    el('wifi-portal-open').addEventListener('click', () => {
        if (portalUrl) {
            // fremde Seite im Kiosk; die Kiosk-Erweiterung bringt uns mit ?portal=done zurück
            window.location.href = portalUrl;
        }
    });
    el('wifi-portal-other').addEventListener('click', () => {
        hidePortal();
        scan();
    });
    el('wifi-portal-skip').addEventListener('click', goToStart);

    // Ergebnis eines Verbindungswechsels im Router-Modus auswerten
    // (status: bereits geholter Status mit IP/Name, sonst wird er hier nachgeladen)
    function handleUplink(label, internet, portal, status) {
        if (internet === 'online' && status && status.ip) {
            startCountdown(label, status.ip, status.hostname);
        } else if (internet === 'online') {
            busy('Verbunden – einen Moment …');
            fetchStatus().then((fresh) => {
                busy('');
                startCountdown(label, fresh.ip, fresh.hostname);
            });
        } else if (internet === 'captive') {
            showPortal(label, portal);
        } else {
            setStatus(label + ': verbunden, aber kein Internet');
            scan();
        }
    }

    function useMobile() {
        busy('Schalte auf Mobilfunk um …');
        photoboothTools
            .ajaxWithCsrf({ url: API, method: 'POST', dataType: 'json', data: { action: 'mobile' } })
            .done((data) => {
                busy('');
                if (data.success && data.internet === 'online') {
                    handleUplink('Mobilfunk', 'online');
                } else {
                    setStatus('Mobilfunk: keine Verbindung – SIM-Karte prüfen');
                    scan();
                }
            })
            .fail(() => {
                busy('');
                setStatus('Umschalten fehlgeschlagen');
            });
    }

    function signalIcon(signal) {
        if (signal >= 70) {
            return 'wifi-signal--strong';
        }
        if (signal >= 40) {
            return 'wifi-signal--medium';
        }

        return 'wifi-signal--weak';
    }

    function renderMobile(list, mobile) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wifi-network wifi-network--mobile' + (mobile.active ? ' wifi-network--active' : '');
        const icon = document.createElement('i');
        icon.className = 'fa fa-signal wifi-signal wifi-signal--strong';
        const name = document.createElement('span');
        name.className = 'wifi-network__name';
        name.textContent = 'Mobiles Netz verwenden';
        const meta = document.createElement('span');
        meta.className = 'wifi-network__meta';
        if (mobile.active) {
            meta.textContent = 'aktiv';
        } else if (mobile.sim && /detach|absent|no sim|not inserted/i.test(mobile.sim)) {
            meta.textContent = 'keine SIM-Karte';
        }
        button.append(icon, name, meta);
        button.addEventListener('click', () => {
            resetIdleTimer();
            useMobile();
        });
        item.appendChild(button);
        list.appendChild(item);
    }

    function renderNetworks(networks, mobile) {
        const list = el('wifi-list');
        list.innerHTML = '';
        if (mobile && mobile.available) {
            renderMobile(list, mobile);
        }
        if (networks.length === 0) {
            const empty = document.createElement('li');
            empty.className = 'wifi-list__empty';
            empty.textContent = 'Keine WLANs gefunden';
            list.appendChild(empty);

            return;
        }
        networks.forEach((network) => {
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'wifi-network' + (network.active ? ' wifi-network--active' : '');

            const icon = document.createElement('i');
            icon.className = 'fa fa-wifi wifi-signal ' + signalIcon(network.signal);
            const name = document.createElement('span');
            name.className = 'wifi-network__name';
            name.textContent = network.ssid;
            const meta = document.createElement('span');
            meta.className = 'wifi-network__meta';
            if (network.active) {
                meta.textContent = 'verbunden';
            } else if (network.known) {
                meta.textContent = 'gespeichert';
            }
            button.append(icon, name, meta);
            if (network.secured) {
                const lock = document.createElement('i');
                lock.className = 'fa fa-lock wifi-network__lock';
                button.appendChild(lock);
            }

            button.addEventListener('click', () => {
                resetIdleTimer();
                if (network.active && !routerMode) {
                    goToStart();
                } else if (network.active) {
                    // verbunden, aber evtl. noch nicht angemeldet: Internet prüfen
                    busy('Prüfe Verbindung mit ' + network.ssid + ' …');
                    fetchStatus().then((status) => {
                        busy('');
                        handleUplink(network.ssid, status.internet, status.portal, status);
                    });
                } else if (network.known || !network.secured) {
                    connect(network.ssid, '', network);
                } else {
                    openDialog(network.ssid, network.bssid);
                }
            });
            item.appendChild(button);
            list.appendChild(item);
        });
    }

    function scan() {
        resetIdleTimer();
        stopCountdown();
        hidePortal();
        show('wifi-picker', true);
        // der Router braucht für die Suche gut 10 s
        busy(routerMode ? 'Router sucht WLANs …' : 'Suche WLANs …');
        $.getJSON(API, { action: 'list' })
            .done((data) => renderNetworks(data.networks || [], data.mobile))
            .fail(() => renderNetworks([], routerMode ? { available: true } : null))
            .always(() => busy(''));
    }

    function connect(ssid, password, network) {
        busy('Verbinde mit ' + ssid + ' …' + (routerMode ? ' (bis zu 30 s)' : ''));
        photoboothTools
            .ajaxWithCsrf({
                url: API,
                method: 'POST',
                dataType: 'json',
                data: {
                    action: 'connect',
                    ssid: ssid,
                    bssid: (network && network.bssid) || selectedBssid || '',
                    password: password
                }
            })
            .done((data) => {
                busy('');
                if (data.success) {
                    closeDialog();
                    if (routerMode) {
                        handleUplink(ssid, data.internet, data.portal);
                    } else {
                        fetchStatus().then((status) => startCountdown(ssid, status.ip, status.hostname));
                    }
                } else if (network && !network.secured) {
                    setStatus('Verbindung mit ' + ssid + ' fehlgeschlagen');
                } else if (password !== '' || !el('wifi-dialog').hidden) {
                    showDialogError('Verbindung fehlgeschlagen. Passwort prüfen.');
                } else {
                    // gespeichertes Passwort passt nicht (mehr): neu fragen
                    openDialog(ssid, network && network.bssid);
                    showDialogError('Gespeichertes Passwort funktioniert nicht.');
                }
            })
            .fail(() => {
                busy('');
                setStatus('Verbindung fehlgeschlagen');
            });
    }

    // ---- Passwort-Dialog mit Bildschirmtastatur ----

    const layouts = {
        lower: ['1234567890', 'qwertzuiop', 'asdfghjkl', 'yxcvbnm'],
        upper: ['1234567890', 'QWERTZUIOP', 'ASDFGHJKL', 'YXCVBNM'],
        symbols: ['!"§$%&/()=', '?@#+*-_.,;', ':<>[]{}\\|~', '\'^°€`´']
    };
    let layout = 'lower';

    function keyButton(label, onPress, extraClass) {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'wifi-key' + (extraClass ? ' ' + extraClass : '');
        key.textContent = label;
        key.addEventListener('click', () => {
            resetIdleTimer();
            onPress();
        });

        return key;
    }

    function renderKeyboard() {
        const keyboard = el('wifi-keyboard');
        const input = el('wifi-password');
        keyboard.innerHTML = '';
        layouts[layout].forEach((row) => {
            const rowEl = document.createElement('div');
            rowEl.className = 'wifi-keyboard__row';
            Array.from(row).forEach((char) => {
                rowEl.appendChild(
                    keyButton(char, () => {
                        input.value += char;
                        if (layout === 'upper') {
                            layout = 'lower';
                            renderKeyboard();
                        }
                    })
                );
            });
            keyboard.appendChild(rowEl);
        });
        const controls = document.createElement('div');
        controls.className = 'wifi-keyboard__row';
        controls.appendChild(
            keyButton(
                '⇧',
                () => {
                    layout = layout === 'upper' ? 'lower' : 'upper';
                    renderKeyboard();
                },
                'wifi-key--wide' + (layout === 'upper' ? ' wifi-key--active' : '')
            )
        );
        controls.appendChild(
            keyButton(
                layout === 'symbols' ? 'abc' : '#+=',
                () => {
                    layout = layout === 'symbols' ? 'lower' : 'symbols';
                    renderKeyboard();
                },
                'wifi-key--wide'
            )
        );
        controls.appendChild(keyButton('Leertaste', () => (input.value += ' '), 'wifi-key--space'));
        controls.appendChild(keyButton('⌫', () => (input.value = input.value.slice(0, -1)), 'wifi-key--wide'));
        keyboard.appendChild(controls);
    }

    function showDialogError(text) {
        el('wifi-dialog-error').textContent = text;
        show('wifi-dialog-error', Boolean(text));
    }

    function openDialog(ssid, bssid) {
        selectedSsid = ssid;
        selectedBssid = bssid || '';
        el('wifi-dialog-ssid').textContent = ssid;
        el('wifi-password').value = '';
        el('wifi-password').type = 'password';
        showDialogError('');
        layout = 'lower';
        renderKeyboard();
        show('wifi-dialog', true);
    }

    function closeDialog() {
        show('wifi-dialog', false);
        selectedSsid = null;
        selectedBssid = '';
    }

    el('wifi-password-toggle').addEventListener('click', () => {
        const input = el('wifi-password');
        input.type = input.type === 'password' ? 'text' : 'password';
    });
    el('wifi-dialog-cancel').addEventListener('click', () => {
        resetIdleTimer();
        closeDialog();
    });
    el('wifi-dialog-connect').addEventListener('click', () => {
        resetIdleTimer();
        const password = el('wifi-password').value;
        if (password.length < 8) {
            showDialogError('Das Passwort muss mindestens 8 Zeichen haben.');

            return;
        }
        connect(selectedSsid, password, { ssid: selectedSsid, bssid: selectedBssid, secured: true });
    });

    el('wifi-change').addEventListener('click', scan);
    el('wifi-continue-now').addEventListener('click', goToStart);
    el('wifi-rescan').addEventListener('click', scan);
    el('wifi-skip').addEventListener('click', goToStart);
    document.addEventListener('pointerdown', () => {
        userInteracted = true;
        resetIdleTimer();
    });

    function fetchStatus() {
        return $.getJSON(API, { action: 'status' }).then(
            (data) => {
                routerMode = data.mode === 'router';
                // schon online: der Knopf führt einfach zurück, ohne etwas zu ändern
                el('wifi-skip-label').textContent = data.connected ? 'Zurück' : 'Ohne WLAN weiter';

                return data;
            },
            () => ({ connected: false, unavailable: true })
        );
    }

    // Beim Booten verbindet sich das gespeicherte WLAN oft erst nach der Seite:
    // daher eine Weile warten, bevor die Liste kommt (BOOT_WAIT_TRIES × 2 s).
    const BOOT_WAIT_TRIES = 10;
    // der Router braucht nach dem Einschalten länger (~1 min)
    const ROUTER_WAIT_TRIES = 30;

    function waitForRouter(data, attempt) {
        if (data.internet === 'online') {
            startCountdown(uplinkLabel(data), data.ip, data.hostname);
        } else if (data.internet === 'captive' && !userInteracted) {
            showPortal(data.ssid, data.portal);
        } else if (attempt < ROUTER_WAIT_TRIES && !userInteracted) {
            setStatus(data.reachable ? 'Router verbindet sich …' : 'Warte auf den Router …');
            setTimeout(() => waitForConnection(attempt + 1), 2000);
        } else {
            setStatus(data.reachable ? 'Kein Internet – bitte Netz wählen' : 'Router nicht erreichbar');
            showListAndWatch();
        }
    }

    function waitForConnection(attempt) {
        fetchStatus().then((data) => {
            if (routerMode) {
                waitForRouter(data, attempt);
            } else if (data.connected && data.ssid) {
                startCountdown(data.ssid, data.ip, data.hostname);
            } else if (data.unavailable) {
                setStatus('WLAN-Status nicht verfügbar');
                showListAndWatch();
            } else if (attempt < BOOT_WAIT_TRIES && !userInteracted) {
                setStatus('Suche gespeichertes WLAN …');
                setTimeout(() => waitForConnection(attempt + 1), 2000);
            } else {
                setStatus('Nicht verbunden – bitte WLAN wählen');
                showListAndWatch();
            }
        });
    }

    // Liste anzeigen und im Hintergrund weiter prüfen, ob doch eine Verbindung zustande kommt
    function showListAndWatch() {
        scan();
        clearInterval(statusPoll);
        statusPoll = setInterval(() => {
            if (userInteracted || countdownTimer) {
                clearInterval(statusPoll);
                return;
            }
            fetchStatus().then((data) => {
                if (data.connected && (data.ssid || routerMode) && !userInteracted) {
                    clearInterval(statusPoll);
                    startCountdown(routerMode ? uplinkLabel(data) : data.ssid, data.ip, data.hostname);
                }
            });
        }, 8000);
    }

    function manualStatusText(data) {
        if (!routerMode) {
            return data.connected && data.ssid ? 'Verbunden mit ' + data.ssid : 'Nicht verbunden';
        }
        if (data.internet === 'online') {
            return 'Online über ' + uplinkLabel(data);
        }

        return data.internet === 'captive' ? uplinkLabel(data) + ': Anmeldung fehlt' : 'Kein Internet';
    }

    resetIdleTimer();
    if (new URLSearchParams(window.location.search).has('manual')) {
        // aus dem Kiosk-Menü aufgerufen: nicht automatisch weiterspringen
        userInteracted = true;
        fetchStatus().then((data) => {
            setStatus(manualStatusText(data));
            scan();
        });
    } else {
        waitForConnection(0);
    }
})();
