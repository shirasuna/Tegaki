/*
 * Runs inside the panel page (loaded with a mocked After Effects) and replays
 * DEMO_STEPS[0 .. N], where N comes from the URL hash. The page is then
 * photographed; one photo per step that has a `shot`.
 */
(function () {
  var upto = parseInt(location.hash.slice(1), 10) || 0;
  var steps = window.DEMO_STEPS;
  var cv = document.getElementById('cv'), tl = document.getElementById('tl');
  var cursor = document.getElementById('demoCursor');

  // a stand-in picture that changes with the frame, so moving in time is visible
  function picture(frame) {
    var arm = -28 + frame * 0.22, sun = 1500 - frame * 1.6;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">' +
      '<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#27456e"/><stop offset="1" stop-color="#e59a6a"/></linearGradient></defs>' +
      '<rect width="1920" height="1080" fill="url(#s)"/>' +
      '<circle cx="' + sun + '" cy="' + (300 + frame * 0.5) + '" r="110" fill="#ffe2a8"/>' +
      '<path d="M0 820 Q480 700 960 800 T1920 760 V1080 H0Z" fill="#2c3b33"/>' +
      '<path d="M0 900 Q600 820 1200 900 T1920 880 V1080 H0Z" fill="#1d2a24"/>' +
      '<g fill="#161c22"><circle cx="760" cy="470" r="70"/><path d="M700 560 h120 l40 300 h-200z"/>' +
      '<rect x="800" y="582" width="215" height="34" transform="rotate(' + arm + ' 815 600)"/>' +
      '<path d="M705 600 l-120 110 l22 22 l120 -100z"/></g></svg>';
  }
  var shown = -1;
  function syncPicture() {
    if (window.__frame === shown) { return; }
    shown = window.__frame;
    var im = document.getElementById('frameImg');
    im.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(picture(shown));
    im.className = 'has';
  }
  setInterval(syncPicture, 60);

  // Where the pointer is, kept as "what it points at" rather than as pixels:
  // the page is laid out again when it is photographed, and the pointer (and a
  // timeline tooltip) must follow.
  var anchor = null, hoverFrame = null;
  function place() {
    if (!anchor) { return null; }
    var p = anchor();
    cursor.style.left = p.x + 'px'; cursor.style.top = p.y + 'px'; cursor.style.display = 'block';
    return p;
  }
  function pointAt(fn) { anchor = fn; return place(); }
  function onStage(s) {
    return function () {
      var r = document.getElementById('stage').getBoundingClientRect();
      return { x: r.left + s.x * r.width, y: r.top + s.y * r.height };
    };
  }
  function onElement(sel, dx) {
    return function () {
      var r = document.querySelector(sel).getBoundingClientRect();
      return { x: r.left + r.width / 2 + (dx || 0), y: r.top + r.height / 2 };
    };
  }
  function onTimeline(f) {
    return function () {
      var r = tl.getBoundingClientRect();
      return { x: r.left + 8 + (r.width - 16) * f / 239, y: r.top + r.height / 2 };
    };
  }
  function pointer(target, type, p, pr) {
    target.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, button: 0, clientX: p.x, clientY: p.y, bubbles: true,
      pressure: pr || 0.5, pointerType: pr ? 'pen' : 'mouse'
    }));
  }
  window.addEventListener('resize', function () {
    setTimeout(function () {
      var p = place();
      if (p && hoverFrame !== null) { pointer(tl, 'pointermove', p); }
    }, 0);
  });

  // each returns how long to wait before the next action (ms)
  var run = {
    caption: function (s) { document.getElementById('demoCaption').textContent = s.text; return 0; },
    card: function (s) {
      var c = document.getElementById('demoCard');
      c.innerHTML = s.html; c.style.display = s.html ? 'flex' : 'none';
      return 0;
    },
    cursor: function (s) { pointAt(s.sel ? onElement(s.sel) : onStage(s)); return 0; },
    click: function (s) { pointAt(onElement(s.sel)); document.querySelector(s.sel).click(); return 60; },
    down: function (s) { pointer(cv, 'pointerdown', pointAt(onStage(s)), s.pr); return 0; },
    move: function (s) { pointer(cv, 'pointermove', pointAt(onStage(s)), s.pr); return 0; },
    up: function (s) { pointer(cv, 'pointerup', pointAt(onStage(s)), s.pr); return 80; },
    editor: function (s) {
      var ta = document.querySelector('.textEdit');
      ta.value = s.text; ta.dispatchEvent(new Event('input'));
      return 0;
    },
    editorCommit: function () {
      document.querySelector('.textEdit').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return 60;
    },
    type: function (s) {
      var m = document.querySelector(s.sel);
      pointAt(onElement(s.sel, -300));
      if (document.activeElement !== m) { m.focus(); m.dispatchEvent(new Event('focus')); }
      m.value = s.text; m.dispatchEvent(new Event('input'));
      return 0;
    },
    wheel: function (s) {
      var p = pointAt(onStage(s));
      cv.dispatchEvent(new WheelEvent('wheel', { deltaY: s.dy, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true }));
      return 60;
    },
    tlmove: function (s) {
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      hoverFrame = s.f; pointer(tl, 'pointermove', pointAt(onTimeline(s.f))); return 60; },
    tldown: function (s) {
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      pointer(tl, 'pointerdown', pointAt(onTimeline(s.f)));
      return 900; // the panel polls the (mocked) AE for the new frame
    },
    tlup: function (s) {
      pointer(tl, 'pointerup', pointAt(onTimeline(s.f)));
      hoverFrame = null;
      tl.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1 })); // no tooltip left behind
      return 60;
    },
    wait: function (s) { return s.ms; }
  };

  var i = 0;
  function next() {
    if (i > upto || i >= steps.length) { syncPicture(); document.title = 'DEMO-DONE ' + upto; return; }
    var s = steps[i++], wait = 0;
    if (s.a !== 'tlmove' && hoverFrame !== null) { // leaving the timeline
      hoverFrame = null;
      tl.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1 }));
    }
    try { wait = run[s.a](s) || 0; } catch (e) { document.title = 'DEMO-ERROR step ' + (i - 1) + ' ' + s.a + ': ' + e.message; return; }
    if (s.a === 'click' && (s.sel === '#prev' || s.sel === '#next')) { wait = 900; }
    setTimeout(next, wait + 30);
  }
  setTimeout(next, 1100); // panel start-up and its first look at AE
}());
