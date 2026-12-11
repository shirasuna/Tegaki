/*
 * Tegaki - panel logic.
 *
 * Notes are drawn on a snapshot of the current comp frame and stored in a
 * sidecar file next to the project (<project>.aenotes.json), keyed by comp id
 * and frame. Nothing is added to the comp except optional comp markers and,
 * when "show in AE" is on, one guide layer.
 *
 * Coordinates are stored in comp pixels, so notes are independent of panel
 * size and of the zoom / pan of the panel's view.
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- host bridge
  var cep = window.__adobe_cep__ || window.__AENOTE_MOCK__ || null;
  var nodeRequire = (window.cep_node && window.cep_node.require) || window.require || null;
  var fs = null, np = null, os = null, cp = null;
  try {
    if (nodeRequire) {
      fs = nodeRequire('fs'); np = nodeRequire('path'); os = nodeRequire('os'); cp = nodeRequire('child_process');
    }
  } catch (e) { fs = null; }

  // ---------------------------------------------------------------- language
  // Japanese when After Effects runs in Japanese, English otherwise.
  var EN = window.TEGAKI_EN || {};
  var LANG = (function () {
    var loc = '';
    try {
      var env = JSON.parse(cep.getHostEnvironment());
      loc = env.appUILocale || env.appLocale || '';
    } catch (e) {}
    if (window.__AENOTE_LANG__) { loc = window.__AENOTE_LANG__; }
    if (!loc) { loc = navigator.language || 'ja'; }
    return /^ja/i.test(loc) ? 'ja' : 'en';
  }());
  // t('{0} 件', 3): the text in the current language, with {0} {1} filled in.
  function t(s) {
    var args = arguments;
    var out = (LANG === 'en' && EN.hasOwnProperty(s)) ? EN[s] : s;
    return out.replace(/[{]([0-9])[}]/g, function (m, i) { return args[+i + 1]; });
  }
  // Texts written in index.html: tooltips, placeholders, labels, buttons.
  function localizeDom() {
    document.documentElement.lang = LANG;
    if (LANG !== 'en') { return; }
    var i, j, els = document.querySelectorAll('[title]'), n;
    for (i = 0; i < els.length; i++) { els[i].title = t(els[i].title); }
    els = document.querySelectorAll('[placeholder]');
    for (i = 0; i < els.length; i++) { els[i].placeholder = t(els[i].placeholder); }
    els = document.querySelectorAll('label, button.txt, .cap, #empty, option');
    for (i = 0; i < els.length; i++) {
      for (j = 0; j < els[i].childNodes.length; j++) {
        n = els[i].childNodes[j];
        if (n.nodeType === 3 && n.nodeValue.trim()) { n.nodeValue = t(n.nodeValue.trim()); }
      }
    }
  }

  var LS = new RegExp(String.fromCharCode(0x2028), 'g'), PS = new RegExp(String.fromCharCode(0x2029), 'g');
  function lit(v) {
    return JSON.stringify(v).replace(LS, '\\' + 'u2028').replace(PS, '\\' + 'u2029');
  }
  function evalHost(code) {
    return new Promise(function (resolve) {
      if (!cep) { resolve(''); return; }
      cep.evalScript(code, resolve);
    });
  }
  function hostCall(fn) {
    var args = Array.prototype.slice.call(arguments, 1).map(lit).join(',');
    return evalHost('AENOTE.' + fn + '(' + args + ')').then(function (r) {
      if (r === 'EvalScript error.' || r === undefined || r === null) { throw new Error(t('{0} に失敗しました', fn)); }
      if (typeof r === 'string' && r.charAt(0) === '{') {
        var o = JSON.parse(r);
        if (o.err) { throw new Error(o.err); }
        return o;
      }
      return r;
    });
  }

  // ---------------------------------------------------------------- state
  var REF_H = 1080; // brush sizes are expressed for a 1080px-high comp
  var FONT = '"Yu Gothic UI","Meiryo","Hiragino Sans",sans-serif';
  var SIDE_EXT = '.aenotes.json';
  var MAX_ZOOM = 16;
  var APP_NAME = 'Tegaki';
  var VERSION = '';   // filled from CSXS/manifest.xml (ExtensionBundleVersion)

  function freshStore() { return { version: 1, uid: '', comps: {} }; } // version = data format, not the app version

  var S = {
    projPath: null,   // null = not known yet, '' = unsaved project
    comp: null,       // {id,name,w,h,par,fps,frames,start,frame}
    frame: 0,
    linear: false,    // the AE project works in linear light (reported by the host)
    bpc: 8,           // colour depth of the AE project: 8, 16 or 32
    store: freshStore(),
    tool: 'pen',
    color: '#ff3b30',
    size: 6,
    auto: true,
    markers: true,
    overlay: false,   // also show the notes inside AE (one guide layer)
    openOnly: false,  // list / jump / export only notes that are not done yet
    alpha: false,     // export transparent PNGs (drawing only, comp sized)
    capFrame: true,   // what the caption strip of an exported PNG shows
    capTime: false,
    capDate: false,
    outline: true,    // contrast outline around text
    gamma: 'auto'     // brighten the picture of linear projects: 'auto' | 'on' | 'off'
  };
  var BOOL_OPTS = ['auto', 'markers', 'overlay', 'openOnly', 'alpha', 'capFrame', 'capTime', 'capDate', 'outline'];
  var undoStacks = {}, redoStacks = {};
  var syncedLabels = {};          // "compId:frame" -> label last written as marker
  var imgKey = '';                // "compId:frame" the displayed image belongs to
  var imgFailKey = '';            // frame whose image could not be fetched (drawing allowed anyway)

  function $(id) { return document.getElementById(id); }
  var el = {
    stageWrap: $('stageWrap'), stage: $('stage'), img: $('frameImg'), cv: $('cv'),
    memo: $('memo'), done: $('done'), frameLabel: $('frameLabel'), toast: $('toast'),
    banner: $('banner'), busy: $('busy'), size: $('size'), sizeDot: $('sizeDot').firstChild,
    custom: $('customColor'), zoomLabel: $('zoomFit'), saveState: $('saveState')
  };
  var ctx = el.cv.getContext('2d');
  var measureCtx = document.createElement('canvas').getContext('2d');

  // ---------------------------------------------------------------- settings
  function loadSettings() {
    try {
      var o = JSON.parse(localStorage.getItem('aetegaki') || '{}');
      if (o.tool) { S.tool = o.tool; }
      if (o.color) { S.color = o.color; }
      if (o.size) { S.size = o.size; }
      if (o.gamma === 'on' || o.gamma === 'off' || o.gamma === 'auto') { S.gamma = o.gamma; }
      BOOL_OPTS.forEach(function (k) { if (typeof o[k] === 'boolean') { S[k] = o[k]; } });
    } catch (e) {}
  }
  function saveSettings() {
    try {
      var o = { tool: S.tool, color: S.color, size: S.size, gamma: S.gamma };
      BOOL_OPTS.forEach(function (k) { o[k] = S[k]; });
      localStorage.setItem('aetegaki', JSON.stringify(o));
    } catch (e) {}
  }

  // ---------------------------------------------------------------- small helpers
  var toastTimer = 0;
  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.className = ''; }, ms || 2200);
  }
  function pad(n, w) { var s = String(Math.abs(n)); while (s.length < w) { s = '0' + s; } return (n < 0 ? '-' : '') + s; }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + '_' +
      pad(d.getHours(), 2) + pad(d.getMinutes(), 2) + pad(d.getSeconds(), 2);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function dateTime() {
    var d = new Date();
    return d.getFullYear() + '/' + pad(d.getMonth() + 1, 2) + '/' + pad(d.getDate(), 2) + ' ' +
      pad(d.getHours(), 2) + ':' + pad(d.getMinutes(), 2);
  }
  // The parts switched on with the display checkboxes, e.g. ['f 1013', '00:00:42:05', '2026/12/05 03:10'].
  function infoParts(comp, frame) {
    var out = [];
    if (S.capFrame) { out.push('f ' + (frame + comp.start)); }
    if (S.capTime) { out.push(timecode(frame + comp.start, comp.fps)); }
    if (S.capDate) { out.push(dateTime()); }
    return out;
  }
  function updateHud() {
    var parts = S.comp ? infoParts(S.comp, S.frame) : [];
    $('hud').textContent = parts.join('　');
    $('hud').className = parts.length ? 'show' : '';
  }
  // frame count -> h:mm:ss:ff (non-drop, frames counted at the rounded frame rate)
  function timecode(frame, fps) {
    var base = Math.max(1, Math.round(fps)), neg = frame < 0, f = Math.abs(frame);
    var sec = Math.floor(f / base);
    return (neg ? '-' : '') + pad(Math.floor(sec / 3600), 2) + ':' + pad(Math.floor(sec / 60) % 60, 2) + ':' +
      pad(sec % 60, 2) + ':' + pad(f % base, 2);
  }
  function stem(projPath) { return projPath.replace(/\.(aep|aepx|aet)$/i, ''); }

  // ---------------------------------------------------------------- notes model
  function curKey() { return S.comp ? S.comp.id + ':' + S.frame : ''; }
  function compEntry(create) {
    if (!S.comp) { return null; }
    var e = S.store.comps[S.comp.id];
    if (!e && create) {
      e = S.store.comps[S.comp.id] = { name: S.comp.name, w: S.comp.w, h: S.comp.h, notes: {} };
    }
    if (e) { e.name = S.comp.name; e.w = S.comp.w; e.h = S.comp.h; }
    return e || null;
  }
  function getNote(frame, create) {
    var e = compEntry(create);
    if (!e) { return null; }
    var n = e.notes[frame];
    if (!n && create) { n = e.notes[frame] = { memo: '', items: [] }; }
    return n || null;
  }
  function pruneNote(frame) {
    var e = compEntry(false);
    if (!e) { return; }
    var n = e.notes[frame];
    if (n && !n.items.length && !n.memo) { delete e.notes[frame]; }
    var k;
    for (k in e.notes) { if (e.notes.hasOwnProperty(k)) { return; } }
    delete S.store.comps[S.comp.id];
  }
  function noteFrames() {
    var e = compEntry(false), out = [], k;
    if (e) { for (k in e.notes) { if (e.notes.hasOwnProperty(k)) { out.push(+k); } } }
    return out.sort(function (a, b) { return a - b; });
  }
  // The frames the list, the jump buttons and "export all" work on.
  function navFrames() {
    var e = compEntry(false), all = noteFrames();
    if (!S.openOnly || !e) { return all; }
    return all.filter(function (f) { return !e.notes[f].done; });
  }
  function hasNotes(store) {
    var c, k;
    for (c in store.comps) {
      if (store.comps.hasOwnProperty(c)) {
        for (k in store.comps[c].notes) { if (store.comps[c].notes.hasOwnProperty(k)) { return true; } }
      }
    }
    return false;
  }
  // Markers the user made in AE: [[frame, comment], ...] sorted by frame.
  function userMarkers() { return (S.comp && S.comp.um) || []; }
  // Where a note at `frame` stops showing in AE: the next drawn note or the
  // next marker the user made, whichever comes first (-1 = end of comp).
  function spanEnd(frame, drawnFrames, um, span) {
    var end = -1, i;
    for (i = 0; i < drawnFrames.length; i++) { if (drawnFrames[i] > frame) { end = drawnFrames[i]; break; } }
    for (i = 0; i < um.length; i++) {
      if (um[i][0] > frame) { if (end < 0 || um[i][0] < end) { end = um[i][0]; } break; }
    }
    // a note with its own length (note.span, in frames) ends there, if nothing cuts it earlier
    if (span && (end < 0 || frame + span < end)) { end = frame + span; }
    return end;
  }
  // The earlier note that is still showing on the current frame: a note lasts
  // until the next note / the user's next marker, or for its own length when it
  // has one. Drawn faintly, as a reminder; it is not editable here.
  function heldNote() {
    var e = compEntry(false), i, n;
    if (!e) { return null; }
    var drawn = noteFrames().filter(function (f) { return e.notes[f].items.length; });
    for (i = drawn.length - 1; i >= 0; i--) {
      if (drawn[i] === S.frame) { return null; }
      if (drawn[i] < S.frame) {
        n = e.notes[drawn[i]];
        var end = spanEnd(drawn[i], drawn, userMarkers(), n.span);
        return (end < 0 || S.frame < end) ? n : null;
      }
    }
    return null;
  }
  function markerLabel(n) {
    if (!n) { return ''; }
    var m = (n.memo || '').split('\n')[0].trim();
    return (n.done ? '✓ ' : '') + (m ? m.slice(0, 60) : t('指示'));
  }

  // Every edit of a note's drawing or memo goes through here, so it is undoable.
  function snapshot(n) { return JSON.stringify({ i: n.items, m: n.memo, d: !!n.done, s: n.span || 0 }); }
  function mutate(fn) {
    if (!S.comp) { return; }
    var key = curKey(), frame = S.frame;
    var n = getNote(frame, true);
    (undoStacks[key] = undoStacks[key] || []).push(snapshot(n));
    if (undoStacks[key].length > 100) { undoStacks[key].shift(); }
    redoStacks[key] = [];
    fn(n);
    pruneNote(frame);
    changed();
  }
  function stepHistory(from, to) {
    var key = curKey();
    if (!key || !from[key] || !from[key].length) { return; }
    closeEditor(true);
    var n = getNote(S.frame, true);
    (to[key] = to[key] || []).push(snapshot(n));
    var snap = JSON.parse(from[key].pop());
    n.items = snap.i; n.memo = snap.m;
    if (snap.d) { n.done = true; } else { delete n.done; }
    if (snap.s) { n.span = snap.s; } else { delete n.span; }
    setSel([]);
    pruneNote(S.frame);
    changed();
    updateMemo(true);
  }
  function changed() {
    revs[curKey()] = (revs[curKey()] || 0) + 1;
    scheduleOverlay(S.comp.id);
    scheduleSave();
    scheduleMarkerSync(S.comp.id, S.frame);
    renderChips();
    redraw();
    updateButtons();
  }

  // ---------------------------------------------------------------- persistence
  // Everything Tegaki writes sits in one folder next to the project:
  //   <project>_notes/<project>.aenotes.json   the notes
  //   <project>_notes/<comp>/...               exports, stills for AE
  //   <project>_notes/backup/                  backups
  function sidecarPath(projPath) { return np.join(stem(projPath) + '_notes', np.basename(stem(projPath)) + SIDE_EXT); }
  // Up to v1.0 the notes file sat next to the .aep; it is moved into the folder when found.
  function legacyPath(projPath) { return stem(projPath) + SIDE_EXT; }
  function adoptLegacy(projPath) {
    var file = sidecarPath(projPath), old = legacyPath(projPath);
    try {
      if (fs.existsSync(file) || !fs.existsSync(old)) { return; }
      fs.mkdirSync(np.dirname(file), { recursive: true });
      fs.renameSync(old, file);
    } catch (e) {}
  }
  function setSaveState(text, bad) {
    el.saveState.textContent = text;
    el.saveState.className = bad ? 'bad' : '';
  }
  function readStore(file) {
    try {
      var o = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (o && typeof o.comps === 'object' && o.comps) { o.uid = o.uid || ''; return o; }
    } catch (e) {}
    return null;
  }
  // Once per session and file: keep a dated copy of what was there before we
  // start overwriting it (the 10 newest are kept).
  var backedUp = {};
  function backupOnce(projPath, file) {
    if (backedUp[file]) { return; }
    backedUp[file] = 1;
    try {
      if (!fs.existsSync(file)) { return; }
      var dir = np.join(stem(projPath) + '_notes', 'backup'), base = np.basename(file, '.json');
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(file, np.join(dir, base + '.' + stamp() + '.json'));
      var old = fs.readdirSync(dir).filter(function (n) { return n.indexOf(base + '.') === 0; }).sort();
      old.slice(0, Math.max(0, old.length - 10)).forEach(function (n) { fs.unlinkSync(np.join(dir, n)); });
    } catch (e) {}
  }
  function writeStore(projPath, store) {
    if (!fs || !projPath) { return; }
    var file = sidecarPath(projPath);
    try {
      if (!hasNotes(store) && !store.exportDir && !fs.existsSync(file)) { setSaveState(''); return; }
      fs.mkdirSync(np.dirname(file), { recursive: true });
      backupOnce(projPath, file);
      var tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(store), 'utf8');
      fs.renameSync(tmp, file);
      setSaveState(t('保存済み'));
    } catch (e) {
      setSaveState(t('保存失敗'), true);
      toast(t('指示の保存に失敗: {0}', e.message), 5000);
    }
  }
  var saveTimer = 0;
  function scheduleSave() {
    clearTimeout(saveTimer);
    if (!S.projPath) { setSaveState(t('未保存（プロジェクトを保存してください）'), true); return; }
    setSaveState(t('保存中…'));
    saveTimer = setTimeout(saveNow, 500);
  }
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    var projPath = S.projPath, store = S.store;
    if (!projPath) { return; }
    if (!store.uid && hasNotes(store)) {
      hostCall('uid', true).then(function (u) { store.uid = u || ''; }, function () {})
        .then(function () { writeStore(projPath, store); });
    } else {
      writeStore(projPath, store);
    }
  }
  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; writeStore(S.projPath, S.store); }
  }

  // Look in the project's folder for notes that belong to the same project
  // (same XMP uid) - this is how notes follow "Increment and Save".
  function findSiblingStore(projPath, uid) {
    var dir = np.dirname(projPath), best = null, bestTime = 0, files = [];
    try {
      fs.readdirSync(dir).slice(0, 2000).forEach(function (n) {
        if (n.slice(-SIDE_EXT.length) === SIDE_EXT) { files.push(np.join(dir, n)); }
        else if (n.slice(-6) === '_notes') {
          try {
            fs.readdirSync(np.join(dir, n)).forEach(function (m) {
              if (m.slice(-SIDE_EXT.length) === SIDE_EXT) { files.push(np.join(dir, n, m)); }
            });
          } catch (e1) {}
        }
      });
      files.slice(0, 300).forEach(function (f) {
        var st = readStore(f), t;
        if (st && st.uid === uid && hasNotes(st)) {
          t = +fs.statSync(f).mtime;
          if (t > bestTime) { bestTime = t; best = st; }
        }
      });
    } catch (e) {}
    return best;
  }

  function switchProject(st) {
    flushSave();
    var old = S.store, oldPath = S.projPath;
    S.projPath = st.proj;
    undoStacks = {}; redoStacks = {}; syncedLabels = {}; imgKey = ''; imgFailKey = ''; setSel([]);
    revs = {}; ovRev = {}; ovWritten = {}; ovQueue = {}; ovSeeded = {}; ovMarkers = {}; compDirs = {};
    setSaveState('');
    el.banner.className = st.proj ? '' : 'show';
    el.banner.textContent = st.proj ? '' : t('プロジェクトが未保存です。保存すると、指示も同じフォルダに保存されます。');
    if (!st.proj || !fs) { S.store = freshStore(); return Promise.resolve(); }

    adoptLegacy(st.proj);
    var file = sidecarPath(st.proj);
    if (fs.existsSync(file)) {
      var own = readStore(file);
      if (own) { S.store = own; return Promise.resolve(); }
      // Unreadable: never overwrite it. Move it aside and say so.
      var aside = file + '.broken-' + stamp();
      try { fs.renameSync(file, aside); } catch (e) {}
      S.store = freshStore();
      el.banner.className = 'show';
      el.banner.textContent = t('指示ファイルを読めませんでした。元のファイルは {0} として残してあります（バックアップは {1}_notes/backup）。',
        np.basename(aside), np.basename(stem(st.proj)));
      return Promise.resolve();
    }

    // Unsaved project that just got saved: keep what was drawn so far.
    if (oldPath === '' && hasNotes(old) && st.comp && old.comps[st.comp.id] &&
        old.comps[st.comp.id].name === st.comp.name) {
      S.store = old; scheduleSave();
      return Promise.resolve();
    }
    S.store = freshStore();
    return hostCall('uid', false).then(function (uid) {
      if (!uid || S.projPath !== st.proj) { return; }
      var from = (old.uid === uid && hasNotes(old)) ? old : findSiblingStore(st.proj, uid);
      if (from) {
        S.store = clone(from);
        writeStore(st.proj, S.store);
      }
    }, function () {});
  }

  // ---------------------------------------------------------------- markers
  var markerQueue = {}, markerTimer = 0;
  function scheduleMarkerSync(compId, frame) {
    if (!S.markers) { return; }
    markerQueue[compId + ':' + frame] = 1;
    clearTimeout(markerTimer);
    markerTimer = setTimeout(flushMarkers, 700);
  }
  function flushMarkers() {
    var keys = Object.keys(markerQueue);
    markerQueue = {};
    keys.forEach(function (key) {
      var parts = key.split(':'), compId = +parts[0], frame = +parts[1];
      var e = S.store.comps[compId], n = e && e.notes[frame];
      var label = markerLabel(n);
      if (key in syncedLabels && syncedLabels[key] === label) { return; }
      syncedLabels[key] = label;
      hostCall('syncMarker', compId, frame, label, n && n.done ? 9 : 1).catch(function () {});
    });
  }
  function syncAllMarkers() {
    if (!S.comp) { return; }
    var id = S.comp.id;
    noteFrames().forEach(function (f) { markerQueue[id + ':' + f] = 1; delete syncedLabels[id + ':' + f]; });
    flushMarkers();
  }

  // ---------------------------------------------------------------- overlay in AE
  // Optional: mirror the notes into AE as one guide layer. Each note is written
  // as a transparent PNG and shown from its frame until the next note's frame.
  // AE is only touched when the pen leaves the panel, the frame changes or
  // after a few idle seconds, so a burst of strokes costs one AE undo step.
  var revs = {};       // key -> edit counter of that note
  var ovRev = {};      // key -> revs value that AE currently shows
  var ovWritten = {};  // key -> revs value of the PNG on disk
  var ovQueue = {}, ovSeeded = {}, ovTimer = 0, ovChain = Promise.resolve();
  var ovMarkers = {};  // compId -> user markers used for the spans last time

  function notesDir() {
    if (S.projPath) { return stem(S.projPath) + '_notes'; }
    return np.join(os.homedir(), 'Documents', 'AE_Tegaki');
  }
  // Everything written for one comp lives in its own folder, named after the
  // comp: <project>_notes/<comp name>/overlay, .../export_<date>. Two comps
  // with the same name get the comp id appended.
  var compDirs = {}; // compId -> folder used last (still needed after its notes are gone)
  function compDir(compId) {
    var e = S.store.comps[compId];
    var name = e ? e.name : ((S.comp && S.comp.id === compId) ? S.comp.name : null);
    if (name === null) { return compDirs[compId] || null; }
    var folder = safeName(name).replace(/[. ]+$/, '') || 'comp', k;
    for (k in S.store.comps) {
      if (S.store.comps.hasOwnProperty(k) && +k !== +compId && S.store.comps[k].name === name) { folder += '_' + compId; break; }
    }
    var full = np.join(notesDir(), folder);
    if (e) {
      if (e.dir && e.dir !== folder) { // comp was renamed: take its folder along
        try {
          var was = np.join(notesDir(), e.dir);
          if (fs.existsSync(was) && !fs.existsSync(full)) { fs.renameSync(was, full); }
        } catch (err) {}
      }
      e.dir = folder;
    }
    compDirs[compId] = full;
    return full;
  }
  function pngBuffer(canvas) {
    return nodeRequire('buffer').Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64');
  }
  function renderAlpha(w, h, items) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    drawItems(c.getContext('2d'), items, 1, 1, 1, null);
    return pngBuffer(c);
  }
  function overlayPending() { return Object.keys(ovQueue).length > 0; }
  function scheduleOverlay(compId) {
    if (!S.overlay || !fs) { return; }
    ovQueue[compId] = 1;
    clearTimeout(ovTimer);
    ovTimer = setTimeout(flushOverlay, 5000);
  }
  function flushOverlay() {
    clearTimeout(ovTimer);
    var ids = Object.keys(ovQueue);
    ovQueue = {};
    ids.forEach(function (id) {
      ovChain = ovChain.then(function () { return syncOverlayFor(+id); })
        .catch(function (e) { toast(t('AE への表示に失敗: {0}', e.message), 4000); });
    });
    return ovChain;
  }
  function syncOverlayFor(compId) {
    var e = S.store.comps[compId], base = compDir(compId), dir = base ? np.join(base, 'overlay') : null;
    var frames = [], files = [], snap = {}, keep = {}, prefix = 'f';
    var um = (S.comp && S.comp.id === compId) ? userMarkers() : (ovMarkers[compId] || []);
    ovMarkers[compId] = um;
    if (e && S.overlay && dir) {
      fs.mkdirSync(dir, { recursive: true });
      Object.keys(e.notes).map(Number).sort(function (a, b) { return a - b; }).forEach(function (frame) {
        var n = e.notes[frame], key = compId + ':' + frame, rev = revs[key] || 0;
        if (!n.items.length) { return; }
        var name = prefix + frame + '.png', file = np.join(dir, name);
        if (ovWritten[key] !== rev || !fs.existsSync(file)) {
          fs.writeFileSync(file, renderAlpha(e.w, e.h, n.items));
          ovWritten[key] = rev;
        }
        frames.push(frame); files.push(file); snap[key] = rev; keep[name] = 1;
      });
    }
    var ends = frames.map(function (f) { return spanEnd(f, frames, um, e.notes[f].span); });
    return hostCall('syncOverlay', compId, frames, files, ends).then(function () {
      var k;
      for (k in ovRev) { if (k.indexOf(compId + ':') === 0) { delete ovRev[k]; } }
      for (k in snap) { ovRev[k] = snap[k]; }
      try { // drop stills of notes that no longer exist, and folders left empty
        fs.readdirSync(dir).forEach(function (n) {
          if (/^f-?[0-9]+[.]png$/.test(n) && !keep[n]) { fs.unlinkSync(np.join(dir, n)); }
        });
        if (!fs.readdirSync(dir).length) { fs.rmdirSync(dir); }
        if (!fs.readdirSync(base).length) { fs.rmdirSync(base); }
      } catch (err) {}
      if (S.comp && S.comp.id === compId) { refreshFrame(); }
    });
  }

  // ---------------------------------------------------------------- frame image
  var tmpDir = fs ? np.join(os.tmpdir(), 'aetegaki') : '';
  var fileSeq = 0, fetching = false, fetchQueued = false, lastFetch = 0, refreshTimer = 0;

  function waitFile(file) {
    return new Promise(function (resolve, reject) {
      var t0 = Date.now(), last = -1;
      (function tick() {
        var sz = -1;
        try { sz = fs.statSync(file).size; } catch (e) {}
        if (sz > 0 && sz === last) { resolve(); return; }
        last = sz;
        if (Date.now() - t0 > 30000) { reject(new Error(t('フレームの取得がタイムアウトしました'))); return; }
        setTimeout(tick, 70);
      }());
    });
  }
  // ---- frames that come out dark ----
  // 32 bpc project: AE writes the frame at exactly 1/10 of its values (measured:
  //   the same frame saved at 16 and at 32 bpc differs by a factor of 0.1000 at
  //   every brightness), so it is multiplied by 10.
  // Linear project (Linearize Working Space, ACEScg ...): the values are linear
  //   light and are encoded with the sRGB curve.
  // The PNG is decoded by hand so the 16-bit precision AE wrote is used; after
  // the browser's 8-bit decode, a 1/10 picture would have only 26 levels left.
  var fixLuts = {};
  function fixMode() { // what the current project needs
    if (S.gamma === 'off') { return { gain: 1, curve: false }; }
    return { gain: S.bpc === 32 ? 10 : 1, curve: S.gamma === 'on' || S.linear };
  }
  function needsBrighten() { var m = fixMode(); return m.gain !== 1 || m.curve; }
  function fixLut(m) {
    var key = m.gain + (m.curve ? 'c' : 'n'), lut = fixLuts[key], i, l;
    if (lut) { return lut; }
    lut = fixLuts[key] = new Uint8Array(65536);
    for (i = 0; i < 65536; i++) {
      l = Math.min(1, i / 65535 * m.gain);
      if (m.curve) { l = l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055; }
      lut[i] = Math.round(255 * l);
    }
    return lut;
  }
  function decodePng(buf) { // -> {w, h, ch, bytes, data} (unfiltered rows) or null when unsupported
    if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) { return null; }
    var pos = 8, parts = [], w = 0, h = 0, depth = 0, ctype = 0, lace = 0, len, type;
    while (pos + 12 <= buf.length) {
      len = buf.readUInt32BE(pos); type = buf.toString('ascii', pos + 4, pos + 8);
      if (type === 'IHDR') { w = buf.readUInt32BE(pos + 8); h = buf.readUInt32BE(pos + 12); depth = buf[pos + 16]; ctype = buf[pos + 17]; lace = buf[pos + 20]; }
      else if (type === 'IDAT') { parts.push(buf.slice(pos + 8, pos + 8 + len)); }
      else if (type === 'IEND') { break; }
      pos += 12 + len;
    }
    if (lace || (depth !== 8 && depth !== 16) || (ctype !== 2 && ctype !== 6) || !w || !h) { return null; }
    var ch = ctype === 6 ? 4 : 3, bytes = depth / 8, bpp = ch * bytes, stride = w * bpp;
    var raw = nodeRequire('zlib').inflateSync(nodeRequire('buffer').Buffer.concat(parts));
    if (raw.length < (stride + 1) * h) { return null; }
    var out = new Uint8Array(stride * h), p = 0, y, x, ft, a, b, c, v, pa, pb, pc, o, up;
    for (y = 0; y < h; y++) {
      ft = raw[p++]; o = y * stride; up = o - stride;
      for (x = 0; x < stride; x++) {
        v = raw[p++];
        if (ft) {
          a = x >= bpp ? out[o + x - bpp] : 0;
          b = y ? out[up + x] : 0;
          if (ft === 1) { v += a; }
          else if (ft === 2) { v += b; }
          else if (ft === 3) { v += (a + b) >> 1; }
          else {
            c = (y && x >= bpp) ? out[up + x - bpp] : 0;
            pa = Math.abs(b - c); pb = Math.abs(a - c); pc = Math.abs(a + b - c - c);
            v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          }
        }
        out[o + x] = v & 255;
      }
    }
    return { w: w, h: h, ch: ch, bytes: bytes, data: out };
  }
  function brighten(buf) { // PNG buffer in, PNG buffer out
    var png = decodePng(buf), i, srgbLut = fixLut(fixMode());
    if (!png) { return buf; }
    var c = document.createElement('canvas');
    c.width = png.w; c.height = png.h;
    var g = c.getContext('2d'), im = g.createImageData(png.w, png.h), d = im.data, s = png.data;
    var n = png.w * png.h, step = png.ch * png.bytes, wide = png.bytes === 2, q = 0, k = 0, j;
    for (i = 0; i < n; i++, q += step, k += 4) {
      for (j = 0; j < 3; j++) {
        d[k + j] = srgbLut[wide ? (s[q + j * 2] << 8) | s[q + j * 2 + 1] : s[q + j] * 257];
      }
      d[k + 3] = png.ch === 4 ? s[q + 3 * png.bytes] : 255; // alpha is not a colour: unchanged
    }
    g.putImageData(im, 0, 0);
    return pngBuffer(c);
  }

  function getFramePng(compId, frame) {
    var file = np.join(tmpDir, 'f' + ((window.process && window.process.pid) || 0) + '_' + (++fileSeq) + '.png');
    return hostCall('saveFrame', compId, frame, file)
      .then(function () { return waitFile(file); })
      .then(function () {
        var buf = fs.readFileSync(file);
        try { fs.unlinkSync(file); } catch (e) {}
        if (needsBrighten()) { try { buf = brighten(buf); } catch (e2) {} }
        return buf;
      });
  }
  function refreshFrame() {
    clearTimeout(refreshTimer);
    if (!S.comp || !fs) { return; }
    if (fetching) { fetchQueued = true; return; }
    fetching = true;
    el.busy.className = 'show';
    var key = curKey(), compId = S.comp.id, frame = S.frame;
    getFramePng(compId, frame).then(function (buf) {
      if (curKey() !== key) { fetchQueued = true; return; }
      var old = el.img.src;
      el.img.src = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
      el.img.className = 'has';
      if (old && old.indexOf('blob:') === 0) { URL.revokeObjectURL(old); }
      imgKey = key; imgFailKey = '';
      updateStale(); redraw();
    }).catch(function (e) {
      imgFailKey = key;
      toast(t('フレームを取得できません: {0}', e.message), 3500);
    }).then(function () {
      fetching = false; lastFetch = Date.now();
      el.busy.className = '';
      if (fetchQueued) { fetchQueued = false; refreshFrame(); }
    });
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    if (S.auto) { refreshTimer = setTimeout(refreshFrame, 350); }
  }
  // The comp's background colour: used behind the picture in exported PNGs.
  // (In the panel, empty areas show a checkerboard so transparency is visible.)
  function bgCss(comp) {
    var b = (comp && comp.bg) || [0, 0, 0];
    return 'rgb(' + b[0] + ',' + b[1] + ',' + b[2] + ')';
  }
  function updateStale() {
    el.stage.className = S.comp ? ('show' + (imgKey !== curKey() ? ' stale' : '')) : '';
  }
  // The picture on screen is from another frame: drawing on it would put the
  // note in the wrong place, so wait for the right one.
  function pictureIsWrong() {
    var key = curKey();
    return !!fs && imgKey !== key && imgFailKey !== key;
  }

  // ---------------------------------------------------------------- view (fit / zoom / pan)
  // view.* is where the comp image sits inside #stageWrap, in css px.
  var view = { x: 0, y: 0, w: 0, h: 0, zoom: 1, panX: 0, panY: 0, fitW: 0, fitH: 0, wrapW: 0, wrapH: 0 };
  function layout() {
    updateStale();
    var W = el.stageWrap.clientWidth, H = el.stageWrap.clientHeight;
    if (W < 10 || H < 10) { return; }
    var dpr = window.devicePixelRatio || 1;
    if (el.cv.width !== Math.round(W * dpr) || el.cv.height !== Math.round(H * dpr)) {
      el.cv.width = Math.round(W * dpr); el.cv.height = Math.round(H * dpr);
    }
    view.wrapW = W; view.wrapH = H;
    if (!S.comp) { view.w = 0; redraw(); return; }
    var aspect = (S.comp.w * S.comp.par) / S.comp.h;
    var fw = W - 12, fh = fw / aspect;
    if (fh > H - 12) { fh = H - 12; fw = fh * aspect; }
    view.fitW = fw; view.fitH = fh;
    view.w = fw * view.zoom; view.h = fh * view.zoom;
    if (view.zoom === 1) { view.panX = view.panY = 0; }
    // keep at least a corner of the picture reachable
    var mx = Math.max(0, (view.w + W) / 2 - 60), my = Math.max(0, (view.h + H) / 2 - 60);
    view.panX = Math.max(-mx, Math.min(mx, view.panX));
    view.panY = Math.max(-my, Math.min(my, view.panY));
    view.x = (W - view.w) / 2 + view.panX;
    view.y = (H - view.h) / 2 + view.panY;
    el.stage.style.left = view.x + 'px'; el.stage.style.top = view.y + 'px';
    el.stage.style.width = view.w + 'px'; el.stage.style.height = view.h + 'px';
    el.zoomLabel.textContent = Math.round(view.zoom * 100) + '%';
    // the info box sits in the bottom-left corner of the picture (of its visible part when zoomed in)
    $('hud').style.left = (Math.max(view.x, 0) + 8) + 'px';
    $('hud').style.bottom = (Math.max(H - (view.y + view.h), 0) + 8) + 'px';
    drawTimeline();
    placeEditor();
    redraw();
  }
  // cx, cy: the point (css px inside #stageWrap) that should stay put.
  function zoomBy(factor, cx, cy) {
    if (!S.comp || !view.w) { return; }
    var nz = Math.max(1, Math.min(MAX_ZOOM, view.zoom * factor));
    if (Math.abs(nz - 1) < 0.02) { nz = 1; }
    if (nz === view.zoom) { return; }
    if (cx === undefined) { cx = view.wrapW / 2; cy = view.wrapH / 2; }
    var u = (cx - view.x) / view.w, v = (cy - view.y) / view.h;
    var nw = view.fitW * nz, nh = view.fitH * nz;
    view.zoom = nz;
    view.panX = cx - u * nw - (view.wrapW - nw) / 2;
    view.panY = cy - v * nh - (view.wrapH - nh) / 2;
    layout();
  }
  function zoomFit() { view.zoom = 1; view.panX = view.panY = 0; layout(); }

  // ---------------------------------------------------------------- drawing
  function penWidth(it, pr, u) { return Math.max(0.5, it.s * u * (0.4 + 1.2 * pr)); }

  function tracePoly(c, p, sx, sy) {
    var n = p.length / 3, i, mx, my;
    c.beginPath();
    c.moveTo(p[0] * sx, p[1] * sy);
    if (n === 1) { c.lineTo(p[0] * sx + 0.01, p[1] * sy); return; }
    for (i = 1; i < n - 1; i++) {
      mx = (p[i * 3] + p[i * 3 + 3]) / 2; my = (p[i * 3 + 1] + p[i * 3 + 4]) / 2;
      c.quadraticCurveTo(p[i * 3] * sx, p[i * 3 + 1] * sy, mx * sx, my * sy);
    }
    c.lineTo(p[(n - 1) * 3] * sx, p[(n - 1) * 3 + 1] * sy);
  }
  function drawPen(c, it, sx, sy, u) {
    var p = it.p, n = p.length / 3, i, lo = 1, hi = 0;
    for (i = 0; i < n; i++) { lo = Math.min(lo, p[i * 3 + 2]); hi = Math.max(hi, p[i * 3 + 2]); }
    if (hi - lo < 0.04 || n < 3) { // mouse, or constant pressure
      tracePoly(c, p, sx, sy);
      c.lineWidth = penWidth(it, (lo + hi) / 2, u);
      c.stroke();
      return;
    }
    var ax, ay, bx, by;
    for (i = 0; i < n; i++) {
      if (i === 0) { ax = p[0]; ay = p[1]; }
      else { ax = (p[i * 3 - 3] + p[i * 3]) / 2; ay = (p[i * 3 - 2] + p[i * 3 + 1]) / 2; }
      if (i === n - 1) { bx = p[i * 3]; by = p[i * 3 + 1]; }
      else { bx = (p[i * 3] + p[i * 3 + 3]) / 2; by = (p[i * 3 + 1] + p[i * 3 + 4]) / 2; }
      c.beginPath();
      c.moveTo(ax * sx, ay * sy);
      c.quadraticCurveTo(p[i * 3] * sx, p[i * 3 + 1] * sy, bx * sx, by * sy);
      c.lineWidth = penWidth(it, p[i * 3 + 2], u);
      c.stroke();
    }
  }
  function textFont(px) { return '700 ' + px + 'px ' + FONT; }
  function textBox(it) { // in comp pixels
    measureCtx.font = textFont(100);
    var lines = it.text.split('\n'), w = 0, i;
    for (i = 0; i < lines.length; i++) { w = Math.max(w, measureCtx.measureText(lines[i]).width); }
    return { x: it.x, y: it.y, w: w * it.s / 100, h: lines.length * it.s * 1.25 };
  }
  function isDark(hex) {
    var v = parseInt(hex.slice(1), 16);
    return (((v >> 16) & 255) * 0.299 + ((v >> 8) & 255) * 0.587 + (v & 255) * 0.114) < 110;
  }
  function drawItem(c, it, sx, sy, u) {
    c.save();
    c.strokeStyle = it.c; c.fillStyle = it.c;
    c.lineCap = 'round'; c.lineJoin = 'round';
    var x1, y1, x2, y2;
    if (it.t === 'pen') {
      drawPen(c, it, sx, sy, u);
    } else if (it.t === 'marker') {
      c.globalAlpha = 0.42;
      tracePoly(c, it.p, sx, sy);
      c.lineWidth = Math.max(2, it.s * u * 3.2);
      c.stroke();
    } else if (it.t === 'text') {
      var px = it.s * u, lines = it.text.split('\n'), i;
      c.font = textFont(px);
      c.textBaseline = 'top';
      c.lineWidth = Math.max(2, px * 0.16);
      c.strokeStyle = isDark(it.c) ? '#ffffff' : '#000000';
      for (i = 0; i < lines.length; i++) {
        if (S.outline) { c.strokeText(lines[i], it.x * sx, it.y * sy + i * px * 1.25 + px * 0.1); }
        c.fillText(lines[i], it.x * sx, it.y * sy + i * px * 1.25 + px * 0.1);
      }
    } else {
      x1 = it.a[0] * sx; y1 = it.a[1] * sy; x2 = it.b[0] * sx; y2 = it.b[1] * sy;
      c.lineWidth = Math.max(1, it.s * u);
      c.beginPath();
      if (it.t === 'rect') {
        c.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      } else if (it.t === 'ellipse') {
        c.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      } else { // arrow
        var ang = Math.atan2(y2 - y1, x2 - x1);
        var head = Math.min(Math.max(10, it.s * u * 4.5), Math.hypot(x2 - x1, y2 - y1) * 0.6);
        c.moveTo(x1, y1); c.lineTo(x2, y2);
        c.moveTo(x2 - head * Math.cos(ang - 0.45), y2 - head * Math.sin(ang - 0.45));
        c.lineTo(x2, y2);
        c.lineTo(x2 - head * Math.cos(ang + 0.45), y2 - head * Math.sin(ang + 0.45));
      }
      c.stroke();
    }
    c.restore();
  }
  function drawItems(c, items, sx, sy, u, skip) {
    for (var i = 0; i < items.length; i++) { if (items[i] !== skip) { drawItem(c, items[i], sx, sy, u); } }
  }

  // ---------------------------------------------------------------- geometry of items
  function itemBox(it) { // in comp pixels
    var i, n, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, m;
    if (it.t === 'text') { return textBox(it); }
    if (it.t === 'pen' || it.t === 'marker') {
      for (i = 0, n = it.p.length / 3; i < n; i++) {
        x0 = Math.min(x0, it.p[i * 3]); x1 = Math.max(x1, it.p[i * 3]);
        y0 = Math.min(y0, it.p[i * 3 + 1]); y1 = Math.max(y1, it.p[i * 3 + 1]);
      }
      m = it.s * (it.t === 'marker' ? 1.6 : 0.6);
    } else {
      x0 = Math.min(it.a[0], it.b[0]); x1 = Math.max(it.a[0], it.b[0]);
      y0 = Math.min(it.a[1], it.b[1]); y1 = Math.max(it.a[1], it.b[1]);
      m = it.s * 0.5;
    }
    return { x: x0 - m, y: y0 - m, w: x1 - x0 + m * 2, h: y1 - y0 + m * 2 };
  }
  function itemHandles(it) {
    if (it.a) { return [{ id: 'a', x: it.a[0], y: it.a[1] }, { id: 'b', x: it.b[0], y: it.b[1] }]; }
    var b = itemBox(it);
    return [{ id: 'scale', x: b.x + b.w, y: b.y + b.h }];
  }
  var GEOM = ['p', 'a', 'b', 'x', 'y', 's'];
  function setGeom(it, src) {
    GEOM.forEach(function (k) { if (src[k] !== undefined) { it[k] = clone(src[k]); } });
  }
  function moveGeom(it, orig, dx, dy) {
    var i;
    if (it.p) { for (i = 0; i < it.p.length; i += 3) { it.p[i] = r1(orig.p[i] + dx); it.p[i + 1] = r1(orig.p[i + 1] + dy); } }
    else if (it.a) { it.a = [r1(orig.a[0] + dx), r1(orig.a[1] + dy)]; it.b = [r1(orig.b[0] + dx), r1(orig.b[1] + dy)]; }
    else { it.x = r1(orig.x + dx); it.y = r1(orig.y + dy); }
  }
  // uniform scale around the top-left of the item's box
  function scaleGeom(it, orig, box, k) {
    var i;
    it.s = r1(orig.s * k);
    if (it.p) {
      for (i = 0; i < it.p.length; i += 3) {
        it.p[i] = r1(box.x + (orig.p[i] - box.x) * k); it.p[i + 1] = r1(box.y + (orig.p[i + 1] - box.y) * k);
      }
    }
  }
  function segDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    var t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  // x,y and radius r in comp pixels
  function hitItem(it, x, y, r) {
    var i, n, d, b, k, pts;
    if (it.t === 'pen' || it.t === 'marker') {
      var w = it.s * (it.t === 'marker' ? 1.6 : 0.6);
      n = it.p.length / 3;
      if (n === 1) { return Math.hypot(x - it.p[0], y - it.p[1]) <= r + w; }
      for (i = 1; i < n; i++) {
        if (segDist(x, y, it.p[i * 3 - 3], it.p[i * 3 - 2], it.p[i * 3], it.p[i * 3 + 1]) <= r + w) { return true; }
      }
      return false;
    }
    if (it.t === 'text') {
      b = textBox(it);
      return x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r;
    }
    d = r + it.s * 0.5;
    if (it.t === 'arrow') { return segDist(x, y, it.a[0], it.a[1], it.b[0], it.b[1]) <= d; }
    if (it.t === 'rect') {
      pts = [it.a[0], it.a[1], it.b[0], it.a[1], it.b[0], it.b[1], it.a[0], it.b[1], it.a[0], it.a[1]];
    } else {
      pts = [];
      var cx = (it.a[0] + it.b[0]) / 2, cy = (it.a[1] + it.b[1]) / 2;
      var rx = Math.abs(it.b[0] - it.a[0]) / 2, ry = Math.abs(it.b[1] - it.a[1]) / 2;
      for (k = 0; k <= 36; k++) { pts.push(cx + rx * Math.cos(k / 18 * Math.PI), cy + ry * Math.sin(k / 18 * Math.PI)); }
    }
    for (i = 2; i < pts.length; i += 2) {
      if (segDist(x, y, pts[i - 2], pts[i - 1], pts[i], pts[i + 1]) <= d) { return true; }
    }
    return false;
  }
  function topItemAt(pt, r, type) {
    var n = getNote(S.frame, false), i;
    for (i = n ? n.items.length - 1 : -1; i >= 0; i--) {
      if ((!type || n.items[i].t === type) && hitItem(n.items[i], pt.x, pt.y, r)) { return n.items[i]; }
    }
    return null;
  }

  // ---------------------------------------------------------------- canvas
  var live = null;        // item being drawn
  var hidden = null;      // text item currently open in the editor
  var sels = [];          // items picked with the select tool
  var sel = null;         // the one picked item, when it is exactly one (it gets reshape handles)
  var marquee = null;     // rectangle being dragged out with the select tool, comp px {x0,y0,x1,y1}
  function setSel(list) { sels = list; sel = list.length === 1 ? list[0] : null; }
  function selectedAll() { // what is selected and still on this frame
    var n = getNote(S.frame, false);
    return n ? sels.filter(function (it) { return n.items.indexOf(it) >= 0; }) : [];
  }
  function boxOf(list) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    list.forEach(function (it) {
      var b = itemBox(it);
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function itemsInRect(r) { // everything the rectangle touches
    var n = getNote(S.frame, false);
    var x0 = Math.min(r.x0, r.x1), x1 = Math.max(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
    return n ? n.items.filter(function (it) {
      var b = itemBox(it);
      return b.x <= x1 && b.x + b.w >= x0 && b.y <= y1 && b.y + b.h >= y0;
    }) : [];
  }
  var rafPending = false;
  function dashedBox(b, sx, sy, pad) {
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.lineDashOffset = 0;
    ctx.strokeStyle = '#000'; ctx.strokeRect(b.x * sx - pad - 0.5, b.y * sy - pad - 0.5, b.w * sx + pad * 2 + 1, b.h * sy + pad * 2 + 1);
    ctx.lineDashOffset = 4;
    ctx.strokeStyle = '#fff'; ctx.strokeRect(b.x * sx - pad - 0.5, b.y * sy - pad - 0.5, b.w * sx + pad * 2 + 1, b.h * sy + pad * 2 + 1);
    ctx.setLineDash([]);
  }
  function drawSelection(sx, sy, list) {
    var i, hs;
    ctx.save();
    for (i = 0; i < list.length; i++) { dashedBox(itemBox(list[i]), sx, sy, 3); }
    if (list.length > 1) { dashedBox(boxOf(list), sx, sy, 8); }
    if (list.length === 1) { // one item: handles to reshape it
      hs = itemHandles(list[0]);
      for (i = 0; i < hs.length; i++) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#1473e6'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.rect(hs[i].x * sx - 4, hs[i].y * sy - 4, 8, 8);
        ctx.fill(); ctx.stroke();
      }
    }
    ctx.restore();
  }
  function drawMarquee(sx, sy) {
    var x = Math.min(marquee.x0, marquee.x1) * sx, y = Math.min(marquee.y0, marquee.y1) * sy;
    var w = Math.abs(marquee.x1 - marquee.x0) * sx, h = Math.abs(marquee.y1 - marquee.y0) * sy;
    ctx.save();
    ctx.fillStyle = 'rgba(20,115,230,0.15)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#4da3ff'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    ctx.restore();
  }
  function redraw() {
    if (rafPending) { return; }
    rafPending = true;
    requestAnimationFrame(function () {
      rafPending = false;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.cv.width, el.cv.height);
      if (!S.comp || !view.w) { return; }
      var dpr = el.cv.width / view.wrapW;
      ctx.setTransform(dpr, 0, 0, dpr, view.x * dpr, view.y * dpr);
      var sx = view.w / S.comp.w, sy = view.h / S.comp.h;
      var n = getNote(S.frame, false);
      if (n) { drawItems(ctx, n.items, sx, sy, sy, hidden); }
      var held = (!n || !n.items.length) ? heldNote() : null;
      if (held) { ctx.globalAlpha = 0.3; drawItems(ctx, held.items, sx, sy, sy, null); ctx.globalAlpha = 1; }
      if (live) { drawItem(ctx, live, sx, sy, sy); }
      var picked = marquee ? marquee.add.concat(itemsInRect(marquee).filter(function (it) { return marquee.add.indexOf(it) < 0; })) : selectedAll();
      if (picked.length) { drawSelection(sx, sy, picked); }
      if (marquee) { drawMarquee(sx, sy); }
    });
  }

  // ---------------------------------------------------------------- pointer input
  var ptr = null; // active gesture
  var spaceDown = false;
  function toComp(e) {
    var r = el.stageWrap.getBoundingClientRect();
    return {
      x: (e.clientX - r.left - view.x) / view.w * S.comp.w,
      y: (e.clientY - r.top - view.y) / view.h * S.comp.h,
      pr: e.pointerType === 'pen' ? (e.pressure || 0.01) : 0.5
    };
  }
  function r1(v) { return Math.round(v * 10) / 10; }
  function brushSize() { return S.size * S.comp.h / REF_H; }
  function fontSize() { return (12 + S.size * 4) * S.comp.h / REF_H; }
  function pxToComp(px) { return px * S.comp.h / (view.h || 1); }

  function eraseAt(pt) {
    var n = getNote(S.frame, false);
    if (!n) { return; }
    var r = pxToComp(8), hits = [], i;
    for (i = 0; i < n.items.length; i++) { if (hitItem(n.items[i], pt.x, pt.y, r)) { hits.push(n.items[i]); } }
    if (!hits.length) { return; }
    mutate(function (note) {
      note.items = note.items.filter(function (it) { return hits.indexOf(it) < 0; });
    });
  }

  el.cv.addEventListener('pointerdown', function (e) {
    if (!S.comp || !view.w || ptr) { return; }
    if (e.button === 1 || (e.button === 0 && spaceDown)) { // pan
      e.preventDefault();
      try { el.cv.setPointerCapture(e.pointerId); } catch (err0) {}
      ptr = { id: e.pointerId, tool: 'pan', cx: e.clientX, cy: e.clientY, panX: view.panX, panY: view.panY };
      el.cv.classList.add('panning');
      return;
    }
    if (e.button !== 0) { return; }
    if (editor) { closeEditor(true); e.preventDefault(); return; }
    e.preventDefault();
    if (pictureIsWrong()) {
      toast(t('このフレームの絵を取得中です…'));
      refreshFrame();
      return;
    }
    try { el.cv.setPointerCapture(e.pointerId); } catch (err) {}
    var pt = toComp(e), i, hs;
    ptr = { id: e.pointerId, tool: S.tool, start: pt, moved: false };
    if (S.tool === 'pen' || S.tool === 'marker') {
      live = { t: S.tool, c: S.color, s: r1(brushSize()), p: [r1(pt.x), r1(pt.y), r1(pt.pr)] };
    } else if (S.tool === 'eraser') {
      eraseAt(pt);
    } else if (S.tool === 'text') {
      ptr.item = topItemAt(pt, pxToComp(3), 'text');
      if (ptr.item) { ptr.mode = 'move'; ptr.items = [ptr.item]; ptr.origs = [clone(ptr.item)]; }
    } else if (S.tool === 'select') {
      var cur = selectedAll(), hit, gb;
      if (cur.length === 1) { // a handle of the one selected item
        hs = itemHandles(cur[0]);
        for (i = 0; i < hs.length; i++) {
          if (Math.hypot(pt.x - hs[i].x, pt.y - hs[i].y) <= pxToComp(9)) {
            ptr.mode = hs[i].id; ptr.item = cur[0]; ptr.orig = clone(cur[0]); ptr.box = itemBox(cur[0]);
          }
        }
      }
      if (!ptr.mode) {
        hit = topItemAt(pt, pxToComp(5), null);
        gb = cur.length > 1 ? boxOf(cur) : null;
        if (hit && e.shiftKey) { // add to / take out of the selection
          setSel(cur.indexOf(hit) >= 0 ? cur.filter(function (it) { return it !== hit; }) : cur.concat([hit]));
          ptr.mode = 'none';
        } else if (hit || (gb && pt.x >= gb.x && pt.x <= gb.x + gb.w && pt.y >= gb.y && pt.y <= gb.y + gb.h)) {
          if (hit && cur.indexOf(hit) < 0) { setSel([hit]); }
          ptr.mode = 'move'; // one item, or the whole selection together
          ptr.items = selectedAll();
          ptr.origs = ptr.items.map(clone);
        } else { // empty spot: drag out a rectangle
          ptr.mode = 'marquee';
          marquee = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, add: e.shiftKey ? cur : [] };
          if (!e.shiftKey) { setSel([]); }
        }
      }
    } else {
      live = { t: S.tool, c: S.color, s: r1(brushSize()), a: [r1(pt.x), r1(pt.y)], b: [r1(pt.x), r1(pt.y)] };
    }
    redraw();
  });

  function dragItem(g, pt) {
    var it = g.item, o = g.orig, dx = pt.x - g.start.x, dy = pt.y - g.start.y;
    if (g.mode === 'move') { g.items.forEach(function (x, k) { moveGeom(x, g.origs[k], dx, dy); }); }
    else if (g.mode === 'a') { it.a = [r1(o.a[0] + dx), r1(o.a[1] + dy)]; }
    else if (g.mode === 'b') { it.b = [r1(o.b[0] + dx), r1(o.b[1] + dy)]; }
    else if (g.mode === 'scale') {
      var k = Math.max((pt.x - g.box.x) / (g.box.w || 1), (pt.y - g.box.y) / (g.box.h || 1));
      scaleGeom(it, o, g.box, Math.max(0.05, Math.min(20, k)));
    }
  }

  el.cv.addEventListener('pointermove', function (e) {
    if (!ptr || e.pointerId !== ptr.id) { return; }
    if (ptr.tool === 'pan') {
      view.panX = ptr.panX + e.clientX - ptr.cx; view.panY = ptr.panY + e.clientY - ptr.cy;
      layout();
      return;
    }
    var evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    if (!evs.length) { evs = [e]; }
    var minStep = pxToComp(1.2), i, pt, p, last;
    for (i = 0; i < evs.length; i++) {
      pt = toComp(evs[i]);
      if (Math.hypot(pt.x - ptr.start.x, pt.y - ptr.start.y) > pxToComp(4)) { ptr.moved = true; }
      if (ptr.tool === 'pen' || ptr.tool === 'marker') {
        p = live.p; last = p.length - 3;
        if (Math.hypot(pt.x - p[last], pt.y - p[last + 1]) >= minStep) { p.push(r1(pt.x), r1(pt.y), r1(pt.pr)); }
      } else if (ptr.tool === 'eraser') {
        eraseAt(pt);
      } else if (ptr.tool === 'text' || ptr.tool === 'select') {
        if (ptr.mode === 'marquee') { marquee.x1 = pt.x; marquee.y1 = pt.y; }
        else if (ptr.mode !== 'none' && (ptr.item || ptr.items) && ptr.moved) { dragItem(ptr, pt); }
      } else if (live) {
        live.b = [r1(pt.x), r1(pt.y)];
        if (e.shiftKey && live.t !== 'arrow') { // square / circle
          var d = Math.max(Math.abs(pt.x - live.a[0]), Math.abs(pt.y - live.a[1]));
          live.b = [r1(live.a[0] + d * (pt.x < live.a[0] ? -1 : 1)), r1(live.a[1] + d * (pt.y < live.a[1] ? -1 : 1))];
        }
      }
    }
    redraw();
  });

  function endPointer(e, cancelled) {
    if (!ptr || e.pointerId !== ptr.id) { return; }
    var g = ptr, item = live;
    ptr = null; live = null;
    if (g.tool === 'pan') {
      el.cv.classList.remove('panning');
    } else if (g.tool === 'text' || g.tool === 'select') {
      var moved = g.items || (g.item ? [g.item] : []), origs = g.origs || (g.orig ? [g.orig] : []);
      if (g.mode === 'marquee') {
        if (!cancelled) { setSel(marquee.add.concat(itemsInRect(marquee).filter(function (it) { return marquee.add.indexOf(it) < 0; }))); }
        marquee = null;
      } else if (g.mode && g.mode !== 'none' && moved.length && g.moved) {
        // put everything back, then apply the result as one undoable edit
        var results = moved.map(clone);
        moved.forEach(function (x, k) { setGeom(x, origs[k]); });
        if (!cancelled) { mutate(function () { moved.forEach(function (x, k) { setGeom(x, results[k]); }); }); }
      } else if (g.tool === 'text' && !cancelled) {
        openEditor(g.start, g.item || null);
      }
    } else if (item && !cancelled) {
      var tiny = item.a && Math.hypot(item.b[0] - item.a[0], item.b[1] - item.a[1]) < pxToComp(4);
      if (!tiny) { mutate(function (n) { n.items.push(item); }); }
    }
    updateButtons();
    redraw();
  }
  el.cv.addEventListener('pointerup', function (e) { endPointer(e, false); });
  el.cv.addEventListener('pointercancel', function (e) { endPointer(e, true); });
  el.cv.addEventListener('auxclick', function (e) { e.preventDefault(); });
  el.cv.addEventListener('wheel', function (e) {
    e.preventDefault();
    var r = el.stageWrap.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top);
  });

  // ---------------------------------------------------------------- text editor
  var editor = null; // {ta, item, x, y, s, c}
  function placeEditor() {
    if (!editor || !S.comp) { return; }
    var u = view.h / S.comp.h, ta = editor.ta, s = editor.s;
    ta.style.left = (view.x + editor.x * view.w / S.comp.w - 3) + 'px';
    ta.style.top = (view.y + editor.y * u + s * u * 0.1 - 1) + 'px';
    ta.style.fontSize = (s * u) + 'px';
    var lines = ta.value.split('\n'), w = 1, i;
    measureCtx.font = textFont(s * u);
    for (i = 0; i < lines.length; i++) { w = Math.max(w, measureCtx.measureText(lines[i] + 'あ').width); }
    ta.style.width = (w + 8) + 'px';
    ta.style.height = (lines.length * s * u * 1.25 + 4) + 'px';
  }
  function openEditor(pt, item) {
    closeEditor(true);
    var ta = document.createElement('textarea');
    ta.className = 'textEdit';
    ta.spellcheck = false;
    var s = item ? item.s : r1(fontSize()), c = item ? item.c : S.color;
    var x = item ? item.x : pt.x, y = item ? item.y : pt.y - s * 0.6;
    ta.style.color = c;
    ta.value = item ? item.text : '';
    editor = { ta: ta, item: item, x: r1(x), y: r1(y), s: s, c: c };
    hidden = item;
    ta.addEventListener('input', placeEditor);
    ta.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) { return; } // IME is still converting
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(false); }
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); closeEditor(true); }
      e.stopPropagation();
    });
    ta.addEventListener('blur', function () { if (editor && editor.ta === ta) { closeEditor(true); } });
    el.stageWrap.appendChild(ta);
    placeEditor();
    redraw();
    setTimeout(function () { ta.focus(); ta.select(); }, 0);
  }
  function closeEditor(commit) {
    if (!editor) { return; }
    var ed = editor;
    editor = null; hidden = null;
    var text = ed.ta.value.replace(/\s+$/, '');
    if (ed.ta.parentNode) { ed.ta.parentNode.removeChild(ed.ta); }
    if (commit && S.comp) {
      if (ed.item) {
        if (text !== ed.item.text) {
          mutate(function (n) {
            if (text) { ed.item.text = text; }
            else { n.items = n.items.filter(function (it) { return it !== ed.item; }); }
          });
        }
      } else if (text) {
        mutate(function (n) { n.items.push({ t: 'text', c: ed.c, s: ed.s, x: ed.x, y: ed.y, text: text }); });
      }
    }
    redraw();
  }

  // ---------------------------------------------------------------- UI
  function selected() { // the selected item, if it is still on this frame
    var n = getNote(S.frame, false);
    return (sel && n && n.items.indexOf(sel) >= 0) ? sel : null;
  }
  function setTool(t) {
    closeEditor(true);
    S.tool = t;
    if (t !== 'select') { setSel([]); }
    var bs = document.querySelectorAll('#tools button'), i;
    for (i = 0; i < bs.length; i++) { bs[i].className = bs[i].getAttribute('data-tool') === t ? 'on' : ''; }
    el.cv.className = 't-' + t;
    saveSettings();
    redraw();
  }
  function setColor(c, byUser) {
    S.color = c;
    var bs = document.querySelectorAll('#colors .sw'), i, found = false;
    for (i = 0; i < bs.length; i++) {
      var on = bs[i].getAttribute('data-color') === c;
      bs[i].className = 'sw' + (on ? ' on' : '');
      found = found || on;
    }
    el.custom.className = found ? '' : 'on';
    if (!found) { el.custom.value = c; }
    updateSizeDot();
    saveSettings();
    var list = byUser ? selectedAll() : [];
    if (list.some(function (it) { return it.c !== c; })) { mutate(function () { list.forEach(function (it) { it.c = c; }); }); }
  }
  function updateSizeDot() {
    var d = Math.max(2, Math.min(24, S.size * 0.9 + 2));
    el.sizeDot.style.width = el.sizeDot.style.height = d + 'px';
    el.sizeDot.style.background = S.color;
  }
  function updateButtons() {
    var key = curKey(), n = getNote(S.frame, false);
    $('undo').disabled = !(undoStacks[key] && undoStacks[key].length);
    $('redo').disabled = !(redoStacks[key] && redoStacks[key].length);
    $('clear').disabled = $('delNote').disabled = !n;
    $('delAll').disabled = !compEntry(false);
    var has = navFrames().length > 0;
    $('prev').disabled = $('next').disabled = !has;
    $('exportAll').disabled = !has;
    $('exportOne').disabled = $('refresh').disabled = !S.comp;
    el.done.disabled = !n;
    el.done.className = 'txt' + (n && n.done ? ' on' : '');
    $('copyNote').disabled = !n;
    $('pasteNote').disabled = !clip || !S.comp;
    $('exportSheet').disabled = !has;
  }
  // ---------------------------------------------------------------- mini timeline
  // The whole comp as one bar, so it stays readable however many notes there
  // are: notes are ticks (red = open, green = done), the user's own markers
  // are dashed dividers with a diamond, the white line is the current frame.
  var tl = { cv: $('tl'), tip: $('tlTip'), w: 0, h: 0, drag: false, hover: null, busy: false, want: null };
  var tlCtx = tl.cv.getContext('2d');
  var TL_PAD = 8;
  function tlSpan() { return Math.max(1, tl.w - TL_PAD * 2); }
  function tlX(frame) {
    return TL_PAD + tlSpan() * Math.max(0, Math.min(1, frame / Math.max(1, S.comp.frames - 1)));
  }
  function tlFrame(x) {
    return Math.round(Math.max(0, Math.min(1, (x - TL_PAD) / tlSpan())) * Math.max(1, S.comp.frames - 1));
  }
  function tlEntries() {
    var e = compEntry(false), out = [];
    userMarkers().forEach(function (m) { out.push({ f: m[0], um: m[1] || '' }); });
    navFrames().forEach(function (f) { out.push({ f: f, note: e.notes[f] }); });
    return out; // notes last, so they are drawn on top and win when picking
  }
  function tlNearest(x) {
    var list = tlEntries(), best = null, bestD = 7, i, d;
    for (i = 0; i < list.length; i++) {
      d = Math.abs(tlX(list[i].f) - x) - (list[i].note ? 1.5 : 0);
      if (d < bestD) { bestD = d; best = list[i]; }
    }
    return best;
  }
  function drawTimeline() {
    var W = tl.cv.clientWidth, H = tl.cv.clientHeight, dpr = window.devicePixelRatio || 1, c = tlCtx;
    if (!W || !H) { return; }
    if (tl.cv.width !== Math.round(W * dpr) || tl.cv.height !== Math.round(H * dpr)) {
      tl.cv.width = Math.round(W * dpr); tl.cv.height = Math.round(H * dpr);
    }
    tl.w = W; tl.h = H;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#1a1a1a';
    c.fillRect(TL_PAD - 3, 3, W - TL_PAD * 2 + 6, H - 6);
    if (!S.comp) { return; }
    var list = tlEntries(), i, x, it, hot;
    var eAll = compEntry(false), um = userMarkers();
    var drawn = eAll ? noteFrames().filter(function (f) { return eAll.notes[f].items.length; }) : [];
    for (i = 0; i < list.length; i++) {
      it = list[i]; x = Math.round(tlX(it.f)) + 0.5; hot = tl.hover === it.f + (it.note ? 'n' : 'm');
      if (it.note) {
        c.fillStyle = it.note.done ? (hot ? '#6fdc90' : '#3fae62') : (hot ? '#ff9a92' : '#ff5146');
        if (it.note.items.length) { // how long it shows, as a faint bar
          var end = spanEnd(it.f, drawn, um, it.note.span);
          c.globalAlpha = 0.4;
          c.fillRect(x, H / 2 - 2, Math.max(0, tlX(end < 0 ? S.comp.frames - 1 : end) - x), 4);
          c.globalAlpha = 1;
        }
        c.fillRect(x - (hot ? 2.5 : 1.5), 5, hot ? 5 : 3, H - 10);
      } else {
        c.strokeStyle = hot ? '#d0d0d0' : '#8a8a8a'; c.fillStyle = c.strokeStyle;
        c.lineWidth = 1;
        c.setLineDash([2, 2]);
        c.beginPath(); c.moveTo(x, 3); c.lineTo(x, H - 3); c.stroke();
        c.setLineDash([]);
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 4, 4); c.lineTo(x, 8); c.lineTo(x - 4, 4); c.closePath(); c.fill();
      }
    }
    x = Math.round(tlX(S.frame)) + 0.5;
    c.strokeStyle = '#ffffff'; c.fillStyle = '#ffffff'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
    c.beginPath(); c.moveTo(x - 4, 0); c.lineTo(x + 4, 0); c.lineTo(x, 5); c.closePath(); c.fill();
  }
  function tlTip(x, hit) {
    if (!S.comp) { tl.tip.style.display = 'none'; return; }
    var f = hit ? hit.f : tlFrame(x), text = 'f ' + (f + S.comp.start);
    if (hit && hit.note) {
      text += (hit.note.done ? '　' + t('✓済') : '') + '　' + ((hit.note.memo || '').split('\n')[0] || t('指示'));
    } else if (hit) {
      text = '◆ ' + (hit.um.split('\n')[0] || t('マーカー')) + '　' + text;
    }
    tl.tip.textContent = text;
    tl.tip.style.display = 'block';
    var left = tl.cv.offsetLeft + (hit ? tlX(hit.f) : x) - tl.tip.offsetWidth / 2;
    var max = tl.cv.offsetLeft + tl.w - tl.tip.offsetWidth;
    tl.tip.style.left = Math.max(tl.cv.offsetLeft, Math.min(max, left)) + 'px';
  }
  // Scrubbing: never queue more than one request to AE.
  function scrubTo(frame) {
    if (tl.busy) { tl.want = frame; return; }
    tl.busy = true;
    hostCall('setFrame', S.comp.id, frame).then(poll, function () {}).then(function () {
      tl.busy = false;
      var w = tl.want; tl.want = null;
      if (w !== null && w !== frame && S.comp) { scrubTo(w); }
    });
  }
  function tlLocalX(e) { return e.clientX - tl.cv.getBoundingClientRect().left; }
  tl.cv.addEventListener('pointerdown', function (e) {
    if (!S.comp || e.button !== 0) { return; }
    e.preventDefault();
    closeEditor(true);
    try { tl.cv.setPointerCapture(e.pointerId); } catch (err) {}
    var x = tlLocalX(e), hit = tlNearest(x);
    tl.drag = true;
    scrubTo(hit ? hit.f : tlFrame(x)); // a click on a tick lands exactly on it
  });
  tl.cv.addEventListener('pointermove', function (e) {
    if (!S.comp) { return; }
    var x = tlLocalX(e), hit = tlNearest(x);
    if (tl.drag) { scrubTo(tlFrame(x)); hit = null; }
    var key = hit ? hit.f + (hit.note ? 'n' : 'm') : null;
    if (key !== tl.hover) { tl.hover = key; drawTimeline(); }
    tlTip(x, hit);
  });
  function tlEnd() { tl.drag = false; }
  tl.cv.addEventListener('pointerup', tlEnd);
  tl.cv.addEventListener('pointercancel', tlEnd);
  tl.cv.addEventListener('pointerleave', function () {
    tl.tip.style.display = 'none';
    if (tl.hover !== null) { tl.hover = null; drawTimeline(); }
  });

  function renderChips() { // the note overview: counts + mini timeline
    var e = compEntry(false), all = noteFrames(), i, open = 0;
    if (S.comp) {
      for (i = 0; i < all.length; i++) { if (!e.notes[all[i]].done) { open++; } }
      el.frameLabel.textContent = 'f ' + (S.frame + S.comp.start) +
        (all.length ? '　' + t('未対応 {0} / 全 {1}', open, all.length) : '');
    } else {
      el.frameLabel.textContent = '–';
    }
    drawTimeline();
    updateHud();
  }
  function updateMemo(force) {
    var n = getNote(S.frame, false);
    if (force || document.activeElement !== el.memo || !S.comp) { el.memo.value = n ? n.memo : ''; }
    el.memo.disabled = !S.comp;
    if (force || document.activeElement !== spanBox) { spanBox.value = n && n.span ? n.span : ''; }
    spanBox.disabled = !n;
  }

  function goFrame(frame) {
    if (!S.comp) { return; }
    closeEditor(true);
    hostCall('setFrame', S.comp.id, frame).then(poll, function (e) { toast(e.message); });
  }
  function jump(dir) {
    var frames = navFrames(), i, target = null;
    if (dir > 0) { for (i = 0; i < frames.length; i++) { if (frames[i] > S.frame) { target = frames[i]; break; } } }
    else { for (i = frames.length - 1; i >= 0; i--) { if (frames[i] < S.frame) { target = frames[i]; break; } } }
    if (target === null) {
      var b = $(dir > 0 ? 'next' : 'prev');
      b.classList.add('flash');
      setTimeout(function () { b.classList.remove('flash'); }, 180);
      return;
    }
    goFrame(target);
  }
  function deleteSelected() {
    var list = selectedAll();
    if (!list.length) { return; }
    setSel([]);
    mutate(function (n) { n.items = n.items.filter(function (x) { return list.indexOf(x) < 0; }); });
  }

  document.querySelector('#tools').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (b) { setTool(b.getAttribute('data-tool')); }
  });
  document.querySelector('#colors').addEventListener('click', function (e) {
    var b = e.target.closest('.sw');
    if (b) { setColor(b.getAttribute('data-color'), true); }
  });
  el.custom.addEventListener('input', function () { setColor(el.custom.value, false); });
  el.custom.addEventListener('change', function () { setColor(el.custom.value, true); });
  el.size.addEventListener('input', function () { S.size = +el.size.value; updateSizeDot(); saveSettings(); });
  el.size.addEventListener('change', function () { // released: resize what is selected
    var list = selectedAll();
    if (!list.length) { return; }
    mutate(function () { list.forEach(function (it) { it.s = r1(it.t === 'text' ? fontSize() : brushSize()); }); });
  });
  $('zoomIn').addEventListener('click', function () { zoomBy(1.5); });
  $('zoomOut').addEventListener('click', function () { zoomBy(1 / 1.5); });
  $('zoomFit').addEventListener('click', zoomFit);
  $('undo').addEventListener('click', function () { stepHistory(undoStacks, redoStacks); });
  $('redo').addEventListener('click', function () { stepHistory(redoStacks, undoStacks); });
  function deleteNote() {
    if (!getNote(S.frame, false)) { return; }
    closeEditor(false);
    setSel([]);
    mutate(function (n) { n.items = []; n.memo = ''; delete n.done; delete n.span; });
    updateMemo(true);
  }
  // Every note of this comp. Not undoable, so ask first and keep a backup.
  function deleteAllNotes() {
    var e = compEntry(false);
    if (!e) { return; }
    var count = noteFrames().length;
    if (!window.confirm(t('「{0}」の指示 {1} 件をすべて削除します。\n（自分で打ったマーカーは残ります。この操作は取り消せません）', S.comp.name, count))) { return; }
    closeEditor(false);
    setSel([]);
    var id = S.comp.id, k;
    if (S.projPath && fs) { flushSave(); delete backedUp[sidecarPath(S.projPath)]; backupOnce(S.projPath, sidecarPath(S.projPath)); }
    noteFrames().forEach(function (f) { revs[id + ':' + f] = (revs[id + ':' + f] || 0) + 1; });
    if (fs) { compDir(id); } // remember the folder before the entry is gone
    delete S.store.comps[id];
    for (k in undoStacks) { if (k.indexOf(id + ':') === 0) { delete undoStacks[k]; delete redoStacks[k]; } }
    for (k in syncedLabels) { if (k.indexOf(id + ':') === 0) { delete syncedLabels[k]; } }
    hostCall('clearMarkers', id).catch(function () {});
    if (S.overlay && fs) { ovQueue[id] = 1; flushOverlay(); }
    scheduleSave();
    updateMemo(true); renderChips(); updateButtons(); redraw();
    toast(t('{0} 件の指示を削除しました', count) + (S.projPath ? t('（バックアップ: _notes/backup）') : ''), 4000);
  }
  $('clear').addEventListener('click', deleteNote);
  $('delNote').addEventListener('click', deleteNote);
  $('delAll').addEventListener('click', deleteAllNotes);
  $('prev').addEventListener('click', function () { jump(-1); });
  $('next').addEventListener('click', function () { jump(1); });
  $('refresh').addEventListener('click', refreshFrame);
  el.done.addEventListener('click', function () {
    var n = getNote(S.frame, false);
    if (!n) { return; }
    n.done = !n.done;
    if (!n.done) { delete n.done; }
    changed();
  });

  // checkboxes: id -> setting, plus what to do when it flips
  var OPT_BOXES = {
    optAuto: ['auto', function () { if (S.auto) { refreshFrame(); } }],
    optMarkers: ['markers', function () {
      if (!S.comp) { return; }
      if (S.markers) { syncAllMarkers(); }
      else { syncedLabels = {}; markerQueue = {}; hostCall('clearMarkers', S.comp.id).catch(function () {}); }
    }],
    optOverlay: ['overlay', function () {
      if (!fs) { return; }
      ovRev = {};
      if (S.overlay) {
        if (S.comp) { ovSeeded[S.comp.id] = 1; ovQueue[S.comp.id] = 1; }
      } else {
        Object.keys(S.store.comps).forEach(function (id) { ovQueue[id] = 1; });
      }
      flushOverlay().then(redraw);
    }],
    optOpenOnly: ['openOnly', function () { renderChips(); updateButtons(); }],
    optAlpha: ['alpha', function () {}],
    optCapFrame: ['capFrame', updateHud],
    optCapTime: ['capTime', updateHud],
    optCapDate: ['capDate', updateHud],
    optOutline: ['outline', function () { // also redo the stills shown in AE
      ovWritten = {};
      Object.keys(S.store.comps).forEach(function (id) { scheduleOverlay(+id); });
      redraw();
    }]
  };
  Object.keys(OPT_BOXES).forEach(function (id) {
    var box = $(id), key = OPT_BOXES[id][0];
    box.addEventListener('change', function () { S[key] = box.checked; saveSettings(); OPT_BOXES[id][1](); });
  });

  $('optGamma').addEventListener('change', function () {
    S.gamma = $('optGamma').value; saveSettings();
    imgKey = ''; updateStale(); refreshFrame();
  });

  // How many frames this note shows for (empty = until the next note / marker).
  var spanBox = $('span');
  spanBox.addEventListener('input', function () { // digits only
    var v = spanBox.value.replace(/[^0-9]/g, '');
    if (v !== spanBox.value) { spanBox.value = v; }
  });
  spanBox.addEventListener('change', function () {
    var v = parseInt(spanBox.value, 10);
    if (!getNote(S.frame, false)) { spanBox.value = ''; return; }
    mutate(function (n) { if (v >= 1) { n.span = v; } else { delete n.span; } });
    updateMemo(true);
  });
  spanBox.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === 'Escape') { spanBox.blur(); }
    e.stopPropagation();
  });

  // ---------------------------------------------------------------- copy / paste
  // With the select tool and something selected: that one item. Otherwise the
  // whole note of this frame. Paste works on any frame and in any comp.
  var clip = null; // {items, memo, span, key}
  function copyNote(cut) {
    var list = S.tool === 'select' ? selectedAll() : [], n = getNote(S.frame, false);
    if (list.length) {
      clip = { items: clone(list), memo: '', span: 0, key: curKey() };
      if (cut) { deleteSelected(); }
    } else if (n) {
      clip = { items: clone(n.items), memo: n.memo, span: n.span || 0, key: curKey() };
      if (cut) { deleteNote(); }
    } else { return; }
    toast(t(cut ? '切り取りました（別のフレームで貼り付けできます）' : 'コピーしました（別のフレームで貼り付けできます）'));
    updateButtons();
  }
  function pasteNote() {
    if (!clip || !S.comp) { return; }
    closeEditor(true);
    var add = clone(clip.items), shift = (clip.key === curKey() && getNote(S.frame, false)) ? pxToComp(16) : 0;
    if (shift) { add.forEach(function (it) { moveGeom(it, clone(it), shift, shift); }); } // same frame: do not hide the original
    mutate(function (n) {
      n.items = n.items.concat(add);
      if (!n.memo && clip.memo) { n.memo = clip.memo; }
      if (!n.span && clip.span) { n.span = clip.span; }
    });
    if (S.tool === 'select') { setSel(add); }
    updateMemo(true); updateButtons(); redraw();
  }
  $('copyNote').addEventListener('click', function () { copyNote(false); });
  $('pasteNote').addEventListener('click', pasteNote);

  // Memo typing: one undo step per visit of the field, not per keystroke.
  var memoArmed = false;
  el.memo.addEventListener('focus', function () { memoArmed = true; });
  el.memo.addEventListener('input', function () {
    if (!S.comp) { return; }
    var v = el.memo.value;
    if (memoArmed) { memoArmed = false; mutate(function (n) { n.memo = v; }); return; }
    getNote(S.frame, true).memo = v;
    pruneNote(S.frame);
    changed();
  });
  el.memo.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) { return; }
    if (e.key === 'Enter' || e.key === 'Escape') { el.memo.blur(); }
    e.stopPropagation();
  });

  // Picking up the pen and moving over the panel grabs a fresh image, so edits
  // made in the comp since the last look show up without pressing anything.
  document.documentElement.addEventListener('mouseenter', function () {
    if (S.auto && S.comp && !ptr && !fetching && !overlayPending() && Date.now() - lastFetch > 1500) { refreshFrame(); }
  });
  // Going back to AE: now is the time to show there what was just drawn.
  document.documentElement.addEventListener('mouseleave', function () {
    if (!ptr && overlayPending()) { flushOverlay(); }
  });

  // ---------------------------------------------------------------- keyboard
  var KEY_TOOLS = { v: 'select', b: 'pen', p: 'pen', m: 'marker', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', e: 'eraser' };
  document.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox' || tag === 'TEXTAREA') { return; }
    var k = (e.key || '').toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z') { e.preventDefault(); stepHistory(e.shiftKey ? redoStacks : undoStacks, e.shiftKey ? undoStacks : redoStacks); }
      else if (k === 'y') { e.preventDefault(); stepHistory(redoStacks, undoStacks); }
      else if (k === 'a') { // everything on this frame
        e.preventDefault();
        setTool('select');
        setSel((getNote(S.frame, false) || { items: [] }).items.slice());
        redraw();
      }
      else if (k === 'c') { e.preventDefault(); copyNote(false); }
      else if (k === 'x') { e.preventDefault(); copyNote(true); }
      else if (k === 'v') { e.preventDefault(); pasteNote(); }
      return;
    }
    if (e.altKey) { return; }
    if (k === ' ') { e.preventDefault(); spaceDown = true; el.cv.classList.add('pan'); }
    else if (k === 'escape') { setSel([]); redraw(); }
    else if (k === '[') { e.preventDefault(); jump(-1); }
    else if (k === ']') { e.preventDefault(); jump(1); }
    else if (k === 'arrowleft') { e.preventDefault(); goFrame(S.frame - (e.shiftKey ? 10 : 1)); }
    else if (k === 'arrowright') { e.preventDefault(); goFrame(S.frame + (e.shiftKey ? 10 : 1)); }
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSelected(); }
    else if (k === '0') { e.preventDefault(); zoomFit(); }
    else if (k === '+' || k === ';' || k === '=') { e.preventDefault(); zoomBy(1.5); }
    else if (k === '-') { e.preventDefault(); zoomBy(1 / 1.5); }
    else if (KEY_TOOLS[k]) { e.preventDefault(); setTool(KEY_TOOLS[k]); }
  });
  function spaceUp() { spaceDown = false; el.cv.classList.remove('pan'); }
  document.addEventListener('keyup', function (e) { if (e.key === ' ') { spaceUp(); } });
  window.addEventListener('blur', spaceUp);
  // Without this AE swallows these keys even while the panel has focus.
  function registerKeys() {
    if (!cep || !cep.registerKeyEventsInterest) { return; }
    var list = [], codes = [86, 66, 80, 77, 65, 82, 79, 84, 69, 219, 221, 37, 39, 32, 46, 8, 48, 96, 187, 189, 107, 109];
    codes.forEach(function (c) { list.push({ keyCode: c }); });
    list.push({ keyCode: 37, shiftKey: true }, { keyCode: 39, shiftKey: true });
    list.push({ keyCode: 90, ctrlKey: true }, { keyCode: 90, ctrlKey: true, shiftKey: true }, { keyCode: 89, ctrlKey: true });
    list.push({ keyCode: 67, ctrlKey: true }, { keyCode: 88, ctrlKey: true }, { keyCode: 86, ctrlKey: true });
    list.push({ keyCode: 65, ctrlKey: true }, { keyCode: 27 });
    list.push({ keyCode: 90, metaKey: true }, { keyCode: 90, metaKey: true, shiftKey: true });
    try { cep.registerKeyEventsInterest(JSON.stringify(list)); } catch (e) {}
  }

  // ---------------------------------------------------------------- export
  function loadImage(buf) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
      var im = new Image();
      im.onload = function () { URL.revokeObjectURL(url); resolve(im); };
      im.onerror = function () { URL.revokeObjectURL(url); reject(new Error(t('画像を読めません'))); };
      im.src = url;
    });
  }
  function safeName(s) { return s.replace(/[\\\/:*?"<>|]/g, '_'); }

  // picture + drawing + a caption strip with comp, frame, state and memo
  function renderExport(comp, frame, note, im) {
    var W = Math.round(comp.w * comp.par), H = comp.h;
    var memo = note && note.memo ? note.memo : '';
    var fpx = Math.max(14, Math.round(H * 0.026)), bar = Math.round(fpx * 2.2);
    var c = document.createElement('canvas');
    c.width = W; c.height = H + bar;
    var g = c.getContext('2d');
    g.fillStyle = bgCss(comp); g.fillRect(0, 0, W, H);
    g.drawImage(im, 0, 0, W, H);
    if (note) { drawItems(g, note.items, W / comp.w, 1, 1, null); }
    // the same frame / timecode / date box as on screen, burnt into the picture (bottom left)
    var info = infoParts(comp, frame).join('　');
    if (info) {
      var ipx = Math.max(14, Math.round(H * 0.026)), m = Math.round(ipx * 0.6);
      g.font = '600 ' + ipx + 'px ' + FONT;
      g.textBaseline = 'middle';
      var iw = Math.min(g.measureText(info).width, W - m * 4), ih = Math.round(ipx * 1.7);
      g.fillStyle = 'rgba(0,0,0,0.66)';
      g.fillRect(m, H - m - ih, iw + m * 2, ih);
      g.fillStyle = '#ffffff';
      g.fillText(info, m * 2, H - m - ih / 2, iw);
    }
    g.fillStyle = '#1e1e1e'; g.fillRect(0, H, W, bar);
    g.font = '600 ' + fpx + 'px ' + FONT;
    g.textBaseline = 'middle';
    g.fillStyle = '#9a9a9a';
    var head = [comp.name].concat(infoParts(comp, frame)).join('　') +
      (note && note.done ? '　' + t('✓済') : '') + (memo ? '　' : '');
    g.fillText(head, fpx * 0.8, H + bar / 2, W - fpx * 1.6);
    if (memo) {
      var hw = Math.min(g.measureText(head).width, W * 0.5);
      g.fillStyle = '#ffffff';
      g.fillText(memo.replace(/\n/g, ' '), fpx * 0.8 + hw, H + bar / 2, W - fpx * 1.6 - hw);
    }
    return pngBuffer(c);
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // One page with every exported note: picture, frame, timecode, state, comment.
  // Opens in any browser, and prints to PDF from there.
  function sheetHtml(comp, rows) {
    var open = rows.filter(function (r) { return !(r.note && r.note.done); }).length;
    var proj = S.projPath ? np.basename(S.projPath) : '';
    var h = '<!doctype html><html lang="' + LANG + '"><head><meta charset="utf-8"><title>' + esc(comp.name) + '</title><style>' +
      'body{margin:24px;background:#1e1e1e;color:#ddd;font:14px/1.5 "Yu Gothic UI",Meiryo,sans-serif}' +
      'h1{font-size:20px;margin:0 0 4px}.sub{color:#999;margin-bottom:20px}' +
      '.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px}' +
      '.card{background:#2a2a2a;border-radius:6px;overflow:hidden;break-inside:avoid}.card img{display:block;width:100%}' +
      '.meta{padding:8px 12px}.f{font-weight:700;font-variant-numeric:tabular-nums}.tc{color:#999;margin-left:8px}' +
      '.st{float:right;padding:0 8px;border-radius:10px;background:#7a2a25;color:#fff;font-size:12px}.st.done{background:#2d7d46}' +
      '.memo{white-space:pre-wrap;margin-top:4px}' +
      '@media print{body{background:#fff;color:#000}.card{background:#f2f2f2}.sub,.tc{color:#555}}' +
      '</style></head><body><h1>' + esc(comp.name) + '</h1><div class="sub">' +
      esc((proj ? proj + '　' : '') + dateTime() + '　' + t('未対応 {0} / 全 {1}', open, rows.length)) + '</div><div class="grid">';
    rows.forEach(function (r) {
      var done = r.note && r.note.done;
      h += '<div class="card"><a href="' + esc(encodeURI(r.file)) + '"><img src="' + esc(encodeURI(r.file)) + '" alt=""></a><div class="meta">' +
        '<span class="st' + (done ? ' done' : '') + '">' + esc(t(done ? '対応済み' : '未対応')) + '</span>' +
        '<span class="f">f ' + (r.frame + comp.start) + '</span><span class="tc">' + timecode(r.frame + comp.start, comp.fps) + '</span>' +
        (r.note && r.note.memo ? '<div class="memo">' + esc(r.note.memo) + '</div>' : '') + '</div></div>';
    });
    return h + '</div></body></html>';
  }

  // ---------------------------------------------------------------- import notes from a file
  // Brings the notes of any .aenotes.json (from another folder, another machine,
  // another copy of the project) into this project. Comps are matched by id +
  // name when it is the same project, otherwise by name; a note on a frame that
  // already has one replaces it.
  function scaleItem(it, kx, ky) { // the other comp had a different size
    var i;
    if (it.p) { for (i = 0; i < it.p.length; i += 3) { it.p[i] = r1(it.p[i] * kx); it.p[i + 1] = r1(it.p[i + 1] * ky); } }
    if (it.a) { it.a = [r1(it.a[0] * kx), r1(it.a[1] * ky)]; it.b = [r1(it.b[0] * kx), r1(it.b[1] * ky)]; }
    if (it.x !== undefined) { it.x = r1(it.x * kx); it.y = r1(it.y * ky); }
    it.s = r1(it.s * ky);
  }
  // Which comp of this project each comp of the file goes to.
  function importPlan(src, comps) {
    var plan = [], skipped = [], count = 0;
    Object.keys(src.comps).forEach(function (k) {
      var e = src.comps[k], n = Object.keys(e.notes || {}).length, hit;
      if (!n) { return; }
      hit = comps.filter(function (c) { return c[0] === +k && c[1] === e.name; });
      if (!hit.length) { hit = comps.filter(function (c) { return c[1] === e.name; }); }
      if (hit.length !== 1) { skipped.push(e.name); return; }
      plan.push({ e: e, to: hit[0] }); count += n;
    });
    return { plan: plan, skipped: skipped, count: count };
  }
  function importInto(store, plan) { // returns the keys (compId:frame) that were written
    var keys = [];
    plan.forEach(function (p) {
      var id = p.to[0];
      var dst = store.comps[id] || (store.comps[id] = { name: p.to[1], w: p.to[2], h: p.to[3], notes: {} });
      var kx = p.e.w ? p.to[2] / p.e.w : 1, ky = p.e.h ? p.to[3] / p.e.h : 1;
      var resize = Math.abs(kx - 1) > 0.001 || Math.abs(ky - 1) > 0.001;
      Object.keys(p.e.notes).forEach(function (f) {
        var n = clone(p.e.notes[f]);
        n.items = n.items || []; n.memo = n.memo || '';
        if (resize) { n.items.forEach(function (it) { scaleItem(it, kx, ky); }); }
        dst.notes[f] = n;
        keys.push(id + ':' + f);
      });
    });
    return keys;
  }
  function importNotes() {
    if (!fs || !cep) { return; }
    var store = S.store;
    hostCall('pickFile', S.projPath ? np.dirname(S.projPath) : '').then(function (file) {
      if (!file) { return; }
      var src = readStore(file);
      if (!src || !hasNotes(src)) { toast(t('指示ファイルとして読めませんでした'), 4000); return; }
      return hostCall('comps').then(function (res) {
        var r = importPlan(src, res.list || []);
        if (!r.plan.length) { toast(t('このプロジェクトに、同じ名前のコンポがありません: {0}', r.skipped.join(', ')), 6000); return; }
        var msg = t('{0} 個のコンポに、指示 {1} 件を読み込みます。\n同じフレームにすでに指示がある場合は、読み込んだ内容に置き換わります。', r.plan.length, r.count) +
          (r.skipped.length ? '\n\n' + t('見つからないコンポ（読み込みません）: {0}', r.skipped.join(', ')) : '');
        if (!window.confirm(msg) || store !== S.store) { return; }
        closeEditor(false); setSel([]);
        if (S.projPath) { flushSave(); delete backedUp[sidecarPath(S.projPath)]; backupOnce(S.projPath, sidecarPath(S.projPath)); }
        importInto(S.store, r.plan).forEach(function (key) {
          revs[key] = (revs[key] || 0) + 1;
          delete undoStacks[key]; delete redoStacks[key];
          if (S.markers) { markerQueue[key] = 1; }
          if (S.overlay) { ovQueue[key.split(':')[0]] = 1; }
        });
        flushMarkers();
        if (S.overlay) { flushOverlay(); }
        scheduleSave();
        updateMemo(true); renderChips(); updateButtons(); redraw();
        toast(t('{0} 件の指示を読み込みました', r.count), 4000);
      });
    }).catch(function (e) { toast(e.message, 4000); });
  }
  $('importNotes').addEventListener('click', importNotes);

  // Where exports go: by default the project's _notes folder, or a folder chosen
  // for this project (remembered in the notes file).
  // The chosen folder, if it exists on this computer. A project received from
  // someone else may name a folder that is not here: then the default is used.
  function exportBase() {
    var dir = S.store.exportDir || '';
    try { return (dir && fs && fs.existsSync(dir)) ? dir : ''; } catch (e) { return ''; }
  }
  function updateExportDir() {
    var dir = exportBase();
    $('exportDir').textContent = t('書き出し先: {0}', dir ? ((np && np.basename(dir)) || dir) : t('既定'));
    $('exportDir').title = dir ? t('書き出し先: {0}', dir) + '\n' + t('クリックで変更') : t('書き出し先を選ぶ。既定は、プロジェクトの隣の「プロジェクト名_notes」フォルダの中です');
    $('exportDirReset').style.display = dir ? '' : 'none';
  }
  $('exportDir').addEventListener('click', function () {
    var store = S.store;
    hostCall('pickFolder', store.exportDir || (S.projPath && np ? np.dirname(S.projPath) : '')).then(function (p) {
      if (!p || store !== S.store) { return; }
      store.exportDir = p;
      scheduleSave(); updateExportDir();
    }, function (e) { toast(e.message); });
  });
  $('exportDirReset').addEventListener('click', function () {
    delete S.store.exportDir;
    scheduleSave(); updateExportDir();
  });

  var exporting = false;
  function exportFrames(frames, sheet) {
    if (!S.comp || !fs || exporting) { return; }
    closeEditor(true);
    var comp = S.comp, entry = S.store.comps[comp.id], alpha = S.alpha && !sheet, i = 0, count = 0, rows = [];
    if (alpha) { // transparent: only frames that actually have a drawing
      frames = frames.filter(function (f) { return entry && entry.notes[f] && entry.notes[f].items.length; });
      if (!frames.length) { toast(t('透過 PNG にする描き込みがありません')); return; }
    }
    exporting = true;
    // a new folder every time, so an earlier hand-off is never overwritten
    var dir = np.join(exportBase() ? np.join(exportBase(), safeName(comp.name).replace(/[. ]+$/, '') || 'comp') : compDir(comp.id), 'export_' + stamp());
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
    el.busy.className = 'show';
    function fileFor(frame) {
      return np.join(dir, safeName(comp.name) + '_f' + pad(frame + comp.start, 5) + (alpha ? '_alpha' : '') + '.png');
    }
    function next() {
      if (i >= frames.length) { return Promise.resolve(); }
      var frame = frames[i++], note = entry ? entry.notes[frame] : null;
      toast(t('書き出し中… {0} / {1}', i, frames.length), 60000);
      if (alpha) {
        fs.writeFileSync(fileFor(frame), renderAlpha(comp.w, comp.h, note.items));
        count++;
        return Promise.resolve().then(next);
      }
      return getFramePng(comp.id, frame).then(loadImage).then(function (im) {
        fs.writeFileSync(fileFor(frame), renderExport(comp, frame, note, im));
        rows.push({ file: np.basename(fileFor(frame)), frame: frame, note: note });
        count++;
        return next();
      });
    }
    (S.overlay && !alpha ? flushOverlay() : Promise.resolve()).then(next).then(function () {
      var target = dir;
      if (sheet) { target = np.join(dir, 'index.html'); fs.writeFileSync(target, sheetHtml(comp, rows), 'utf8'); }
      toast(t('{0} 枚を書き出しました: {1}', count, dir), 4000);
      try { cp.spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref(); } catch (e) {}
    }, function (e) {
      toast(t('書き出しに失敗: {0}', e.message), 5000);
    }).then(function () { exporting = false; el.busy.className = ''; });
  }
  $('exportOne').addEventListener('click', function () { exportFrames([S.frame]); });
  $('exportAll').addEventListener('click', function () { exportFrames(navFrames()); });
  $('exportSheet').addEventListener('click', function () { exportFrames(navFrames(), true); });

  // ---------------------------------------------------------------- polling AE
  var polling = false, shownStore = null;
  function onState(st) {
    var pre = Promise.resolve();
    if (st.proj !== S.projPath) { pre = switchProject(st); }
    else if (!st.proj && st.n === 0 && hasNotes(S.store)) { S.store = freshStore(); undoStacks = {}; redoStacks = {}; }
    return pre.then(function () {
      if (S.store !== shownStore) { shownStore = S.store; updateExportDir(); }
      if (!!st.lin !== S.linear || (st.bpc || 8) !== S.bpc) { // colour settings of the project changed: redo the picture
        S.linear = !!st.lin; S.bpc = st.bpc || 8;
        imgKey = '';
        if (S.comp) { updateStale(); scheduleRefresh(); }
      }
      var c = st.comp, prev = S.comp;
      var compChanged = (!c !== !prev) || (c && prev && (c.id !== prev.id || c.w !== prev.w || c.h !== prev.h || c.par !== prev.par));
      var frameChanged = !!c && (compChanged || c.frame !== S.frame);
      var umChanged = !!c && !!prev && c.id === prev.id && JSON.stringify(c.um || []) !== JSON.stringify(prev.um || []);
      var metaChanged = c && prev && (c.name !== prev.name || c.start !== prev.start || umChanged || bgCss(c) !== bgCss(prev));
      if (ptr && (compChanged || frameChanged)) { return; } // finish the stroke first
      if (compChanged || frameChanged) {
        closeEditor(true);
        setSel([]);
        if (overlayPending()) { flushOverlay(); }
      }
      S.comp = c; S.frame = c ? c.frame : 0;
      if (compChanged) { view.zoom = 1; view.panX = view.panY = 0; layout(); }
      if (compChanged || frameChanged || metaChanged) {
        updateMemo(); renderChips(); updateButtons(); updateStale(); redraw();
      }
      if (compChanged || frameChanged) { scheduleRefresh(); }
      // the user added / moved a marker: the spans shown in AE follow it
      if (umChanged && S.overlay && S.store.comps[c.id]) { scheduleOverlay(c.id); }
      // First visit of a comp with the AE overlay on: make sure AE shows what we have.
      if (c && S.overlay && !ovSeeded[c.id]) {
        ovSeeded[c.id] = 1;
        if (S.store.comps[c.id]) { ovQueue[c.id] = 1; flushOverlay(); }
      }
    });
  }
  function poll() {
    if (polling || !cep || document.hidden) { return; }
    polling = true;
    hostCall('state', S.comp ? S.comp.id : 0).then(onState).catch(function () {}).then(function () { polling = false; });
  }

  // ---------------------------------------------------------------- init
  function init() {
    localizeDom();
    loadSettings();
    setTool(S.tool); setColor(S.color, false);
    el.size.value = S.size; updateSizeDot();
    Object.keys(OPT_BOXES).forEach(function (id) { $(id).checked = S[OPT_BOXES[id][0]]; });
    $('optGamma').value = S.gamma;
    updateMemo(); renderChips(); updateButtons(); updateExportDir();
    window.addEventListener('resize', layout);
    window.addEventListener('beforeunload', flushSave);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { layout(); poll(); } });
    layout();
    if (!cep) { $('empty').textContent = t('このパネルは After Effects の中で開いてください'); return; }
    if (fs) {
      try { fs.mkdirSync(tmpDir, { recursive: true }); } catch (e) {}
    } else {
      toast(t('Node.js が無効のため、保存とフレーム表示ができません'), 6000);
    }
    registerKeys();
    setInterval(updateHud, 15000); // keeps the clock of the date display current
    try {
      var mf = fs.readFileSync(np.join(decodeURI(location.pathname).replace(/^[/]([A-Za-z]:)/, '$1'), '..', 'CSXS', 'manifest.xml'), 'utf8');
      VERSION = (mf.match(/ExtensionBundleVersion="([^"]+)"/) || [])[1] || '';
    } catch (e0) {}
    // (Re)load the host script so reloading the panel also picks up host changes.
    var dir = decodeURI(location.pathname).replace(/\/[^\/]*$/, '').replace(/^\/([A-Za-z]:)/, '$1');
    evalHost('$.evalFile(' + lit(dir + '/host/host.jsx') + ')').then(function () {
      poll();
      setInterval(poll, 300);
    });
  }
  init();
}());
