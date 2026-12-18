/* ==========================================================================
   tracking.js  -  shared tracking layer (loaded by every page)

   Roles
   - PARENT  (index.html, success.html): primary GTM location. Owns window.dataLayer,
             receives postMessage events from the iframe, validates them and pushes
             them to the dataLayer. Also hosts the developer debug panel.
   - CHILD   (application.html inside the iframe): never pushes to a dataLayer.
             Sends validated, PII-free events to the parent via postMessage.
             (If application.html is opened on its own it falls back to its own dataLayer.)

   Safety rules enforced here
   - Only the 13 allow-listed event names can be pushed.
   - Only allow-listed parameters with validated values are kept (no names, phones,
     OTPs, dates of birth ... can pass: free text is rejected by design).
   - postMessage uses an explicit origin (never "*") in both directions and the
     receiver checks event.origin AND event.source.
   - Duplicate events are suppressed on the sender and again on the receiver.
   - Debug panel logs live only in memory and are never pushed to the dataLayer.
   ========================================================================== */
(function (w, d) {
  'use strict';
  if (w.PLTracker) { return; }

  /* ---------- configuration ------------------------------------------------ */
  // The iframe and the parent page are same-origin. Leave empty to use this
  // page's own origin (an explicit value, never "*"). If you ever host the
  // iframe on another origin, set it to the PARENT site origin, e.g.
  // 'https://my-site.netlify.app', and update the parent accordingly.
  var PARENT_ORIGIN_OVERRIDE = '';

  var CFG = {
    FORM_TYPE: 'personal_loan',
    PARENT_ORIGIN: PARENT_ORIGIN_OVERRIDE || w.location.origin,
    MSG_SOURCE: 'pl-demo',
    DEDUPE_WINDOW_MS: 1500,
    MAX_LOG: 200,
    STORAGE_APP: 'pl_demo_application',
    STORAGE_CAMPAIGN: 'pl_demo_campaign'
  };
  var ORIGIN_OK = !!CFG.PARENT_ORIGIN && CFG.PARENT_ORIGIN !== 'null' && CFG.PARENT_ORIGIN !== '*';

  var ALLOWED_EVENTS = [
    'iframe_view', 'application_start', 'otp_requested', 'otp_verified', 'sign_up',
    'personal_details_completed', 'employment_details_completed', 'loan_details_completed',
    'generate_lead', 'loan_approved', 'loan_disbursed', 'form_error', 'application_exit'
  ];
  // Milestones that must fire only once per application attempt (per key suffix).
  var ONCE = {
    iframe_view: 1, application_start: 1, otp_requested: 1, otp_verified: 1, sign_up: 1,
    personal_details_completed: 1, employment_details_completed: 1, loan_details_completed: 1,
    generate_lead: 1, loan_approved: 1, loan_disbursed: 1, application_exit: 1
  };
  var STEP_NAMES = ['landing', 'mobile_number', 'otp_verification', 'personal_details',
    'employment_details', 'loan_details', 'review_submit', 'application_status'];
  var SCENARIOS = ['register', 'invalid_otp', 'validation', 'abandon', 'submit', 'approve', 'reject', 'disburse'];
  var CAMPAIGN_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
    'gclid', 'gbraid', 'wbraid'];

  /* ---------- parameter allow-list ---------------------------------------- */
  function oneOf(list) { return function (v) { return typeof v === 'string' && list.indexOf(v) !== -1; }; }
  var RULES = {
    form_type: function (v) { return v === CFG.FORM_TYPE; },
    step_name: oneOf(STEP_NAMES),
    loan_amount_range: oneOf(['10k-25k', '25k-50k', '50k-1L', '1L-2L', '2L-5L']),
    employment_type: oneOf(['salaried', 'self_employed', 'professional', 'business_owner']),
    loan_tenure: function (v) { return typeof v === 'number' && v % 1 === 0 && v >= 3 && v <= 36; },
    application_status: oneOf(['submitted', 'under_review', 'approved', 'rejected', 'disbursed']),
    method: oneOf(['mobile_otp']),
    error_field: function (v) { return typeof v === 'string' && /^[a-z_]{1,30}$/.test(v); },
    error_type: oneOf(['required', 'invalid_format', 'invalid_otp', 'out_of_range', 'not_eligible'])
  };
  var PII_LIKE = /\d{6,}|@/; // belt and braces: no long digit runs / emails in any string

  function sanitize(params) {
    var clean = {}, dropped = [];
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      var ok = Object.prototype.hasOwnProperty.call(RULES, k) && RULES[k](v) &&
        !(typeof v === 'string' && PII_LIKE.test(v));
      if (ok) { clean[k] = v; } else { dropped.push(k); }
    });
    return { clean: clean, dropped: dropped };
  }

  function amountRange(a) {
    a = Number(a);
    if (a < 25000) { return '10k-25k'; }
    if (a < 50000) { return '25k-50k'; }
    if (a < 100000) { return '50k-1L'; }
    if (a < 200000) { return '1L-2L'; }
    return '2L-5L';
  }

  /* ---------- helpers ------------------------------------------------------ */
  function uid() {
    return (Math.random().toString(36).slice(2, 10) + Date.now().toString(36)).replace(/[^a-z0-9]/g, '').slice(0, 16);
  }
  function assign(t) {
    for (var i = 1; i < arguments.length; i++) {
      var s = arguments[i] || {};
      Object.keys(s).forEach(function (k) { t[k] = s[k]; });
    }
    return t;
  }
  function el(tag, cls, text) {
    var n = d.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }
  var PAGE_ID = 'p' + uid();
  var IS_CHILD = w.parent !== w;
  var ROLE_APP = d.documentElement.getAttribute('data-role') === 'app';

  w.dataLayer = w.dataLayer || [];

  /* ---------- state + log (debug only, in memory) -------------------------- */
  var state = { step: 'landing', index: 0, iframeReady: false };
  var logs = [];
  var listeners = [];
  function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }
  function addLog(entry) {
    entry.ts = new Date();
    logs.unshift(entry);
    if (logs.length > CFG.MAX_LOG) { logs.pop(); }
    notify();
  }

  /* ---------- duplicate prevention ---------------------------------------- */
  var fired = {};
  var seenIds = {};
  function buildKey(name, clean, meta) {
    var base = name + '|' + (meta.appId || PAGE_ID);
    if (ONCE[name]) { return base + '|' + (meta.keySuffix || ''); }
    return base + '|' + (clean.step_name || '') + '|' + (clean.error_field || '') + '|' + (clean.error_type || '');
  }
  function isDuplicate(key, once) {
    var now = Date.now();
    if (fired[key] !== undefined && (once || now - fired[key] < CFG.DEDUPE_WINDOW_MS)) { return true; }
    fired[key] = now;
    return false;
  }

  /* ---------- PARENT: validate, dedupe, push to dataLayer, log ------------- */
  function commit(name, params, meta, source) {
    var s = sanitize(assign({ form_type: CFG.FORM_TYPE }, params));
    var entry = { name: String(name).slice(0, 60), params: s.clean, dropped: s.dropped,
      step: meta.step || state.step, source: source, pushed: false, note: '' };
    if (ALLOWED_EVENTS.indexOf(name) === -1) {
      entry.note = 'BLOCKED: event name not in allow-list';
      addLog(entry); return entry;
    }
    if (isDuplicate(buildKey(name, s.clean, meta), !!ONCE[name])) {
      entry.note = 'BLOCKED: duplicate';
      addLog(entry); return entry;
    }
    try {
      w.dataLayer.push(assign({ event: name }, s.clean));
      entry.pushed = true;
      entry.note = 'pushed to dataLayer' + (s.dropped.length ? ' (dropped params: ' + s.dropped.join(', ') + ')' : '');
    } catch (err) {
      entry.note = 'ERROR: ' + err.message;
    }
    addLog(entry);
    return entry;
  }

  /* Public track(): parent pushes directly, child posts to parent. */
  function track(name, params, meta) {
    meta = meta || {};
    params = assign({ form_type: CFG.FORM_TYPE }, params);
    if (!IS_CHILD) { return commit(name, params, meta, ROLE_APP ? 'standalone' : 'parent'); }

    // CHILD side
    if (ALLOWED_EVENTS.indexOf(name) === -1) { console.warn('[tracking] blocked event', name); return false; }
    var s = sanitize(params);
    if (isDuplicate(buildKey(name, s.clean, meta), !!ONCE[name])) { return false; }
    if (!ORIGIN_OK) {
      console.warn('[tracking] origin is "' + CFG.PARENT_ORIGIN + '" - serve the site over http(s), not file://');
      return false;
    }
    w.parent.postMessage({
      source: CFG.MSG_SOURCE, type: 'track', id: uid(), name: name, params: s.clean,
      appId: meta.appId || PAGE_ID, keySuffix: meta.keySuffix || '', step: meta.step || 'landing'
    }, CFG.PARENT_ORIGIN);
    return true;
  }

  /* CHILD -> PARENT non-analytics messages (state / resize / ready) */
  function sendToParent(type, payload) {
    if (!IS_CHILD || !ORIGIN_OK) { return; }
    w.parent.postMessage(assign({ source: CFG.MSG_SOURCE, type: type }, payload), CFG.PARENT_ORIGIN);
  }
  /* CHILD: listen to commands from parent (scenarios, exit request) */
  function listenParent(handler) {
    w.addEventListener('message', function (e) {
      if (!IS_CHILD || e.origin !== CFG.PARENT_ORIGIN || e.source !== w.parent) { return; }
      var m = e.data;
      if (!m || typeof m !== 'object' || m.source !== CFG.MSG_SOURCE) { return; }
      if (m.type === 'scenario' && SCENARIOS.indexOf(m.name) !== -1) { handler(m); }
      else if (m.type === 'request_exit') { handler(m); }
    });
  }

  /* ---------- PARENT: iframe bridge --------------------------------------- */
  function iframeEl() { return d.getElementById('loan-application-iframe'); }
  function postToIframe(msg) {
    var f = iframeEl();
    if (f && f.contentWindow && ORIGIN_OK) {
      f.contentWindow.postMessage(assign({ source: CFG.MSG_SOURCE }, msg), CFG.PARENT_ORIGIN);
    }
  }

  function onMessage(e) {
    var m = e.data;
    if (!m || typeof m !== 'object' || m.source !== CFG.MSG_SOURCE) { return; }
    var f = iframeEl();
    if (e.origin !== CFG.PARENT_ORIGIN) {
      addLog({ name: 'message', params: {}, dropped: [], step: state.step, source: 'unknown',
        pushed: false, note: 'BLOCKED: untrusted origin ' + String(e.origin).slice(0, 80) });
      return;
    }
    if (!f || e.source !== f.contentWindow) { return; }

    switch (m.type) {
      case 'track': {
        var okShape = typeof m.name === 'string' && m.params && typeof m.params === 'object' &&
          /^[a-z0-9]{6,20}$/.test(m.appId || '') && /^[a-z0-9_]{0,20}$/.test(m.keySuffix || '') &&
          /^[a-z0-9]{6,20}$/.test(m.id || '');
        if (!okShape) {
          addLog({ name: 'message', params: {}, dropped: [], step: state.step, source: 'iframe',
            pushed: false, note: 'BLOCKED: malformed message' });
          return;
        }
        if (seenIds[m.id]) { return; }
        seenIds[m.id] = true;
        commit(m.name, m.params, {
          appId: m.appId, keySuffix: m.keySuffix,
          step: STEP_NAMES.indexOf(m.step) !== -1 ? m.step : state.step
        }, 'iframe');
        break;
      }
      case 'state':
        if (STEP_NAMES.indexOf(m.step) !== -1) { state.step = m.step; state.index = Number(m.index) || 0; notify(); }
        break;
      case 'resize':
        if (typeof m.height === 'number' && m.height >= 200 && m.height <= 6000) {
          f.style.height = Math.ceil(m.height) + 'px';
        }
        break;
      case 'ready':
        state.iframeReady = true; notify();
        d.dispatchEvent(new CustomEvent('pl:iframe-ready'));
        break;
    }
  }

  function runScenario(name) {
    if (SCENARIOS.indexOf(name) === -1) { return; }
    var f = iframeEl();
    if (!f) { // pages without the iframe: go to the landing page and run it there
      var base = Campaign.withParams('index.html');
      w.location.href = base + (base.indexOf('?') === -1 ? '?' : '&') + 'scenario=' + name;
      return;
    }
    d.dispatchEvent(new CustomEvent('pl:open-application'));
    var send = function () { postToIframe({ type: 'scenario', name: name }); };
    if (state.iframeReady) { send(); }
    else {
      var once = function () { d.removeEventListener('pl:iframe-ready', once); setTimeout(send, 150); };
      d.addEventListener('pl:iframe-ready', once);
    }
  }

  function resetSession() {
    fired = {}; seenIds = {};
    try { sessionStorage.removeItem(CFG.STORAGE_APP); } catch (e) { /* ignore */ }
    var f = iframeEl();
    if (f && f.getAttribute('src')) {
      state.iframeReady = false; state.step = 'landing'; notify();
      try { f.contentWindow.location.reload(); } catch (e) { f.src = f.src; }
    }
  }

  /* ---------- campaign parameters ----------------------------------------- */
  var Campaign = {
    get: function () {
      var out = {}, any = false, q;
      try { q = new URLSearchParams(w.location.search); } catch (e) { q = null; }
      if (q) {
        CAMPAIGN_KEYS.forEach(function (k) {
          var v = q.get(k);
          if (v && /^[\w.\-~ +]{1,100}$/.test(v)) { out[k] = v; any = true; }
        });
      }
      if (any) {
        try { sessionStorage.setItem(CFG.STORAGE_CAMPAIGN, JSON.stringify(out)); } catch (e) { /* ignore */ }
        return out;
      }
      try { return JSON.parse(sessionStorage.getItem(CFG.STORAGE_CAMPAIGN) || '{}') || {}; } catch (e) { return {}; }
    },
    withParams: function (href) {
      try {
        var u = new URL(href, w.location.href);
        if (u.origin !== w.location.origin) { return href; }
        var c = Campaign.get();
        Object.keys(c).forEach(function (k) { if (!u.searchParams.has(k)) { u.searchParams.set(k, c[k]); } });
        return u.pathname + u.search + u.hash;
      } catch (e) { return href; }
    },
    decorate: function (root) {
      (root || d).querySelectorAll('a[href]').forEach(function (a) {
        var h = a.getAttribute('href');
        if (!h || h.charAt(0) === '#' || /^(mailto:|tel:|javascript:)/i.test(h)) { return; }
        a.setAttribute('href', Campaign.withParams(h));
      });
    }
  };

  /* ---------- PARENT: developer debug panel -------------------------------- */
  function pad(n, l) { n = String(n); while (n.length < (l || 2)) { n = '0' + n; } return n; }
  function fmtTime(t) {
    return pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds()) + '.' + pad(t.getMilliseconds(), 3);
  }

  function buildPanel() {
    var q = new URLSearchParams(w.location.search);
    if (q.get('debug') === '0') { return; }

    var root = el('aside', 'dbg');
    root.id = 'dbg-panel';
    root.setAttribute('aria-label', 'Developer event debugger (testing only)');

    var toggle = el('button', 'dbg-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', 'dbg-body');
    var toggleText = el('span', '', 'Event Debugger');
    var count = el('span', 'dbg-count', '0');
    toggle.appendChild(toggleText); toggle.appendChild(count);

    var body = el('div', 'dbg-body');
    body.id = 'dbg-body';
    body.hidden = true;

    body.appendChild(el('p', 'dbg-note', 'Dev/testing only. Logs stay in memory and are never sent to the dataLayer.'));
    var stepLine = el('div', 'dbg-meta');
    var campLine = el('div', 'dbg-meta');
    body.appendChild(stepLine); body.appendChild(campLine);

    var scTitle = el('div', 'dbg-title', 'Test scenarios');
    var scGrid = el('div', 'dbg-grid');
    [['register', 'Successful registration'], ['invalid_otp', 'Invalid OTP'],
      ['validation', 'Form validation errors'], ['abandon', 'Application abandonment'],
      ['submit', 'Successful submission'], ['approve', 'Application approval'],
      ['reject', 'Application rejection'], ['disburse', 'Loan disbursement']
    ].forEach(function (s) {
      var b = el('button', 'dbg-btn', s[1]);
      b.type = 'button';
      b.addEventListener('click', function () { runScenario(s[0]); });
      scGrid.appendChild(b);
    });
    body.appendChild(scTitle); body.appendChild(scGrid);

    var tools = el('div', 'dbg-tools');
    var bUtm = el('button', 'dbg-btn', 'Apply test UTMs'); bUtm.type = 'button';
    bUtm.addEventListener('click', function () {
      var u = new URL(w.location.href);
      u.searchParams.set('utm_source', 'google'); u.searchParams.set('utm_medium', 'cpc');
      u.searchParams.set('utm_campaign', 'personal_loan_demo'); u.searchParams.set('utm_content', 'hero_cta');
      u.searchParams.set('gclid', 'TEST_gclid_dev_only');
      w.location.href = u.toString();
    });
    var bReset = el('button', 'dbg-btn', 'Reset session'); bReset.type = 'button';
    bReset.title = 'Clears duplicate-protection memory and reloads the application iframe';
    bReset.addEventListener('click', resetSession);
    var bClear = el('button', 'dbg-btn dbg-btn-danger', 'Clear Events'); bClear.type = 'button';
    bClear.addEventListener('click', function () { logs = []; notify(); });
    tools.appendChild(bUtm); tools.appendChild(bReset); tools.appendChild(bClear);
    body.appendChild(tools);

    body.appendChild(el('div', 'dbg-title', 'Events (newest first)'));
    var list = el('ol', 'dbg-list');
    body.appendChild(list);

    root.appendChild(toggle); root.appendChild(body);
    d.body.appendChild(root);

    toggle.addEventListener('click', function () {
      var open = body.hidden;
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    });

    function render() {
      count.textContent = String(logs.length);
      var idx = state.index ? ' (' + state.index + '/7)' : '';
      stepLine.textContent = 'Current application step: ' + state.step + idx;
      var c = Campaign.get(), keys = Object.keys(c);
      campLine.textContent = 'Campaign: ' + (keys.length ?
        keys.map(function (k) { return k + '=' + c[k]; }).join(' · ') : 'none (add ?utm_source=... to the URL)');
      list.textContent = '';
      if (!logs.length) { list.appendChild(el('li', 'dbg-empty', 'No events yet.')); return; }
      logs.forEach(function (e) {
        var li = el('li', 'dbg-item' + (e.pushed ? ' ok' : ' bad'));
        var head = el('div', 'dbg-item-head');
        head.appendChild(el('strong', '', e.name));
        head.appendChild(el('span', 'dbg-badge ' + (e.pushed ? 'ok' : 'bad'), e.pushed ? 'pushed ✓' : 'not pushed ✗'));
        li.appendChild(head);
        li.appendChild(el('div', 'dbg-sub', fmtTime(e.ts) + ' · step: ' + e.step + ' · via ' + e.source));
        li.appendChild(el('div', 'dbg-sub', e.note));
        li.appendChild(el('pre', 'dbg-pre', JSON.stringify(e.params, null, 1)));
        list.appendChild(li);
      });
    }
    listeners.push(render);
    render();
  }

  /* ---------- init --------------------------------------------------------- */
  function init() {
    Campaign.get(); // persists campaign params from the URL
    Campaign.decorate(d);
    if (!IS_CHILD && !ROLE_APP) {
      w.addEventListener('message', onMessage);
      buildPanel();
    }
    if (!ORIGIN_OK && !ROLE_APP) {
      var bar = el('div', 'file-warning', 'This demo must be served over http(s) (e.g. "python -m http.server") – iframe tracking cannot work from file://.');
      bar.setAttribute('role', 'alert');
      d.body.insertBefore(bar, d.body.firstChild);
    }
  }
  if (d.readyState === 'loading') { d.addEventListener('DOMContentLoaded', init); } else { init(); }

  w.PLTracker = {
    config: CFG, track: track, amountRange: amountRange, uid: uid, campaign: Campaign,
    state: state, isChild: IS_CHILD, sendToParent: sendToParent, listenParent: listenParent,
    runScenario: runScenario, resetSession: resetSession, onLog: function (fn) { listeners.push(fn); },
    helpers: { el: el }
  };
})(window, document);
