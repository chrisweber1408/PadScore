/* Padel Scoreboard – Vanilla JS, kein Build-Schritt. */
'use strict';

(function () {
  // ------------------------------------------------------------------
  // Konstanten & Zustand
  // ------------------------------------------------------------------
  const STORE_KEY = 'padel-scoreboard-v1';
  const HISTORY_MAX = 1000;
  const DOUBLE_MS = 1200;
  const APP_VERSION = 'v9'; // bei jeder Änderung zusammen mit CACHE in sw.js erhöhen

  const DEFAULT_SETTINGS = {
    nameA: 'TEAM A',
    nameB: 'TEAM B',
    deuce: 'golden',     // 'golden' | 'ad'
    setLength: 6,        // 6 | 4
    inputMode: 'direct', // 'direct' | 'double'
    sound: true,
    tiebreak: false,     // false = bei 6:6 (bzw. 4:4) entscheidet das nächste Game (7:6), true = Tie-Break
    // Controller-Belegung (anlernbar in den Einstellungen).
    // {t:'pad', i:<Button-Index>} oder {t:'key', code, key}
    // Standard: L1 = Team links, R1 = Team rechts, B = Undo (Standard-Gamepad-Layout)
    binds: { a: { t: 'pad', i: 4 }, b: { t: 'pad', i: 5 }, undo: { t: 'pad', i: 1 } },
    remote: false,       // Fernbedienung über ntfy.sh (Apple Watch / iPhone)
    remoteTopic: ''      // geheimer Kanalname, wird beim ersten Start erzeugt
  };
  const DEFAULT_BINDS = JSON.stringify(DEFAULT_SETTINGS.binds);

  const freshMatch = () => ({
    sets: [],               // [{a, b, winner, tb}]  tb = Tie-Break-Punkte des Verlierers
    games: { a: 0, b: 0 },
    points: { a: 0, b: 0 },
    tiebreak: false
  });

  let settings = Object.assign({}, DEFAULT_SETTINGS, { binds: JSON.parse(DEFAULT_BINDS) });
  let match = freshMatch();
  let history = []; // Stack aus JSON-Snapshots von `match`

  const $ = (id) => document.getElementById(id);
  const other = (t) => (t === 'a' ? 'b' : 'a');

  // ------------------------------------------------------------------
  // Persistenz
  // ------------------------------------------------------------------
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      settings = Object.assign({}, DEFAULT_SETTINGS, d.settings || {});
      settings.binds = Object.assign(JSON.parse(DEFAULT_BINDS), settings.binds || {});
      if (d.match && d.match.points && d.match.games) match = d.match;
      normalizeTiebreak();
      if (Array.isArray(d.history)) history = d.history;
    } catch (e) {
      console.warn('Spielstand konnte nicht geladen werden', e);
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ settings, match, history }));
    } catch (e) {
      // Speicher voll → ältere Undo-Schritte opfern und erneut versuchen
      if (history.length > 50) {
        history = history.slice(-50);
        try { localStorage.setItem(STORE_KEY, JSON.stringify({ settings, match, history })); } catch (_) {}
      }
    }
  }

  // ------------------------------------------------------------------
  // Spiellogik
  // ------------------------------------------------------------------
  const setsWon = (t) => match.sets.filter((s) => s.winner === t).length;

  // Tie-Break abgeschaltet, aber ein laufender Tie-Break gespeichert → als normales Game neu beginnen
  function normalizeTiebreak() {
    if (!settings.tiebreak && match.tiebreak) {
      match.tiebreak = false;
      match.points = { a: 0, b: 0 };
    }
  }

  function pushHistory() {
    history.push(JSON.stringify(match));
    if (history.length > HISTORY_MAX) history.shift();
  }

  function addPoint(t) {
    pushHistory();
    const o = other(t);
    const p = match.points;
    p[t]++;

    let event = 'point';
    if (match.tiebreak) {
      if (p[t] >= 7 && p[t] - p[o] >= 2) event = winGame(t);
    } else if (settings.deuce === 'golden') {
      if (p[t] >= 4) event = winGame(t);
    } else if (p[t] >= 4 && p[t] - p[o] >= 2) {
      event = winGame(t);
    }

    save();
    render();
    flashTeam(t);
    sound(event === 'point' ? t : event);
  }

  function winGame(t) {
    const o = other(t);
    const g = match.games;
    const N = Number(settings.setLength);
    const wasTiebreak = match.tiebreak;
    const tbLoserPoints = match.points[o];

    g[t]++;
    match.points = { a: 0, b: 0 };

    // Satzgewinn: N Games mit 2 Vorsprung, oder ohne Tie-Break das Entscheidungs-Game nach N:N (7:6)
    const decider = !settings.tiebreak && g[t] === N + 1 && g[o] === N;
    if (wasTiebreak || decider || (g[t] >= N && g[t] - g[o] >= 2)) {
      match.sets.push({ a: g.a, b: g.b, winner: t, tb: wasTiebreak ? tbLoserPoints : null });
      match.games = { a: 0, b: 0 };
      match.tiebreak = false;
      // Kein Match-Ende: es wird einfach mit dem nächsten Satz weitergezählt.
      return 'set';
    }
    if (settings.tiebreak && g.a === N && g.b === N) match.tiebreak = true;
    return 'game';
  }

  function undo() {
    if (!history.length) { sound('error'); return; }
    match = JSON.parse(history.pop());
    save();
    render();
    sound('undo');
  }

  function newMatch() {
    pushHistory(); // so lässt sich auch ein versehentlicher Reset per Undo zurückholen
    match = freshMatch();
    save();
    render();
    sound('set');
  }

  // Anzeige-Texte für Punkte + Phase
  function pointView() {
    const a = match.points.a;
    const b = match.points.b;
    const name = (t) => (t === 'a' ? settings.nameA : settings.nameB) || (t === 'a' ? 'TEAM A' : 'TEAM B');

    if (match.tiebreak) {
      return { a: String(a), b: String(b), phase: 'TIE-BREAK', hot: true, adv: null };
    }
    const L = ['0', '15', '30', '40'];
    if (a >= 3 && b >= 3) {
      if (settings.deuce === 'golden' || a === b) {
        return settings.deuce === 'golden'
          ? { a: '40', b: '40', phase: 'GOLDEN POINT', hot: true, adv: null }
          : { a: '40', b: '40', phase: 'EINSTAND', hot: true, adv: null };
      }
      const lead = a > b ? 'a' : 'b';
      return {
        a: lead === 'a' ? 'AD' : '40',
        b: lead === 'b' ? 'AD' : '40',
        phase: 'VORTEIL ' + name(lead).toUpperCase(),
        hot: true,
        adv: lead
      };
    }
    const N = Number(settings.setLength);
    const deciderGame = !settings.tiebreak && match.games.a === N && match.games.b === N;
    return {
      a: L[Math.min(a, 3)], b: L[Math.min(b, 3)],
      phase: deciderGame ? 'ENTSCHEIDUNGS-GAME' : 'SATZ ' + (match.sets.length + 1),
      hot: deciderGame, adv: null
    };
  }

  // ------------------------------------------------------------------
  // Rendering
  // ------------------------------------------------------------------
  const MAX_CHIPS = 6; // nur die letzten Sätze in der Mitte anzeigen

  function setChip(s) {
    const a = '<span class="' + (s.winner === 'a' ? 'wa' : '') + '">' + s.a + (s.tb != null && s.winner === 'b' ? '<sup>' + s.tb + '</sup>' : '') + '</span>';
    const b = '<span class="' + (s.winner === 'b' ? 'wb' : '') + '">' + s.b + (s.tb != null && s.winner === 'a' ? '<sup>' + s.tb + '</sup>' : '') + '</span>';
    return '<div class="chip">' + a + ':' + b + '</div>';
  }

  function render() {
    const nameA = settings.nameA || 'TEAM A';
    const nameB = settings.nameB || 'TEAM B';
    $('nameA').textContent = nameA;
    $('nameB').textContent = nameB;

    const v = pointView();
    $('pointsA').textContent = v.a;
    $('pointsB').textContent = v.b;
    $('teamA').classList.toggle('adv', v.adv === 'a');
    $('teamB').classList.toggle('adv', v.adv === 'b');

    $('gamesA').textContent = match.games.a;
    $('gamesB').textContent = match.games.b;
    $('setsA').textContent = 'SÄTZE ' + setsWon('a');
    $('setsB').textContent = 'SÄTZE ' + setsWon('b');

    const phase = $('phase');
    phase.textContent = v.phase;
    phase.classList.toggle('hot', v.hot);

    $('setHistory').innerHTML = match.sets.length
      ? '<div class="title">SÄTZE</div>' + match.sets.slice(-MAX_CHIPS).map(setChip).join('')
      : '';

    $('modeInfo').textContent = [
      settings.deuce === 'golden' ? 'Golden Point' : 'Vorteil',
      settings.setLength == 4 ? 'Kurzsatz (4)' : 'Satz bis 6',
      settings.tiebreak ? 'Tie-Break' : 'ohne Tie-Break',
      settings.inputMode === 'double' ? 'Doppelklick' : 'Direkt'
    ].join(' · ');
  }

  function flashTeam(t) {
    const el = $(t === 'a' ? 'teamA' : 'teamB');
    el.classList.remove('flash');
    void el.offsetWidth; // Animation neu starten
    el.classList.add('flash');
  }

  // ------------------------------------------------------------------
  // Audio (Web Audio API Synthesizer)
  // ------------------------------------------------------------------
  let actx = null;

  function audio() {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    if (!actx) actx = new C();
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }

  function tone(freq, start, dur, type, vol, endFreq) {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + start;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.3, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  const SOUNDS = {
    // Team A: ein tiefer Ton
    a: () => tone(440, 0, 0.22, 'square', 0.18),
    // Team B: zwei hohe kurze Töne
    b: () => { tone(988, 0, 0.1, 'square', 0.16); tone(988, 0.14, 0.1, 'square', 0.16); },
    // Spielgewinn: aufsteigender Dreiklang
    game: () => { tone(523, 0, 0.14, 'triangle', 0.35); tone(659, 0.13, 0.14, 'triangle', 0.35); tone(784, 0.26, 0.28, 'triangle', 0.35); },
    // Satzgewinn: längere Fanfare
    set: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, i === 3 ? 0.45 : 0.14, 'triangle', 0.35)); },
    // Undo: absteigender Gleitton
    undo: () => tone(700, 0, 0.28, 'sawtooth', 0.14, 220),
    // Doppelklick-Modus: erster Druck registriert
    arm: () => tone(1500, 0, 0.035, 'sine', 0.12),
    error: () => tone(140, 0, 0.25, 'square', 0.15)
  };

  function sound(name) {
    if (!settings.sound || !SOUNDS[name]) return;
    try { SOUNDS[name](); } catch (e) { /* Audio nicht verfügbar */ }
  }

  // ------------------------------------------------------------------
  // Eingabe: Tastatur (Bluetooth-Controller) & Touch
  // ------------------------------------------------------------------
  const KEY_MAP = {
    ArrowLeft: 'a', a: 'a', A: 'a', w: 'a', W: 'a',
    ArrowRight: 'b', d: 'b', D: 'b', k: 'b', K: 'b',
    Backspace: 'undo', Escape: 'undo', z: 'undo', Z: 'undo', x: 'undo', X: 'undo'
  };
  // Fallback über physische Tastencodes (z. B. deutsches Layout: Z/Y vertauscht)
  const CODE_MAP = {
    KeyA: 'a', KeyW: 'a', KeyD: 'b', KeyK: 'b', KeyZ: 'undo', KeyX: 'undo'
  };

  let pending = null; // { action, time, timer }

  function clearPending() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    $('teamA').classList.remove('pending');
    $('teamB').classList.remove('pending');
    $('btnUndo').classList.remove('pending');
    $('btnUndo').textContent = '↶ Undo';
  }

  function run(action) {
    if (action === 'undo') undo();
    else addPoint(action);
  }

  function trigger(action, fromController) {
    if (fromController && settings.inputMode === 'double') {
      const now = performance.now();
      if (pending && pending.action === action && now - pending.time <= DOUBLE_MS) {
        clearPending();
        run(action);
      } else {
        clearPending();
        pending = { action, time: now, timer: setTimeout(clearPending, DOUBLE_MS) };
        if (action === 'a') $('teamA').classList.add('pending');
        if (action === 'b') $('teamB').classList.add('pending');
        if (action === 'undo') { $('btnUndo').classList.add('pending'); $('btnUndo').textContent = '↶ NOCHMAL'; }
        sound('arm');
      }
      return;
    }
    run(action);
  }

  const openModal = () => {
    const m = document.querySelector('#settingsModal:not([hidden]), #confirmModal:not([hidden])');
    return m;
  };

  function keyLabel(e) {
    return e.key === ' ' ? 'Space' : e.key + (e.code && e.code !== e.key ? ' (' + e.code + ')' : '');
  }

  function onKeyDown(e) {
    $('badgeKey').textContent = 'Taste: ' + keyLabel(e);
    requestWakeLock();
    armBackTrap();
    if (e.key !== 'Escape') restoreFullscreen();

    // Anlern-Modus: nächste Taste wird der gewählten Aktion zugewiesen
    if (learning) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === 'Escape') stopLearning(); else assignBind(learning, { t: 'key', code: e.code, key: e.key });
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (e.key === 'Escape') { e.preventDefault(); closeModals(); }
      return;
    }

    const modal = openModal();
    if (modal) {
      if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); closeModals(); }
      return;
    }

    const action = actionForKey(e) || KEY_MAP[e.key] || CODE_MAP[e.code];
    // Alle anderen Tasten sind unbelegt: Browser-Standardaktionen (Zurück,
    // Enter auf fokussiertem Button, Space-Scrollen, Tab …) werden unterdrückt.
    if (!action) {
      if (!/^F\d+$/.test(e.key)) e.preventDefault();
      return;
    }
    e.preventDefault();
    if (e.repeat) return; // gedrückt gehaltene Taste nicht mehrfach zählen
    controllerInput(action, 'key');
  }

  // ------------------------------------------------------------------
  // Controller-Eingabe mit Duplikat-Schutz: Manche Geräte melden denselben
  // Druck sowohl als Taste als auch über die Gamepad-API → nur einmal zählen.
  let lastInput = { action: null, source: null, time: 0 };

  function controllerInput(action, source) {
    const now = performance.now();
    if (lastInput.action === action && lastInput.source !== source && now - lastInput.time < 120) return;
    lastInput = { action, source, time: now };
    trigger(action, true);
  }

  // ------------------------------------------------------------------
  // Gamepad-API (z. B. Xbox-Controller)
  // Solange die Seite Gamepads aktiv abfragt, leitet Chrome/Silk unter Android
  // die Controller-Tasten an die Seite statt an den Browser – dadurch lösen
  // L1/R1 (Tab-Wechsel) und B (Zurück) keine Browser-Aktion mehr aus.
  // Belegt sind nur die drei Tasten aus settings.binds (Standard L1 / R1 / B),
  // alle anderen Tasten bleiben ohne Funktion.
  // ------------------------------------------------------------------
  // Namen nach "Standard Gamepad"-Layout (bei anderen Controllern evtl. abweichend)
  const PAD_NAMES = {
    0: 'A', 1: 'B', 2: 'X', 3: 'Y', 4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2', 8: 'Select', 9: 'Start',
    10: 'L3', 11: 'R3', 12: 'Pad hoch', 13: 'Pad runter', 14: 'Pad links', 15: 'Pad rechts', 16: 'Home'
  };
  const ACTION_NAMES = { a: 'Team links', b: 'Team rechts', undo: 'Undo' };
  const padPrev = {}; // gamepad.index → Array vorheriger Button-Zustände

  function padLabel(i) {
    return PAD_NAMES[i] ? PAD_NAMES[i] + ' (Nr. ' + i + ')' : 'Taste Nr. ' + i;
  }

  function actionForPad(i) {
    const b = settings.binds || {};
    return Object.keys(ACTION_NAMES).find((act) => b[act] && b[act].t === 'pad' && b[act].i === i) || null;
  }

  function actionForKey(e) {
    const b = settings.binds || {};
    return Object.keys(ACTION_NAMES).find((act) => b[act] && b[act].t === 'key' &&
      (b[act].code ? b[act].code === e.code : b[act].key === e.key)) || null;
  }

  function pollGamepads() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (!gp) continue;
      const prev = padPrev[gp.index] || [];
      const now = gp.buttons.map((b) => b.pressed || b.value > 0.5);
      now.forEach((pressed, bi) => {
        if (!pressed || prev[bi]) return; // nur steigende Flanke
        requestWakeLock();
        if (learning) { assignBind(learning, { t: 'pad', i: bi }); return; }
        const action = actionForPad(bi);
        $('badgeKey').textContent = 'Pad: ' + padLabel(bi) + (action ? ' → ' + ACTION_NAMES[action] : ' (ohne Funktion)');
        if (action && !openModal()) controllerInput(action, 'pad');
      });
      padPrev[gp.index] = now;
    }
    requestAnimationFrame(pollGamepads);
  }

  // ------------------------------------------------------------------
  // Tasten anlernen (Einstellungen)
  // ------------------------------------------------------------------
  let learning = null; // 'a' | 'b' | 'undo' | null

  function bindLabel(b) {
    if (!b) return '– nicht belegt –';
    if (b.t === 'pad') return 'Controller: ' + padLabel(b.i);
    return 'Tastatur: ' + (b.key === ' ' ? 'Space' : b.key);
  }

  function sameBind(x, y) {
    if (!x || !y || x.t !== y.t) return false;
    return x.t === 'pad' ? x.i === y.i : (x.code || x.key) === (y.code || y.key);
  }

  function updateBindUI() {
    Object.keys(ACTION_NAMES).forEach((act) => {
      const btn = document.querySelector('[data-learn="' + act + '"]');
      if (!btn) return;
      btn.classList.toggle('learning', learning === act);
      btn.textContent = learning === act ? 'Jetzt Taste am Controller drücken …' : bindLabel(settings.binds[act]);
    });
  }

  function startLearning(act) {
    learning = learning === act ? null : act;
    updateBindUI();
  }

  function stopLearning() {
    learning = null;
    updateBindUI();
  }

  function assignBind(act, bind) {
    // Dieselbe Taste darf nur eine Aktion haben
    Object.keys(settings.binds).forEach((other) => {
      if (other !== act && sameBind(settings.binds[other], bind)) settings.binds[other] = null;
    });
    settings.binds[act] = bind;
    learning = null;
    save();
    updateBindUI();
    sound('arm');
  }

  function resetBinds() {
    settings.binds = JSON.parse(DEFAULT_BINDS);
    learning = null;
    save();
    updateBindUI();
  }

  // ------------------------------------------------------------------
  // Modals
  // ------------------------------------------------------------------
  function closeModals() {
    stopLearning();
    $('settingsModal').hidden = true;
    $('confirmModal').hidden = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  // Ausgewählte Optionen deutlich hervorheben (Klasse statt :has() für ältere Browser)
  function syncOptUI() {
    document.querySelectorAll("#settingsForm .opt").forEach((l) => {
      const i = l.querySelector("input");
      l.classList.toggle("selected", !!(i && i.checked));
    });
  }

  function openSettings() {
    const f = $('settingsForm');
    f.nameA.value = settings.nameA;
    f.nameB.value = settings.nameB;
    f.querySelectorAll('input[type="radio"]').forEach((r) => {
      r.checked = String(settings[r.name]) === r.value;
    });
    f.sound.checked = !!settings.sound;
    f.remote.checked = !!settings.remote;
    f.remoteTopic.value = settings.remoteTopic;
    updateRemoteUI();
    syncOptUI();
    updateBindUI();
    $('settingsModal').hidden = false;
  }

  function readSettings() {
    const f = $('settingsForm');
    const radio = (n) => { const r = f.querySelector('input[name="' + n + '"]:checked'); return r ? r.value : null; };
    settings.nameA = f.nameA.value.trim().toUpperCase() || 'TEAM A';
    settings.nameB = f.nameB.value.trim().toUpperCase() || 'TEAM B';
    settings.deuce = radio('deuce') || 'golden';
    settings.setLength = Number(radio('setLength') || 6);
    settings.inputMode = radio('inputMode') || 'direct';
    settings.sound = f.sound.checked;
    settings.tiebreak = radio('tiebreak') === 'true';
    settings.remote = f.remote.checked;
    const topic = cleanTopic(f.remoteTopic.value);
    if (topic) settings.remoteTopic = topic;
    syncOptUI();
    normalizeTiebreak();
    clearPending();
    save();
    render();
    scheduleRemoteConnect();
    updateRemoteUI();
  }

  // ------------------------------------------------------------------
  // Fernbedienung (Apple Watch / iPhone) über ntfy.sh
  // Die Watch ruft per Kurzbefehl https://ntfy.sh/<kanal>/publish?message=links auf,
  // diese Seite empfängt die Nachricht per Server-Sent Events und zählt den Punkt.
  // ------------------------------------------------------------------
  const REMOTE_BASE = 'https://ntfy.sh/';
  const REMOTE_MAX_AGE_S = 30; // ältere Nachrichten (z. B. nach Verbindungsabbruch) ignorieren
  const REMOTE_WORDS = {
    links: 'a', left: 'a', a: 'a', l: 'a',
    rechts: 'b', right: 'b', b: 'b', r: 'b',
    undo: 'undo', 'zurück': 'undo', zurueck: 'undo', u: 'undo'
  };
  let remoteES = null;
  let remoteTimer = null;
  const remoteSeen = new Set();

  function cleanTopic(s) {
    return String(s || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  }

  function newTopic() {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    return 'padscore-' + Array.from(bytes, (b) => (b % 36).toString(36)).join('');
  }

  function setRemoteBadge(text, ok) {
    const el = $('badgeRemote');
    if (!text) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = 'Watch: <span class="' + (ok ? 'on' : 'off') + '">' + text + '</span>';
  }

  function updateRemoteUI() {
    const t = settings.remoteTopic;
    document.querySelectorAll('[data-remote-url]').forEach((el) => {
      el.textContent = REMOTE_BASE + t + '/publish?message=' + el.dataset.remoteUrl;
    });
    $('remoteHelper').textContent = location.origin + location.pathname.replace(/[^/]*$/, '') + 'watch.html#' + t;
  }

  function disconnectRemote() {
    if (remoteES) { remoteES.close(); remoteES = null; }
  }

  function connectRemote() {
    disconnectRemote();
    updateRemoteUI();
    if (!settings.remote || !settings.remoteTopic || !window.EventSource) { setRemoteBadge(null); return; }
    setRemoteBadge('verbinde …', false);
    const es = new EventSource(REMOTE_BASE + encodeURIComponent(settings.remoteTopic) + '/sse');
    remoteES = es;
    es.onopen = () => setRemoteBadge('verbunden', true);
    es.onerror = () => setRemoteBadge(navigator.onLine === false ? 'offline' : 'getrennt', false); // EventSource verbindet sich selbst neu
    es.onmessage = (ev) => {
      let d;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d.event && d.event !== 'message') return;
      if (d.id) { if (remoteSeen.has(d.id)) return; remoteSeen.add(d.id); }
      if (d.time && Date.now() / 1000 - d.time > REMOTE_MAX_AGE_S) return;
      const action = REMOTE_WORDS[String(d.message || '').trim().toLowerCase()];
      $('badgeKey').textContent = 'Watch: ' + (action ? ACTION_NAMES[action] : '„' + String(d.message || '').slice(0, 20) + '“ (unbekannt)');
      if (!action || openModal()) return;
      trigger(action, false); // bewusst ausgelöst → kein Doppelklick nötig
    };
  }

  function scheduleRemoteConnect() {
    const key = settings.remote + '|' + settings.remoteTopic;
    if (scheduleRemoteConnect.last === key) return;
    scheduleRemoteConnect.last = key;
    clearTimeout(remoteTimer);
    remoteTimer = setTimeout(connectRemote, 600);
  }

  // ------------------------------------------------------------------
  // Vollbild
  // ------------------------------------------------------------------
  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  // true, solange der Nutzer Vollbild will. Wird Vollbild ungewollt beendet
  // (z. B. Zurück-Taste am Controller), holt der nächste Tastendruck es zurück.
  let wantFullscreen = false;

  function enterFullscreen() {
    const de = document.documentElement;
    const req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (!req) return;
    try {
      const r = req.call(de, { navigationUI: 'hide' });
      const after = () => {
        if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
        requestWakeLock();
      };
      if (r && r.then) r.then(after).catch(() => {}); else after();
    } catch (e) { /* ignorieren */ }
  }

  function toggleFullscreen() {
    if (!isFullscreen()) {
      wantFullscreen = true;
      enterFullscreen();
    } else {
      wantFullscreen = false;
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      try {
        const r = ex && ex.call(document);
        if (r && r.catch) r.catch(() => {});
      } catch (e) { /* ignorieren */ }
    }
  }

  function restoreFullscreen() {
    if (wantFullscreen && !isFullscreen()) enterFullscreen();
  }

  // ------------------------------------------------------------------
  // Zurück-Taste abfangen (z. B. B-Taste am Xbox-Controller unter Android)
  // Puffer aus History-Einträgen: jedes "Zurück" verbraucht nur einen davon
  // und die App bleibt offen. Aufgefüllt wird bei jeder Nutzerinteraktion,
  // weil Chrome History-Einträge ohne Interaktion beim Zurückgehen überspringt.
  // ------------------------------------------------------------------
  const TRAP_DEPTH = 5;
  let trapBuffer = (window.history.state && window.history.state.padelTrap) || 0;

  function armBackTrap() {
    try {
      while (trapBuffer < TRAP_DEPTH) {
        trapBuffer++;
        window.history.pushState({ padelTrap: trapBuffer }, '', location.href);
      }
    } catch (e) { /* ignorieren */ }
  }

  let toastTimer = null;
  function showToast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 1500);
  }

  function onPopState(e) {
    trapBuffer = (e.state && e.state.padelTrap) || 0;
    $('badgeKey').textContent = 'Taste: Zurück (blockiert)';
    showToast('Zurück-Taste blockiert');
  }

  function updateFullscreenButton() {
    $('btnFullscreen').textContent = isFullscreen() ? '✕ Vollbild beenden' : '⛶ Vollbild starten';
  }

  // ------------------------------------------------------------------
  // Screen Wake Lock
  // ------------------------------------------------------------------
  let wakeLock = null;

  function setWakeBadge(state, detail) {
    const b = $('badgeWake');
    if (state === 'na') { b.innerHTML = 'Wake Lock: <span class="off">n/v</span>'; return; }
    b.innerHTML = state
      ? 'Wake Lock: <span class="on">● aktiv</span>'
      : 'Wake Lock: <span class="off">○ aus</span>' + (detail ? ' (' + detail + ')' : '');
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) { setWakeBadge('na'); return; }
    if (document.visibilityState !== 'visible') return;
    if (wakeLock && !wakeLock.released) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      setWakeBadge(true);
      wakeLock.addEventListener('release', () => setWakeBadge(false));
    } catch (e) {
      setWakeBadge(false, e.name);
    }
  }

  // ------------------------------------------------------------------
  // Init
  // ------------------------------------------------------------------
  function blurAfter(fn) {
    return function (e) { fn(e); if (e.currentTarget && e.currentTarget.blur) e.currentTarget.blur(); };
  }

  function init() {
    load();
    render();
    updateFullscreenButton();

    window.addEventListener('keydown', onKeyDown);

    // Touch-Flächen
    $('teamA').addEventListener('click', () => trigger('a', false));
    $('teamB').addEventListener('click', () => trigger('b', false));
    $('btnUndo').addEventListener('click', blurAfter(() => undo()));

    // Leiste
    $('btnFullscreen').addEventListener('click', blurAfter(toggleFullscreen));
    $('btnSettings').addEventListener('click', blurAfter(openSettings));
    $('btnNew').addEventListener('click', blurAfter(() => { $('confirmModal').hidden = false; }));

    // Bestätigung
    $('confirmNo').addEventListener('click', closeModals);
    $('confirmYes').addEventListener('click', () => { closeModals(); newMatch(); });

    // Einstellungen (live übernehmen)
    const form = $('settingsForm');
    form.addEventListener('input', readSettings);
    form.addEventListener('change', readSettings);
    form.addEventListener('submit', (e) => { e.preventDefault(); closeModals(); });
    $('settingsClose').addEventListener('click', closeModals);
    document.querySelectorAll('[data-learn]').forEach((btn) => {
      btn.addEventListener('click', () => startLearning(btn.dataset.learn));
    });
    $('bindsReset').addEventListener('click', resetBinds);
    $('remoteNew').addEventListener('click', () => {
      $('settingsForm').remoteTopic.value = newTopic();
      readSettings();
    });
    $('soundTest').addEventListener('click', () => {
      // Spielt alle Töne nacheinander – auch wenn der Ton gerade stumm ist
      [['a', 0], ['b', 450], ['game', 900], ['undo', 1600]].forEach(([n, ms]) => {
        setTimeout(() => { try { SOUNDS[n](); } catch (_) {} }, ms);
      });
    });
    // Klick auf den abgedunkelten Hintergrund schließt Dialoge
    ['settingsModal', 'confirmModal'].forEach((id) => {
      $(id).addEventListener('click', (e) => { if (e.target.id === id) closeModals(); });
    });

    // Audio + Wake Lock brauchen oft eine Nutzerinteraktion
    const unlock = () => { audio(); requestWakeLock(); armBackTrap(); };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('popstate', onPopState);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    });
    document.addEventListener('fullscreenchange', () => { updateFullscreenButton(); requestWakeLock(); });
    document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

    requestWakeLock();

    // Gamepad-Abfrage dauerhaft laufen lassen (hält die Gamepad-API aktiv)
    if (navigator.getGamepads) requestAnimationFrame(pollGamepads);

    $('badgeVer').textContent = APP_VERSION;

    // Fernbedienung: Kanal beim ersten Start erzeugen, dann ggf. verbinden
    if (!settings.remoteTopic) { settings.remoteTopic = newTopic(); save(); }
    scheduleRemoteConnect();
    updateRemoteUI();
    window.addEventListener('online', () => { if (settings.remote) connectRemote(); });

    // Offline-Support
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      // Übernimmt eine neue Version die Kontrolle, einmal neu laden (Spielstand bleibt im localStorage)
      const hadController = !!navigator.serviceWorker.controller;
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !reloaded) { reloaded = true; location.reload(); }
      });
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
          .then((reg) => reg.update())
          .catch((e) => console.warn('SW-Registrierung fehlgeschlagen', e));
      });
    }
  }

  init();
})();
