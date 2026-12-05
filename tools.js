// GlenCal TOOLS: calculator with tape, FX converter, TVM, rates, % change. Works offline; nothing is stored or sent.
var Tools = (function () {
  'use strict';
  var root = null, tool = 'calc', getMkt = function () { return null; }, onTape = function () {}, onSave = null;
  var TAPE_MAX = 30;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- numbers ----------
  // "10m" -> 10,000,000; "2.5k", "1bn", "1,250.5" all work
  function parseNum(s) {
    s = String(s == null ? '' : s).trim().toLowerCase().replace(/,/g, '').replace(/\s+/g, '');
    if (!s) return NaN;
    var m = /^(-?\d*\.?\d+(?:e-?\d+)?)(k|m|mm|mn|b|bn)?$/.exec(s);
    if (!m) return NaN;
    var mult = { k: 1e3, m: 1e6, mm: 1e6, mn: 1e6, b: 1e9, bn: 1e9 }[m[2]] || 1;
    return parseFloat(m[1]) * mult;
  }
  function fmt(v, dp) {
    if (!isFinite(v)) return '—';
    if (dp == null) {
      var a = Math.abs(v);
      dp = a === 0 ? 0 : a >= 1e6 ? 2 : a >= 1 ? 6 : 8;
      var s = v.toLocaleString('en-US', { maximumFractionDigits: dp });
      return s;
    }
    return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }

  // ---------- thousands separators ----------
  function groupInt(d) { return d.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function groupStr(v) {   // "1234567.5" -> "1,234,567.5"; leaves shorthand like "10m" and anything else alone
    var m = /^(-?)([\d,]*)(\.\d*)?([a-z]*)$/i.exec(String(v == null ? '' : v).replace(/\s/g, ''));
    return m ? m[1] + groupInt(m[2].replace(/,/g, '')) + (m[3] || '') + (m[4] || '') : String(v);
  }
  function groupExpr(e) { return String(e).replace(/\d+(\.\d*)?/g, function (n) { var i = n.indexOf('.'); return i < 0 ? groupInt(n) : groupInt(n.slice(0, i)) + n.slice(i); }); }
  function liveFormat(el) {   // regroup while typing and keep the caret after the same digit
    var v = el.value, pos = el.selectionStart == null ? v.length : el.selectionStart, out = groupStr(v);
    if (out === v) return;
    var before = v.slice(0, pos).replace(/,/g, '').length, cnt = 0, np = 0;
    while (np < out.length && cnt < before) { if (out[np] !== ',') cnt++; np++; }
    el.value = out;
    try { el.setSelectionRange(np, np); } catch (e) {}
  }

  // ---------- CALC: safe expression evaluator (no eval) ----------
  var OPS = { '+': [1, 'L'], '-': [1, 'L'], '*': [2, 'L'], '/': [2, 'L'], '^': [3, 'R'], 'neg': [4, 'R'] };
  function tokenize(src) {
    var s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,/g, ''), out = [], i = 0;
    s = s.replace(/(^|[^\d.)])(\d*\.?\d+)\s*([+-])\s*(\d*\.?\d+)%/g, function (_, pre, x, op, y) { return pre + x + op + '(' + x + '*' + y + '/100)'; });
    while (i < s.length) {
      var c = s[i];
      if (c === ' ') { i++; continue; }
      var m = /^(\d*\.?\d+(?:e-?\d+)?)(k|mm|mn|m|bn|b)?/i.exec(s.slice(i));
      if (m && m[0]) { out.push({ t: 'n', v: parseNum(m[0]) }); i += m[0].length; continue; }
      if ('+-*/^()%'.indexOf(c) >= 0) { out.push({ t: c }); i++; continue; }
      if (s.slice(i, i + 3).toLowerCase() === 'ans') { out.push({ t: 'ans' }); i += 3; continue; }
      throw new Error('bad');
    }
    return out;
  }
  function evaluate(src, ans) {
    var toks = tokenize(src), outq = [], st = [], prev = null;
    toks.forEach(function (k) {
      if (k.t === 'n' || k.t === 'ans') { outq.push(k.t === 'ans' ? ans : k.v); prev = 'n'; return; }
      if (k.t === '%') { outq.push(-100); outq.push('%'); prev = 'n'; return; }   // postfix percent
      if (k.t === '(') { st.push('('); prev = '('; return; }
      if (k.t === ')') { while (st.length && st[st.length - 1] !== '(') outq.push(st.pop()); if (!st.length) throw new Error('bad'); st.pop(); prev = 'n'; return; }
      var op = k.t;
      if (op === '-' && (prev === null || prev === 'op' || prev === '(')) op = 'neg';
      else if (op === '+' && (prev === null || prev === 'op' || prev === '(')) { prev = 'op'; return; }
      while (st.length) {
        var top = st[st.length - 1]; if (top === '(') break;
        var a = OPS[op], b = OPS[top];
        if ((a[1] === 'L' && a[0] <= b[0]) || (a[1] === 'R' && a[0] < b[0])) outq.push(st.pop()); else break;
      }
      st.push(op); prev = 'op';
    });
    while (st.length) { var x = st.pop(); if (x === '(') throw new Error('bad'); outq.push(x); }
    var s = [];
    for (var i = 0; i < outq.length; i++) {
      var t = outq[i];
      if (typeof t === 'number') { s.push(t); continue; }
      if (t === '%') { s.pop(); s.push(s.pop() / 100); continue; }
      if (t === 'neg') { s.push(-s.pop()); continue; }
      var r = s.pop(), l = s.pop();
      if (l === undefined || r === undefined) throw new Error('bad');
      s.push(t === '+' ? l + r : t === '-' ? l - r : t === '*' ? l * r : t === '/' ? l / r : Math.pow(l, r));
    }
    if (s.length !== 1 || !isFinite(s[0])) throw new Error('bad');
    return s[0];
  }
  var expr = '', ans = 0, tape = [];
  var KEYS = ['C', '(', ')', '⌫', '7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '±', '0', '.', '+', '%', '^', 'ANS', '='];
  function calcHTML() {
    var preview = '';
    if (expr) { try { preview = fmt(evaluate(expr, ans)); } catch (e) { preview = ''; } }
    var hist = tape.slice(0, 30).reverse();   // oldest at the top, newest just above the current line
    return '<div class="calc">' +
      '<div class="cdisp">' +
        (tape.length ? '<button type="button" class="cclear" data-act2="tape-clear">CLEAR</button>' : '') +
        '<div class="chist" id="chist">' + (hist.length ? hist.map(function (t) {
          var n = tape.indexOf(t);
          return '<button type="button" class="tl" data-tape="' + n + '"><span class="te">' + esc(groupExpr(t.e)) + '</span><span class="tr2">= ' + esc(fmt(t.r)) + '</span></button>';
        }).join('') : '<p class="chint">Workings show here. Tap a line to reuse its result. Shorthand: 10m, 2.5k, 1bn.</p>') + '</div>' +
        '<div class="cexpr">' + esc(expr ? groupExpr(expr) : ' ') + '</div>' +
        '<button type="button" class="cres" data-copy="' + esc(preview) + '" aria-label="Copy result">' + esc(preview || (expr ? '…' : '0')) + '</button>' +
      '</div>' +
      '<div class="ckeys">' + KEYS.map(function (k) {
        var cls = k === '=' ? ' eq' : k === '⌫' ? ' del' : /[÷×−+^%()]/.test(k) ? ' op' : (k === 'C' || k === '±' || k === 'ANS') ? ' fn' : '';
        return '<button type="button" class="ck2' + cls + '" data-k="' + esc(k) + '"' + (k === '⌫' ? ' aria-label="Delete"' : '') + '>' + esc(k) + '</button>';
      }).join('') + '</div></div>';
  }
  function press(k) {
    if (k === 'C') expr = '';
    else if (k === '⌫') expr = expr.slice(0, -1);
    else if (k === '±') expr = expr ? '−(' + expr + ')' : '−';
    else if (k === 'ANS') expr += 'ans';
    else if (k === '=') {
      if (!expr) return;
      try { var r = evaluate(expr, ans); tape.unshift({ e: expr.replace(/ans/g, fmt(ans)), r: r }); tape = tape.slice(0, TAPE_MAX); ans = r; onTape(tape.slice()); expr = String(+r.toPrecision(12)); }
      catch (e) { flash('Check the expression'); return; }
    } else {
      // start fresh after a result if a digit is typed
      if (/^[0-9.(]$/.test(k) && tape.length && expr === String(+tape[0].r.toPrecision(12))) expr = '';
      expr += k;
    }
    draw();
  }

  // ---------- FX converter ----------
  // USD value of one unit of each currency, from the ticker's pairs
  var PAIRS = { USDSGD: ['SGD', 'inv'], EURUSD: ['EUR', 'dir'], GBPUSD: ['GBP', 'dir'], USDJPY: ['JPY', 'inv'], AUDUSD: ['AUD', 'dir'],
    NZDUSD: ['NZD', 'dir'], USDCNH: ['CNH', 'inv'], USDHKD: ['HKD', 'inv'], USDCHF: ['CHF', 'inv'], USDCAD: ['CAD', 'inv'],
    USDKRW: ['KRW', 'inv'], USDINR: ['INR', 'inv'], USDMYR: ['MYR', 'inv'], USDIDR: ['IDR', 'inv'], USDTHB: ['THB', 'inv'] };
  var ORDER = ['SGD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CNH', 'HKD', 'CHF', 'CAD', 'KRW', 'INR', 'MYR', 'IDR', 'THB'];
  var NODEC = { JPY: 1, KRW: 1, IDR: 1 };
  var fxAmt = '1,000,000', fxFrom = 'SGD';
  function usdValues() {
    var m = getMkt(), u = { USD: 1 };
    ((m && m.items) || []).forEach(function (q) { var p = PAIRS[q.k]; if (p && q.price) u[p[0]] = p[1] === 'dir' ? q.price : 1 / q.price; });
    return { u: u, when: m && m.updated };
  }
  function fxHTML() {
    var v = usdValues(), amt = parseNum(fxAmt), list = ORDER.filter(function (c) { return v.u[c]; });
    if (list.length < 2) return '<p class="empty">No rates yet. Open the app online once so the latest rates can load.</p>';
    if (list.indexOf(fxFrom) < 0) fxFrom = list.indexOf('SGD') >= 0 ? 'SGD' : 'USD';
    var usd = amt * v.u[fxFrom];
    return '<div class="f"><div class="two"><label>Amount<input id="fx-amt" inputmode="decimal" value="' + esc(fxAmt) + '"></label>' +
      '<label>Currency<select id="fx-from">' + list.map(function (c) { return '<option' + (c === fxFrom ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div></div>' +
      '<table class="mt fxt">' + list.filter(function (c) { return c !== fxFrom; }).map(function (c) {
        var out = usd / v.u[c], rate = v.u[fxFrom] / v.u[c];
        return '<tr><td>' + c + '</td><td>' + (isFinite(out) ? fmt(out, NODEC[c] ? 0 : 2) : '—') + '</td><td class="small">1 ' + fxFrom + ' = ' + fmt(rate, rate >= 100 ? 2 : 4) + '</td></tr>';
      }).join('') + '</table>' +
      '<p class="small">Mid rates from the ticker (Yahoo Finance, delayed)' + (v.when ? ', fetched ' + esc(v.when) + ' Singapore' : '') + '. Crosses are via USD. Indicative only.</p>';
  }

  // ---------- TVM ----------
  var tvm = { N: '120', IY: '3.5', PV: '500,000', PMT: '', FV: '0', PY: '12', BEGIN: false };
  function tvmSolve(which) {
    var N = parseNum(tvm.N), iy = parseNum(tvm.IY), PV = parseNum(tvm.PV), PMT = parseNum(tvm.PMT), FV = parseNum(tvm.FV), py = +tvm.PY, t = tvm.BEGIN ? 1 : 0;
    var r = iy / 100 / py;
    function f(N, r, PV, PMT, FV) {   // = 0 when the cash flows balance (cash paid out is negative)
      if (Math.abs(r) < 1e-12) return PV + PMT * N + FV;
      var g = Math.pow(1 + r, N);
      return PV * g + PMT * (1 + r * t) * (g - 1) / r + FV;
    }
    var res;
    if (which === 'FV') res = -(f(N, r, PV, PMT, 0));
    else if (which === 'PV') { var g = Math.pow(1 + r, N); res = Math.abs(r) < 1e-12 ? -(PMT * N + FV) : -(PMT * (1 + r * t) * (g - 1) / r + FV) / g; }
    else if (which === 'PMT') { var g2 = Math.pow(1 + r, N); res = Math.abs(r) < 1e-12 ? -(PV + FV) / N : -(PV * g2 + FV) * r / ((1 + r * t) * (g2 - 1)); }
    else if (which === 'N') {
      if (Math.abs(r) < 1e-12) res = -(PV + FV) / PMT;
      else { var a = PMT * (1 + r * t) / r; res = Math.log((a - FV) / (a + PV)) / Math.log(1 + r); }
    } else if (which === 'IY') {   // bisection on the periodic rate
      var lo = -0.99, hi = 1, flo = f(N, lo, PV, PMT, FV), ok = false;
      for (var i = 0; i < 300; i++) {
        var mid = (lo + hi) / 2, fm = f(N, mid, PV, PMT, FV);
        if (Math.abs(fm) < 1e-9) { ok = true; lo = hi = mid; break; }
        if ((fm > 0) === (flo > 0)) { lo = mid; flo = fm; } else hi = mid;
      }
      res = ((lo + hi) / 2) * py * 100;
      if (!ok && Math.abs(f(N, res / py / 100, PV, PMT, FV)) > 1e-4 * (Math.abs(PV) + Math.abs(FV) + Math.abs(PMT) * N + 1)) res = NaN;
    }
    if (!isFinite(res)) { flash('No solution with these inputs. Check signs: money paid out is negative.'); return; }
    tvm[which] = groupStr(String(+res.toPrecision(10)));
    draw();
  }
  function tvmHTML() {
    var F = [['N', 'N  (number of payments)'], ['IY', 'I/Y  (% per year)'], ['PV', 'PV  (present value)'], ['PMT', 'PMT  (payment each period)'], ['FV', 'FV  (future value)']];
    return '<div class="f">' + F.map(function (x) {
      return '<label>' + x[1] + '<span class="solve"><input id="tvm-' + x[0] + '" inputmode="decimal" value="' + esc(tvm[x[0]]) + '"><button type="button" class="btn" data-solve="' + x[0] + '">Solve</button></span></label>';
    }).join('') +
      '<div class="two"><label>Payments per year<select id="tvm-PY">' + [1, 2, 4, 12, 52, 365].map(function (n) { return '<option' + (String(n) === tvm.PY ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
      '<label>Payments at<select id="tvm-BG"><option value="0"' + (!tvm.BEGIN ? ' selected' : '') + '>End of period</option><option value="1"' + (tvm.BEGIN ? ' selected' : '') + '>Start of period</option></select></label></div></div>' +
      '<p class="small">Fill four values and tap Solve on the fifth. Money you pay out is negative, money you receive is positive (e.g. loan: PV +500,000, PMT negative). Example loaded: 10-year, 3.5% loan of 500k: tap Solve on PMT.</p>';
  }

  // ---------- RATES ----------
  var FREQ = [['1', 'Annual'], ['2', 'Semi-annual'], ['4', 'Quarterly'], ['12', 'Monthly'], ['365', 'Daily'], ['c', 'Continuous']];
  var rt = { rate: '4.00', from: '2', tenor: '5', tunit: 'y', amt: '1m', notional: '10m', dur: '4.5', move: '10', cpn: '4.25', yrs: '10', bfreq: '2', yld: '4.40', px: '' };
  function toCont(r, f) { return f === 'c' ? r : +f * Math.log(1 + r / +f); }
  function fromCont(rc, f) { return f === 'c' ? rc : +f * (Math.exp(rc / +f) - 1); }
  function bond(cpn, yrs, fq, y) {   // price per 100 and modified duration, on a coupon date
    var n = Math.round(yrs * fq), c = cpn * 100 / fq, r = y / fq, pv = 0, dur = 0;
    for (var k = 1; k <= n; k++) { var cf = c + (k === n ? 100 : 0), df = Math.pow(1 + r, -k); pv += cf * df; dur += (k / fq) * cf * df; }
    return { price: pv, mod: (dur / pv) / (1 + r) };
  }
  function ratesHTML() {
    var r = parseNum(rt.rate) / 100, rc = toCont(r, rt.from);
    var dv01 = parseNum(rt.notional) * parseNum(rt.dur) * 0.0001, mv = parseNum(rt.move);
    var cpn = parseNum(rt.cpn) / 100, yrs = parseNum(rt.yrs), fq = +rt.bfreq, y = parseNum(rt.yld) / 100, b = bond(cpn, yrs, fq, y);
    return '<h3 class="th">COMPOUNDING</h3><div class="f"><div class="two"><label>Rate %<input id="rt-rate" inputmode="decimal" value="' + esc(rt.rate) + '"></label>' +
      '<label>Compounded<select id="rt-from">' + FREQ.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === rt.from ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label></div></div>' +
      '<table class="mt">' + FREQ.map(function (x) { return '<tr><td>' + x[1] + '</td><td>' + (isFinite(rc) ? fmt(fromCont(rc, x[0]) * 100, 4) + '%' : '—') + '</td></tr>'; }).join('') + '</table>' +
      '<div class="f"><div class="two"><label>Tenor<span class="solve"><input id="rt-tenor" inputmode="decimal" value="' + esc(rt.tenor) + '"><select id="rt-tunit" style="max-width:6.5rem">' +
        [['d', 'days'], ['m', 'months'], ['y', 'years']].map(function (u) { return '<option value="' + u[0] + '"' + (u[0] === rt.tunit ? ' selected' : '') + '>' + u[1] + '</option>'; }).join('') + '</select></span></label>' +
      '<label>Amount (optional)<input id="rt-amt" inputmode="decimal" value="' + esc(rt.amt) + '"></label></div></div>' +
      (function () {
        var T = parseNum(rt.tenor) / (rt.tunit === 'd' ? 365 : rt.tunit === 'm' ? 12 : 1), A = parseNum(rt.amt);
        if (!(T > 0) || !isFinite(rc)) return '';
        var tot = Math.exp(rc * T) - 1, simple = r * T;
        return '<table class="mt"><tr><td>Total compounded over ' + esc(rt.tenor) + ' ' + ({ d: 'days', m: 'months', y: 'years' })[rt.tunit] + '</td><td>' + fmt(tot * 100, 4) + '%</td></tr>' +
          '<tr><td>Simple interest, same tenor</td><td>' + fmt(simple * 100, 4) + '%</td></tr>' +
          '<tr><td>Compounding effect</td><td>' + fmt((tot - simple) * 100, 4) + '%</td></tr>' +
          (isFinite(A) && A ? '<tr><td>' + fmt(A, 0) + ' grows to</td><td>' + fmt(A * (1 + tot), 2) + '</td></tr><tr><td>Interest earned</td><td>' + fmt(A * tot, 2) + '</td></tr>' : '') + '</table>';
      })() +
      '<p class="small">Days use a 365-day year. Every rate in the table above gives the same total over the tenor.</p>' +
      '<h3 class="th">DV01 / BASIS-POINT VALUE</h3><div class="f"><div class="two"><label>Notional<input id="rt-notional" inputmode="decimal" value="' + esc(rt.notional) + '"></label>' +
      '<label>Modified duration<input id="rt-dur" inputmode="decimal" value="' + esc(rt.dur) + '"></label></div>' +
      '<label>Move (bp)<input id="rt-move" inputmode="decimal" value="' + esc(rt.move) + '"></label></div>' +
      '<table class="mt"><tr><td>Value of 1bp</td><td>' + fmt(dv01, 2) + '</td></tr><tr><td>P&amp;L for ' + esc(rt.move) + 'bp</td><td>' + fmt(dv01 * mv, 2) + '</td></tr></table>' +
      '<h3 class="th">BOND PRICE ↔ YIELD</h3><div class="f"><div class="two"><label>Coupon %<input id="rt-cpn" inputmode="decimal" value="' + esc(rt.cpn) + '"></label>' +
      '<label>Years to maturity<input id="rt-yrs" inputmode="decimal" value="' + esc(rt.yrs) + '"></label></div>' +
      '<div class="two"><label>Coupons per year<select id="rt-bfreq"><option value="1"' + (rt.bfreq === '1' ? ' selected' : '') + '>1</option><option value="2"' + (rt.bfreq === '2' ? ' selected' : '') + '>2</option><option value="4"' + (rt.bfreq === '4' ? ' selected' : '') + '>4</option></select></label>' +
      '<label>Yield %<input id="rt-yld" inputmode="decimal" value="' + esc(rt.yld) + '"></label></div>' +
      '<label>Or price (per 100) → yield<span class="solve"><input id="rt-px" inputmode="decimal" value="' + esc(rt.px) + '" placeholder="e.g. 98.75"><button type="button" class="btn" data-act2="px2y">Yield</button></span></label></div>' +
      '<table class="mt"><tr><td>Price (per 100)</td><td>' + fmt(b.price, 4) + '</td></tr><tr><td>Modified duration</td><td>' + fmt(b.mod, 3) + '</td></tr>' +
      '<tr><td>Value of 1bp per 1m face</td><td>' + fmt(b.price / 100 * 1e6 * b.mod * 0.0001, 2) + '</td></tr></table>' +
      '<p class="small">Bond figures assume settlement on a coupon date (no accrued interest).</p>';
  }
  function priceToYield() {
    var px = parseNum(rt.px), cpn = parseNum(rt.cpn) / 100, yrs = parseNum(rt.yrs), fq = +rt.bfreq;
    if (!isFinite(px)) { flash('Enter a price first.'); return; }
    var lo = -0.05, hi = 1;
    for (var i = 0; i < 200; i++) { var mid = (lo + hi) / 2; if (bond(cpn, yrs, fq, mid).price > px) lo = mid; else hi = mid; }
    rt.yld = (((lo + hi) / 2) * 100).toFixed(4); draw();
  }

  // ---------- % CHANGE ----------
  var pc = { a: '1.2850', b: '1.2915', yrs: '', jpy: false };
  function pcHTML() {
    var a = parseNum(pc.a), b = parseNum(pc.b), d = b - a, yrs = parseNum(pc.yrs);
    var rows = [['Change', fmt(d)], ['% change', fmt(d / a * 100, 4) + '%'],
      ['In bp (if these are rates in %)', fmt(d * 100, 2) + 'bp'],
      ['In pips (FX)', fmt(d * (pc.jpy ? 100 : 10000), 1) + ' pips']];
    if (isFinite(yrs) && yrs > 0) rows.push(['Annualised (CAGR) over ' + esc(pc.yrs) + 'y', fmt((Math.pow(b / a, 1 / yrs) - 1) * 100, 4) + '%']);
    return '<div class="f"><div class="two"><label>From<input id="pc-a" inputmode="decimal" value="' + esc(pc.a) + '"></label>' +
      '<label>To<input id="pc-b" inputmode="decimal" value="' + esc(pc.b) + '"></label></div>' +
      '<div class="two"><label>Years (for CAGR, optional)<input id="pc-yrs" inputmode="decimal" value="' + esc(pc.yrs) + '"></label>' +
      '<label>Pip size<select id="pc-jpy"><option value="0"' + (!pc.jpy ? ' selected' : '') + '>0.0001 (most pairs)</option><option value="1"' + (pc.jpy ? ' selected' : '') + '>0.01 (JPY pairs)</option></select></label></div></div>' +
      '<table class="mt">' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + (isFinite(a) && isFinite(b) ? r[1] : '—') + '</td></tr>'; }).join('') + '</table>';
  }

  // ---------- PACE (running) ----------
  var MI = 1.609344;
  var pace = { unit: 'km', dist: '2.4', time: '', pace: '3:00', speed: '', src: 'pace' };
  function toSec(v) {   // "h:mm:ss", "mm:ss" or plain minutes ("7.5")
    v = String(v || '').trim(); if (!v) return NaN;
    if (v.indexOf(':') < 0) return parseFloat(v) * 60;
    var p = v.split(':').map(Number), sec = 0;
    if (p.some(isNaN)) return NaN;
    p.forEach(function (x) { sec = sec * 60 + x; });
    return sec;
  }
  function hms(sec, withH) {
    if (!isFinite(sec) || sec < 0) return '';
    sec = Math.round(sec);
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), x = sec % 60;
    return (h || withH ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(x).padStart(2, '0');
  }
  function paceSec() {   // seconds per unit, from pace or speed (whichever was typed last)
    if (pace.src === 'speed') { var sp = parseFloat(pace.speed); return sp > 0 ? 3600 / sp : NaN; }
    return toSec(pace.pace);
  }
  function paceSolve(which) {
    var d = parseFloat(pace.dist), t = toSec(pace.time), ps = paceSec();
    if (which === 'time') { if (!(d > 0 && ps > 0)) return flash('Enter distance and pace (or speed).'); pace.time = hms(d * ps, d * ps >= 3600); }
    else if (which === 'dist') { if (!(t > 0 && ps > 0)) return flash('Enter time and pace (or speed).'); pace.dist = String(+(t / ps).toFixed(3)); }
    else { if (!(d > 0 && t > 0)) return flash('Enter distance and time.'); ps = t / d; }
    pace.pace = hms(ps); pace.speed = String(+(3600 / ps).toFixed(2)); pace.src = 'pace';
    draw();
  }
  function setUnit(u) {   // convert what's there when switching km <-> miles
    if (u === pace.unit) return;
    var f = u === 'mi' ? 1 / MI : MI, d = parseFloat(pace.dist), ps = paceSec();
    if (d > 0) pace.dist = String(+(d * f).toFixed(3));
    if (ps > 0) { ps = ps / f; pace.pace = hms(ps); pace.speed = String(+(3600 / ps).toFixed(2)); pace.src = 'pace'; }
    pace.unit = u; draw();
  }
  function paceHTML() {
    var U = pace.unit, other = U === 'km' ? 'mi' : 'km', f = U === 'km' ? 1 / MI : MI;
    var d = parseFloat(pace.dist), t = toSec(pace.time), ps = paceSec();
    var PRESETS = [['2.4 km', 2.4], ['5K', 5], ['10K', 10], ['Half', 21.0975], ['Full', 42.195]];
    var rows = [];
    if (d > 0) rows.push(['Distance', fmt(d, 3) + ' ' + U + '  ·  ' + fmt(d * f, 3) + ' ' + other]);
    if (t > 0) rows.push(['Time', hms(t, t >= 3600)]);
    if (ps > 0) {
      rows.push(['Pace', hms(ps) + ' /' + U + '  ·  ' + hms(U === 'km' ? ps * MI : ps / MI) + ' /' + other]);
      rows.push(['Speed', fmt(3600 / ps, 2) + (U === 'km' ? ' km/h' : ' mph') + '  ·  ' + fmt(U === 'km' ? 3600 / ps / MI : 3600 / ps * MI, 2) + (U === 'km' ? ' mph' : ' km/h')]);
    }
    return '<div class="f"><label>Units<select id="pc2-unit"><option value="km"' + (U === 'km' ? ' selected' : '') + '>Metric (km)</option><option value="mi"' + (U === 'mi' ? ' selected' : '') + '>Imperial (miles)</option></select></label>' +
      '<div class="presets">' + PRESETS.map(function (x) { return '<button type="button" class="chip" data-preset="' + x[1] + '">' + x[0] + '</button>'; }).join('') + '</div>' +
      '<label>Distance (' + U + ')<span class="solve"><input id="pc2-dist" inputmode="decimal" value="' + esc(pace.dist) + '"><button type="button" class="btn" data-pace="dist">Solve</button></span></label>' +
      '<label>Time (h:mm:ss or mm:ss)<span class="solve"><input id="pc2-time" inputmode="numbers-and-punctuation" value="' + esc(pace.time) + '" placeholder="e.g. 7:12 or 1:45:00"><button type="button" class="btn" data-pace="time">Solve</button></span></label>' +
      '<label>Pace (min:sec per ' + U + ')<span class="solve"><input id="pc2-pace" inputmode="numbers-and-punctuation" value="' + esc(pace.pace) + '" placeholder="e.g. 4:30"><button type="button" class="btn" data-pace="pace">Solve</button></span></label>' +
      '<label>or Speed (' + (U === 'km' ? 'km/h' : 'mph') + ')<input id="pc2-speed" inputmode="decimal" value="' + esc(pace.speed) + '" placeholder="e.g. 12"></label></div>' +
      (rows.length ? '<table class="mt">' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' : '') +
      '<p class="small">Fill in any two of distance, time and pace (or speed), then tap Solve on the one you want. Pace and speed are the same thing in different units; whichever you typed last is used.</p>';
  }

  // ---------- SG TAX & CPF (employee, age 55 and below, Singapore Citizen / 3rd-year+ PR) ----------
  // CPF Board 2026: employee 20%, employer 17%; Ordinary Wage ceiling $8,000/month; annual limit $102,000 (OW + AW).
  // IRAS resident rates from YA2024 onwards. Earned Income Relief $1,000 (under 55). Reliefs capped at $80,000.
  var CPF = { emp: 0.20, er: 0.17, owCap: 8000, annual: 102000 };
  var BANDS = [[20000, 0], [30000, 2], [40000, 3.5], [80000, 7], [120000, 11.5], [160000, 15], [200000, 18], [240000, 19],
               [280000, 19.5], [320000, 20], [500000, 22], [1000000, 23], [Infinity, 24]];
  var sg = { salary: '10,000', months: '12', bonus: '30,000', other: '0', rebate: '0', rebateCap: '0' };
  function sgTax(ci) {
    var tax = 0, lo = 0, marg = 0;
    for (var i = 0; i < BANDS.length; i++) {
      var hi = BANDS[i][0], r = BANDS[i][1] / 100;
      if (ci > lo) { tax += (Math.min(ci, hi) - lo) * r; marg = BANDS[i][1]; }
      lo = hi;
    }
    return { tax: tax, marginal: ci > 0 ? marg : 0 };
  }
  function sgCalc(over) {
    var S = parseNum(sg.salary) || 0, M = parseNum(sg.months) || 12, B = parseNum(sg.bonus) || 0, other = parseNum(sg.other) || 0;
    if (over && over.bonus != null) B = over.bonus;
    var owSub = Math.min(S, CPF.owCap) * M, awSub = Math.max(0, Math.min(B, CPF.annual - owSub));
    var empCPF = CPF.emp * (owSub + awSub), erCPF = CPF.er * (owSub + awSub);
    var gross = S * M + B;
    var reliefs = Math.min(80000, 1000 + empCPF + other), ci = Math.max(0, gross - reliefs);
    var t = sgTax(ci), reb = Math.min(t.tax * (parseNum(sg.rebate) || 0) / 100, parseNum(sg.rebateCap) || 0), tax = Math.max(0, t.tax - reb);
    return { S: S, M: M, B: B, owSub: owSub, awSub: awSub, empCPF: empCPF, erCPF: erCPF, gross: gross, reliefs: reliefs, ci: ci,
             taxBefore: t.tax, rebate: reb, tax: tax, marginal: t.marginal, net: gross - empCPF - tax,
             monthlyCPF: CPF.emp * Math.min(S, CPF.owCap) };
  }
  function sgHTML() {
    var r = sgCalc(), $$ = function (v) { return '$' + fmt(v, 0); };
    var row = function (k, v, b) { return '<tr><td>' + (b ? '<b>' + k + '</b>' : k) + '</td><td>' + (b ? '<b>' + v + '</b>' : v) + '</td></tr>'; };
    var h = '<div class="f"><div class="two"><label>Monthly salary<input id="sg-salary" inputmode="decimal" value="' + esc(sg.salary) + '"></label>' +
      '<label>Bonus for the year<input id="sg-bonus" inputmode="decimal" value="' + esc(sg.bonus) + '"></label></div></div>';

    // headline figures
    h += '<div class="sgsum"><div><span>Take-home / yr</span><b>' + $$(r.net) + '</b><i>' + $$(r.net / (r.M || 12)) + ' a month</i></div>' +
      '<div><span>Income tax</span><b>' + $$(r.tax) + '</b><i>' + fmt(r.gross ? r.tax / r.gross * 100 : 0, 1) + '% of income</i></div>' +
      '<div><span>Your CPF</span><b>' + $$(r.empCPF) + '</b><i>+ ' + $$(r.erCPF) + ' employer</i></div></div>';

    // what if the bonus (or other variable pay) changes
    var base = r, deltas = [-20000, -10000, 0, 10000, 25000, 50000, 100000];
    h += '<h3 class="th">WHAT IF YOUR BONUS CHANGES</h3><div class="tblwrap"><table class="mt sgt"><tr><td>Bonus</td><td>Income</td><td>Tax</td><td>Eff.</td><td>Top</td><td>Take-home</td><td>Keep of extra</td></tr>' +
      deltas.map(function (d) {
        var nb = base.B + d; if (nb < 0) return '';
        var x = d ? sgCalc({ bonus: nb }) : base, dg = x.gross - base.gross;
        var keep = d ? fmt((x.net - base.net) / dg * 100, 0) + '%' : '—';
        return '<tr' + (d ? '' : ' class="hl"') + '><td>' + (d ? (d > 0 ? '+' : '−') + '$' + fmt(Math.abs(d) / 1000, 0) + 'k' : 'Now') + '</td><td>' + $$(x.gross) + '</td><td>' + $$(x.tax) + '</td>' +
          '<td>' + fmt(x.gross ? x.tax / x.gross * 100 : 0, 1) + '%</td><td>' + fmt(x.marginal, 1) + '%</td><td>' + $$(x.net) + '</td><td>' + keep + '</td></tr>';
      }).join('') + '</table></div>' +
      '<p class="small">"Keep of extra" = how much of the extra (or lost) income stays with you after tax and CPF. Bonus above the yearly CPF limit attracts no CPF, so you keep more of it in cash.</p>';

    // the bands, with yours highlighted
    var lo = 0, cum = 0;
    h += '<h3 class="th">TAX BANDS (YOU: ' + $$(r.ci) + ' CHARGEABLE)</h3><table class="mt sgt"><tr><td>Chargeable income</td><td>Rate</td><td>Tax at top of band</td></tr>' +
      BANDS.map(function (bd) {
        var hi = bd[0], mine = r.ci > lo && r.ci <= hi || (r.ci === 0 && lo === 0);
        if (isFinite(hi)) cum += (hi - lo) * bd[1] / 100;
        var label = isFinite(hi) ? '$' + fmt(lo / 1000, 0) + 'k – $' + fmt(hi / 1000, 0) + 'k' : 'Above $1m';
        var out = '<tr' + (mine ? ' class="hl"' : '') + '><td>' + label + (mine ? ' ◀' : '') + '</td><td>' + bd[1] + '%</td><td>' + (isFinite(hi) ? $$(cum) : '—') + '</td></tr>';
        lo = hi; return out;
      }).join('') + '</table>';

    // details, folded away
    h += '<details class="sched"><summary>Full breakdown and settings</summary>' +
      '<div class="f"><div class="two"><label>Months paid<input id="sg-months" inputmode="decimal" value="' + esc(sg.months) + '"></label>' +
      '<label>Other reliefs<input id="sg-other" inputmode="decimal" value="' + esc(sg.other) + '"></label></div>' +
      '<div class="two"><label>Tax rebate % (if announced)<input id="sg-rebate" inputmode="decimal" value="' + esc(sg.rebate) + '"></label>' +
      '<label>Rebate cap $<input id="sg-rebateCap" inputmode="decimal" value="' + esc(sg.rebateCap) + '"></label></div></div>' +
      '<table class="mt">' + row('Your CPF each month', $$(r.monthlyCPF)) + row('Take-home each month before tax', $$(r.S - r.monthlyCPF)) +
      row('Bonus subject to CPF', $$(r.awSub) + (r.awSub < r.B ? ' (of ' + $$(r.B) + ')' : '')) +
      row('Employment income', $$(r.gross)) + row('Reliefs ($1,000 earned income + your CPF' + (parseNum(sg.other) ? ' + other' : '') + ')', '−' + $$(r.reliefs)) +
      row('Chargeable income', $$(r.ci)) + (r.rebate ? row('Tax before rebate', $$(r.taxBefore)) + row('Rebate', '−' + $$(r.rebate)) : '') +
      row('Estimated tax', $$(r.tax), true) + '</table>' +
      '<p class="small">Estimate for a Singapore tax resident aged 55 or below (citizen or 3rd-year+ PR). CPF 2026: 20% you, 17% employer, on salary up to $8,000 a month and total wages up to $102,000 a year. ' +
      'Tax: IRAS resident rates from YA2024 onwards (income in 2026 is taxed in YA2027); reliefs capped at $80,000. No personal tax rebate has been announced for YA2026 or YA2027.</p></details>';
    return h;
  }

  // ---------- INTEREST: loans and deposits ----------
  var ln = { amt: '1,000,000', rate: '3.5', tenor: '5', unit: 'y', freq: '12', type: 'annuity', basis: '365' };
  // switching to the flat-rate type shows a typical car loan example
  var LN_TYPES = [['annuity', 'Amortising, equal instalments (like a mortgage)'], ['linear', 'Amortising, equal principal'],
                  ['flat', 'Flat rate, monthly instalments (car loans)'],
                  ['bullet', 'Non-amortising (interest only, principal at end)'], ['simple', 'Simple interest, paid at maturity']];
  function lnCalc(L) {
    L = L || ln;
    var A = parseNum(L.amt), R = parseNum(L.rate) / 100, n0 = parseNum(L.tenor), f = +L.freq;
    if (!(A > 0) || !isFinite(R) || !(n0 > 0)) return null;
    var years = L.unit === 'd' ? n0 / 365 : L.unit === 'm' ? n0 / 12 : n0;
    if (L.type === 'simple') {
      var days = L.unit === 'd' ? n0 : Math.round(years * 365), interest = A * R * days / +L.basis;
      return { simple: true, days: days, interest: interest, total: A + interest, rows: [] };
    }
    var N = Math.round(years * f);
    if (N < 1) return { err: 'The tenor is shorter than one payment period. Pick a shorter frequency or use simple interest.' };
    var r = R / f, bal = A, rows = [], pay = 0;
    if (L.type === 'flat') {
      // interest on the ORIGINAL amount for the whole tenor, spread evenly over the instalments
      var fi = A * R * (N / f), fpay = (A + fi) / N, fb = A;
      for (var j = 1; j <= N; j++) { fb -= A / N; rows.push([j, fpay, fi / N, A / N, Math.max(0, fb)]); }
      // equivalent reducing-balance rate: the rate at which these instalments repay A
      var lo2 = 0, hi2 = 1;
      for (var it = 0; it < 200; it++) { var m2 = (lo2 + hi2) / 2, pv = m2 < 1e-12 ? fpay * N : fpay * (1 - Math.pow(1 + m2, -N)) / m2; if (pv > A) lo2 = m2; else hi2 = m2; }
      var pr = (lo2 + hi2) / 2;
      return { N: N, rows: rows, interest: fi, total: A + fi, first: fpay, last: fpay, flat: true, eir: pr * f * 100, eff: (Math.pow(1 + pr, f) - 1) * 100 };
    }
    if (L.type === 'annuity') pay = Math.abs(r) < 1e-12 ? A / N : A * r / (1 - Math.pow(1 + r, -N));
    for (var k = 1; k <= N; k++) {
      var int = bal * r, prin = L.type === 'annuity' ? pay - int : L.type === 'linear' ? A / N : (k === N ? bal : 0);
      if (k === N) prin = bal;   // clear any rounding left on the last payment
      bal -= prin;
      rows.push([k, int + prin, int, prin, Math.max(0, bal)]);
    }
    var ti = rows.reduce(function (t, x) { return t + x[2]; }, 0);
    return { N: N, rows: rows, interest: ti, total: A + ti, first: rows[0][1], last: rows[rows.length - 1][1], periodInt: A * r };
  }
  function lnHTML() {
    var c = lnCalc(), PER = { '12': 'month', '4': 'quarter', '2': 'half-year', '1': 'year' }, per = PER[ln.freq];
    var sel = function (id, opts, v) { return '<select id="' + id + '">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === v ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; };
    var h = '<div class="f"><label>Type' + sel('ln-type', LN_TYPES, ln.type) + '</label>' +
      '<div class="two"><label>Amount<input id="ln-amt" inputmode="decimal" value="' + esc(ln.amt) + '"></label>' +
      '<label>Rate % per year<input id="ln-rate" inputmode="decimal" value="' + esc(ln.rate) + '"></label></div>' +
      '<div class="two"><label>Tenor<span class="solve"><input id="ln-tenor" inputmode="decimal" value="' + esc(ln.tenor) + '">' +
        sel('ln-unit', [['d', 'days'], ['m', 'months'], ['y', 'years']], ln.unit) + '</span></label>' +
      (ln.type === 'simple'
        ? '<label>Day count' + sel('ln-basis', [['365', 'ACT/365 (SGD, GBP, HKD)'], ['360', 'ACT/360 (USD, EUR, most others)']], ln.basis) + '</label>'
        : '<label>Payments' + sel('ln-freq', [['12', 'Monthly'], ['4', 'Quarterly'], ['2', 'Semi-annual'], ['1', 'Annual']], ln.freq) + '</label>') +
      '</div></div>';
    if (!c) return h + '<p class="small">Enter an amount, rate and tenor.</p>';
    if (c.err) return h + '<p class="err">' + esc(c.err) + '</p>';
    var $$ = function (v) { return fmt(v, 2); };
    var row = function (k, v, b) { return '<tr><td>' + (b ? '<b>' + k + '</b>' : k) + '</td><td>' + (b ? '<b>' + v + '</b>' : v) + '</td></tr>'; };
    if (c.simple) return h + '<table class="mt">' + row('Days', fmt(c.days, 0)) + row('Interest at maturity', $$(c.interest), true) +
      row('Total repaid', $$(c.total)) + '</table><p class="small">Interest = amount × rate × days / ' + ln.basis + '. Months and years are converted at 365 days a year.</p>';
    h += '<table class="mt">' +
      (c.flat ? row('Payment each ' + per, $$(c.first), true) + row('Equivalent reducing-balance rate (EIR)', fmt(c.eir, 2) + '% a year') + row('As an annual compounded rate', fmt(c.eff, 2) + '%')
        : ln.type === 'annuity' ? row('Payment each ' + per, $$(c.first), true)
        : ln.type === 'linear' ? row('First payment', $$(c.first), true) + row('Last payment', $$(c.last))
        : row('Interest each ' + per, $$(c.periodInt), true) + row('Final payment (interest + principal)', $$(c.last))) +
      row('Number of payments', fmt(c.N, 0)) + row('Total interest', $$(c.interest), true) + row('Total paid', $$(c.total)) + '</table>';
    h += '<details class="sched"><summary>Payment schedule (' + c.N + ' payments)</summary><table class="mt sch"><tr><td>#</td><td>Payment</td><td>Interest</td><td>Principal</td><td>Balance</td></tr>' +
      c.rows.map(function (x) { return '<tr><td>' + x[0] + '</td><td>' + $$(x[1]) + '</td><td>' + $$(x[2]) + '</td><td>' + $$(x[3]) + '</td><td>' + $$(x[4]) + '</td></tr>'; }).join('') + '</table></details>' +
      '<p class="small">' + (c.flat
        ? 'Flat rate: interest = amount × rate × years, charged on the original amount even as you repay, so the true cost (EIR) is about double the flat rate. The schedule splits interest evenly; banks often use the Rule of 78 instead, which only matters if you repay early.'
        : 'Interest each period = balance × rate ÷ payments per year.') + ' Figures are unrounded estimates; your bank may round each payment.</p>' +
      (ln.type !== 'simple' ? '<div class="actions"><button type="button" class="btn grow" data-act2="ln-tosub">🔁 Track in Subscriptions</button></div>' : '');
    return h;
  }

  // ---------- Save to Notes: a plain-text summary of the open tool ----------
  function stampNow() {
    var d = new Date();
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function summary() {
    var t = '', L = [], money = function (v) { return fmt(v, 2); };
    if (tool === 'calc') {
      t = 'Calculations';
      L = tape.slice(0, 15).reverse().map(function (x) { return groupExpr(x.e) + ' = ' + fmt(x.r); });
      if (!L.length) return null;
    } else if (tool === 'subs') {
      t = 'Subscriptions';
      var smo = 0;
      L = subs.map(function (s) { var v = toSGD(+s.amt, s.ccy); if (isFinite(v)) smo += v * perMo(s.every); var line = s.name + (s.cat ? ' [' + s.cat + ']' : '') + ': ' + cash(+s.amt, s.ccy) + shortOf(s.every) + ', renews ' + dayLabel(nextDue(s)).split(' · ')[0] + (s.note ? ' (' + s.note + ')' : '');
        if ((s.srcs || []).length) line += '\n   ' + srcText(s);
        if (s.shared && (s.people || []).length) { var sh = shares(s), due = nextDue(s); line += '\n   ' + sh.people.map(function (p) { return p.name + ' ' + cash(p.amt, s.ccy) + (p.paid === due ? ' ✓' : ''); }).join(', ') + (s.me === false ? '' : ', you ' + cash(sh.mine, s.ccy)); }
        return line; });
      if (!L.length) return null;
      L.push('', 'Total: ' + cash(smo, 'SGD') + ' a month, ' + cash(smo * 12, 'SGD') + ' a year');
    } else if (tool === 'fx') {
      var v = usdValues(), amt = parseNum(fxAmt);
      if (!isFinite(amt) || !v.u[fxFrom]) return null;
      t = 'FX: ' + fmt(amt, 2) + ' ' + fxFrom;
      L.push(fmt(amt, 2) + ' ' + fxFrom + ' =');
      ORDER.filter(function (c) { return v.u[c] && c !== fxFrom; }).forEach(function (c) { L.push('  ' + c + ' ' + fmt(amt * v.u[fxFrom] / v.u[c], NODEC[c] ? 0 : 2)); });
      L.push('—', 'Mid rates, delayed' + (v.when ? ' (' + v.when + ' SGT)' : ''));
    } else if (tool === 'tvm') {
      t = 'TVM';
      L = ['N: ' + tvm.N, 'I/Y: ' + tvm.IY + '% a year', 'PV: ' + tvm.PV, 'PMT: ' + tvm.PMT, 'FV: ' + tvm.FV, 'Payments a year: ' + tvm.PY + (tvm.BEGIN ? ', at start of period' : ', at end of period')];
    } else if (tool === 'rates') {
      var r = parseNum(rt.rate) / 100, rc = toCont(r, rt.from), fname = FREQ.filter(function (x) { return x[0] === rt.from; })[0][1];
      t = 'Rates: ' + rt.rate + '% ' + fname.toLowerCase();
      L.push('Rate: ' + rt.rate + '% ' + fname.toLowerCase(), 'Equivalent:');
      FREQ.forEach(function (x) { if (x[0] !== rt.from) L.push('  ' + x[1] + ' ' + fmt(fromCont(rc, x[0]) * 100, 4) + '%'); });
      var T = parseNum(rt.tenor) / (rt.tunit === 'd' ? 365 : rt.tunit === 'm' ? 12 : 1), A = parseNum(rt.amt);
      if (T > 0) { var tot = Math.exp(rc * T) - 1; L.push('—', 'Over ' + rt.tenor + ' ' + ({ d: 'days', m: 'months', y: 'years' })[rt.tunit] + ': ' + fmt(tot * 100, 4) + '% compounded (simple ' + fmt(r * T * 100, 4) + '%)'); if (A) L.push(fmt(A, 0) + ' grows to ' + money(A * (1 + tot))); }
      var dv = parseNum(rt.notional) * parseNum(rt.dur) * 0.0001;
      if (isFinite(dv)) L.push('—', 'DV01: notional ' + rt.notional + ', duration ' + rt.dur + ' = ' + money(dv) + ' per bp; ' + rt.move + 'bp = ' + money(dv * parseNum(rt.move)));
      var b = bond(parseNum(rt.cpn) / 100, parseNum(rt.yrs), +rt.bfreq, parseNum(rt.yld) / 100);
      if (isFinite(b.price)) L.push('Bond ' + rt.cpn + '% ' + rt.yrs + 'y at ' + rt.yld + '%: price ' + fmt(b.price, 4) + ', mod. duration ' + fmt(b.mod, 3));
    } else if (tool === 'pct') {
      var a = parseNum(pc.a), b2 = parseNum(pc.b), d = b2 - a, yrs = parseNum(pc.yrs);
      if (!isFinite(a) || !isFinite(b2)) return null;
      t = '% change ' + pc.a + ' → ' + pc.b;
      L = ['From ' + pc.a + ' to ' + pc.b, 'Change: ' + fmt(d), '% change: ' + fmt(d / a * 100, 4) + '%', 'In bp: ' + fmt(d * 100, 2) + 'bp', 'In pips: ' + fmt(d * (pc.jpy ? 100 : 10000), 1)];
      if (yrs > 0) L.push('CAGR over ' + pc.yrs + 'y: ' + fmt((Math.pow(b2 / a, 1 / yrs) - 1) * 100, 4) + '%');
    } else if (tool === 'loan') {
      var c = lnCalc(); if (!c || c.err) return null;
      var label = LN_TYPES.filter(function (x) { return x[0] === ln.type; })[0][1], units = { d: 'days', m: 'months', y: 'years' }[ln.unit];
      var per = { '12': 'month', '4': 'quarter', '2': 'half-year', '1': 'year' }[ln.freq];
      t = 'Loan: ' + ln.amt + ' at ' + ln.rate + '%';
      L = [label, 'Amount: ' + ln.amt, 'Rate: ' + ln.rate + '%' + (ln.type === 'flat' ? ' flat' : ' a year'),
           'Tenor: ' + ln.tenor + ' ' + units + (ln.type === 'simple' ? ', ACT/' + ln.basis : ', ' + ({ '12': 'monthly', '4': 'quarterly', '2': 'semi-annual', '1': 'annual' })[ln.freq]), '—'];
      if (c.simple) L.push('Days: ' + fmt(c.days, 0), 'Interest at maturity: ' + money(c.interest), 'Total repaid: ' + money(c.total));
      else {
        if (c.flat || ln.type === 'annuity') L.push('Payment each ' + per + ': ' + money(c.first));
        else if (ln.type === 'linear') L.push('First payment: ' + money(c.first), 'Last payment: ' + money(c.last));
        else L.push('Interest each ' + per + ': ' + money(c.periodInt), 'Final payment: ' + money(c.last));
        L.push('Number of payments: ' + c.N, 'Total interest: ' + money(c.interest), 'Total paid: ' + money(c.total));
        if (c.flat) L.push('EIR (reducing balance): ' + fmt(c.eir, 2) + '%');
      }
    } else if (tool === 'sgtax') {
      var x = sgCalc(), $$ = function (v) { return '$' + fmt(v, 0); };
      t = 'Tax & CPF estimate';
      L = ['Salary: ' + $$(x.S) + ' a month × ' + x.M, 'Bonus: ' + $$(x.B), '—', 'Income: ' + $$(x.gross), 'Your CPF: ' + $$(x.empCPF) + ' (employer ' + $$(x.erCPF) + ')',
           'Chargeable income: ' + $$(x.ci), 'Income tax: ' + $$(x.tax) + ' (effective ' + fmt(x.gross ? x.tax / x.gross * 100 : 0, 1) + '%, top rate ' + fmt(x.marginal, 1) + '%)',
           'Take-home: ' + $$(x.net) + ' a year (' + $$(x.net / (x.M || 12)) + ' a month)', '—', 'Estimate: IRAS resident rates, CPF 2026, age 55 and below'];
    } else if (tool === 'pace') {
      var U = pace.unit, dd = parseFloat(pace.dist), tt = toSec(pace.time), ps = paceSec();
      t = 'Run: ' + (dd > 0 ? fmt(dd, 2) + ' ' + U : 'pace');
      if (dd > 0) L.push('Distance: ' + fmt(dd, 3) + ' ' + U);
      if (tt > 0) L.push('Time: ' + hms(tt, tt >= 3600));
      if (ps > 0) L.push('Pace: ' + hms(ps) + ' /' + U, 'Speed: ' + fmt(3600 / ps, 2) + (U === 'km' ? ' km/h' : ' mph'));
      if (!L.length) return null;
    }
    return { title: t, body: L.join('\n') + '\n\n[Saved ' + stampNow() + ']' };
  }


  // ---------- subscriptions ----------
  // Recurring payments, totalled per month and per year in SGD. Saved with the rest of your data (encrypted);
  // renewals can show in the Calendar under Bills.
  var subs = [], onSubs = function () {}, sd = null, sv = '', subDel = '', subCat = 'all', subSort = 'next';
  var SORTS = [['next', 'Next renewal'], ['hi', 'Cost: high to low'], ['lo', 'Cost: low to high'], ['name', 'Name A–Z']];
  var getCats = function () { return []; }, addCat = null, onTool = null;   // onTool: tells the app which tool is showing   // categories shared with Notes (set by the app)
  var EVERY = [['w', 'Weekly'], ['m', 'Monthly'], ['q', 'Quarterly'], ['h', 'Half-yearly'], ['y', 'Yearly']];
  var PER_MONTH = { w: 52 / 12, m: 1, q: 1 / 3, h: 1 / 6, y: 1 / 12 };
  var EVERY_SHORT = { w: '/wk', m: '/mo', q: '/qtr', h: '/6mo', y: '/yr' };
  var UNIT = { d: ['day', 'days', 'd'], w: ['week', 'weeks', 'wk'], m: ['month', 'months', 'mo'], y: ['year', 'years', 'yr'] };
  function custom(e) { var m = /^c(\d+)([dwmy])$/.exec(e || ''); return m ? { n: +m[1], u: m[2] } : null; }
  function perMo(e) {   // how many times a month it's paid
    var c = custom(e); if (!c) return PER_MONTH[e] || 0;
    return (c.u === 'd' ? 365.25 / 12 : c.u === 'w' ? 52 / 12 : c.u === 'm' ? 1 : 1 / 12) / c.n;
  }
  function shortOf(e) { var c = custom(e); return c ? '/' + c.n + UNIT[c.u][2] : EVERY_SHORT[e] || ''; }
  function perWord(e) {
    var c = custom(e); if (c) return 'every ' + c.n + ' ' + UNIT[c.u][1];
    return 'a ' + ({ w: 'week', m: 'month', q: 'quarter', h: 'half-year', y: 'year' })[e];
  }
  var FREQ_EVERY = { '12': 'm', '4': 'q', '2': 'h', '1': 'y' }, EVERY_FREQ = { m: '12', q: '4', h: '2', y: '1' };
  var LOAN_TYPES = [['annuity', 'Amortising, equal instalments (home loan)'], ['flat', 'Flat rate (car loan)'], ['linear', 'Amortising, equal principal'], ['bullet', 'Non-amortising (interest only, principal at end)']];
  function isoOf(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function dateOf(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]) : null; }
  function stepDate(iso, every, anchor) {   // one billing period later; month steps keep the original day (31st -> last day of shorter months)
    var d = dateOf(iso); if (!d) return iso;
    var cu = custom(every);
    if (every === 'w' || (cu && (cu.u === 'w' || cu.u === 'd'))) { d.setDate(d.getDate() + (cu ? cu.n * (cu.u === 'w' ? 7 : 1) : 7)); return isoOf(d); }
    var add = cu ? cu.n * (cu.u === 'y' ? 12 : 1) : every === 'q' ? 3 : every === 'h' ? 6 : every === 'y' ? 12 : 1, y = d.getFullYear(), m = d.getMonth() + add, day = anchor || d.getDate();
    var last = new Date(y, m + 1, 0).getDate();
    return isoOf(new Date(y, m, Math.min(day, last)));
  }
  function nextDue(s) {   // the next renewal on or after today
    var today = isoOf(new Date()), n = s.next, guard = 0;
    while (n && n < today && guard++ < 1000) n = stepDate(n, s.every, s.day);
    return s.end && n > s.end ? '' : n;   // a loan that's paid off has no next payment
  }
  function renewals(s, lo, hi) {   // renewal dates from lo to hi (ISO), for the Calendar
    var out = [], n = s.next, guard = 0;
    if (!n) return out;
    while (n < lo && guard++ < 2000) n = stepDate(n, s.every, s.day);
    while (n <= hi && (!s.end || n <= s.end) && guard++ < 2000) { out.push(n); n = stepDate(n, s.every, s.day); }
    return out;
  }
  // ---- loans (car, home…): the Interest calculator's schedule, laid on real payment dates ----
  function loanState(s) {
    var c = s.loan && lnCalc(s.loan);
    if (!c || c.err || !c.rows || !c.rows.length) return null;
    var today = isoOf(new Date()), d = s.next, k = 0, dates = [];
    for (var i = 0; i < c.N; i++) { dates.push(d); if (d < today) k = i + 1; d = stepDate(d, s.every, s.day); }
    var left = c.rows.slice(k);
    return { c: c, N: c.N, paid: k, dates: dates, end: dates[dates.length - 1], next: left.length ? left[0][1] : 0,
      balance: k ? c.rows[k - 1][4] : parseNum(s.loan.amt), intLeft: left.reduce(function (t, x) { return t + x[2]; }, 0),
      paidOff: !left.length };
  }
  function syncLoan(s) {   // the amount due is the next instalment (it changes on equal-principal loans; 0 once paid off)
    var st = s.loan && loanState(s); if (!st) return s;
    s.amt = +st.next.toFixed(2); s.end = st.end; s.every = FREQ_EVERY[s.loan.freq] || 'm';
    return s;
  }
  // Shared plans: people with an amount pay that; the rest (and you, if you use it) split what's left equally.
  function shares(s) {
    var amt = +s.amt || 0, ppl = s.shared ? (s.people || []) : [], fixed = 0, n = s.me === false ? 0 : 1;
    ppl.forEach(function (p) { var a = parseNum(p.amt); if (isFinite(a) && a >= 0) fixed += a; else n++; });
    var each = n ? Math.max(0, amt - fixed) / n : 0;
    var list = ppl.map(function (p) { var a = parseNum(p.amt); return { name: p.name, amt: isFinite(a) && a >= 0 ? a : each, paid: p.paid }; });
    var others = list.reduce(function (t, p) { return t + p.amt; }, 0);
    return { people: list, mine: Math.max(0, amt - others), others: others };
  }
  // Other sources pay part of your share each time: a fixed amount, or (left blank) whatever is left.
  function sources(s) {
    var mine = shares(s).mine, list = s.srcs || [], left = mine, blanks = 0;
    var out = list.map(function (x) { var a = parseNum(x.amt); return { name: x.name, fixed: isFinite(a) && a >= 0 ? a : null }; });
    out.forEach(function (x) { if (x.fixed == null) blanks++; else { x.amt = Math.min(x.fixed, left); left -= x.amt; } });
    out.forEach(function (x) { if (x.fixed == null) x.amt = blanks ? left / blanks : 0; });
    if (blanks) left = 0;
    var total = out.reduce(function (t, x) { return t + x.amt; }, 0);
    return { list: out, total: total, cash: Math.max(0, mine - total), mine: mine };
  }
  function srcText(s) {   // "CPF OA S$1,200.00 · cash S$614.68"
    var sr = sources(s); if (!sr.list.length) return '';
    return sr.list.map(function (x) { return x.name + ' ' + money(x.amt, s.ccy); }).join(' · ') + (sr.cash > 0.005 ? ' · cash ' + money(sr.cash, s.ccy) : '');
  }
  function toSGD(amt, ccy) {
    if (ccy === 'SGD') return amt;
    var u = usdValues().u;
    return u[ccy] && u.SGD ? amt * u[ccy] / u.SGD : NaN;
  }
  function cash(v, ccy) { return money(v, ccy); }
  function money(v, ccy) { return (ccy === 'SGD' ? 'S$' : ccy === 'USD' ? 'US$' : ccy + ' ') + fmt(v, NODEC[ccy] ? 0 : 2); }
  function dayLabel(iso) {
    var d = dateOf(iso); if (!d) return '';
    var days = Math.round((d - dateOf(isoOf(new Date()))) / 864e5);
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' + (days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'in ' + days + 'd');
  }
  function draftOf(se) {
    return Object.assign({}, se, { amt: fmt(se.amt, NODEC[se.ccy] ? 0 : 2), next: se.loan ? se.next : nextDue(se), me: se.me !== false,
      isLoan: !!se.loan, loan: Object.assign({}, se.loan || newLoan()), cn: custom(se.every) ? String(custom(se.every).n) : '', cu: custom(se.every) ? custom(se.every).u : 'w',
      people: (se.people || []).map(function (p) { return { name: p.name, amt: p.amt || '', paid: p.paid || '' }; }),
      hasSrc: !!(se.srcs || []).length, srcs: (se.srcs || []).map(function (x) { return { name: x.name, amt: x.amt || '' }; }) });
  }

  // ---- one subscription, read only (Edit to change it) ----
  function loanViewHTML(s) {
    var st = loanState(s), L = s.loan, row = function (k, v) { return '<tr><td>' + k + '</td><td>' + v + '</td></tr>'; };
    var h = '<div class="subview"><div class="svh"><b>' + esc(s.name) + '</b>' + (s.cat ? '<span class="sct">' + esc(s.cat) + '</span>' : '') + '<span class="svk">LOAN</span></div>';
    if (!st) return h + '<p class="err">These loan details don\'t work out. Tap Edit to fix them.</p></div><div class="actions"><button type="button" class="btn primary grow" data-act2="sub-edit">Edit</button><button type="button" class="btn" data-act2="sub-back">Back</button></div>';
    var pc = st.N ? st.paid / st.N * 100 : 0, typ = LOAN_TYPES.filter(function (t) { return t[0] === L.type; })[0];
    h += '<div class="lprog"><div style="width:' + pc.toFixed(1) + '%"></div></div>' +
      '<div class="lprogt"><span>' + st.paid + ' of ' + st.N + ' payments made</span><span>' + Math.round(pc) + '%</span></div>' +
      '<table class="mt">' +
      (st.paidOff ? row('Status', '<b>Paid off ✓</b>') : row('Next payment', '<b>' + money(st.next, s.ccy) + '</b> · ' + esc(dayLabel(nextDue(s))))) +
      (st.paidOff ? '' : (function () { var sr = sources(s); return sr.list.length ? sr.list.map(function (y) { return row('From ' + esc(y.name), money(y.amt, s.ccy)); }).join('') + row('From cash', '<b>' + money(sr.cash, s.ccy) + '</b>') : ''; })() + '') +
      row('Owed now', money(st.balance, s.ccy)) +
      row('Interest still to pay', money(st.intLeft, s.ccy)) +
      row('Last payment', esc(dayLabel(st.end).split(' · ')[0]) + ' ' + st.end.slice(0, 4)) + '</table>' +
      '<div class="svsec">The loan</div><table class="mt">' +
      row('Amount borrowed', money(parseNum(L.amt), s.ccy)) +
      row('Rate', fmt(parseNum(L.rate), 2) + '% a year' + (st.c.flat ? ' flat (EIR ≈ ' + fmt(st.c.eir, 2) + '%)' : '')) +
      row('Type', typ ? typ[1] : L.type) +
      row('Tenor', esc(L.tenor) + (L.unit === 'y' ? ' years' : ' months') + ', paid ' + perWord(s.every).replace(/^a /, 'every ')) +
      row('First payment', esc(dayLabel(s.next).split(' · ')[0]) + ' ' + s.next.slice(0, 4)) +
      row('Total interest', money(st.c.interest, s.ccy)) + row('Total repaid', money(st.c.total, s.ccy)) + '</table>';
    if (s.note) h += '<div class="svsec">Note</div><div class="svnote">' + esc(s.note) + '</div>';
    return h + '</div><div class="actions"><button type="button" class="btn primary grow" data-act2="sub-edit">Edit</button>' +
      '<button type="button" class="btn" data-act2="sub-calc">Schedule</button><button type="button" class="btn" data-act2="sub-back">Back</button></div>';
  }
  function subViewHTML(s) {
    if (s.loan) return loanViewHTML(s);
    var sh = shares(s), due = nextDue(s), after = stepDate(due, s.every, s.day), vm = toSGD(sh.mine, s.ccy) * perMo(s.every);
    var row = function (k, v) { return '<tr><td>' + k + '</td><td>' + v + '</td></tr>'; };
    var h = '<div class="subview"><div class="svh"><b>' + esc(s.name) + '</b>' + (s.cat ? '<span class="sct">' + esc(s.cat) + '</span>' : '') + '</div>' +
      '<table class="mt">' + row('Price', '<b>' + money(+s.amt, s.ccy) + '</b> ' + perWord(s.every)) +
      (s.shared && sh.people.length ? row('Your share', money(sh.mine, s.ccy) + ' ' + perWord(s.every)) : '') +
      (function () { var sr = sources(s); return sr.list.length ? sr.list.map(function (y) { return row('From ' + esc(y.name), money(y.amt, s.ccy)); }).join('') + row('From cash', '<b>' + money(sr.cash, s.ccy) + '</b>') : ''; })() +
      ((s.every !== 'm' || s.ccy !== 'SGD') && isFinite(vm) ? row('Monthly (SGD)', '≈ ' + money(vm, 'SGD')) : '') +
      row('Next renewal', esc(dayLabel(due))) + row('After that', esc(dayLabel(after).split(' · ')[0])) +
      row('In Calendar', s.cal === false ? 'No' : 'Yes') + '</table>';
    if (s.shared && sh.people.length) {
      h += '<div class="svsec">Shared with · paid for ' + esc(dayLabel(due).split(' · ')[0]) + '</div><table class="mt">' +
        sh.people.map(function (p) { return '<tr><td>' + esc(p.name) + '</td><td>' + money(p.amt, s.ccy) + '</td><td class="' + (p.paid === due ? 'up' : 'muted') + '">' + (p.paid === due ? '✓ Paid' : 'Not yet') + '</td></tr>'; }).join('') +
        (s.me === false ? '' : '<tr><td>You</td><td>' + money(sh.mine, s.ccy) + '</td><td></td></tr>') + '</table>';
    }
    if (s.note) h += '<div class="svsec">Note</div><div class="svnote">' + esc(s.note) + '</div>';
    return h + '</div><div class="actions"><button type="button" class="btn primary grow" data-act2="sub-edit">Edit</button><button type="button" class="btn" data-act2="sub-back">Back</button></div>';
  }

  // ---- note box formatting (same markers as Notes: • 1. ☐ ☑) ----
  var NLIST = /^(\s*)(• |(\d+)\. |☐ |☑ )?(.*)$/;
  function noteBox() { return document.getElementById('sb-note'); }
  function noteSet(ta, v, caret) { ta.value = v; ta.focus(); try { ta.setSelectionRange(caret, caret); } catch (x) {} if (sd) sd.note = v; }
  function noteLines(ta) { var v = ta.value, a = ta.selectionStart, b = ta.selectionEnd, s = v.lastIndexOf('\n', a - 1) + 1, e = v.indexOf('\n', b); if (e < 0) e = v.length; return [s, e]; }
  function noteFmt(kind) {
    var ta = noteBox(); if (!ta) return;
    var v = ta.value, r = noteLines(ta), pos = ta.selectionStart;
    if (kind === 'time') {
      var d = new Date(), t = '[' + d.getDate() + ' ' + d.toLocaleDateString('en-GB', { month: 'short' }) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + '] ';
      if (pos > 0 && v[pos - 1] !== '\n') t = '\n' + t;
      return noteSet(ta, v.slice(0, pos) + t + v.slice(ta.selectionEnd), pos + t.length);
    }
    if (kind === 'line') { var dl = (pos > 0 && v[pos - 1] !== '\n' ? '\n' : '') + '———————————\n'; return noteSet(ta, v.slice(0, pos) + dl + v.slice(ta.selectionEnd), pos + dl.length); }
    var lines = v.slice(r[0], r[1]).split('\n'), n = 1, out;
    if (kind === 'tick') {
      out = lines.map(function (l) { var m = NLIST.exec(l); return m[2] === '☐ ' ? m[1] + '☑ ' + m[4] : m[2] === '☑ ' ? m[1] + '☐ ' + m[4] : m[1] + '☐ ' + (m[2] || '') + m[4]; }).join('\n');
      return noteSet(ta, v.slice(0, r[0]) + out + v.slice(r[1]), Math.min(pos + (out.length - (r[1] - r[0])), r[0] + out.length));
    }
    var same = lines.every(function (l) { var m = NLIST.exec(l); return kind === 'bullet' ? m[2] === '• ' : kind === 'num' ? !!m[3] : (m[2] === '☐ ' || m[2] === '☑ '); });
    out = lines.map(function (l) {
      var m = NLIST.exec(l);
      if (same) return m[1] + m[4];   // tapping again removes the markers
      return m[1] + (kind === 'bullet' ? '• ' : kind === 'num' ? (n++) + '. ' : (m[2] === '☑ ' ? '☑ ' : '☐ ')) + m[4];
    }).join('\n');
    noteSet(ta, v.slice(0, r[0]) + out + v.slice(r[1]), r[0] + out.length);
  }
  function noteEnter(e) {   // return on a list line starts the next item; return on an empty item ends the list
    if (e.target.id !== 'sb-note' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    var ta = e.target, v = ta.value, a = ta.selectionStart;
    if (a !== ta.selectionEnd) return;
    var s = v.lastIndexOf('\n', a - 1) + 1, m = NLIST.exec(v.slice(s, a));
    if (!m[2]) return;
    e.preventDefault();
    if (!m[4].trim()) return noteSet(ta, v.slice(0, s) + m[1] + v.slice(a), s + m[1].length);
    var ins = '\n' + m[1] + (m[3] ? (+m[3] + 1) + '. ' : m[2] === '☑ ' ? '☐ ' : m[2]);
    noteSet(ta, v.slice(0, a) + ins + v.slice(a), a + ins.length);
  }
  function subsHTML() {
    subs.forEach(syncLoan);
    if (sd) return subFormHTML();
    if (sv) { var vs = subs.filter(function (s) { return s.id === sv; })[0]; if (vs) return subViewHTML(vs); sv = ''; }
    var used = [];
    getCats().concat(subs.map(function (s) { return s.cat; })).forEach(function (c) { if (c && used.indexOf(c) < 0 && subs.some(function (s) { return s.cat === c; })) used.push(c); });
    if (subCat !== 'all' && subCat !== '' && used.indexOf(subCat) < 0) subCat = 'all';
    var anyNone = subs.some(function (s) { return !s.cat; });
    var bar = used.length ? '<div class="subcats">' + [['all', 'All']].concat(used.map(function (c) { return [c, c]; }), anyNone ? [['', 'Other']] : []).map(function (c) {
      return '<button type="button" class="chip" data-subcat="' + esc(c[0]) + '" aria-pressed="' + (subCat === c[0]) + '">' + esc(c[1]) + '</button>';
    }).join('') + '</div>' : '';
    var list = subs.filter(function (s) { return subCat === 'all' || (s.cat || '') === subCat; })
      .map(function (s) { var m = toSGD(sources(s).cash, s.ccy) * perMo(s.every); return { s: s, n: nextDue(s), m: isFinite(m) ? m : 0 }; });
    var byNext = function (a, b) { var x = a.n || '~', y = b.n || '~'; return x < y ? -1 : x > y ? 1 : 0; };
    list.sort(subSort === 'hi' ? function (a, b) { return b.m - a.m; } : subSort === 'lo' ? function (a, b) { return a.m - b.m; }
      : subSort === 'name' ? function (a, b) { return a.s.name.localeCompare(b.s.name); }
      : subSort === 'cat' ? function (a, b) { return (a.s.cat || '~').localeCompare(b.s.cat || '~') || byNext(a, b); } : byNext);
    var slice = {}, mo = 0, back = 0, full = 0, missing = 0, other = 0, byWho = {};
    list.forEach(function (x) {
      var sh = shares(x.s), sr = sources(x.s), v = toSGD(sr.cash, x.s.ccy), vf = toSGD(+x.s.amt, x.s.ccy);
      if (isFinite(v)) sr.list.forEach(function (y) { var w = toSGD(y.amt, x.s.ccy) * perMo(x.s.every); other += w; byWho[y.name] = (byWho[y.name] || 0) + w; });
      if (!isFinite(v)) { missing++; return; }
      var key = subCat === 'all' ? (x.s.cat || 'Other') : x.s.name;   // pie: by category, or by subscription inside one category
      slice[key] = (slice[key] || 0) + v * perMo(x.s.every);
      mo += v * perMo(x.s.every); full += vf * perMo(x.s.every); back += toSGD(sh.others, x.s.ccy) * perMo(x.s.every);
    });
    var h = '';
    if (list.length) {
      var yours = other > 0.005 ? ' (cash)' : back > 0.005 ? ' (your share)' : '';
      var stat = function (k, v, sub) { return '<div class="ss"><span class="k">' + k + '</span><b>' + v + '</b>' + (sub ? '<span class="k2">' + sub + '</span>' : '') + '</div>'; };
      h += '<div class="subtop"><div class="subst">' +
        (subCat !== 'all' ? '<div class="ss"><span class="k">' + esc(subCat || 'Other') + '</span></div>' : '') +
        stat('Per month' + yours, money(mo, 'SGD')) + stat('Per year' + yours, money(mo * 12, 'SGD')) +
        (other > 0.005 ? stat('From CPF & others', money(other, 'SGD') + '<i>/mo</i>', Object.keys(byWho).sort(function (a, b) { return byWho[b] - byWho[a]; }).map(function (k) { return esc(k) + ' ' + money(byWho[k], 'SGD'); }).join(' · ')) : '') +
        (back > 0.005 ? stat('Others pay you', money(back, 'SGD') + '<i>/mo</i>', 'of ' + money(full, 'SGD') + ' in full') : '') +
        '</div>' + pieHTML(slice, mo) + '</div>' +
        (missing ? '<p class="small">' + missing + ' not counted: no exchange rate yet for its currency. Open the app online once.</p>' : '');
    }
    h += bar;   // category chips: under the chart, just above Add and sort
    // sort: a small icon beside Add; the select over it opens the phone's own picker
    h += '<div class="actions subact"><button type="button" class="btn primary grow" data-act2="sub-new">+ Add subscription</button>' +
      (subs.length > 1 ? '<label class="btn sortbtn' + (subSort !== 'next' ? ' on' : '') + '" aria-label="Sort: ' + SORTS.filter(function (o) { return o[0] === subSort; })[0][1] + '">⇅<select id="sbx-sort">' +
        SORTS.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === subSort ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' : '') + '</div>';
    if (list.length) {
      // on All, group by category (in your category order) with a header and subtotal; the chosen sort applies inside each group
      var grouped = subCat === 'all' && list.some(function (x) { return (x.s.cat || '') !== (list[0].s.cat || ''); });
      if (grouped) {
        // the groups follow the sort too: biggest (or smallest) monthly total, name A-Z, or the soonest renewal
        var gt = {}, gn = {};
        list.forEach(function (x, i) { var c = x.s.cat || ''; x.i = i; gt[c] = (gt[c] || 0) + x.m; var n = x.n || '~'; if (!gn[c] || n < gn[c]) gn[c] = n; });
        var gcmp = function (a, b) {
          if (subSort === 'hi') return gt[b] - gt[a];
          if (subSort === 'lo') return gt[a] - gt[b];
          if (subSort === 'name') return (a || '~').localeCompare(b || '~');
          return gn[a] < gn[b] ? -1 : gn[a] > gn[b] ? 1 : 0;
        };
        list.sort(function (a, b) { var ca = a.s.cat || '', cb = b.s.cat || ''; return ca === cb ? a.i - b.i : gcmp(ca, cb) || ca.localeCompare(cb); });
      }
      var gsum = {}; list.forEach(function (x) { gsum[x.s.cat || ''] = (gsum[x.s.cat || ''] || 0) + x.m; });
      h += '<div class="sublist">' + list.map(function (x, i) {
        var c = x.s.cat || '', head = grouped && (i === 0 || (list[i - 1].s.cat || '') !== c)
          ? '<div class="subgrp"><span>' + esc(c || 'Other') + '</span><span>' + money(gsum[c], 'SGD') + '/mo</span></div>' : '';
        return head + (function () {
        var s = x.s, v = toSGD(+s.amt, s.ccy);
        return '<button type="button" class="subrow" data-subed="' + esc(s.id) + '"><span class="sn">' + esc(s.name) + (s.cal === false ? '' : ' <span class="sc" title="In Calendar">📅</span>') + '</span>' +
          '<span class="sa">' + (s.loan && !x.n ? '—' : money(+s.amt, s.ccy) + '<i>' + shortOf(s.every) + '</i>') + '</span>' +
          '<span class="sd">' + (s.cat && subCat === 'all' && !grouped ? '<span class="sct">' + esc(s.cat) + '</span> ' : '') + (s.loan ? (x.n ? 'Payment ' + esc(dayLabel(x.n)) + (function () { var st = loanState(s); return st ? ' · ' + (st.N - st.paid) + ' left' : ''; })() : 'Paid off ✓') : 'Renews ' + esc(dayLabel(x.n))) + '</span>' +
          '<span class="sm">' + (isFinite(v) && s.every !== 'm' ? '≈ ' + money(v * perMo(s.every), 'SGD') + '/mo' : s.ccy !== 'SGD' && isFinite(v) ? '≈ ' + money(v, 'SGD') : '') + '</span>' +
          ((s.srcs || []).length && !(s.loan && !x.n) ? '<span class="sp src">💳 ' + esc(srcText(s)) + '</span>' : '') +
          (s.shared && (s.people || []).length ? (function () {
            var sh = shares(s), due = nextDue(s), np = sh.people.filter(function (p) { return p.paid === due; }).length;
            return '<span class="sp">👥 ' + esc(sh.people.map(function (p) { return p.name; }).join(', ')) + (s.me === false ? '' : ' + you') + '</span>' +
              '<span class="sm">you ' + money(sh.mine, s.ccy) + ' · paid ' + np + '/' + sh.people.length + '</span>';
          })() : '') + '</button>';
      })(); }).join('') + '</div>' +
        '<p class="small">Totals in SGD; other currencies use the ticker\'s latest rates. Weekly is counted as 52 a year.</p>';
    } else if (subs.length) {
      h += '<p class="small">Nothing in ' + esc(subCat || 'Other') + '.</p>';
    } else {
      h += '<p class="small">List your recurring payments (streaming, gym, phone, cloud storage, insurance…) to see what they cost each month and year, and when each one renews.</p>';
    }
    return h;
  }
  var PIE = ['#ffa21f', '#5fd0e8', '#c792ff', '#ff6b6b', '#7ee787', '#f2cc60', '#ff9bd2', '#8ab4f8', '#d0a070', '#9aa0a6'];
  function pieColour(key, i) {   // the same colour for a category every time (its place in your category list)
    if (subCat !== 'all') return PIE[i % PIE.length];
    var k = getCats().indexOf(key);
    return key === 'Other' ? '#6b6b6b' : PIE[(k >= 0 ? k : 8 + i) % PIE.length];
  }
  function pieHTML(slice, total) {   // a donut of monthly cost, with a short legend
    var keys = Object.keys(slice).filter(function (k) { return slice[k] > 0; }).sort(function (a, b) { return slice[b] - slice[a]; });
    if (!keys.length || !(total > 0)) return '<div class="subpie"></div>';
    var C = 2 * Math.PI * 15.9155, off = 0, arcs = '';   // circumference 100: dash lengths are percentages
    keys.forEach(function (k, i) {
      var pc = slice[k] / total * 100;
      arcs += '<circle r="15.9155" cx="21" cy="21" fill="none" stroke="' + pieColour(k, i) + '" stroke-width="7" stroke-dasharray="' + pc.toFixed(3) + ' ' + (100 - pc).toFixed(3) + '" stroke-dashoffset="' + (25 - off).toFixed(3) + '"/>';
      off += pc;
    });
    var shown = keys.slice(0, 6), rest = keys.slice(6).reduce(function (t, k) { return t + slice[k]; }, 0);
    return '<div class="subpie"><svg viewBox="0 0 42 42" aria-hidden="true">' + arcs + '</svg><div class="lg">' +
      shown.map(function (k, i) { return '<span><i style="background:' + pieColour(k, i) + '"></i><em>' + esc(k) + '</em>' + Math.round(slice[k] / total * 100) + '%</span>'; }).join('') +
      (rest ? '<span><i style="background:#444"></i><em>Others</em>' + Math.round(rest / total * 100) + '%</span>' : '') + '</div></div>';
  }
  function newLoan() { return { amt: '', rate: '', tenor: '', unit: 'y', freq: '12', type: 'annuity', basis: '365' }; }
  function loanFormHTML() {
    var L = sd.loan, opt = function (list, v) { return list.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === v ? ' selected' : '') + '>' + o[1] + '</option>'; }).join(''); };
    return '<div class="subppl"><div class="two"><label>Amount borrowed<input id="sb-l-amt" inputmode="decimal" value="' + esc(L.amt) + '" placeholder="e.g. 80,000"></label>' +
      '<label>Rate % a year<input id="sb-l-rate" inputmode="decimal" value="' + esc(L.rate) + '" placeholder="e.g. 2.78"></label></div>' +
      '<div class="two"><label>Tenor<span class="solve"><input id="sb-l-tenor" inputmode="decimal" value="' + esc(L.tenor) + '" placeholder="7"><select id="sb-l-unit">' + opt([['y', 'years'], ['m', 'months']], L.unit) + '</select></span></label>' +
      '<label>Payments<select id="sb-l-freq">' + opt([['12', 'Monthly'], ['4', 'Quarterly'], ['2', 'Half-yearly'], ['1', 'Yearly']], L.freq) + '</select></label></div>' +
      '<label>Type<select id="sb-l-type">' + opt(LOAN_TYPES, L.type) + '</select></label>' +
      '<p class="small" id="sb-lout">' + loanLine() + '</p></div>';
  }
  function loanLine() {   // live result under the loan fields
    var c = lnCalc(sd.loan);
    if (!c) return 'Enter the amount, rate and tenor to work out the instalment.';
    if (c.err) return esc(c.err);
    var per = { '12': 'month', '4': 'quarter', '2': 'half-year', '1': 'year' }[sd.loan.freq];
    return 'Instalment: <b>' + money(c.first, sd.ccy) + '</b> a ' + per + (Math.abs(c.last - c.first) > 0.005 ? ' (falling to ' + money(c.last, sd.ccy) + ')' : '') +
      ' · ' + c.N + ' payments · total interest ' + money(c.interest, sd.ccy) + (c.flat ? ' · EIR ≈ ' + fmt(c.eir, 2) + '%' : '');
  }
  function subFormHTML() {
    var opt = function (list, v) { return list.map(function (o) { o = Array.isArray(o) ? o : [o, o]; return '<option value="' + o[0] + '"' + (o[0] === v ? ' selected' : '') + '>' + o[1] + '</option>'; }).join(''); };
    var cl = getCats().slice(); if (sd.cat && cl.indexOf(sd.cat) < 0) cl.push(sd.cat);
    return '<div class="f"><div class="two"><label>Name<input id="sb-name" value="' + esc(sd.name) + '" placeholder="e.g. Netflix" autocomplete="off"></label>' +
      '<label>Category<select id="sb-cat"><option value="">—</option>' + opt(cl, sd.cat || '') + (addCat ? '<option value="__new">+ New category…</option>' : '') + '</select></label></div>' +
      '<label class="chk"><input id="sb-isloan" type="checkbox"' + (sd.isLoan ? ' checked' : '') + '> This is a loan (car, home, renovation…)</label>' +
      (sd.isLoan ? loanFormHTML() +
        '<div class="two"><label>First payment<input id="sb-next" type="date" value="' + esc(sd.next) + '"></label>' +
        '<label>Currency<select id="sb-ccy">' + opt(ORDER, sd.ccy) + '</select></label></div>'
      : '<div class="two"><label>Amount<input id="sb-amt" inputmode="decimal" value="' + esc(sd.amt) + '" placeholder="0.00"></label>' +
        '<label>Currency<select id="sb-ccy">' + opt(ORDER, sd.ccy) + '</select></label></div>' +
        '<div class="two"><label>Billed<select id="sb-every">' + opt(EVERY.concat([['c', 'Custom…']]), custom(sd.every) || sd.every === 'c' ? 'c' : sd.every) + '</select>' +
          (custom(sd.every) || sd.every === 'c' ? '<span class="solve every"><span class="small">Every</span><input id="sb-cn" inputmode="numeric" value="' + esc(sd.cn || '') + '" placeholder="8">' +
            '<select id="sb-cu">' + opt([['d', 'days'], ['w', 'weeks'], ['m', 'months'], ['y', 'years']], sd.cu || 'w') + '</select></span>' : '') + '</label>' +
        '<label>Next renewal<input id="sb-next" type="date" value="' + esc(sd.next) + '"></label></div>') +
      '<label class="chk"><input id="sb-cal" type="checkbox"' + (sd.cal !== false ? ' checked' : '') + '> Show ' + (sd.isLoan ? 'payments' : 'renewals') + ' in Calendar</label>' +
      '<label class="chk"><input id="sb-shared" type="checkbox"' + (sd.shared ? ' checked' : '') + '> I manage this plan and share it</label>' +
      (sd.shared ? peopleHTML() : '') +
      '<label class="chk"><input id="sb-hassrc" type="checkbox"' + (sd.hasSrc ? ' checked' : '') + '> Part paid from CPF or other sources</label>' +
      (sd.hasSrc ? srcFormHTML() : '') +
      '<label>Note (optional)</label><div class="ntool sbtool">' + [['bullet', '•', 'Bullet list'], ['num', '1.', 'Numbered list'], ['check', '☐', 'Checklist'], ['tick', '☑', 'Tick or untick this line'], ['time', '🕐', 'Insert date and time'], ['line', '—', 'Divider']].map(function (t) {
        return '<button type="button" class="key" data-sfmt="' + t[0] + '" aria-label="' + t[2] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      '<textarea id="sb-note" class="sbnote" placeholder="e.g. paid by Visa, login details are in 1Password, cancel before the trial ends…">' + esc(sd.note || '') + '</textarea></div>' +
      '<div class="actions"><button type="button" class="btn primary grow" data-act2="sub-save">' + (sd.id ? 'Save' : 'Add') + '</button>' +
      '<button type="button" class="btn" data-act2="sub-cancel">Cancel</button>' +
      (sd.id ? '<button type="button" class="btn" data-act2="sub-del">' + (subDel === sd.id ? 'Tap again to delete' : 'Delete') + '</button>' : '') + '</div>';
  }
  function peopleHTML() {
    var sh = shares({ amt: parseNum(sd.amt) || 0, shared: true, people: sd.people, me: sd.me }), due = sd.next;
    return '<div class="subppl"><label class="chk"><input id="sb-me" type="checkbox"' + (sd.me !== false ? ' checked' : '') + '> I use it too (I take a share)</label>' +
      sd.people.map(function (p, i) {
        return '<div class="pr"><input id="sb-pn-' + i + '" value="' + esc(p.name) + '" placeholder="Name" autocomplete="off">' +
          '<input id="sb-pa-' + i + '" inputmode="decimal" value="' + esc(p.amt) + '" placeholder="' + fmt(sh.people[i].amt, 2) + '">' +
          '<label class="pp"><input id="sb-pp-' + i + '" type="checkbox"' + (p.paid && p.paid === due ? ' checked' : '') + '>Paid</label>' +
          '<button type="button" class="px" data-subrm="' + i + '" aria-label="Remove">✕</button></div>';
      }).join('') +
      '<button type="button" class="btn" data-act2="sub-addp">+ Add person</button>' +
      '<p class="small">Leave an amount blank to split equally' + (sd.me !== false ? ' (you included)' : '') + '. Your share: <b id="sb-mine">' + money(sh.mine, sd.ccy) + '</b> each time. "Paid" is for the ' + esc(dayLabel(due).split(' · ')[0]) + ' renewal; it clears when the next one comes round.</p></div>';
  }
  var SRC_NAMES = ['CPF OA', 'CPF SA', 'MediSave', 'SRS', 'Employer', 'Grant'];
  function srcFormHTML() {
    var tmp = { amt: sd.isLoan ? ((lnCalc(sd.loan) || {}).first || 0) : (parseNum(sd.amt) || 0), shared: sd.shared, people: sd.people, me: sd.me, srcs: sd.srcs, ccy: sd.ccy };
    var sr = sources(tmp);
    return '<div class="subppl">' + sd.srcs.map(function (x, i) {
        return '<div class="pr sr"><input id="sb-sn-' + i + '" list="sb-srcnames" value="' + esc(x.name) + '" placeholder="e.g. CPF OA" autocomplete="off">' +
          '<input id="sb-sa-' + i + '" inputmode="decimal" value="' + esc(x.amt) + '" placeholder="the rest">' +
          '<button type="button" class="px" data-srcrm="' + i + '" aria-label="Remove">✕</button></div>';
      }).join('') + '<datalist id="sb-srcnames">' + SRC_NAMES.map(function (n) { return '<option value="' + n + '">'; }).join('') + '</datalist>' +
      '<button type="button" class="btn" data-act2="sub-addsrc">+ Add source</button>' +
      '<p class="small">Amount each payment; leave it blank to cover the rest. You pay in cash: <b id="sb-cash">' + money(sr.cash, sd.ccy) + '</b>' + (sd.isLoan ? ' (on the first instalment)' : '') + '.</p></div>';
  }
  function cashNow() {
    var el = document.getElementById('sb-cash'); if (!el || !sd) return;
    var tmp = { amt: sd.isLoan ? ((lnCalc(sd.loan) || {}).first || 0) : (parseNum(sd.amt) || 0), shared: sd.shared, people: sd.people, me: sd.me, srcs: sd.srcs };
    el.textContent = money(sources(tmp).cash, sd.ccy);
  }
  function subSave() {
    var amt = parseNum(sd.amt), name = String(sd.name || '').trim(), lc = sd.isLoan ? lnCalc(sd.loan) : null;
    if (!name) return flash('Give it a name.');
    if (sd.isLoan) {
      if (!lc) return flash('Enter the amount borrowed, the rate and the tenor.');
      if (lc.err) return flash(lc.err);
      if (!dateOf(sd.next)) return flash('Pick the date of the first payment.');
      amt = lc.first; sd.every = FREQ_EVERY[sd.loan.freq] || 'm';
    }
    if (!isFinite(amt) || amt <= 0) return flash('Enter the amount you pay each time.');
    if (!dateOf(sd.next)) return flash('Pick the next renewal date.');
    if (!sd.isLoan && (sd.every === 'c' || custom(sd.every))) {
      var cn = Math.round(parseNum(sd.cn)), cu = UNIT[sd.cu] ? sd.cu : 'w';
      if (!(cn >= 1 && cn <= 999)) return flash('How often? Enter a number, e.g. every 8 weeks.');
      sd.every = cn === 1 && cu !== 'd' ? cu : 'c' + cn + cu;
    }
    var rec = { id: sd.id || 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name.slice(0, 60), amt: +amt.toFixed(NODEC[sd.ccy] ? 0 : 2), ccy: sd.ccy,
      every: perMo(sd.every) ? sd.every : 'm', next: sd.next, day: dateOf(sd.next).getDate(), cal: sd.cal !== false, cat: String(sd.cat || ''), note: String(sd.note || '').replace(/\s+$/, '').slice(0, 5000),
      shared: !!sd.shared, me: sd.me !== false,
      people: (sd.people || []).map(function (p) { return { name: String(p.name || '').trim().slice(0, 40), amt: String(p.amt || '').trim(), paid: p.paid || '' }; }).filter(function (p) { return p.name; }) };
    if (!rec.shared) { delete rec.people; delete rec.me; }
    var srcs = sd.hasSrc ? (sd.srcs || []).map(function (x) { return { name: String(x.name || '').trim().slice(0, 30), amt: String(x.amt || '').trim() }; }).filter(function (x) { return x.name; }) : [];
    if (srcs.length) rec.srcs = srcs;
    if (sd.isLoan) { var L = sd.loan; rec.loan = { amt: String(L.amt), rate: String(L.rate), tenor: String(L.tenor), unit: L.unit === 'm' ? 'm' : 'y', freq: EVERY_FREQ[FREQ_EVERY[L.freq]] || '12', type: L.type, basis: '365' }; syncLoan(rec); }
    subs = subs.filter(function (s) { return s.id !== rec.id; }).concat([rec]);
    sd = null; sv = rec.id; subDel = ''; onSubs(subs.slice()); draw();   // back to the read-only view
  }

  // ---------- shell ----------
  var TOOLS = [['calc', 'Calc'], ['fx', 'FX'], ['tvm', 'TVM'], ['rates', 'Rates'], ['pct', '% Chg'], ['loan', 'Interest'], ['sgtax', 'Tax'], ['pace', 'Pace'], ['subs', 'Subs']];
  function chipsHTML() {
    return TOOLS.map(function (t) { return '<button class="chip" type="button" data-tool="' + t[0] + '" aria-pressed="' + (tool === t[0]) + '">' + t[1] + '</button>'; }).join('');
  }
  function draw() {
    if (!root) return;
    var focused = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
    var pos = focused && document.activeElement.selectionStart;
    var saveBtn = onSave && !(tool === 'subs' && sd) ? '<div class="actions"><button type="button" class="btn" data-act2="tonote">📝 Save to Notes</button></div>' : '';
    root.innerHTML = '<div class="toolsbox">' + (tool === 'calc' ? calcHTML() : tool === 'fx' ? fxHTML() : tool === 'tvm' ? tvmHTML() : tool === 'rates' ? ratesHTML() : tool === 'pace' ? paceHTML() : tool === 'sgtax' ? sgHTML() : tool === 'loan' ? lnHTML() : tool === 'subs' ? subsHTML() : pcHTML()) + '<div id="tmsg" class="err" hidden></div>' + saveBtn + '</div>';
    var ch = document.getElementById('chist'); if (ch) ch.scrollTop = ch.scrollHeight;
    if (focused && document.getElementById(focused)) {   // keep typing position while results update
      var el = document.getElementById(focused); el.focus();
      try { if (pos != null) el.setSelectionRange(pos, pos); } catch (e) {}
    }
  }
  function flash(m) { var e = document.getElementById('tmsg'); if (e) { e.textContent = m; e.hidden = false; } }
  function onInput(e) {
    var id = e.target.id; if (!id) return;
    if (id === 'sbx-sort') { subSort = e.target.value; draw(); return; }
    if (id.indexOf('sb-') === 0 && sd && /^sb-p[nap]-\d+$/.test(id)) {   // a person's name, amount or paid tick
      var pi = +id.split('-')[2], pf = id.charAt(4), per = sd.people[pi]; if (!per) return;
      if (pf === 'n') per.name = e.target.value; else if (pf === 'a') { liveFormat(e.target); per.amt = e.target.value; } else per.paid = e.target.checked ? sd.next : '';
      if (pf !== 'n') { var shl = shares({ amt: parseNum(sd.amt) || 0, shared: true, people: sd.people, me: sd.me }); sd.people.forEach(function (q2, j) { var el2 = document.getElementById('sb-pa-' + j); if (el2) el2.placeholder = fmt(shl.people[j].amt, 2); }); }
      var mineEl = document.getElementById('sb-mine'); if (mineEl && pf !== 'n') mineEl.textContent = money(shares({ amt: parseNum(sd.amt) || 0, shared: true, people: sd.people, me: sd.me }).mine, sd.ccy);
      return;
    }
    if (id === 'sb-cat' && sd) {
      if (e.target.value === '__new') {
        var nc = addCat && addCat(window.prompt('New category name (also shows in Notes)') || '');
        sd.cat = nc || sd.cat || ''; draw(); return;
      }
      sd.cat = e.target.value; return;
    }
    if (id === 'sb-every' && sd) { sd.every = e.target.value; if (sd.every === 'c') { sd.cn = sd.cn || ''; sd.cu = sd.cu || 'w'; } draw(); if (sd.every === 'c') { var cn = document.getElementById('sb-cn'); if (cn) cn.focus(); } return; }
    if (id === 'sb-isloan' && sd) { sd.isLoan = e.target.checked; if (sd.isLoan && !sd.loan) sd.loan = newLoan(); draw(); return; }
    if (id.indexOf('sb-l-') === 0 && sd && sd.loan) {
      if (e.target.getAttribute('inputmode') === 'decimal') liveFormat(e.target);
      sd.loan[id.slice(5)] = e.target.value;
      var lo = document.getElementById('sb-lout'); if (lo) lo.innerHTML = loanLine();
      cashNow(); return;
    }
    if (id === 'sb-hassrc' && sd) { sd.hasSrc = e.target.checked; if (sd.hasSrc && !sd.srcs.length) sd.srcs.push({ name: sd.isLoan ? 'CPF OA' : '', amt: '' }); draw(); return; }
    if (/^sb-s[na]-\d+$/.test(id) && sd) {
      var si = +id.split('-')[2], sx = sd.srcs[si]; if (!sx) return;
      if (id.charAt(4) === 'n') sx.name = e.target.value; else { liveFormat(e.target); sx.amt = e.target.value; }
      cashNow(); return;
    }
    if (id === 'sb-shared' || id === 'sb-me') { if (sd) { sd[id.slice(3)] = e.target.checked; if (id === 'sb-shared' && sd.shared && !sd.people.length) sd.people.push({ name: '', amt: '', paid: '' }); draw(); } return; }
    if (id.indexOf('sb-') === 0) {   // form: no redraw while typing
      if (sd) { var sk = id.slice(3); sd[sk] = sk === 'cal' ? e.target.checked : e.target.value; }
      if (e.target.getAttribute('inputmode') === 'decimal') liveFormat(e.target);
      if (sd && id === 'sb-amt') cashNow();
      if (sd && sd.isLoan && id === 'sb-ccy') { var lo2 = document.getElementById('sb-lout'); if (lo2) lo2.innerHTML = loanLine(); }
      if (sd && sd.shared && (id === 'sb-amt' || id === 'sb-ccy')) { if (e.type === 'change') draw(); else { var me2 = document.getElementById('sb-mine'); if (me2) me2.textContent = money(shares({ amt: parseNum(sd.amt) || 0, shared: true, people: sd.people, me: sd.me }).mine, sd.ccy); } }
      return;
    }
    if (e.target.tagName === 'INPUT' && e.target.getAttribute('inputmode') === 'decimal') liveFormat(e.target);
    var v = e.target.value;
    if (id === 'fx-amt') fxAmt = v; else if (id === 'fx-from') fxFrom = v;
    else if (id.indexOf('tvm-') === 0) { var k = id.slice(4); if (k === 'BG') tvm.BEGIN = v === '1'; else tvm[k] = v; return; }   // TVM recalculates on Solve only
    else if (id.indexOf('rt-') === 0) rt[id.slice(3)] = v;
    else if (id.indexOf('sg-') === 0) sg[id.slice(3)] = v;
    else if (id.indexOf('ln-') === 0) ln[id.slice(3)] = v;
    else if (id === 'pc2-unit') return setUnit(v);
    else if (id.indexOf('pc2-') === 0) { var pk = id.slice(4); pace[pk] = v; if (pk === 'pace' || pk === 'speed') pace.src = pk; return; }   // recalculated on Solve
    else if (id === 'pc-jpy') pc.jpy = v === '1';
    else if (id.indexOf('pc-') === 0) pc[id.slice(3)] = v;
    else return;
    draw();
  }
  function onClick(e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.k) return press(b.dataset.k);
    if (b.dataset.solve) return tvmSolve(b.dataset.solve);
    if (b.dataset.pace) return paceSolve(b.dataset.pace);
    if (b.dataset.preset) { var km = +b.dataset.preset; pace.dist = String(+(pace.unit === 'km' ? km : km / MI).toFixed(3)); draw(); return; }
    if (b.dataset.subed) { sv = b.dataset.subed; sd = null; draw(); root.scrollIntoView && window.scrollTo(0, 0); return; }
    if (b.dataset.act2 === 'sub-edit') { var se = subs.filter(function (s) { return s.id === sv; })[0]; if (se) { sd = draftOf(se); subDel = ''; draw(); } return; }
    if (b.dataset.act2 === 'sub-calc') {   // a loan's full schedule in the Interest calculator
      var sl = subs.filter(function (x) { return x.id === sv; })[0];
      if (sl && sl.loan) { Object.keys(sl.loan).forEach(function (k) { ln[k] = String(sl.loan[k]); }); tool = 'loan'; draw(); if (onTool) onTool('loan'); }
      return;
    }
    if (b.dataset.act2 === 'ln-tosub') {   // calculator → a new loan in Subscriptions, already filled in
      var c0 = lnCalc(); if (!c0 || c0.err || c0.simple) return flash('Fill in an amortising loan first.');
      var cats = getCats(), pick = function (n) { return cats.filter(function (c) { return c.toLowerCase() === n; })[0] || ''; };
      var d1 = new Date(); d1.setMonth(d1.getMonth() + 1);
      sd = { id: '', name: ln.type === 'flat' ? 'Car loan' : ln.type === 'annuity' ? 'Home loan' : 'Loan', amt: '', ccy: 'SGD', every: FREQ_EVERY[ln.freq] || 'm', next: isoOf(d1), cal: true, note: '',
        cat: ln.type === 'flat' ? pick('car') : ln.type === 'annuity' ? pick('housing') : '', shared: false, me: true, people: [], isLoan: true, hasSrc: false, srcs: [],
        loan: { amt: ln.amt, rate: ln.rate, tenor: ln.tenor, unit: ln.unit === 'm' ? 'm' : 'y', freq: FREQ_EVERY[ln.freq] ? ln.freq : '12', type: ln.type === 'simple' ? 'annuity' : ln.type, basis: '365' } };
      sv = ''; subDel = ''; tool = 'subs'; draw(); if (onTool) onTool('subs');
      var fn = document.getElementById('sb-next'); if (fn) fn.scrollIntoView({ block: 'center' });
      return;
    }
    if (b.dataset.act2 === 'sub-back') { sv = ''; draw(); return; }
    if (b.dataset.sfmt) { noteFmt(b.dataset.sfmt); return; }
    if (b.dataset.act2 === 'sub-new') { sv = ''; sd = { id: '', name: '', amt: '', ccy: 'SGD', every: 'm', next: isoOf(new Date()), cal: true, note: '', cat: subCat === 'all' ? '' : subCat, shared: false, me: true, people: [], isLoan: false, loan: newLoan(), hasSrc: false, srcs: [] }; subDel = ''; draw(); var nm = document.getElementById('sb-name'); if (nm) nm.focus(); return; }
    if (b.dataset.subcat != null) { subCat = b.dataset.subcat; draw(); return; }
    if (b.dataset.act2 === 'sub-addp') { sd.people.push({ name: '', amt: '', paid: '' }); draw(); var pn = document.getElementById('sb-pn-' + (sd.people.length - 1)); if (pn) pn.focus(); return; }
    if (b.dataset.act2 === 'sub-addsrc') { sd.srcs.push({ name: '', amt: '' }); draw(); var sn = document.getElementById('sb-sn-' + (sd.srcs.length - 1)); if (sn) sn.focus(); return; }
    if (b.dataset.srcrm) { sd.srcs.splice(+b.dataset.srcrm, 1); if (!sd.srcs.length) sd.hasSrc = false; draw(); return; }
    if (b.dataset.subrm) { sd.people.splice(+b.dataset.subrm, 1); draw(); return; }
    if (b.dataset.act2 === 'sub-cancel') { sd = null; subDel = ''; draw(); return; }
    if (b.dataset.act2 === 'sub-save') return subSave();
    if (b.dataset.act2 === 'sub-del') { if (subDel !== sd.id) { subDel = sd.id; draw(); return; } var did = sd.id; subs = subs.filter(function (s) { return s.id !== did; }); sd = null; sv = ''; subDel = ''; onSubs(subs.slice()); draw(); return; }
    if (b.dataset.tape) { var t = tape[+b.dataset.tape]; if (t) { expr += String(+t.r.toPrecision(12)); draw(); } return; }
    if (b.dataset.copy) { if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copy.replace(/,/g, '')).catch(function () {}); return; }
    if (b.dataset.act2 === 'tape-clear') { tape = []; onTape([]); draw(); return; }
    if (b.dataset.act2 === 'px2y') return priceToYield();
    if (b.dataset.act2 === 'tonote') { var sm = summary(); if (!sm) return flash(tool === 'calc' ? 'Do a calculation first.' : 'Fill in the inputs first.'); return onSave(sm); }
  }
  return {
    init: function (el, mktGetter, tapeSaver, noteSaver) {
      root = el; getMkt = mktGetter; if (tapeSaver) onTape = tapeSaver; if (noteSaver) onSave = noteSaver;
      root.addEventListener('click', onClick);
      root.addEventListener('keydown', noteEnter);
      root.addEventListener('pointerdown', function (e) { if (e.target.closest('[data-sfmt]')) e.preventDefault(); });   // keep the keyboard up
      root.addEventListener('input', onInput);
      root.addEventListener('beforeinput', function (e) {
        var el = e.target;
        if (e.inputType !== 'deleteContentBackward' || el.tagName !== 'INPUT' || el.getAttribute('inputmode') !== 'decimal') return;
        var a = el.selectionStart, b = el.selectionEnd;
        if (a !== b || a < 2 || el.value[a - 1] !== ',') return;
        e.preventDefault();
        el.value = el.value.slice(0, a - 2) + el.value.slice(a - 1);
        try { el.setSelectionRange(a - 2, a - 2); } catch (x) {}
        onInput({ target: el });
      });
      root.addEventListener('change', onInput);
    },
    chips: chipsHTML,
    rates: function () { return usdValues().u; },
    onTool: function (fn) { onTool = fn; },
    weekOut: function (lo, hi) {   // payments due from lo to hi: your cash, other sources (CPF…), count
      var out = { n: 0, cash: 0, other: 0, byWho: {}, missing: 0 }; subs.forEach(syncLoan);
      subs.forEach(function (s) {
        var r = renewals(s, lo, hi); if (!r.length) return;
        var sr = sources(s), c = toSGD(sr.cash, s.ccy);
        if (!isFinite(c)) { out.missing += r.length; return; }
        out.n += r.length; out.cash += c * r.length;
        sr.list.forEach(function (y) { var v = toSGD(y.amt, s.ccy) * r.length; out.other += v; out.byWho[y.name] = (out.byWho[y.name] || 0) + v; });
      });
      return out;
    },
    find: function (q) {   // subscriptions whose name, category or note contain q
      q = String(q || '').toLowerCase(); if (!q) return [];
      return subs.filter(function (s) { return [s.name, s.cat, s.note].join(' ').toLowerCase().indexOf(q) >= 0; })
        .map(function (s) { return { id: s.id, name: s.name, cat: s.cat || '', price: money(+s.amt, s.ccy) + shortOf(s.every), note: s.note || '', loan: !!s.loan }; });
    },
    setCats: function (getter, adder) { getCats = getter; addCat = adder || null; },
    setSubs: function (list, saver) { subs = (list || []).filter(function (s) { return s && s.id && s.name; }); if (saver) onSubs = saver; sd = null; },
    subRenewals: function (lo, hi) {   // [{id, date, sub}] for the Calendar
      var out = []; subs.forEach(syncLoan);
      subs.forEach(function (s) { if (s.cal !== false) renewals(s, lo, hi).forEach(function (d) { out.push({ id: 'sub-' + s.id + '-' + d, date: d, sub: s }); }); });
      return out;
    },
    srcText: srcText, money: money, perMonth: function (s) { var v = toSGD(+s.amt, s.ccy); return isFinite(v) ? v * perMo(s.every) : NaN; },
    edit: function (id) { tool = 'subs'; sd = null; sv = subs.some(function (s) { return s.id === id; }) ? id : ''; },
    setTape: function (list) { tape = (list || []).filter(function (t) { return t && isFinite(t.r); }).slice(0, TAPE_MAX); ans = tape.length ? tape[0].r : 0; },
    select: function (t) { if (t === 'subs') { sv = ''; sd = null; } tool = t; draw(); },   // the Subs chip always opens the list
    draw: draw,
    _test: { summary: summary, stepDate: stepDate, nextDue: nextDue, renewals: renewals, select: function (t) { tool = t; }, ln: ln, lnCalc: lnCalc, sg: sg, sgCalc: sgCalc, sgTax: sgTax, groupStr: groupStr, groupExpr: groupExpr, liveFormat: liveFormat, rt: rt, ratesHTML: ratesHTML, pace: pace, paceSolve: paceSolve, setUnit: setUnit, toSec: toSec, hms: hms, evaluate: evaluate, parseNum: parseNum, tvmSolve: tvmSolve, tvm: tvm, bond: bond, toCont: toCont, fromCont: fromCont }
  };
})();
