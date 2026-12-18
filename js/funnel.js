/* funnel.js - renders the dummy-data funnel dashboard (funnel.html). All numbers are fictional. */
(function (w, d) {
  'use strict';
  var $ = function (id) { return d.getElementById(id); };
  var fmt = function (n) { return Math.round(n).toLocaleString('en-IN'); };
  var pct = function (n, digits) { return (n * 100).toFixed(digits === undefined ? 1 : digits) + '%'; };

  /* Application stages. `keep` = share of the previous stage that continues (per source, below). */
  var STAGES = [
    { key: 'visit', label: 'Landing page visit', event: 'page_view', time: '–', reasons: [] },
    { key: 'view', label: 'Application iframe viewed', event: 'iframe_view', time: '38s',
      reasons: [['Did not click Apply Now (bounced / browsing)', 52], ['Used calculator only', 31], ['Left before iframe loaded', 17]] },
    { key: 'start', label: 'Application started', event: 'application_start', time: '14s',
      reasons: [['Closed before typing a number', 58], ['Hesitated at consent text', 24], ['Switched tab / left', 18]] },
    { key: 'otpreq', label: 'OTP requested', event: 'otp_requested', time: '22s',
      reasons: [['Invalid mobile format (invalid_format)', 44], ['Consent box not ticked (required)', 29], ['Abandoned after errors', 27]] },
    { key: 'otpver', label: 'OTP verified / signed up', event: 'otp_verified, sign_up', time: '41s',
      reasons: [['Wrong OTP entered (invalid_otp)', 48], ['OTP not received / expired', 31], ['Left while waiting', 21]] },
    { key: 'personal', label: 'Personal details completed', event: 'personal_details_completed', time: '1m 52s',
      reasons: [['Income below minimum (out_of_range)', 34], ['Age not eligible (not_eligible)', 19], ['Long form, abandoned', 47]] },
    { key: 'employment', label: 'Employment details completed', event: 'employment_details_completed', time: '1m 08s',
      reasons: [['Did not want to share employer', 46], ['Work experience unsure', 18], ['Abandoned', 36]] },
    { key: 'loan', label: 'Loan details completed', event: 'loan_details_completed', time: '1m 21s',
      reasons: [['EMI higher than expected', 49], ['Amount / tenure changed mind', 27], ['Abandoned', 24]] },
    { key: 'lead', label: 'Application submitted (lead)', event: 'generate_lead', time: '47s',
      reasons: [['Declaration not accepted (required)', 38], ['Doubts on summary', 33], ['Closed tab on review', 29]] }
  ];

  /* Fixed dummy conversion data per traffic source (30-day base). keep[i] = share of stage i-1 that reaches stage i. */
  var SOURCES = [
    { id: 'google_cpc', label: 'google / cpc', visitors: 14800,
      keep: [1, .27, .79, .73, .80, .87, .90, .86, .83], review: .97, approve: .56, disburse: .84 },
    { id: 'meta_paid', label: 'facebook / paid_social', visitors: 9600,
      keep: [1, .21, .71, .66, .74, .82, .86, .80, .76], review: .96, approve: .47, disburse: .79 },
    { id: 'organic', label: 'google / organic', visitors: 7200,
      keep: [1, .31, .84, .79, .86, .90, .92, .89, .87], review: .98, approve: .63, disburse: .88 },
    { id: 'email', label: 'newsletter / email', visitors: 3100,
      keep: [1, .38, .88, .83, .89, .92, .94, .91, .90], review: .99, approve: .68, disburse: .91 },
    { id: 'direct', label: '(direct) / (none)', visitors: 4300,
      keep: [1, .29, .82, .77, .84, .89, .91, .88, .85], review: .98, approve: .60, disburse: .86 }
  ];

  var REJECT = [['Low monthly income vs. loan amount', 31], ['Credit score below threshold', 27], ['Existing high EMI burden', 17],
    ['Unverifiable employment details', 14], ['Location / pin code not serviceable', 7], ['Incomplete or mismatched details', 4]];
  var NODISBURSE = [['Customer did not accept the offer', 38], ['Bank account verification failed', 24],
    ['KYC pending after approval', 22], ['Offer expired', 16]];

  /* ---- compute counts for a source (or all) and period multiplier ---- */
  function compute(src, mult) {
    var counts = [], v = src.visitors * mult;
    counts.push(Math.round(v));
    for (var i = 1; i < STAGES.length; i++) { counts.push(Math.round(counts[i - 1] * src.keep[i])); }
    var lead = counts[counts.length - 1];
    var review = Math.round(lead * src.review);
    var approved = Math.round(review * src.approve);
    var rejected = review - approved;
    var disbursed = Math.round(approved * src.disburse);
    return { counts: counts, lead: lead, review: review, approved: approved, rejected: rejected, disbursed: disbursed };
  }
  function selected() {
    var id = $('f-source').value, mult = Number($('f-period').value);
    var list = id === 'all' ? SOURCES : SOURCES.filter(function (s) { return s.id === id; });
    var t = { counts: STAGES.map(function () { return 0; }), lead: 0, review: 0, approved: 0, rejected: 0, disbursed: 0 };
    list.forEach(function (s) {
      var r = compute(s, mult);
      r.counts.forEach(function (c, i) { t.counts[i] += c; });
      ['lead', 'review', 'approved', 'rejected', 'disbursed'].forEach(function (k) { t[k] += r[k]; });
    });
    return t;
  }

  /* ---- DOM helpers ---- */
  function el(tag, cls, text) { var n = d.createElement(tag); if (cls) { n.className = cls; } if (text !== undefined) { n.textContent = text; } return n; }
  function bars(container, rows) { // rows: [{label, count, base, topBase, note, cls}]
    container.textContent = '';
    rows.forEach(function (r, i) {
      var row = el('div', 'fn-row');
      var head = el('div', 'fn-row-head');
      head.appendChild(el('span', 'fn-stage', (r.num ? r.num + '. ' : '') + r.label));
      head.appendChild(el('span', 'fn-count', fmt(r.count) + ' users'));
      var track = el('div', 'fn-track');
      var bar = el('div', 'fn-bar ' + (r.cls || ''));
      bar.style.width = Math.max(2, r.count / r.topBase * 100) + '%';
      track.appendChild(bar);
      var meta = el('div', 'fn-meta');
      meta.appendChild(el('span', '', pct(r.count / r.topBase) + ' of start'));
      if (r.base !== null) {
        meta.appendChild(el('span', '', pct(r.count / r.base) + ' of previous'));
        var lost = r.base - r.count;
        meta.appendChild(el('span', 'fn-lost', '▼ ' + fmt(lost) + ' left (' + pct(lost / r.base) + ')'));
      }
      row.appendChild(head); row.appendChild(track); row.appendChild(meta);
      container.appendChild(row);
    });
  }
  function reasonList(container, items, total) {
    container.textContent = '';
    items.forEach(function (it) {
      var row = el('div', 'fn-reason');
      var top = el('div', 'fn-reason-top');
      top.appendChild(el('span', '', it[0]));
      top.appendChild(el('strong', '', fmt(total * it[1] / 100) + ' (' + it[1] + '%)'));
      var track = el('div', 'fn-track small'), bar = el('div', 'fn-bar warn');
      bar.style.width = it[1] + '%'; track.appendChild(bar);
      row.appendChild(top); row.appendChild(track); container.appendChild(row);
    });
  }
  function kpi(label, value, sub) {
    var k = el('div', 'fn-kpi');
    k.appendChild(el('div', 'fn-kpi-label', label)); k.appendChild(el('div', 'fn-kpi-value', value));
    k.appendChild(el('div', 'fn-kpi-sub', sub)); return k;
  }

  /* ---- render ---- */
  function render() {
    var t = selected(), c = t.counts;

    var k = $('kpis'); k.textContent = '';
    k.appendChild(kpi('Visitors', fmt(c[0]), 'landing page'));
    k.appendChild(kpi('Applications started', fmt(c[2]), pct(c[2] / c[0]) + ' of visitors'));
    k.appendChild(kpi('Leads submitted', fmt(t.lead), pct(t.lead / c[0]) + ' visit → lead'));
    k.appendChild(kpi('Approval rate', pct(t.approved / t.lead), fmt(t.approved) + ' approved'));
    k.appendChild(kpi('Loans disbursed', fmt(t.disbursed), pct(t.disbursed / c[0], 2) + ' visit → loan'));

    // application funnel
    bars($('funnel'), STAGES.map(function (s, i) {
      return { num: i + 1, label: s.label, count: c[i], base: i ? c[i - 1] : null, topBase: c[0], cls: i === 0 ? 'brand' : '' };
    }));

    // biggest leak (ignore the pure traffic stage 0)
    var worst = 1, worstLoss = 0;
    for (var i = 1; i < STAGES.length; i++) {
      var loss = 1 - c[i] / c[i - 1];
      if (loss > worstLoss) { worstLoss = loss; worst = i; }
    }
    var worstInApp = 3, wl = 0; // stages 3+ are inside the application itself
    for (var j = 3; j < STAGES.length; j++) { var l2 = 1 - c[j] / c[j - 1]; if (l2 > wl) { wl = l2; worstInApp = j; } }
    $('insight').textContent = 'Biggest drop-off overall: users leaving before "' + STAGES[worst].label + '" (' + pct(worstLoss) + ' lost). ' +
      'Inside the application itself the biggest leak is before "' + STAGES[worstInApp].label + '" (' + pct(wl) + ' lost).';

    // stage table
    var tb = $('stage-rows'); tb.textContent = '';
    STAGES.forEach(function (s, i) {
      var tr = el('tr');
      var left = i < STAGES.length - 1 ? c[i] - c[i + 1] : 0;
      var nextLoss = i < STAGES.length - 1 ? left / c[i] : 0;
      tr.appendChild(el('td', '', (i + 1) + '. ' + s.label));
      var ev = el('td'); ev.appendChild(el('code', '', s.event)); tr.appendChild(ev);
      tr.appendChild(el('td', '', fmt(c[i])));
      tr.appendChild(el('td', 'fn-lost', i < STAGES.length - 1 ? fmt(left) : '–'));
      var dd = el('td', nextLoss > .2 ? 'fn-hot' : '', i < STAGES.length - 1 ? pct(nextLoss) : '–');
      tr.appendChild(dd);
      tr.appendChild(el('td', '', s.time));
      var rs = el('td');
      // reasons for leaving AFTER this stage = reasons listed on the next stage
      var nxt = STAGES[i + 1];
      if (nxt) {
        nxt.reasons.forEach(function (r) { rs.appendChild(el('div', 'fn-chip', r[0] + ' – ' + r[1] + '%')); });
      } else { rs.textContent = 'Moves to approval funnel →'; }
      tr.appendChild(rs);
      tb.appendChild(tr);
    });

    // approval funnel
    var L = t.lead;
    bars($('approval'), [
      { num: 1, label: 'Submitted', count: L, base: null, topBase: L, cls: 'brand' },
      { num: 2, label: 'Under review', count: t.review, base: L, topBase: L, cls: '' },
      { num: 3, label: 'Approved', count: t.approved, base: t.review, topBase: L, cls: 'good' },
      { num: 4, label: 'Disbursed', count: t.disbursed, base: t.approved, topBase: L, cls: 'good' }
    ]);
    var rej = el('div', 'fn-rej');
    rej.appendChild(el('span', '', 'Rejected after review: '));
    rej.appendChild(el('strong', 'fn-lost', fmt(t.rejected) + ' (' + pct(t.rejected / t.review) + ' of reviewed)'));
    rej.appendChild(el('div', 'fn-meta', 'Dropped before review (auto-screened out): ' + fmt(L - t.review)));
    $('approval').appendChild(rej);
    reasonList($('reject-reasons'), REJECT, t.rejected);
    reasonList($('nodisburse-reasons'), NODISBURSE, t.approved - t.disbursed);

    // by source
    var sb = $('source-rows'); sb.textContent = '';
    var mult = Number($('f-period').value);
    SOURCES.forEach(function (s) {
      var r = compute(s, mult), tr = el('tr');
      [s.label, fmt(r.counts[0]), fmt(r.counts[2]), fmt(r.counts[4]), fmt(r.lead), fmt(r.approved), fmt(r.disbursed),
        pct(r.lead / r.counts[0])].forEach(function (v, i) { tr.appendChild(el('td', '', v)); });
      sb.appendChild(tr);
    });
  }

  function init() {
    var sel = $('f-source');
    var all = el('option', '', 'All sources'); all.value = 'all'; sel.appendChild(all);
    SOURCES.forEach(function (s) { var o = el('option', '', s.label); o.value = s.id; sel.appendChild(o); });
    sel.addEventListener('change', render);
    $('f-period').addEventListener('change', render);
    render();
  }
  init();
})(window, document);
