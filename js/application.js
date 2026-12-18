/* application.js - 7-step demo loan application (runs inside the iframe).
   All data is fictional and kept in memory only. Only non-identifying values
   (ranges, enums, step names) are ever handed to PLTracker. */
(function (w, d) {
  'use strict';
  var T = w.PLTracker;
  if (!T) { console.error('tracking.js failed to load'); return; }

  var $ = function (id) { return d.getElementById(id); };
  var DEMO_OTP = '123456';
  var RATE = 14;
  var STORAGE_KEY = T.config.STORAGE_APP;
  var STEPS = [
    { name: 'mobile_number', label: 'Mobile' },
    { name: 'otp_verification', label: 'OTP' },
    { name: 'personal_details', label: 'Personal' },
    { name: 'employment_details', label: 'Employment' },
    { name: 'loan_details', label: 'Loan' },
    { name: 'review_submit', label: 'Submit' },
    { name: 'application_status', label: 'Status' }
  ];
  var STATUS_LABEL = { submitted: 'Submitted', under_review: 'Under Review', approved: 'Approved', rejected: 'Rejected', disbursed: 'Disbursed' };
  var NEXT = { submitted: ['under_review'], under_review: ['approved', 'rejected'], approved: ['disbursed'], rejected: [], disbursed: [] };
  var LABELS = {
    employment_type: { salaried: 'Salaried', self_employed: 'Self-employed', professional: 'Professional', business_owner: 'Business owner' },
    purpose: { home_renovation: 'Home renovation', medical: 'Medical expenses', education: 'Education', travel: 'Travel', debt_consolidation: 'Debt consolidation', other: 'Other' },
    experience: { '0-1': 'Less than 1 year', '1-3': '1 – 3 years', '3-5': '3 – 5 years', '5+': 'More than 5 years' }
  };
  var TEST = { mobile: '9000000001', name: 'Test Applicant', dob: '1992-04-15', emp: 'salaried', income: '55000',
    city: 'Bengaluru', employer: 'Demo Industries Pvt Ltd', exp: '3-5', amount: '100000', purpose: 'home_renovation', tenure: '12' };

  var inr = function (n) { return '₹' + Math.round(n).toLocaleString('en-IN'); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  var state, resendTimer = null, started = false, runId = 0, initialized = false;
  function newState() {
    return { appId: T.uid(), step: 1, started: false, submitted: false, exited: false, exitSeq: 0,
      otpSeq: 0, status: null, ref: null, data: {} };
  }
  state = newState();

  /* ---------- tracking wrappers ---------- */
  function stepName() { return STEPS[state.step - 1].name; }
  function ctx() { // non-identifying context only
    var o = {}, x = state.data;
    if (x.employment_type) { o.employment_type = x.employment_type; }
    if (x.loan_amount) { o.loan_amount_range = T.amountRange(x.loan_amount); }
    if (x.loan_tenure) { o.loan_tenure = x.loan_tenure; }
    if (state.status) { o.application_status = state.status; }
    return o;
  }
  function track(name, extra, suffix) {
    var p = Object.assign({ step_name: stepName() }, ctx(), extra || {});
    return T.track(name, p, { appId: state.appId, keySuffix: suffix || '', step: p.step_name });
  }

  /* ---------- UI helpers ---------- */
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 3500);
  }
  function setError(id, msg) {
    var e = $('err-' + id), i = $(id);
    if (e) { e.textContent = msg; }
    if (i) { i.classList.add('invalid'); i.setAttribute('aria-invalid', 'true'); }
  }
  function clearErrors(scope) {
    scope.querySelectorAll('.field-error').forEach(function (e) { e.textContent = ''; });
    scope.querySelectorAll('.invalid').forEach(function (i) { i.classList.remove('invalid'); i.removeAttribute('aria-invalid'); });
  }
  /* errs: [{field (tracking name), el (element id), type, msg}] -> shows messages, tracks form_error */
  function reportErrors(errs) {
    errs.forEach(function (e) {
      setError(e.el || e.field, e.msg);
      track('form_error', { error_field: e.field, error_type: e.type });
    });
    var first = $(errs[0].el || errs[0].field);
    if (first && first.focus) { first.focus({ preventScroll: true }); }
    return false;
  }
  function busy(btn, label, ms) {
    var old = btn.textContent; btn.disabled = true; btn.textContent = label;
    return wait(ms).then(function () { btn.disabled = false; btn.textContent = old; });
  }
  function setVal(id, v) {
    var e = $(id); if (!e) { return; }
    e.value = v;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function emi(p, n) { var r = RATE / 1200, f = Math.pow(1 + r, n); return p * r * f / (f - 1); }

  /* ---------- navigation ---------- */
  function renderProgress() {
    var ol = $('progress');
    ol.textContent = '';
    STEPS.forEach(function (s, i) {
      var li = d.createElement('li');
      li.className = i + 1 < state.step ? 'done' : (i + 1 === state.step ? 'current' : '');
      if (i + 1 === state.step) { li.setAttribute('aria-current', 'step'); }
      li.innerHTML = '<span class="p-dot"></span><span class="p-label"></span>';
      li.lastChild.textContent = s.label;
      ol.appendChild(li);
    });
  }
  function notifySize() {
    T.sendToParent('resize', { height: Math.ceil(d.documentElement.getBoundingClientRect().height) });
  }
  function goTo(n) {
    if (n > 6 && !state.submitted) { return; }
    state.step = n;
    d.querySelectorAll('.step').forEach(function (s) { s.hidden = Number(s.getAttribute('data-step')) !== n; });
    if (n === 4 && !$('emp_type_confirm').value && state.data.employment_type) { $('emp_type_confirm').value = state.data.employment_type; }
    if (n === 5) { updateLoanOutputs(); }
    if (n === 6) { renderSummary(); showSubmittedView(state.submitted); }
    if (n === 7) { renderStatus(); }
    renderProgress();
    if (initialized) {
      var h = d.querySelector('#step-' + n + ' h2:not([hidden])');
      var vis = Array.prototype.filter.call(d.querySelectorAll('#step-' + n + ' h2'), function (x) { return x.offsetParent !== null; })[0] || h;
      if (vis) { vis.focus({ preventScroll: true }); }
    }
    T.sendToParent('state', { step: stepName(), index: n });
    notifySize();
  }

  /* ---------- lifecycle events ---------- */
  function startApplication() {
    if (state.started) { return; }
    state.started = true;
    track('application_start', { step_name: 'mobile_number' });
  }
  function exitApp(showBanner) {
    if (!state.started || state.submitted || state.exited) { return false; }
    state.exited = true; state.exitSeq++;
    track('application_exit', {}, 'x' + state.exitSeq);
    if (showBanner) { $('abandoned-banner').hidden = false; notifySize(); }
    return true;
  }
  function resume() { // user came back after an exit
    if (state.exited) { state.exited = false; $('abandoned-banner').hidden = true; notifySize(); }
  }

  /* ---------- STEP 1: mobile ---------- */
  function handleMobile() {
    clearErrors($('form-mobile'));
    var v = $('mobile').value.trim(), errs = [];
    if (!v) { errs.push({ field: 'mobile', type: 'required', msg: 'Enter your mobile number' }); }
    else if (!/^[6-9]\d{9}$/.test(v)) { errs.push({ field: 'mobile', type: 'invalid_format', msg: 'Enter a valid 10-digit mobile number' }); }
    if (!$('consent').checked) { errs.push({ field: 'consent', type: 'required', msg: 'Please accept to continue' }); }
    if (errs.length) { return Promise.resolve(reportErrors(errs)); }
    var appId = state.appId;
    return busy($('btn-get-otp'), 'Sending OTP…', 800).then(function () {
      if (appId !== state.appId) { return false; }
      state.otpSeq++;
      state.data.mobile = v; // kept in memory only, never tracked
      track('otp_requested', { step_name: 'mobile_number' }, 'o' + state.otpSeq);
      toast('OTP sent (demo OTP is ' + DEMO_OTP + ')');
      $('otp').value = '';
      goTo(2); startResendTimer();
      return true;
    });
  }
  function startResendTimer() {
    var b = $('btn-resend'), left = 20;
    clearInterval(resendTimer);
    b.disabled = true; b.textContent = 'Resend OTP in ' + left + 's';
    resendTimer = setInterval(function () {
      left--;
      if (left <= 0) { clearInterval(resendTimer); b.disabled = false; b.textContent = 'Resend OTP'; }
      else { b.textContent = 'Resend OTP in ' + left + 's'; }
    }, 1000);
  }

  /* ---------- STEP 2: OTP ---------- */
  function handleOtp() {
    clearErrors($('form-otp'));
    var v = $('otp').value.trim(), errs = [];
    if (!v) { errs.push({ field: 'otp', type: 'required', msg: 'Enter the OTP' }); }
    else if (!/^\d{6}$/.test(v)) { errs.push({ field: 'otp', type: 'invalid_format', msg: 'OTP must be 6 digits' }); }
    else if (v !== DEMO_OTP) { errs.push({ field: 'otp', type: 'invalid_otp', msg: 'Invalid OTP. Please try again (demo OTP: 123456).' }); }
    if (errs.length) { return Promise.resolve(reportErrors(errs)); }
    var appId = state.appId;
    return busy($('btn-verify-otp'), 'Verifying…', 700).then(function () {
      if (appId !== state.appId) { return false; }
      clearInterval(resendTimer);
      track('otp_verified', { step_name: 'otp_verification' });
      track('sign_up', { step_name: 'otp_verification', method: 'mobile_otp' }); // registration complete
      goTo(3);
      return true;
    });
  }

  /* ---------- STEP 3: personal ---------- */
  function ageFrom(iso) {
    var b = new Date(iso + 'T00:00:00'), n = new Date();
    var a = n.getFullYear() - b.getFullYear();
    if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) { a--; }
    return a;
  }
  function handlePersonal() {
    clearErrors($('form-personal'));
    var name = $('full_name').value.trim(), dob = $('dob').value, emp = $('employment_type').value;
    var inc = $('monthly_income').value, city = $('city').value, errs = [];
    if (!name) { errs.push({ field: 'full_name', type: 'required', msg: 'Enter your name' }); }
    else if (!/^[A-Za-z][A-Za-z .'-]{1,49}$/.test(name)) { errs.push({ field: 'full_name', type: 'invalid_format', msg: 'Use letters only (2–50 characters)' }); }
    if (!dob) { errs.push({ field: 'dob', type: 'required', msg: 'Select your date of birth' }); }
    else { var age = ageFrom(dob); if (isNaN(age) || age < 21 || age > 60) { errs.push({ field: 'dob', type: 'not_eligible', msg: 'Age must be between 21 and 60 years' }); } }
    if (!emp) { errs.push({ field: 'employment_type', type: 'required', msg: 'Select employment type' }); }
    if (inc === '') { errs.push({ field: 'monthly_income', type: 'required', msg: 'Enter your monthly income' }); }
    else if (Number(inc) < 15000) { errs.push({ field: 'monthly_income', type: 'out_of_range', msg: 'Minimum monthly income is ₹15,000' }); }
    if (!city) { errs.push({ field: 'city', type: 'required', msg: 'Select your city' }); }
    if (errs.length) { return Promise.resolve(reportErrors(errs)); }
    Object.assign(state.data, { name: name, dob: dob, employment_type: emp, income: Number(inc), city: city });
    track('personal_details_completed', { step_name: 'personal_details' });
    goTo(4);
    return Promise.resolve(true);
  }

  /* ---------- STEP 4: employment ---------- */
  function handleEmployment() {
    clearErrors($('form-employment'));
    var emp = $('emp_type_confirm').value, org = $('employer_name').value.trim(), exp = $('work_experience').value, errs = [];
    if (!emp) { errs.push({ field: 'employment_type', el: 'emp_type_confirm', type: 'required', msg: 'Select employment type' }); }
    if (!org) { errs.push({ field: 'employer_name', type: 'required', msg: 'Enter employer / business name' }); }
    else if (org.length < 2) { errs.push({ field: 'employer_name', type: 'invalid_format', msg: 'Name is too short' }); }
    if (!exp) { errs.push({ field: 'work_experience', type: 'required', msg: 'Select work experience' }); }
    if (errs.length) { return Promise.resolve(reportErrors(errs)); }
    Object.assign(state.data, { employment_type: emp, employer: org, experience: exp });
    track('employment_details_completed', { step_name: 'employment_details' });
    goTo(5);
    return Promise.resolve(true);
  }

  /* ---------- STEP 5: loan ---------- */
  function updateLoanOutputs() {
    var a = Number($('loan_amount').value), n = Number($('loan_tenure').value);
    $('loan-amount-out').textContent = inr(a);
    $('loan-tenure-out').textContent = n + ' months';
    $('loan-emi-out').textContent = inr(emi(a, n));
  }
  function handleLoan() {
    clearErrors($('form-loan'));
    var a = Number($('loan_amount').value), n = Number($('loan_tenure').value), p = $('loan_purpose').value, errs = [];
    if (!(a >= 10000 && a <= 500000)) { errs.push({ field: 'loan_amount', type: 'out_of_range', msg: 'Amount must be ₹10,000 – ₹5,00,000' }); }
    if (!p) { errs.push({ field: 'loan_purpose', type: 'required', msg: 'Select a loan purpose' }); }
    if (!(n >= 3 && n <= 36)) { errs.push({ field: 'loan_tenure', type: 'out_of_range', msg: 'Tenure must be 3 – 36 months' }); }
    if (errs.length) { return Promise.resolve(reportErrors(errs)); }
    Object.assign(state.data, { loan_amount: a, loan_tenure: n, purpose: p });
    track('loan_details_completed', { step_name: 'loan_details' });
    goTo(6);
    return Promise.resolve(true);
  }

  /* ---------- STEP 6: review + submit ---------- */
  function renderSummary() {
    var x = state.data, dl = $('summary'); dl.textContent = '';
    var mobile = x.mobile ? 'XXXXXX' + x.mobile.slice(-4) : '–';
    [['Mobile', mobile], ['Name', x.name], ['Date of birth', x.dob], ['Employment type', LABELS.employment_type[x.employment_type]],
      ['Monthly income', x.income ? inr(x.income) : ''], ['City', x.city], ['Employer / business', x.employer],
      ['Work experience', LABELS.experience[x.experience]], ['Loan amount', x.loan_amount ? inr(x.loan_amount) : ''],
      ['Loan purpose', LABELS.purpose[x.purpose]], ['Tenure', x.loan_tenure ? x.loan_tenure + ' months' : ''],
      ['Indicative EMI', x.loan_amount ? inr(emi(x.loan_amount, x.loan_tenure)) : '']
    ].forEach(function (r) {
      var row = d.createElement('div'), dt = d.createElement('dt'), dd = d.createElement('dd');
      dt.textContent = r[0]; dd.textContent = r[1] || '–';
      row.appendChild(dt); row.appendChild(dd); dl.appendChild(row);
    });
  }
  function showSubmittedView(done) {
    $('review-view').hidden = done; $('submitted-view').hidden = !done;
    if (done) { $('ref-out').textContent = state.ref; }
  }
  function persist() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ref: state.ref, status: state.status,
        amountRange: T.amountRange(state.data.loan_amount), tenure: state.data.loan_tenure }));
    } catch (e) { /* ignore */ }
  }
  function handleSubmit() {
    clearErrors($('form-submit'));
    if (!$('declaration').checked) {
      return Promise.resolve(reportErrors([{ field: 'declaration', type: 'required', msg: 'Please confirm to submit' }]));
    }
    var appId = state.appId;
    return busy($('btn-submit'), 'Submitting…', 900).then(function () {
      if (appId !== state.appId) { return false; }
      state.submitted = true; state.status = 'submitted';
      state.ref = 'LN-' + T.uid().slice(0, 8).toUpperCase();
      persist();
      track('generate_lead', { step_name: 'review_submit' });
      showSubmittedView(true);
      $('link-success').setAttribute('href', T.campaign.withParams('success.html'));
      $('h-6b').focus({ preventScroll: true });
      notifySize();
      return true;
    });
  }

  /* ---------- STEP 7: status ---------- */
  function renderStatus() {
    var s = state.status;
    $('ref-status').textContent = state.ref || '–';
    $('status-pill').textContent = STATUS_LABEL[s] || '–';
    $('status-pill').className = 'status-pill st-' + s;
    var pos = { submitted: 0, under_review: 1, approved: 2, rejected: 2, disbursed: 3 };
    d.querySelectorAll('#timeline li').forEach(function (li) {
      var k = li.getAttribute('data-status'), cls = '';
      if (k === s) { cls = 'current'; }
      else if (s === 'rejected') { cls = pos[k] < 2 ? 'done' : 'dim'; }
      else if (k === 'rejected') { cls = 'dim'; }
      else if (pos[k] < pos[s]) { cls = 'done'; }
      li.className = cls;
    });
    d.querySelectorAll('[data-set-status]').forEach(function (b) {
      b.disabled = NEXT[s].indexOf(b.getAttribute('data-set-status')) === -1;
    });
  }
  function setStatus(next) {
    if (!state.submitted || NEXT[state.status].indexOf(next) === -1) { return false; }
    state.status = next;
    persist();
    if (next === 'approved') { track('loan_approved', { step_name: 'application_status', application_status: 'approved' }); }
    if (next === 'disbursed') { track('loan_disbursed', { step_name: 'application_status', application_status: 'disbursed' }); }
    if (state.step === 7) { renderStatus(); }
    return true;
  }

  /* ---------- reset ---------- */
  function resetApp() {
    clearInterval(resendTimer);
    state = newState();
    ['form-mobile', 'form-otp', 'form-personal', 'form-employment', 'form-loan', 'form-submit'].forEach(function (id) {
      $(id).reset(); clearErrors($(id));
    });
    $('loan_amount').value = 100000; $('loan_tenure').value = 12;
    $('abandoned-banner').hidden = true;
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    goTo(1);
  }

  /* ---------- test data fillers ---------- */
  function fillStep(n) {
    if (n === 1) { setVal('mobile', TEST.mobile); $('consent').checked = true; }
    if (n === 2) { setVal('otp', DEMO_OTP); }
    if (n === 3) { setVal('full_name', TEST.name); setVal('dob', TEST.dob); setVal('employment_type', TEST.emp); setVal('monthly_income', TEST.income); setVal('city', TEST.city); }
    if (n === 4) { setVal('emp_type_confirm', state.data.employment_type || TEST.emp); setVal('employer_name', TEST.employer); setVal('work_experience', TEST.exp); }
    if (n === 5) { setVal('loan_amount', TEST.amount); setVal('loan_purpose', TEST.purpose); setVal('loan_tenure', TEST.tenure); }
    if (n === 6) { $('declaration').checked = true; }
  }

  /* ---------- test scenarios (triggered from the parent's debug panel) ---------- */
  var CANCEL = {};
  function makePause(id) { return function (ms) { return wait(ms).then(function () { if (id !== runId) { throw CANCEL; } }); }; }

  function submitFlow(p) {
    startApplication();
    return (async function () {
      fillStep(1); await p(400); await handleMobile();
      await p(300); fillStep(2); await p(400); await handleOtp();
      await p(300); fillStep(3); await p(300); await handlePersonal();
      await p(300); fillStep(4); await p(300); await handleEmployment();
      await p(300); fillStep(5); await p(300); await handleLoan();
      await p(300); fillStep(6); await p(300); await handleSubmit();
    })();
  }
  async function statusScenario(p, target) {
    var s = state.status;
    var okFrom = target === 'disbursed' ? ['submitted', 'under_review', 'approved'] : ['submitted', 'under_review'];
    var usable = state.submitted && okFrom.indexOf(s) !== -1;
    if (!usable) { resetApp(); await p(200); await submitFlow(p); await p(400); }
    goTo(7);
    if (state.status === 'submitted') { await p(500); setStatus('under_review'); }
    if (target === 'rejected') { await p(500); setStatus('rejected'); return; }
    if (state.status === 'under_review') { await p(500); setStatus('approved'); }
    if (target === 'disbursed' && state.status === 'approved') { await p(500); setStatus('disbursed'); }
  }

  var SCENARIOS = {
    register: async function (p) {
      resetApp(); await p(200); startApplication();
      fillStep(1); await p(400); await handleMobile();
      await p(300); fillStep(2); await p(400); await handleOtp();
    },
    invalid_otp: async function (p) {
      resetApp(); await p(200); startApplication();
      fillStep(1); await p(400); await handleMobile();
      await p(300); setVal('otp', '000000'); await p(400); await handleOtp();
    },
    validation: async function (p) {
      resetApp(); await p(200); startApplication();
      await handleMobile();                        // empty mobile + consent not ticked
      await p(1700); setVal('mobile', '12345'); await handleMobile(); // bad format
    },
    abandon: async function (p) {
      resetApp(); await p(200); startApplication();
      fillStep(1); await p(700); exitApp(true);
    },
    submit: async function (p) { resetApp(); await p(200); await submitFlow(p); },
    approve: function (p) { return statusScenario(p, 'approved'); },
    reject: function (p) { return statusScenario(p, 'rejected'); },
    disburse: function (p) { return statusScenario(p, 'disbursed'); }
  };
  function runScenario(name) {
    if (!SCENARIOS[name]) { return; }
    runId++;
    var id = runId;
    Promise.resolve().then(function () { return SCENARIOS[name](makePause(id)); })
      .catch(function (e) { if (e !== CANCEL) { console.error(e); } });
  }

  /* ---------- wiring ---------- */
  function init() {
    $('form-mobile').addEventListener('submit', function (e) { e.preventDefault(); handleMobile(); });
    $('form-otp').addEventListener('submit', function (e) { e.preventDefault(); handleOtp(); });
    $('form-personal').addEventListener('submit', function (e) { e.preventDefault(); handlePersonal(); });
    $('form-employment').addEventListener('submit', function (e) { e.preventDefault(); handleEmployment(); });
    $('form-loan').addEventListener('submit', function (e) { e.preventDefault(); handleLoan(); });
    $('form-submit').addEventListener('submit', function (e) { e.preventDefault(); handleSubmit(); });

    $('mobile').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 10); });
    $('otp').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 6); });
    $('loan_amount').addEventListener('input', updateLoanOutputs);
    $('loan_tenure').addEventListener('input', updateLoanOutputs);

    $('btn-resend').addEventListener('click', function () {
      state.otpSeq++;
      track('otp_requested', { step_name: 'otp_verification' }, 'o' + state.otpSeq);
      toast('OTP re-sent (demo OTP is ' + DEMO_OTP + ')');
      startResendTimer();
    });
    $('btn-change-number').addEventListener('click', function () { clearInterval(resendTimer); goTo(1); });
    $('btn-track').addEventListener('click', function () { goTo(7); });
    $('btn-restart').addEventListener('click', function () { runId++; resetApp(); });
    $('btn-new-app').addEventListener('click', function () { runId++; resetApp(); });

    d.querySelectorAll('[data-fill]').forEach(function (b) {
      b.addEventListener('click', function () { fillStep(Number(b.getAttribute('data-fill'))); });
    });
    d.querySelectorAll('[data-back]').forEach(function (b) {
      b.addEventListener('click', function () { goTo(Number(b.getAttribute('data-back'))); });
    });
    d.querySelectorAll('[data-set-status]').forEach(function (b) {
      b.addEventListener('click', function () { setStatus(b.getAttribute('data-set-status')); });
    });

    // application_start: first real interaction with a form control; also resumes after an exit
    d.getElementById('app').addEventListener('focusin', function (e) {
      if (!e.target.matches('input, select, textarea')) { return; }
      resume();
      if (!state.started && state.step === 1) { startApplication(); }
    });

    // prefill loan details from the landing-page calculator (numbers only)
    var q = new URLSearchParams(w.location.search);
    var a = Number(q.get('amount')), n = Number(q.get('tenure'));
    if (a >= 10000 && a <= 500000) { $('loan_amount').value = Math.round(a / 1000) * 1000; }
    if (n >= 3 && n <= 36) { $('loan_tenure').value = Math.round(n); }
    updateLoanOutputs();

    // abandonment: leaving the page / parent asking us to report exit
    w.addEventListener('pagehide', function () { exitApp(false); });
    T.listenParent(function (m) {
      if (m.type === 'scenario') { runScenario(m.name); }
      else if (m.type === 'request_exit') { exitApp(false); }
    });

    if ('ResizeObserver' in w) { new ResizeObserver(notifySize).observe(d.body); }
    goTo(1);
    initialized = true;
    T.sendToParent('ready', {});
    notifySize();
  }
  init();
})(window, document);
