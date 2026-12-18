/* main.js - behaviour for index.html and success.html (landing site, parent page) */
(function (w, d) {
  'use strict';
  var T = w.PLTracker;
  var $ = function (id) { return d.getElementById(id); };
  var page = d.body.getAttribute('data-page');
  var inr = function (n) { return '₹' + Math.round(n).toLocaleString('en-IN'); };

  var yr = $('year'); if (yr) { yr.textContent = new Date().getFullYear(); }

  /* ---- mobile nav ---- */
  var navToggle = $('nav-toggle'), nav = $('main-nav');
  if (navToggle && nav) {
    navToggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      navToggle.setAttribute('aria-expanded', String(open));
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a, button')) { nav.classList.remove('open'); navToggle.setAttribute('aria-expanded', 'false'); }
    });
  }

  /* ---- FAQ accordion ---- */
  d.querySelectorAll('.faq-q').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var panel = $(btn.getAttribute('aria-controls'));
      var open = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!open));
      panel.hidden = open;
    });
  });

  /* ======================= HOME ======================= */
  function initHome() {
    var amount = $('amount-range'), tenure = $('tenure-range');
    var RATE = 14; // % p.a., demo value

    function emi(p, months) {
      var r = RATE / 12 / 100;
      var f = Math.pow(1 + r, months);
      return p * r * f / (f - 1);
    }
    function calc() {
      var p = Number(amount.value), n = Number(tenure.value);
      var e = emi(p, n);
      $('amount-out').textContent = inr(p);
      $('tenure-out').textContent = n + ' months';
      $('emi-out').textContent = inr(e);
      $('interest-out').textContent = inr(e * n - p);
      $('total-out').textContent = inr(e * n);
    }
    amount.addEventListener('input', calc);
    tenure.addEventListener('input', calc);
    calc();

    /* ---- reveal iframe ---- */
    var section = $('apply-section'), iframe = $('loan-application-iframe'), loading = $('iframe-loading');

    function openApplication() {
      section.hidden = false;
      if (!iframe.getAttribute('src')) {
        var url = 'application.html?amount=' + encodeURIComponent(amount.value) +
          '&tenure=' + encodeURIComponent(tenure.value);
        iframe.addEventListener('load', function () { loading.hidden = true; }, { once: true });
        iframe.src = T.campaign.withParams(url); // preserves utm_* parameters
      }
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    d.querySelectorAll('[data-apply]').forEach(function (b) { b.addEventListener('click', openApplication); });
    d.addEventListener('pl:open-application', openApplication);

    $('close-application').addEventListener('click', function () {
      // Ask the application to report abandonment (only fires if started and not submitted)
      if (iframe.contentWindow && T.state.iframeReady) {
        iframe.contentWindow.postMessage({ source: T.config.MSG_SOURCE, type: 'request_exit' }, T.config.PARENT_ORIGIN);
      }
      section.hidden = true;
      $('calculator').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    /* ---- iframe_view: fires when the iframe actually becomes visible ---- */
    if ('IntersectionObserver' in w) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting && !section.hidden) {
            var step = T.state.step === 'landing' ? 'mobile_number' : T.state.step;
            T.track('iframe_view', { step_name: step }, { step: step });
          }
        });
      }, { threshold: 0.3 }).observe(iframe);
    }

    /* ---- ?scenario=xxx (used by the debugger on other pages) ---- */
    var sc = new URLSearchParams(w.location.search).get('scenario');
    if (sc) {
      var u = new URL(w.location.href); u.searchParams.delete('scenario');
      w.history.replaceState(null, '', u.pathname + u.search + u.hash);
      openApplication();
      T.runScenario(sc);
    }
  }

  /* ======================= SUCCESS ======================= */
  function initSuccess() {
    var app = null;
    try { app = JSON.parse(sessionStorage.getItem(T.config.STORAGE_APP) || 'null'); } catch (e) { app = null; }
    if (!app || !app.ref) { $('empty-card').hidden = false; return; }
    var labels = { submitted: 'Submitted', under_review: 'Under Review', approved: 'Approved', rejected: 'Rejected', disbursed: 'Disbursed' };
    $('s-ref').textContent = app.ref;
    $('s-status').textContent = labels[app.status] || 'Submitted';
    $('s-range').textContent = '₹' + app.amountRange;
    $('s-tenure').textContent = app.tenure + ' months';
    $('success-card').hidden = false;
  }

  if (page === 'home') { initHome(); } else if (page === 'success') { initSuccess(); }
})(window, document);
