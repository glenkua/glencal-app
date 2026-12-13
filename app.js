// GlenCal app. Entries live only in the encrypted vault on this device (see vault.js).
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  var MONTH_FULL = ['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
  var DOW = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
  var LOCK_AFTER_MS = 30000;   // lock when the app has been in the background this long

  var items = [];
  var unlocked = false;
  var econMode = false;                 // ECON view: economic calendar only
  var travelMode = false;               // TRAVEL view: trips (days, flights, hotels) and Travel events only
  var TRAVEL_CATS = { travel: 1, trips: 1 };
  var hiddenCats = {};                  // categories switched off in the main feed
  try { (localStorage.getItem('glencal.hiddenCats') || '').split(',').forEach(function (c) { if (c) hiddenCats[c] = 1; }); } catch (e) {}
  function saveHidden() { prefs('hiddenCats', Object.keys(hiddenCats).join(',')); }
  function allOn() { return !econMode && !travelMode && !Object.keys(hiddenCats).length; }
  var todayISO = GC.iso(new Date());

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function catOf(i) { return (i.cat && GC.CAT_BY_ID[i.cat]) ? i.cat : GC.inferCat([i.title, i.place, i.note].join(' ')); }
  function dLabel(s) { var d = GC.fromISO(s); return { day: d.getDate(), mon: MON[d.getMonth()], dow: DOW[d.getDay()] }; }
  function longLabel(s) { var l = dLabel(s); return l.day + ' ' + l.mon + ' ' + l.dow; }
  function promptToday() {
    var d = new Date();
    return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + ' (' + GC.iso(d) + ')';
  }
  function prefs(k, v) {
    try { if (v === undefined) return localStorage.getItem('glencal.' + k); localStorage.setItem('glencal.' + k, v); } catch (e) { return null; }
  }

  // ---------- saving ----------
  var saving = Promise.resolve();
  var bkPass = '', lastBackup = 0;
  var NOTE_CATS = ['Impt', 'Work', 'Finance', 'Housing', 'Fitness', 'Car', 'Travel', 'Personal'], noteCats = NOTE_CATS.slice(), noteFilter = 'all';
  var rules = [], paid = {}, calcTape = [], subs = [], trips = [], notes = [], mailPins = [], mailSeen = [], seenSet = {};
  var loaded = false, lastCounts = null, restoreList = [];
  function counts(d) { return { items: (d.items || []).length, notes: (d.notes || []).filter(function (n) { return n && (n.title || n.body || (n.files || []).length); }).length, pins: (d.mailPins || []).length }; }
  function persist() {
    if (!loaded) return;   // nothing is saved until your data has finished loading
    var snap = { v: 2, items: items.slice(), rules: rules.slice(), paid: Object.assign({}, paid), calc: calcTape.slice(0, 30), subs: subs, trips: trips, notes: notes.filter(function (n) { return n.title || n.body || (n.files || []).length; }), mailPins: mailPins, mailSeen: mailSeen.slice(-1500), watch: WL, noteCats: noteCats, bkPass: bkPass, lastBackup: lastBackup };
    var c = counts(snap), p = lastCounts;
    // Safety net: a save that would empty a section that had 3 or more entries in one go is held back.
    if (p && ['items', 'notes', 'pins'].some(function (k) { return p[k] >= 3 && c[k] === 0; }) && !persist.allowWipe) {
      notice('Saving paused: it would have cleared a whole section. Reopen the app; if anything is missing, use ··· → Restore an earlier copy.');
      return;
    }
    persist.allowWipe = false; lastCounts = c;
    var keep = persist.keep; persist.keep = false;
    saving = saving.then(function () { return Vault.save(snap, keep); }).catch(function (e) { notice('Saving failed: ' + e.message); });
  }
  function notice(msg) { var n = $('notice'); n.textContent = msg || ''; n.hidden = !msg; syncHead(); }

  // =====================================================================
  // Lock screen
  // =====================================================================
  function lockScreen(html) { $('lockbox').innerHTML = '<h1>GLENCAL</h1>' + html; $('lock').hidden = false; document.body.classList.add('covered'); }
  function friendlyError(e) {
    var m = (e && (e.name || '') + ' ' + (e.message || '')) || '';
    if (/NotAllowed|Abort/.test(m)) return 'Cancelled. Tap the button to try again.';
    if (/NO_PRF/.test(m)) return 'This iPhone browser can\'t use Face ID to encrypt data. Use a passphrase instead.';
    if (/WRONG/.test(m)) return 'That didn\'t unlock it. Check and try again.';
    return 'Something went wrong: ' + (e && e.message ? e.message : e);
  }

  function showSetup(msg) {
    var pk = Vault.passkeySupported();
    lockScreen('<p>Your calendar is stored only on this iPhone, encrypted. ' + (pk ? 'Face ID unlocks it.' : '') + '</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      (pk ? '<button class="btn primary" id="lk-passkey" type="button">SET UP FACE ID</button>' : '') +
      '<button class="btn link" id="lk-pw" type="button">Use a passphrase instead</button>');
    if (pk) $('lk-passkey').onclick = function () { doCreate('passkey'); };
    $('lk-pw').onclick = function () { showPassphraseSetup(); };
  }
  function showPassphraseSetup(msg, rekey) {
    lockScreen('<p>Choose a passphrase. Use at least 4 random words; it can\'t be reset.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<input class="pw" id="lk-p1" type="password" autocomplete="new-password" placeholder="passphrase">' +
      '<input class="pw" id="lk-p2" type="password" autocomplete="new-password" placeholder="type it again">' +
      '<button class="btn primary" id="lk-go" type="button">SET PASSPHRASE</button>');
    $('lk-go').onclick = function () {
      var a = $('lk-p1').value, b = $('lk-p2').value;
      if (a.length < 12) return showPassphraseSetup('Use at least 12 characters.', rekey);
      if (a !== b) return showPassphraseSetup('The two passphrases don\'t match.', rekey);
      doCreate('passphrase', a, rekey);
    };
  }
  async function doCreate(method, pass, rekey) {
    lockScreen('<p>Setting up…</p>');
    try {
      var code = rekey ? await Vault.rekey(method, pass) : await Vault.create(method, pass);
      var list = await Vault.read();
      showRecovery(code, list);
    } catch (e) {
      if (method === 'passkey') showSetup(friendlyError(e)); else showPassphraseSetup(friendlyError(e), rekey);
    }
  }
  function showRecovery(code, list) {
    lockScreen('<p><b style="color:var(--fg)">Your recovery code.</b> Save it in the Passwords app or somewhere safe. ' +
      'It\'s the only way back in if Face ID or your passphrase stops working. You\'ll only see it this once.</p>' +
      '<div class="code" id="lk-code">' + esc(code) + '</div>' +
      '<button class="btn" id="lk-copy" type="button">COPY CODE</button>' +
      '<label><input type="checkbox" id="lk-saved"> I\'ve saved my recovery code</label>' +
      '<button class="btn primary" id="lk-done" type="button" disabled>OPEN GLENCAL</button>');
    $('lk-copy').onclick = function () {
      navigator.clipboard.writeText(code).then(function () { $('lk-copy').textContent = 'COPIED'; }, function () { $('lk-copy').textContent = 'SELECT THE CODE ABOVE AND COPY'; });
    };
    $('lk-saved').onchange = function () { $('lk-done').disabled = !this.checked; };
    $('lk-done').onclick = function () { enterApp(list); };
  }

  function showUnlock(msg) {
    var pw = Vault.method() === 'passphrase';
    lockScreen((msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      (pw ? '<input class="pw" id="lk-p" type="password" autocomplete="current-password" placeholder="passphrase">' : '') +
      '<button class="btn primary" id="lk-unlock" type="button">' + (pw ? 'UNLOCK' : 'UNLOCK WITH FACE ID') + '</button>' +
      '<button class="btn link" id="lk-rec" type="button">Use recovery code</button>');
    $('lk-unlock').onclick = async function () {
      try {
        var list = await Vault.unlock(pw ? $('lk-p').value : undefined);
        if (prefs('lock') !== 'on') await Vault.rekey('device');   // Face ID lock is off: stop asking from now on
        enterApp(list);
      }
      catch (e) { showUnlock(friendlyError(e)); }
    };
    if (pw) $('lk-p').onkeydown = function (e) { if (e.key === 'Enter') $('lk-unlock').click(); };
    $('lk-rec').onclick = function () { showRecoveryEntry(); };
  }
  function showRecoveryEntry(msg) {
    lockScreen('<p>Enter your recovery code. You\'ll then set up Face ID (or a passphrase) again.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<input class="pw" id="lk-c" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX">' +
      '<button class="btn primary" id="lk-go" type="button">UNLOCK</button>' +
      '<button class="btn link" id="lk-back" type="button">Back</button>');
    $('lk-go').onclick = async function () {
      try {
        await Vault.unlockWithRecovery($('lk-c').value);
        lockScreen('<p>Unlocked. Now set up a new way to unlock. This also gives you a new recovery code.</p>' +
          (Vault.passkeySupported() ? '<button class="btn primary" id="lk-passkey" type="button">SET UP FACE ID</button>' : '') +
          '<button class="btn link" id="lk-pw" type="button">Use a passphrase instead</button>');
        if ($('lk-passkey')) $('lk-passkey').onclick = function () { doCreate('passkey', null, true); };
        $('lk-pw').onclick = function () { showPassphraseSetup('', true); };
      } catch (e) { showRecoveryEntry(friendlyError(e)); }
    };
    $('lk-back').onclick = function () { showUnlock(); };
  }

  function showLockOn(msg) {
    lockScreen('<p>Turn on the lock: GlenCal will ask for Face ID (or a passphrase) when it opens and after 30 seconds in the background.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      (Vault.passkeySupported() ? '<button class="btn primary" id="lk-passkey" type="button">USE FACE ID</button>' : '') +
      '<button class="btn link" id="lk-pw" type="button">Use a passphrase instead</button>' +
      '<button class="btn link" id="lk-cancel" type="button">Cancel</button>');
    if ($('lk-passkey')) $('lk-passkey').onclick = function () { doCreate('passkey', null, true); };
    $('lk-pw').onclick = function () { showPassphraseSetup('', true); };
    $('lk-cancel').onclick = function () { prefs('lock', 'off'); $('lock').hidden = true; document.body.classList.remove('covered'); };
  }

  function enterApp(list) {
    var data = Array.isArray(list) ? { items: list } : (list || {});
    items = data.items || [];
    rules = data.rules || [];
    paid = data.paid || {};
    calcTape = data.calc || [];
    notes = data.notes || [];
    mailPins = data.mailPins || [];
    mailSeen = data.mailSeen || []; seenSet = {}; mailSeen.forEach(function (id) { seenSet[id] = 1; });
    noteCats = Array.isArray(data.noteCats) ? data.noteCats : NOTE_CATS.slice();
    bkPass = data.bkPass || ''; lastBackup = data.lastBackup || 0;
    WL = data.watch && data.watch.list ? data.watch : JSON.parse(JSON.stringify(WL_DEFAULT)); normWL();
    Tools.setTape(calcTape);
    trips = Array.isArray(data.trips) ? data.trips : [];
    subs = Array.isArray(data.subs) ? data.subs : []; Tools.setSubs(subs, function (l) { subs = l; persist(); refresh(); });
    lastCounts = counts(data); loaded = true; prefs('vaultSeen', '1');
    unlocked = true;
    todayISO = GC.iso(new Date());
    $('lock').hidden = true;
    document.body.classList.remove('covered');
    setClock();
    refresh();
    setTimeout(function () {
      setTab('brief');
      if (location.hash === '#gmail' || location.hash === '#mail') { history.replaceState(null, '', location.pathname); setTab('mail'); }
    }, 0);
  }

  function lockNow() {
    closeViewer();
    Vault.lock();
    unlocked = false; loaded = false;
    items = [];
    closeSheet();
    $('list').innerHTML = '';
    calcTape = []; Tools.setTape([]); subs = []; trips = []; Tools.setSubs([]); notes = []; mailPins = []; MAIL.list = null; mailCache = {}; mailCacheOrder = []; BMAIL.list = null;
    showUnlock();
  }

  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    var locking = Vault.method() !== 'device';
    if (document.hidden) {
      hiddenAt = Date.now();
      if (locking) document.body.classList.add('covered');          // hide content from the app switcher
    } else {
      if (locking && unlocked && Date.now() - hiddenAt > LOCK_AFTER_MS) lockNow();
      else if (unlocked) document.body.classList.remove('covered');
      if (unlocked && GC.iso(new Date()) !== todayISO) { todayISO = GC.iso(new Date()); setClock(); refresh(); }
    }
  });

  // =====================================================================
  // World clocks. Amber = that city's main stock exchange is in its trading session
  // (weekdays, local time, lunch breaks excluded; exchange holidays are not accounted for).
  // =====================================================================
  var CLOCKS = [
    { c: 'WELLINGTON', tz: 'Pacific/Auckland', s: [[600, 1005]], x: 'NZX 10:00-16:45' },
    { c: 'SYDNEY', tz: 'Australia/Sydney', s: [[600, 960]], x: 'ASX 10:00-16:00' },
    { c: 'TOKYO', tz: 'Asia/Tokyo', s: [[540, 690], [750, 930]], x: 'TSE 9:00-11:30, 12:30-15:30' },
    { c: 'SINGAPORE', home: true, tz: 'Asia/Singapore', s: [[540, 720], [780, 1020]], x: 'SGX 9:00-12:00, 13:00-17:00' },
    { c: 'LONDON', tz: 'Europe/London', s: [[480, 990]], x: 'LSE 8:00-16:30' },
    { c: 'NEW YORK', tz: 'America/New_York', s: [[570, 960]], x: 'NYSE 9:30-16:00' }
  ];
  var tzFmt = {};
  function zoned(tz, now) {
    var f = tzFmt[tz] || (tzFmt[tz] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    var p = {};
    f.formatToParts(now).forEach(function (x) { p[x.type] = x.value; });
    return { ymd: p.year + '-' + p.month + '-' + p.day, h: +p.hour, m: +p.minute, wd: p.weekday };
  }
  function renderClocks() {
    var now = new Date(), here = GC.iso(now), html = '';
    CLOCKS.forEach(function (k) {
      var z = zoned(k.tz, now), mins = z.h * 60 + z.m;
      var weekday = z.wd !== 'Sat' && z.wd !== 'Sun';
      var open = weekday && k.s.some(function (r) { return mins >= r[0] && mins < r[1]; });
      var diff = Math.round((GC.fromISO(z.ymd) - GC.fromISO(here)) / 86400000);
      html += '<div class="ck' + (open ? ' open' : '') + (k.home ? ' home' : '') + '" title="' + k.x + (open ? ' (open)' : ' (closed)') + '">' +
        '<span class="c">' + k.c + '</span><span class="h">' + ('0' + z.h).slice(-2) + ':' + ('0' + z.m).slice(-2) +
        (diff ? '<span class="o">' + (diff > 0 ? '+' : '−') + Math.abs(diff) + '</span>' : '') + '</span></div>';
    });
    $('clocks').innerHTML = html;
  }
  // ---- market ticker: quotes saved by a GitHub job every ~10 min (delayed), read every 2 min ----
  var MKT = null, mktKey = '';
  try { MKT = JSON.parse(localStorage.getItem('glencal.mkt') || 'null'); } catch (e) {}
  var DP = { USDJPY: 2, SPX: 2, NDX: 2, DOW: 2 };
  function mktURL() {
    var h = location.hostname, m = /^([^.]+)\.github\.io$/.exec(h);
    if (!m) return null;
    var repo = location.pathname.split('/')[1] || (m[1] + '.github.io');
    return 'https://raw.githubusercontent.com/' + m[1] + '/' + repo + '/markets/markets.json';
  }
  function fmtQ(q) {
    var dp = q.kind === 'yield' ? 3 : (DP[q.k] != null ? DP[q.k] : 4);
    var v = Number(q.price).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    var ch = '', cls = 'fl';
    if (q.prev) {
      var d = q.price - q.prev;
      if (q.kind === 'yield') { var bp = d * 100; ch = (bp > 0 ? '+' : bp < 0 ? '−' : '') + Math.abs(bp).toFixed(1) + 'bp'; cls = bp > 0.05 ? 'up' : bp < -0.05 ? 'dn' : 'fl'; }
      else { var pc = d / q.prev * 100; ch = (pc > 0 ? '+' : pc < 0 ? '−' : '') + Math.abs(pc).toFixed(2) + '%'; cls = pc > 0.005 ? 'up' : pc < -0.005 ? 'dn' : 'fl'; }
    }
    return { v: v, ch: ch, cls: cls };
  }
  function renderTicker() {
    if (!MKT || !MKT.items || !MKT.items.length) return;
    var TK = MKT.items.filter(function (q) { return q.tk !== false; });
    var key = TK.map(function (q) { return q.k; }).join(',');
    if (key !== mktKey) {   // build once; later refreshes update numbers in place so the scroll doesn't restart
      var set = TK.map(function (q) {
        return '<span class="tq" data-k="' + esc(q.k) + '"><b>' + esc(q.k) + '</b><span class="v"></span><span class="fl"></span></span>';
      }).join('') + '<span class="tksep" aria-hidden="true">◆</span>';
      $('tktrack').innerHTML = '<span class="tk-set">' + set + '</span><span class="tk-set" aria-hidden="true">' + set + '</span>';
      mktKey = key;
      $('tick').hidden = false;
      if (unlocked) syncHead();
    }
    TK.forEach(function (q) {
      var f = fmtQ(q);
      $('tktrack').querySelectorAll('[data-k="' + q.k + '"]').forEach(function (el) {   // both copies
        el.children[1].textContent = f.v;
        el.children[2].textContent = f.ch;
        el.children[2].className = f.cls;
      });
    });
  }
  function loadMarkets() {
    var url = mktURL(); if (!url || document.hidden) return Promise.resolve();
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && d.items) { MKT = d; renderTicker(); if (tab === 'brief') renderBrief(); try { localStorage.setItem('glencal.mkt', JSON.stringify(d)); } catch (e) {} if (tab === 'tools') Tools.draw(); if (tab === 'watch') renderWatch(); } }).catch(function () {});
  }
  function showMarkets() {
    if (!MKT) return;
    openSheet('<h2>Markets</h2><table class="mt">' + MKT.items.filter(function (q) { return q.tk !== false; }).map(function (q) {
      var f = fmtQ(q);
      return '<tr><td>' + esc(q.k) + '</td><td>' + f.v + '</td><td class="' + f.cls + '" style="color:var(--' + (f.cls === 'up' ? 'up' : f.cls === 'dn' ? 'red' : 'muted') + ')">' + f.ch + '</td></tr>';
    }).join('') + '</table>' +
      '<p class="small">Delayed quotes from ' + esc(MKT.source || 'Yahoo Finance') + ', fetched ' + esc(MKT.updated) + ' Singapore time; refreshed about every 10 minutes. ' +
      'Change is against the previous close (yields in basis points). UST 2Y uses the CBOT 2-Year Yield futures as a stand-in for the cash yield. Not for trading.</p>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="close">OK</button></div>');
  }
  // =====================================================================
  // Watchlist: a Bloomberg-style worksheet with four charts on top
  // =====================================================================
  var WL_DEFAULT = { list: ['USDSGD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'SPX', 'NDX', 'DOW', 'UST 2Y', 'UST 5Y', 'UST 10Y', 'UST 30Y'], views: [['USDSGD', 'USDJPY', 'SPX', 'UST 10Y'], [], []], view: 0, range: '1M', dma: false };
  function normWL() {   // older saves: one chart set and a 1W range
    if (!WL.views) { WL.views = [WL.charts || [], [], []]; WL.view = 0; }
    delete WL.charts;
    while (WL.views.length < 3) WL.views.push([]);
    if (!(WL.view >= 0 && WL.view < 3)) WL.view = 0;
    if (!WRANGES.some(function (r) { return r[0] === WL.range; })) WL.range = '1M';
    if (!WL.vranges) WL.vranges = [WL.range, WL.range, WL.range];
    WL.vranges = WL.vranges.map(function (r) { return WRANGES.some(function (x) { return x[0] === r; }) ? r : '1M'; });
    if (!WL.vnames) WL.vnames = ['', '', ''];
    WL.range = WL.vranges[WL.view];
  }
  function vch() { return WL.views[WL.view]; }
  function vname(i) { return (WL.vnames && WL.vnames[i]) || 'View ' + (i + 1); }
  var WL = JSON.parse(JSON.stringify(WL_DEFAULT));
  var WRANGES = [['1D', 'hist-1d'], ['1M', 'hist-2y', 31], ['3M', 'hist-2y', 92], ['6M', 'hist-2y', 183], ['1Y', 'hist-2y', 366], ['5Y', 'hist-5y', 1827, 5]];   // last: weekly points (5 trading days each)
  var MAS = [[50, '#5fd0e8'], [100, '#c792ff'], [200, '#ff6b6b']];   // 50 / 100 / 200-day moving averages
  var LINE = '#f2f2f2';                                               // price line: white, so it stands apart from the amber UI
  var HIST = {};   // file -> { at, data, loading }
  function quote(k) { return MKT && MKT.items ? MKT.items.filter(function (q) { return q.k === k; })[0] : null; }
  function dpFor(q, v) {
    if (!q) return 2;
    if (q.kind === 'yield') return 3;
    if (q.kind === 'fx') { var a = Math.abs(v != null ? v : q.price); return a >= 5000 ? 0 : a >= 20 ? 2 : 4; }
    return 2;
  }
  function wnum(v, dp) { return Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }); }
  function loadHist(file) {
    var h = HIST[file] || (HIST[file] = {});
    var url = mktURL();
    var maxAge = file === 'hist-1d' ? 5 * 60000 : file === 'hist-2y' ? 30 * 60000 : 60 * 60000;   // daily and weekly history change only every few hours
    if (!url || h.loading || (h.data && Date.now() - h.at < maxAge)) return Promise.resolve();
    h.loading = true;
    return fetch(url.replace('/markets.json', '/' + file + '.json'), { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })   // no-cache: unchanged files come back as a tiny "not modified"
      .then(function (d) { if (d && d.s) { h.data = d; h.at = Date.now(); } }, function () {})
      .then(function () { h.loading = false; if (tab === 'watch') drawCharts(); });
  }
  function renderWatchChips() {
    $('wchips').innerHTML = '<div class="wvrow">' + [0, 1, 2].map(function (i) {
      return '<button class="chip" type="button" data-wv="' + i + '" aria-pressed="' + (WL.view === i) + '">' + esc(vname(i)) + '</button>';
    }).join('') + '</div><div class="wrrow">' + WRANGES.map(function (r) {
      return '<button class="chip" type="button" data-wr="' + r[0] + '" aria-pressed="' + (WL.range === r[0]) + '">' + r[0] + '</button>';
    }).join('') + '<button class="chip" type="button" data-wdma="1" aria-pressed="' + !!WL.dma + '">DMA</button></div>';
  }
  function unpack(s) { return s ? s.m.map(function (m, i) { return { t: (s.t0 + m * 60) * 1000, c: s.c[i] }; }) : null; }
  // Chart history is refreshed every few hours, quotes every 10 minutes: end the line on the live price so the
  // chart's last value matches the header and the ticker. mode: 'i' intraday, 'd' daily, 'w' weekly bars.
  function withLive(pts, k, mode) {
    var q = quote(k);
    if (!pts || !pts.length || !q || q.price == null || !q.t) return pts;
    var qt = Date.parse(q.t.replace(' ', 'T') + ':00+08:00'), last = pts[pts.length - 1];
    if (isNaN(qt)) return pts;
    var day = function (ms) { return new Date(ms + 6 * 36e5).toISOString().slice(0, 10); };   // bars are stamped at the session start; +6h gives the trading date
    var same = mode === 'i' ? qt <= last.t + 6e4 : mode === 'd' ? day(qt) === day(last.t) : qt - last.t < 7 * 864e5;
    if (same) last.c = q.price;
    else if (qt > last.t) pts.push({ t: qt, c: q.price });
    return pts;
  }
  function dailyWithMA(k, file, per) {   // closes with 50/100/200-day averages; weekly points use 10/20/40 weeks
    var h = HIST[file || 'hist-2y'], d = withLive(unpack(h && h.data && h.data.s[k]), k, per ? 'w' : 'd');
    if (!d) return null;
    MAS.forEach(function (ma) {
      var n = Math.round(ma[0] / (per || 1)), sum = 0;
      d.forEach(function (p, i) { sum += p.c; if (i >= n) sum -= d[i - n].c; p['ma' + ma[0]] = i >= n - 1 ? sum / n : null; });
    });
    return d;
  }
  function series(k) {
    var r = WRANGES.filter(function (x) { return x[0] === WL.range; })[0];
    if (r[2]) {
      var d = dailyWithMA(k, r[1], r[3]); if (!d) return null;
      var from = d.length ? d[d.length - 1].t - r[2] * 864e5 : 0;
      return { pts: d.filter(function (p) { return p.t >= from; }), daily: true };
    }
    var h = HIST[r[1]], pts = withLive(unpack(h && h.data && h.data.s[k]), k, 'i');
    if (!pts) return null;
    var lvl = {}, d2 = WL.dma ? dailyWithMA(k) : null;   // intraday: today's DMA levels as flat lines
    if (d2 && d2.length) MAS.forEach(function (ma) { lvl[ma[0]] = d2[d2.length - 1]['ma' + ma[0]]; });
    return { pts: pts, daily: false, lvl: lvl };
  }
  var chartGeo = {};
  function chartSVG(k, w, tall) {
    var q = quote(k), sr = series(k);
    var H = tall || 140, padR = 46, padB = 14, padT = 6, W = Math.max(120, w);
    if (!sr || sr.pts.length < 2) return '<svg viewBox="0 0 ' + W + ' ' + H + '"><text x="' + (W / 2) + '" y="' + (H / 2) + '" fill="#555" font-size="10" text-anchor="middle">' + (sr ? 'No data for this range' : 'Loading…') + '</text></svg>';
    var p = sr.pts, lo = Infinity, hi = -Infinity;
    p.forEach(function (x) {
      lo = Math.min(lo, x.c); hi = Math.max(hi, x.c);
      if (WL.dma && sr.daily) MAS.forEach(function (ma) { var v = x['ma' + ma[0]]; if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
    });
    if (hi === lo) { hi += Math.abs(hi) * 0.001 || 1; lo -= Math.abs(lo) * 0.001 || 1; }
    var pad = (hi - lo) * 0.15; hi += pad; lo -= pad;   // breathing room above and below the line
    var t0 = p[0].t, t1 = p[p.length - 1].t, pw = W - padR, ph = H - padB - padT;
    var useIdx = !sr.daily;   // intraday: space points evenly so closed hours don't leave gaps
    function X(x, i) { return useIdx ? i / (p.length - 1) * pw : (x.t - t0) / (t1 - t0 || 1) * pw; }
    function Y(v) { return padT + (hi - v) / (hi - lo) * ph; }
    var dp = dpFor(q, p[p.length - 1].c), o = '';
    for (var g = 0; g <= 4; g++) {   // grid and right-hand price axis
      var v = lo + (hi - lo) * (g + 0.5) / 5, y = Y(v).toFixed(1);
      o += '<line x1="0" x2="' + pw + '" y1="' + y + '" y2="' + y + '" stroke="#242424" stroke-dasharray="2 3"/>' +
        '<text x="' + (pw + 3) + '" y="' + (+y + 3) + '" fill="#8a8a8a" font-size="9" font-family="Menlo,monospace">' + wnum(v, dp) + '</text>';
    }
    function lbl(x) {
      var d = new Date(x.t);
      if (WL.range === '1D') return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
      return d.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + (WL.range === '1Y' || WL.range === '5Y' ? " '" + String(d.getFullYear()).slice(2) : '');
    }
    [0, Math.floor((p.length - 1) / 2), p.length - 1].forEach(function (i, j) {
      o += '<text x="' + X(p[i], i).toFixed(1) + '" y="' + (H - 2) + '" fill="#777" font-size="9" font-family="Menlo,monospace" text-anchor="' + ['start', 'middle', 'end'][j] + '">' + lbl(p[i]) + '</text>';
    });
    if (WL.dma) MAS.forEach(function (ma) {
      var key = 'ma' + ma[0];
      if (sr.daily) {
        var md = '';
        p.forEach(function (x, i) { if (x[key] != null) md += (md ? 'L' : 'M') + X(x, i).toFixed(1) + ' ' + Y(x[key]).toFixed(1); });
        if (md) o += '<path d="' + md + '" fill="none" stroke="' + ma[1] + '" stroke-width="0.8"/>';
      } else {
        var lv = sr.lvl[ma[0]];
        if (lv != null && lv >= lo && lv <= hi) o += '<line x1="0" x2="' + pw + '" y1="' + Y(lv).toFixed(1) + '" y2="' + Y(lv).toFixed(1) + '" stroke="' + ma[1] + '" stroke-width="1" stroke-dasharray="4 3"/>';
      }
    });
    var d = p.map(function (x, i) { return (i ? 'L' : 'M') + X(x, i).toFixed(1) + ' ' + Y(x.c).toFixed(1); }).join('');
    var last = p[p.length - 1], ly = Y(last.c);
    o += '<path d="' + d + '" fill="none" stroke="' + LINE + '" stroke-width="1" stroke-linejoin="round"/>' +
      '<rect x="' + pw + '" y="' + (ly - 6.5).toFixed(1) + '" width="' + padR + '" height="13" fill="' + LINE + '"/>' +
      '<text x="' + (pw + 3) + '" y="' + (ly + 3).toFixed(1) + '" fill="#000" font-size="9" font-weight="700" font-family="Menlo,monospace">' + wnum(last.c, dp) + '</text>';
    chartGeo[k] = { W: W, H: H, pw: pw, padT: padT, ph: ph, dp: dp, pts: p, xs: p.map(function (x, i) { return X(x, i); }), ys: p.map(function (x) { return Y(x.c); }) };
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="height:' + H + 'px">' + o + '<g class="xh"></g></svg>';
  }
  function maLegend(k) {   // latest 50/100/200-day values under the chart title
    if (!WL.dma) return '';
    var d = dailyWithMA(k); if (!d || !d.length) return '';
    var q = quote(k), lastD = d[d.length - 1];
    return '<div class="wma">' + MAS.map(function (ma) {
      var v = lastD['ma' + ma[0]];
      return '<span style="color:' + ma[1] + '">' + ma[0] + 'D ' + (v != null ? wnum(v, dpFor(q, v)) : '—') + '</span>';
    }).join('') + '</div>';
  }
  function chgHTML(q, from, to) {
    if (from == null || to == null) return '';
    if (q && q.kind === 'yield') { var bp = (to - from) * 100; return '<span class="c ' + (bp > 0.05 ? 'up' : bp < -0.05 ? 'dn' : 'fl') + '" style="color:var(--' + (bp > 0.05 ? 'up' : bp < -0.05 ? 'red' : 'muted') + ')">' + (bp > 0 ? '+' : bp < 0 ? '−' : '') + Math.abs(bp).toFixed(1) + 'bp</span>'; }
    var pc = (to - from) / from * 100;
    return '<span class="c" style="color:var(--' + (pc > 0.005 ? 'up' : pc < -0.005 ? 'red' : 'muted') + ')">' + (pc > 0 ? '+' : pc < 0 ? '−' : '') + Math.abs(pc).toFixed(2) + '%</span>';
  }
  function drawCharts() {
    var grid = $('wgrid'); if (!grid) return;
    var keys = WL.list.filter(function (k) { return vch().indexOf(k) >= 0; }).slice(0, 4);
    var r = WRANGES.filter(function (x) { return x[0] === WL.range; })[0];
    loadHist(r[1]); if (WL.dma) loadHist('hist-2y');
    var cells = '';
    for (var i = 0; i < 4; i++) {
      var k = keys[i];
      if (!k) { cells += '<div class="wc empty">Tap ◉ beside a<br>security to chart it</div>'; continue; }
      var q = quote(k), sr = series(k), p = sr && sr.pts;
      var from = WL.range === '1D' && q && q.prev ? q.prev : p && p.length ? p[0].c : null;
      var to = q && q.price != null ? q.price : p && p.length ? p[p.length - 1].c : null;
      cells += '<div class="wc"><div class="wh"><b>' + esc(k) + '</b><span class="p">' + (to != null ? wnum(to, dpFor(q, to)) : '') + '</span>' + chgHTML(q, from, to) + '</div>' + maLegend(k) + '<div data-wsvg="' + esc(k) + '"></div></div>';
    }
    grid.innerHTML = cells;
    grid.querySelectorAll('[data-wsvg]').forEach(function (el) { el.innerHTML = chartSVG(el.getAttribute('data-wsvg'), el.clientWidth); });
  }
  function renderWatch() {
    var rows = WL.list.map(function (k) {
      var q = quote(k), f = q ? fmtQ(q) : null, on = vch().indexOf(k) >= 0;
      return '<tr><td class="s" data-wrow="' + esc(k) + '">' + esc(k) + (q ? '<span>' + esc(q.name || '') + '</span>' : '') + '</td>' +
        '<td class="px">' + (q && q.price != null ? wnum(q.price, dpFor(q)) : '—') + '</td>' +
        '<td class="' + (f ? f.cls : 'fl') + '">' + (f ? f.ch : '') + '</td>' +
        '<td class="ct"><button class="wtog' + (on ? ' on' : '') + '" type="button" data-wchart="' + esc(k) + '" aria-pressed="' + on + '" aria-label="Chart ' + esc(k) + '"></button></td></tr>';
    }).join('');
    $('watch').innerHTML = '<div id="wgrid" class="wgrid"></div>' +
      '<table class="wl"><colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"></colgroup><thead><tr><th>SECURITY</th><th>LAST PX</th><th>1D %CHG</th><th>CHT</th></tr></thead><tbody>' + rows +
      '<tr class="wadd"><td colspan="4"><button type="button" data-wadd="1">+ Add security</button></td></tr></tbody></table>' +
      '<p class="wfoot">Delayed prices from ' + esc((MKT && MKT.source) || 'Yahoo Finance') + (MKT && MKT.updated ? ', ' + esc(MKT.updated.slice(11)) + ' SGT' : '') + '. Yields show the change in basis points. ' +
      (WL.dma ? 'DMA: 50-day (blue), 100-day (purple) and 200-day (red) moving averages of daily closes; on 1D they show as dashed levels; on 5Y (weekly points) they use 10, 20 and 40 weeks. ' : '') + 'Tap a chart to enlarge it; swipe the charts to change view. Tap a security to move or remove it. Pull down to refresh.</p>';
    drawCharts();
  }
  function toggleChart(k) {
    var c = vch(), i = c.indexOf(k);
    if (i >= 0) c.splice(i, 1);
    else { c.push(k); if (c.length > 4) { var out = c.shift(); flashToast('Up to 4 charts per view: ' + out + ' swapped out'); } }
    persist(); renderWatchChips(); renderWatch();
  }
  function wRowSheet(k) {
    var q = quote(k), i = WL.list.indexOf(k);
    openSheet('<h2 style="text-transform:none;letter-spacing:0">' + esc(k) + '</h2><p class="small">' + esc(q ? q.name + ' · ' + q.group : '') + '</p>' +
      '<div class="actions"><button class="btn" type="button" data-wmove="-1" data-wk="' + esc(k) + '"' + (i <= 0 ? ' disabled' : '') + '>↑ Move up</button>' +
      '<button class="btn" type="button" data-wmove="1" data-wk="' + esc(k) + '"' + (i >= WL.list.length - 1 ? ' disabled' : '') + '>↓ Move down</button>' +
      '<button class="btn" type="button" data-wdel="' + esc(k) + '">Remove</button><button class="btn primary" type="button" data-act="close">Done</button></div>');
  }
  function wPickList(qs) {
    qs = (qs || '').trim().toLowerCase();
    var avail = (MKT && MKT.items || []).filter(function (q) { return WL.list.indexOf(q.k) < 0 && (!qs || (q.k + ' ' + (q.name || '') + ' ' + (q.group || '')).toLowerCase().indexOf(qs) >= 0); });
    if (!avail.length) return '<p class="small">' + (MKT ? 'Nothing else matches.' : 'Prices are still loading.') + '</p>';
    var html = '', g = null;
    avail.forEach(function (q) {
      if (q.group !== g) { g = q.group; html += '<h3>' + esc((g || 'Other').toUpperCase()) + '</h3>'; }
      html += '<button type="button" data-wpick="' + esc(q.k) + '"><b>' + esc(q.k) + '</b><span>' + esc(q.name || '') + '</span></button>';
    });
    return html;
  }
  function wAddSheet() {
    openSheet('<h2>Add security</h2><input id="wsearch" class="search" type="search" placeholder="search, e.g. gold, SGD, DBS" autocomplete="off" style="width:100%;box-sizing:border-box">' +
      '<div class="wpick" id="wpick">' + wPickList('') + '</div>' +
      '<p class="small">This list is fixed by the price job. Ask for anything missing and it can be added.</p>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="close">Done</button></div>');
  }
  $('sheet').addEventListener('input', function (e) { if (e.target.id === 'wsearch') $('wpick').innerHTML = wPickList(e.target.value); });
  $('sheet').addEventListener('click', function (e) {
    var b = e.target.closest('[data-wpick]');
    if (b) { WL.list.push(b.getAttribute('data-wpick')); persist(); renderWatch(); $('wpick').innerHTML = wPickList($('wsearch').value); flashToast(b.getAttribute('data-wpick') + ' added'); return; }
    b = e.target.closest('[data-wmove]');
    if (b) {
      var k = b.getAttribute('data-wk'), i = WL.list.indexOf(k), j = i + Number(b.getAttribute('data-wmove'));
      if (i < 0 || j < 0 || j >= WL.list.length) return;
      WL.list.splice(i, 1); WL.list.splice(j, 0, k); persist(); renderWatch(); wRowSheet(k); return;
    }
    b = e.target.closest('[data-wdel]');
    if (b) {
      var d = b.getAttribute('data-wdel');
      WL.list = WL.list.filter(function (x) { return x !== d; }); WL.views = WL.views.map(function (v) { return v.filter(function (x) { return x !== d; }); });
      persist(); renderWatch(); closeSheet(); flashToast(d + ' removed');
    }
  });
  function bigChart(k) {
    var q = quote(k), w = Math.min(window.innerWidth, 672) - 28;
    var sr = series(k), p = sr && sr.pts;
    var from = WL.range === '1D' && q && q.prev ? q.prev : p && p.length ? p[0].c : null, to = q && q.price != null ? q.price : p && p.length ? p[p.length - 1].c : null;
    openSheet('<div class="wbig"><div class="wh"><b>' + esc(k) + '</b><span class="p">' + (to != null ? wnum(to, dpFor(q, to)) : '') + '</span>' + chgHTML(q, from, to) +
      '<span class="r">' + esc(WL.range) + '</span></div>' + maLegend(k) +
      '<div id="bigc" class="bigc">' + chartSVG(k, w, Math.round(Math.min(window.innerHeight * 0.45, 340))) + '</div>' +
      '<div id="bigx" class="bigx">Touch and drag across the chart to read prices.</div></div>' +
      '<p class="small">' + esc(q ? q.name : '') + '</p><div class="actions"><button class="btn primary" type="button" data-act="close">Done</button></div>');
    var box = $('bigc'), g = chartGeo[k];
    if (!g) return;
    function at(e) {
      var r = box.getBoundingClientRect(), x = ((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width * g.W, best = 0;
      for (var i = 1; i < g.xs.length; i++) if (Math.abs(g.xs[i] - x) < Math.abs(g.xs[best] - x)) best = i;
      var pt = g.pts[best], d = new Date(pt.t), xs = g.xs[best].toFixed(1), ys = g.ys[best].toFixed(1);
      box.querySelector('.xh').innerHTML = '<line x1="' + xs + '" x2="' + xs + '" y1="' + g.padT + '" y2="' + (g.padT + g.ph) + '" stroke="#ffa21f" stroke-width="0.8"/>' +
        '<line x1="0" x2="' + g.pw + '" y1="' + ys + '" y2="' + ys + '" stroke="#ffa21f" stroke-width="0.6" stroke-dasharray="2 2"/><circle cx="' + xs + '" cy="' + ys + '" r="3" fill="#ffa21f"/>';
      var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      var when = d.getDate() + ' ' + M[d.getMonth()] + ' ' + d.getFullYear() + (WL.range === '1D' ? ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) : '');
      var first = g.pts[0].c, ch = q && q.kind === 'yield' ? ((pt.c - first) * 100 >= 0 ? '+' : '−') + Math.abs((pt.c - first) * 100).toFixed(1) + 'bp' : ((pt.c - first) / first * 100 >= 0 ? '+' : '−') + Math.abs((pt.c - first) / first * 100).toFixed(2) + '%';
      $('bigx').innerHTML = '<b>' + wnum(pt.c, g.dp) + '</b> · ' + when + ' · <span class="small">' + ch + ' from the start of the chart</span>';
      if (e.cancelable) e.preventDefault();
    }
    box.addEventListener('touchstart', at, { passive: false });
    box.addEventListener('touchmove', at, { passive: false });
    box.addEventListener('mousemove', at);
  }
  var wsw = null, wSwiped = false;
  $('watch').addEventListener('touchstart', function (e) { wsw = e.target.closest('#wgrid') && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  $('watch').addEventListener('touchend', function (e) {
    if (!wsw) return;
    var t = e.changedTouches[0], dx = t.clientX - wsw.x, dy = t.clientY - wsw.y; wsw = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    var nv = WL.view + (dx < 0 ? 1 : -1); if (nv < 0 || nv > 2) return;
    wSwiped = true; setTimeout(function () { wSwiped = false; }, 400);
    WL.view = nv; WL.range = WL.vranges[nv]; persist(); renderWatchChips(); renderWatch(); flashToast(vname(nv));
  }, { passive: true });
  $('watch').addEventListener('click', function (e) {
    if (wSwiped) return;
    var b = e.target.closest('[data-wchart]'); if (b) { toggleChart(b.getAttribute('data-wchart')); return; }
    var cg = e.target.closest('[data-wsvg]'); if (cg) { bigChart(cg.getAttribute('data-wsvg')); return; }
    if (e.target.closest('[data-wadd]')) { wAddSheet(); return; }
    b = e.target.closest('[data-wrow]'); if (b) wRowSheet(b.getAttribute('data-wrow'));
  });
  $('wchips').addEventListener('click', function (e) {
    var v = e.target.closest('[data-wv]');
    if (v) { WL.view = Number(v.getAttribute('data-wv')); WL.range = WL.vranges[WL.view]; persist(); renderWatchChips(); renderWatch(); return; }
    var b = e.target.closest('[data-wr]');
    if (b) { WL.range = WL.vranges[WL.view] = b.getAttribute('data-wr'); persist(); renderWatchChips(); drawCharts(); return; }
    if (e.target.closest('[data-wdma]')) { WL.dma = !WL.dma; persist(); renderWatchChips(); renderWatch(); }
  });
  window.addEventListener('resize', function () { if (tab === 'watch') drawCharts(); });
  $('wren').addEventListener('click', function () {
    var n = window.prompt('Name for ' + vname(WL.view), WL.vnames[WL.view] || '');
    if (n === null) return;
    WL.vnames[WL.view] = n.trim().slice(0, 14); persist(); renderWatchChips();
  });
  $('tick').addEventListener('click', showMarkets);
  loadMarkets();
  setInterval(loadMarkets, 2 * 60000);

  renderClocks();
  setInterval(renderClocks, 15000);
  loadFinance();
  setInterval(loadFinance, 30 * 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { renderClocks(); loadFinance(); loadMarkets(); if (tab === 'news') loadNews(); if (tab === 'fan') loadFantasy(); if (tab === 'brief') { loadNews(); renderBrief(); } } });

  // =====================================================================
  // News: headlines collected by a GitHub job every ~10 min (same branch as the ticker)
  // =====================================================================
  var tab = 'brief', NEWS = null;
  var newsHidden = {};
  (prefs('newsHidden2') || '').split(',').forEach(function (k) { if (k) newsHidden[k] = 1; });   // new categories: start with everything on
  var NEWS_RX = {
    sg: /\b(singapore|singaporean|mas|sgd|s\$|sti|straits times index|dbs|ocbc|uob|singtel|temasek|gic|changi|hdb|cpf)\b/i,
    fx: /\b(fx|forex|currenc(y|ies)|exchange rates?|dollar|greenback|dxy|euro|yen|sterling|pound|franc|yuan|renminbi|cnh|rupee|won|ringgit|rupiah|baht|peso|aussie|kiwi|loonie|intervention|devalu\w*|carry trade|[A-Z]{3}\/[A-Z]{3})\b/i,
    eq: /\b(stocks?|shares?|equit(y|ies)|s&p|nasdaq|dow|nikkei|hang seng|ftse|dax|stoxx|kospi|index futures|earnings|profit|revenue|ipo|listing|buyback|dividend|bear market|bull market|market cap|valuation|wall street|chipmakers?|nvidia|apple|microsoft|tesla|alphabet|amazon|meta)\b/i,
    fi: /\b(bonds?|yields?|treasur(y|ies)|gilts?|bunds?|jgbs?|notes? auction|auction|debt|credit|spreads?|coupon|duration|sovereign|issuance|rating|downgrade|upgrade|default|rates? (cut|hike|decision)|cuts? rates|hikes? rates|basis points?|bps?|sofr|sora|repo|qt|qe|balance sheet|curve)\b/i,
    ec: /\b(inflation|cpi|pce|ppi|gdp|growth|recession|jobs?|payrolls?|unemployment|jobless|wages?|pmi|retail sales|industrial production|exports?|imports?|trade (deficit|surplus|balance)|tariffs?|consumer (confidence|sentiment|spending)|housing starts|home sales|house prices|home prices|holiday spending|cost of living|prices|economy|economic|economists?|fed|fomc|powell|ecb|lagarde|boj|ueda|boe|bailey|rba|rbnz|pboc|central banks?|policy rate|monetary|fiscal|budget|deficit)\b/i
  };
  function newsTags(n) {   // a headline can sit in more than one category
    var t = [], h = n.title || '';
    if (n.sg || NEWS_RX.sg.test(h)) t.push('sg');
    if (NEWS_RX.fx.test(h)) t.push('fx');
    if (n.kind === 'equity' || NEWS_RX.eq.test(h)) t.push('eq');
    if (n.cb || NEWS_RX.fi.test(h)) t.push('fi');
    if (n.cb || NEWS_RX.ec.test(h)) t.push('ec');
    return t.length ? t : ['gen'];
  }
  var lastSeen = prefs('newsSeen') || '';
  function newsURL() { var u = mktURL(); return u ? u.replace('/markets.json', '/news.json') : null; }
  var BRIEF = null, briefAt = 0;
  try { BRIEF = JSON.parse(localStorage.getItem('glencal.brief') || 'null'); } catch (e) {}
  function loadBrief() {
    var u = mktURL(); if (!u || Date.now() - briefAt < 15 * 60000) return;
    briefAt = Date.now();
    fetch(u.replace('/markets.json', '/brief.json'), { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (d && d.items && (!BRIEF || d.made !== BRIEF.made)) { BRIEF = d; try { localStorage.setItem('glencal.brief', JSON.stringify(d)); } catch (e) {} if (tab === 'brief') renderBrief(); }
    }, function () {});
  }
  function aheadLine() {   // key releases and meetings in the next 7 days (first 4), from the ECON calendar
    var lo = todayISO, hi = GC.iso(GC.addDays(new Date(), 7));
    var KEY = /(cpi|pce|payroll|non-?farm|nfp|gdp|fomc|rate decision|interest rate|cash rate|monetary policy|unemployment|employment change|retail sales|ism|pmi)/i;
    var pick = function (until) { return financeItems().filter(function (e) { return e.date >= lo && e.date <= until && (e.kind === 'cb' || KEY.test(e.raw || '')); })
      .sort(function (a, b) { return (a.date + (a.time || '')) < (b.date + (b.time || '')) ? -1 : 1; }); };
    var list = pick(hi).slice(0, 4);
    if (list.length < 2) list = pick(GC.iso(GC.addDays(new Date(), 21))).slice(0, 2);   // quiet week: still show the next two key events
    return list.map(function (e) { var l = dLabel(e.date); return (e.date === todayISO ? 'Today' : l.dow + ' ' + l.day) + (e.time ? ' ' + GC.fmtTime(e.time) : '') + ' <b>' + esc(e.ccy) + '</b> ' + esc((e.raw || '').replace(/\s*\(.*?\)\s*/g, ' ').trim()); }).join(' · ');
  }
  function loadNews() {
    var url = newsURL(); if (!url || document.hidden) return Promise.resolve();
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && d.items) { NEWS = d; if (tab === 'news') renderNews(); if (tab === 'brief') renderBrief(); } }).catch(function () {});
  }
  var NEWS_CHIPS = [['all', 'All'], ['sg', 'SG'], ['fx', 'FX'], ['eq', 'Equities'], ['fi', 'Fixed Income'], ['ec', 'Economics'], ['gen', 'General']];
  function renderNewsChips() {
    $('nchips').innerHTML = NEWS_CHIPS.map(function (c) {
      var on = c[0] === 'all' ? !Object.keys(newsHidden).length : !newsHidden[c[0]];
      return '<button class="chip' + (on ? '' : ' off') + '" type="button" data-n="' + c[0] + '" aria-pressed="' + on + '">' + esc(c[1]) + '</button>';
    }).join('');
  }
  function renderNews() {
    if (!NEWS) { $('news').innerHTML = '<p class="empty">Loading headlines…</p>'; return; }
    var q = $('q').value.trim().toLowerCase();
    var list = NEWS.items.filter(function (n) {
      if (!newsTags(n).some(function (t) { return !newsHidden[t]; })) return false;   // shown if any of its tags is switched on
      return !q || (n.title + ' ' + n.src).toLowerCase().indexOf(q) >= 0;
    });
    var html = '<div class="nmeta">Updated ' + esc(NEWS.updated.slice(11)) + ' Singapore · ' + list.length + ' headlines · tap to open</div>', lastDay = '';
    list.forEach(function (n) {
      var day = n.t.slice(0, 10);
      if (day !== lastDay) {
        var l = dLabel(day), rel = day === todayISO ? 'TODAY · ' : day === GC.iso(GC.addDays(new Date(), -1)) ? 'YESTERDAY · ' : '';
        html += '<h2 class="mbar"><span>' + rel + l.dow + ' ' + l.day + ' ' + l.mon + '</span></h2>';
        lastDay = day;
      }
      html += '<a class="nrow' + (n.cb ? ' cb' : '') + (lastSeen && n.t > lastSeen ? ' new' : '') + '" href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="nt">' + esc(n.t.slice(11)) + '</span><span class="ns">' + esc(n.src) + '</span>' +
        '<span class="nh">' + (n.cb ? '<span class="star">★</span> ' : '') + esc(n.title) +
        ((n.ccy || []).length ? '<span class="cc">' + esc(n.ccy.slice(0, 3).join(' ')) + '</span>' : '') + '</span></a>';
    });
    if (!list.length) html += '<p class="empty">NO MATCHES</p>';
    $('news').innerHTML = html;
  }
  // =====================================================================
  // Morning brief: today, the next 24h of ECON, markets, top headlines
  // =====================================================================
  function stamp(d) { return GC.iso(d) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function briefRows(list, econ, dayLab) {   // dayLab: label for a left-hand day column (shown on the first row only)
    return list.map(function (e, idx) {
      var c = GC.CAT_BY_ID[catOf(e)];
      var days = Math.round((GC.fromISO(e.date) - GC.fromISO(todayISO)) / 86400000);
      var title = e.finance ? (e.kind === 'cb' ? '<span class="star">★</span> ' : '') + '<b class="ccy">' + esc(e.ccy) + '</b> ' + esc(e.raw)
        : '<span class="tt">' + esc(e.title) + (e.age ? ' (' + e.age + ')' : '') + (e.isDue ? '<span class="due">' + (e.paid ? 'PAID' : 'DUE') + '</span>' : '') + '</span>';
      return '<button type="button" class="brow' + (e.finance && e.kind === 'cb' ? ' cb' : '') + (e.subId ? ' bsub' : '') + (dayLab != null && idx === 0 ? ' dfirst' : '') + '" data-bid="' + esc(e.id) + '">' +
        (dayLab != null ? '<span class="dl">' + (idx === 0 ? dayLab : '') + '</span>' : '') +
        '<span class="tm">' + (e.time ? tmHTML(e.time) : '') + '</span><span class="emo" aria-hidden="true">' + (e.emoji || c.emoji) + '</span>' +
        '<span class="t">' + title + (e.place ? (e.finance ? '<span class="pl"> @ ' + esc(e.place) + '</span>' : '<span class="pl2">@ ' + esc(e.place) + '</span>') : '') +
        (e.noteHTML ? '<span class="note">' + e.noteHTML + '</span>' : e.note && !e.bill ? '<span class="note">' + esc(e.note) + '</span>' : '') + '</span>' +
        '<span class="cd">' + (econ && days === 1 ? 'TMR' : '') + '</span></button>';
    }).join('');
  }
  function renderBrief() {
    if (!unlocked) return;
    var now = new Date(), h = now.getHours(), l = dLabel(todayISO), tmr = GC.iso(GC.addDays(now, 1));
    var byTime = function (a, b) { return (a.time || '') < (b.time || '') ? -1 : 1; };
    var mineOf = function (d) { return allEntries().filter(function (e) { return e.date === d && !(e.bill && !e.isDue); }).sort(byTime); };
    var html = '<div class="bhead"><span>' + (h < 12 ? 'GOOD MORNING' : h < 18 ? 'GOOD AFTERNOON' : 'GOOD EVENING') + ' · ' + l.dow + ' ' + l.day + ' ' + l.mon + '</span>' +
      '<span class="bhb"><button class="key" type="button" data-bcal="1" aria-label="Month view">📅</button><button class="key" type="button" data-gsearch="1" aria-label="Search everything">🔎</button>' +
      '<button class="key" type="button" data-bmenu="1" aria-label="Menu">···' + (updateReady ? ' ●' : '') + '</button></span></div>';
    if (typeof DAILY !== 'undefined' && DAILY.length) {   // one item a day, the same all day
      var dayNo = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(2026, 0, 1)) / 864e5);
      var it = DAILY[((dayNo * 37) % DAILY.length + DAILY.length) % DAILY.length];   // stepping by 37 mixes the topics
      var KIND = { m: 'MONEY', h: 'HABIT', t: 'DID YOU KNOW', q: 'QUOTE' };
      html += '<div class="bdaily' + (it[0] === 'q' ? ' q' : '') + '"><span class="dk">' + KIND[it[0]] + '</span>' +
        (it[0] === 'q' ? '“' + esc(it[1]) + '” <span class="ds">— ' + esc(it[2]) + '</span>' : esc(it[1])) + '</div>';
    }

    // today / tomorrow
    // weekly backup reminder: shows when the last backup is over 7 days old (or never), unless snoozed today
    var bkAge = lastBackup ? Math.floor((Date.now() - lastBackup) / 864e5) : null, snooze = +(prefs('bkSnooze') || 0);
    if ((bkAge === null || bkAge >= 7) && Date.now() - snooze > 20 * 3600e3) {
      html += '<div class="bkcard"><div><b>🔒 Weekly backup</b><span class="small">' + (bkAge === null ? 'No backup saved yet.' : 'Last backup ' + bkAge + ' days ago.') + ' Save an encrypted copy to iCloud Drive.</span></div>' +
        '<div class="bkbtns"><button class="btn" type="button" data-act="bk-later">Later</button><button class="btn primary" type="button" data-act="export">Back up</button></div></div>';
    }
    // nudges: trips under way or coming up, and birthdays in the next 14 days
    var nudges = '';
    sortedTrips().filter(function (tp) { return tripState(tp).when !== 'past'; }).forEach(function (tp) {   // every trip under way or coming up, soonest first
      var ts = tripState(tp); nudges += '<button type="button" class="bnudge" data-btrip="' + esc(tp.id) + '"><span>✈️</span><span><b>' + esc(tp.name) + '</b> · ' + ts.label + ' <span class="small">(' + tripRange(tp) + ')</span></span></button>';
    });
    var bdLo = todayISO, bdHi = GC.iso(GC.addDays(now, 14));
    allEntries().filter(function (e) { return isBirthday(e) && e.date >= bdLo && e.date <= bdHi; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }).slice(0, 3).forEach(function (e) {
      var dd = Math.round((GC.fromISO(e.date) - GC.fromISO(todayISO)) / 864e5), l = dLabel(e.date);
      nudges += '<button type="button" class="bnudge" data-bid="' + esc(e.id) + '"><span>🎂</span><span><b>' + esc(e.title) + '</b> · ' + (dd === 0 ? 'today' : dd === 1 ? 'tomorrow' : 'in ' + dd + ' days') +
        ' <span class="small">(' + l.dow + ' ' + l.day + ' ' + l.mon + (e.age ? ', turns ' + e.age : '') + ')</span></span></button>';
    });
    if (nudges) html += '<div class="bnudges">' + nudges + '</div>';
    // events: today and the next 6 days, grouped by day; days with nothing are skipped (today always shows)
    var wk = '', wkCount = 0;
    for (var di = 0; di < 7; di++) {
      var dd = GC.iso(GC.addDays(now, di)), list = mineOf(dd);
      if (!list.length && di > 0) continue;
      var dl = dLabel(dd);
      var lab = di === 0 ? 'TODAY' : di === 1 ? 'TMR' : dl.dow + ' ' + dl.day;
      wk += list.length ? briefRows(list, false, lab) : '<div class="brow dfirst bempty"><span class="dl">' + lab + '</span><span class="tm">-</span></div>';
      wkCount += list.length;
    }
    html += '<section class="bsec"><h2 class="mbar"><span>EVENTS · NEXT 7 DAYS</span><span class="n">' + wkCount + '</span></h2>' +
      '<div class="bscroll bweek">' + wk + '</div>' + (wkCount > 3 ? '<div class="bmore">↓ scroll for more</div>' : '');
    var mo = Tools.weekOut(todayISO, GC.iso(GC.addDays(now, 6)));   // subscriptions and loan payments due this week
    if (mo.n) html += '<button type="button" class="bmoney" data-bmoney="1"><span class="k">MONEY OUT · 7 DAYS</span><span><b>' + Tools.money(mo.cash, 'SGD') + '</b> cash' +
      (mo.other > 0.005 ? ' · ' + Object.keys(mo.byWho).map(function (k) { return esc(k) + ' ' + Tools.money(mo.byWho[k], 'SGD'); }).join(' · ') : '') +
      ' · ' + mo.n + ' payment' + (mo.n === 1 ? '' : 's') + '</span></button>';

    html += '</section>';

    // mail: latest Primary emails (only while signed in)
    if (Gmail.token()) {
      if ((!BMAIL.list || Date.now() - BMAIL.at > 5 * 60000) && !BMAIL.loading) loadBriefMail();
      var ml2 = BMAIL.list || [];
      html += '<section class="bsec"><h2 class="mbar"><span>MAIL · PAST 7 DAYS</span><span class="n">' + (BMAIL.list ? BMAIL.list.filter(isUnread).length + ' unread' : '') + '</span></h2>' +
        (ml2.length ? '<div class="bmail' + (ml2.length > 3 ? ' bscroll' : '') + '">' + ml2.map(function (m) {
          return '<button type="button" class="mrow' + (isUnread(m) ? '' : ' read') + '" data-bmid="' + esc(m.id) + '"><span class="mt2">' + esc(mailWhen(m.date)) + '</span>' +
            '<span><span class="mf' + (isUnread(m) ? ' unread' : '') + '">' + esc(m.from) + '</span><span class="ms">' + esc(m.subject) + '</span></span></button>';
        }).join('') + '</div>' + (ml2.length > 3 ? '<div class="bmore">↓ scroll for ' + (ml2.length - 3) + ' more</div>' : '')
          : '<p class="bnone">' + (BMAIL.loading || !BMAIL.list ? 'Loading…' : 'No mail in the past 7 days.') + '</p>') + '</section>';
    } else {
      html += '<section class="bsec"><h2 class="mbar"><span>MAIL</span></h2><p class="bnone"><button class="btn" type="button" data-bgo="1">Sign in to Gmail</button></p></section>';
    }

    // ECON: only what's still to come in the next 24 hours (released data stays in the ECON calendar)
    var lo = stamp(now), hi = stamp(new Date(now.getTime() + 24 * 3600e3));
    var econ = financeItems().filter(function (e) { var k = e.date + ' ' + (e.time || '12:00'); return k >= lo && k <= hi; })
      .sort(function (a, b) { return (a.date + (a.time || '12:00')) < (b.date + (b.time || '12:00')) ? -1 : 1; });
    html += '<section class="bsec"><h2 class="mbar"><span>ECON · NEXT 24H</span><span class="n">' + econ.length + '</span></h2>' +
      (econ.length ? (econ.length > 3
        ? '<div class="bscroll" id="becon">' + briefRows(econ, true) + '</div><div class="bmore">↓ scroll for ' + (econ.length - 3) + ' more</div>'
        : briefRows(econ, true)) : '<p class="bnone">No tier-1 releases in the next 24 hours.</p>') + '</section>';

    // markets
    var tk = MKT && MKT.items ? MKT.items.filter(function (q) { return q.tk !== false; }) : [];
    html += '<section class="bsec"><h2 class="mbar"><span>MARKETS · VS PREVIOUS CLOSE</span></h2>' + (tk.length ? '<div class="bgrid">' + tk.map(function (q) {
      var f = fmtQ(q);
      return '<div class="bq"><b>' + esc(q.k) + '</b><span class="v">' + f.v + ' <span style="color:var(--' + (f.cls === 'up' ? 'up' : f.cls === 'dn' ? 'red' : 'muted') + ')">' + f.ch + '</span></span></div>';
    }).join('') + '</div>' : '<p class="bnone">Loading prices…</p>') + '</section>';

    // market brief: made once a day at 7am SGT from the NY session headlines
    loadBrief();
    if (BRIEF && BRIEF.items) {
      html += '<section class="bsec"><h2 class="mbar"><span>MARKET BRIEF · ' + esc((BRIEF.label || '').toUpperCase()) + '</span></h2>' +
        (BRIEF.tone ? '<div class="bbul"><span class="bdot">•</span><span class="bt"><b>Overall:</b> ' + esc(BRIEF.tone.replace(/^([^:]+): /, '$1 — ')) + '</span></div>' : '') +
        BRIEF.items.filter(function (b) { return b.k !== 'macro'; }).map(function (b) {
          return '<a class="bbul" href="' + esc(b.url) + '" target="_blank" rel="noopener noreferrer"><span class="bdot">•</span><span class="bt"><b>' + esc(b.label) + ':</b> ' + esc(b.t) + ' <span class="bs">(' + esc(b.src) + ')</span></span></a>';
        }).join('') + '</section>';
    }

    // headlines: central banks, then FX/rates/macro, then Singapore
    var picks = [];
    if (NEWS && NEWS.items) {
      var since = stamp(new Date(now - 14 * 3600e3)), seen = {};
      var take = function (pred, n) {
        NEWS.items.filter(function (x) { return x.t >= since && !seen[x.url] && pred(x); }).slice(0, n).forEach(function (x) { seen[x.url] = 1; picks.push(x); });
      };
      // US first; other regions only when it's front-page, market-moving news
      var US = /\b(u\.s\.|us|usa|america|fed|fomc|powell|treasur(y|ies)|wall street|white house|congress|nonfarm|payrolls?|dollar)\b/i;
      var BIG = /\b(crash(es|ed)?|plunge[sd]?|tumble[sd]?|rout|sell-?off|turmoil|panic|crisis|contagion|default(s|ed)?|bailout|collapse[sd]?|bank run|insolven|emergency|surprise (rate )?(cut|hike)|intervene[sd]?|intervention|war|invasion|attack|sanctions?|downgrade[sd]?|halt(s|ed)?|record (low|high)|resign(s|ed|ation)?)\b/i;
      var isUS = function (x) { return (x.ccy || []).indexOf('USD') >= 0 || US.test(x.title); };
      take(function (x) { return x.cb && x.src === 'FED'; }, 2);
      take(function (x) { return !x.sg && !x.cb && x.kind === 'macro' && isUS(x); }, 5);
      take(function (x) { return !x.sg && BIG.test(x.title); }, 3);
      take(function (x) { return x.sg; }, 3);
      picks.sort(function (a, b) { return a.t < b.t ? 1 : -1; });
    }
    html += '<section class="bsec"><h2 class="mbar"><span>HEADLINES</span></h2>' + (picks.length ? picks.map(function (n) {
      return '<a class="nrow' + (n.cb ? ' cb' : '') + '" href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="nt">' + esc(n.t.slice(11)) + '</span><span class="ns">' + esc(n.src) + '</span>' +
        '<span class="nh">' + (n.cb ? '<span class="star">★</span> ' : '') + (n.sg ? '🇸🇬 ' : '') + esc(n.title) + '</span></a>';
    }).join('') : '<p class="bnone">' + (NEWS ? 'Nothing major in the last 14 hours.' : 'Loading headlines…') + '</p>') + '</section>';

    html += '<div class="bfoot">Prices and headlines are delayed (about 10–30 minutes). Pull down to refresh.' +
      (MKT && MKT.updated ? ' Prices ' + esc(MKT.updated.slice(11)) + '.' : '') + (NEWS && NEWS.updated ? ' Headlines ' + esc(NEWS.updated.slice(11)) + '.' : '') + '</div>';
    $('brief').innerHTML = html;
  }
  $('brief').addEventListener('click', function (e) {
    if (e.target.closest('[data-bmenu]')) { showMenu(); return; }
    if (e.target.closest('[data-gsearch]')) { showSearch(''); return; }
    if (e.target.closest('[data-bcal]')) { showMonth(); return; }
    var nt = e.target.closest('[data-btrip]'); if (nt) { showTrip(nt.getAttribute('data-btrip')); return; }
    if (e.target.closest('[data-bmoney]')) { Tools.select('subs'); setTab('tools'); return; }
    var bk = e.target.closest('.bkcard [data-act]');
    if (bk) { if (bk.getAttribute('data-act') === 'export') showExport(); else { prefs('bkSnooze', String(Date.now())); renderBrief(); } return; }
    var bm = e.target.closest('[data-bmid]'); if (bm) { if (!lpJust) openMail(bm.getAttribute('data-bmid')); return; }
    if (e.target.closest('[data-bgo]')) { Gmail.start(); return; }
    var b = e.target.closest('[data-bid]'); if (!b) return;
    var id = b.getAttribute('data-bid');
    if (id.indexOf('hol-') === 0) showHoliday(id);
    else if (id.indexOf('fin-') === 0) showFinance(id);
    else if (id.indexOf('bill-') === 0) showBill(id);
    else if (id.indexOf('sub-') === 0) openSub(id);
    else if (id.indexOf('trip') === 0) { var tb = allEntries().filter(function (x) { return x.id === id; })[0]; if (tb) showTrip(tb.tripId); }
    else showView(id);
  });

  // =====================================================================
  // Notes
  // =====================================================================
  function noteTitle(n) { return n.title || (n.body || '').split('\n')[0].replace(/^[•\-\s]+/, '').slice(0, 80) || 'Untitled'; }
  function noteWhen(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    var l = dLabel(GC.iso(d));
    return l.day + ' ' + l.mon + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function renderNotes() {
    var q = $('q').value.trim().toLowerCase();
    renderNoteChips();
    var list = notes.filter(function (n) { return (n.title || n.body) && (noteFilter === 'all' || n.cat === noteFilter) && (!q || (n.title + ' ' + n.body + ' ' + (n.cat || '')).toLowerCase().indexOf(q) >= 0); })
      .sort(function (a, b) { return a.updated < b.updated ? 1 : -1; });
    var row = function (n) {
      var body = n.title ? n.body : (n.body || '').split('\n').slice(1).join('\n');
      return '<div class="nwrap"><div class="swipe-pin" aria-hidden="true">' + (n.pinned ? 'UNPIN' : '📌 PIN') + '</div>' +
        '<div class="swipe-del"><button type="button" data-ndel="' + esc(n.id) + '">DELETE</button></div>' +
        '<button type="button" class="nnote" data-note="' + esc(n.id) + '"><span class="nt1">' + esc(noteTitle(n)) + '</span><span class="nd">' + (n.cat && noteFilter === 'all' ? '<span class="ncat">' + esc(n.cat.toUpperCase()) + '</span>' : '') +
        (function () { var t = (n.body.match(/^\s*[☐☑] /gm) || []).length, d = (n.body.match(/^\s*☑ /gm) || []).length; return t ? '<span class="nck' + (d === t ? ' all' : '') + '">' + d + '/' + t + ' ✓</span> ' : ''; })() +
        ((n.files || []).length ? '<span class="nclip">📎 ' + n.files.length + '</span> ' : '') + esc(noteWhen(n.updated)) + '</span>' +
        '<span class="np">' + esc((body || '').trim().slice(0, 240)) + '</span></button></div>';
    };
    var pinned = list.filter(function (n) { return n.pinned; }), rest = list.filter(function (n) { return !n.pinned; });
    $('notes').innerHTML = '<div class="actions" style="margin-top:0.5rem"><button class="btn primary" type="button" data-newnote="1">+ New note</button></div>' + (pinned.length ? '<h2 class="mbar"><span>📌 PINNED</span><span class="n">' + pinned.length + '</span></h2>' + pinned.map(row).join('') : '') +
      '<h2 class="mbar"><span>NOTES</span><span class="n">' + rest.length + '</span></h2>' +
      (rest.length ? rest.map(row).join('') : '<p class="empty">' + (q ? 'NO MATCHES' + (noteFilter !== 'all' ? ' IN ' + esc(noteFilter.toUpperCase()) : '') : pinned.length ? 'No other notes.' : noteFilter !== 'all' ? 'No ' + esc(noteFilter) + ' notes yet.' : 'No notes yet. Tap + New note to write one.') + '</p>');
    if (q && noteFilter !== 'all') {   // matches in other categories
      var elsewhere = notes.filter(function (n) { return (n.title || n.body) && n.cat !== noteFilter && (n.title + ' ' + n.body + ' ' + (n.cat || '')).toLowerCase().indexOf(q) >= 0; }).length;
      if (elsewhere) $('notes').innerHTML += '<div class="actions"><button class="btn" type="button" data-nall="1">' + elsewhere + ' more in other categories · search all</button></div>';
    }
    $('q').placeholder = noteFilter === 'all' ? 'search notes' : 'search ' + noteFilter + ' notes';
  }
  function renderNoteChips() {
    var count = function (c) { return notes.filter(function (n) { return (n.title || n.body) && (c === 'all' || n.cat === c); }).length; };
    $('ntchips').innerHTML = [['all', 'All']].concat(noteCats.map(function (c) { return [c, c]; })).map(function (c) {
      return '<button class="chip" type="button" data-ncat="' + esc(c[0]) + '" aria-pressed="' + (noteFilter === c[0]) + '">' + esc(c[1]) + '<span class="n">' + count(c[0]) + '</span></button>';
    }).join('') + '<button class="chip" type="button" data-ncatedit="1" aria-label="Add or remove categories">+</button>';
  }
  function addNoteCat(name) {
    name = String(name || '').trim().slice(0, 20);
    if (!name) return null;
    var hit = noteCats.filter(function (c) { return c.toLowerCase() === name.toLowerCase(); })[0];
    if (hit) return hit;
    noteCats.push(name); persist(); return name;
  }
  function catSheet() {
    openSheet('<h2>Note categories</h2><div class="f"><input id="nc-new" placeholder="New category, e.g. Kids" maxlength="20"></div>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="nc-add">Add</button></div>' +
      '<div class="catlist">' + noteCats.map(function (c) {
        return '<div><span>' + esc(c) + '</span><button class="btn" type="button" data-ncdel="' + esc(c) + '">Remove</button></div>';
      }).join('') + '</div><p class="small">Removing a category keeps its notes; they just show under All.</p>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="close">Done</button></div>');
  }
  function catPickHTML(sel) {
    return '<div class="catpick" id="catpick">' + [''].concat(noteCats).map(function (c) {
      return '<button class="chip" type="button" data-pickcat="' + esc(c) + '" aria-pressed="' + ((sel || '') === c) + '">' + (c ? esc(c) : 'None') + '</button>';
    }).join('') + '<button class="chip" type="button" data-pickcat-new="1">+ New</button></div>' +
      '<div class="f" id="catnewrow" hidden><input id="cat-new" placeholder="New category name" maxlength="20"></div>';
  }
  function pickedCat() {
    var v = $('cat-new') && !$('catnewrow').hidden ? $('cat-new').value.trim() : '';
    if (v) return addNoteCat(v);
    var b = $('catpick') && $('catpick').querySelector('[aria-pressed="true"]');
    return b ? b.getAttribute('data-pickcat') : '';
  }
  // ---- save an email to Notes: choose the title and category first ----
  var pendingMailNote = null;
  function mailToNoteSheet(m) {
    pendingMailNote = m;
    openSheet('<h2>Save to Notes</h2><div class="f"><label class="small" for="mn-title">Title</label><input id="mn-title" value="' + esc(m.subject || '') + '"></div>' +
      '<span class="small">CATEGORY</span>' + catPickHTML(noteFilter !== 'all' ? noteFilter : '') +
      '<div class="actions"><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary grow" type="button" data-act="mn-save">Save note</button></div>');
  }
  function saveMailNote() {
    var m = pendingMailNote; if (!m) return;
    var title = $('mn-title').value.trim() || m.subject || 'Email', cat = pickedCat();
    pendingMailNote = null; closeSheet(); flashToast('Saving…');
    (m.text ? Promise.resolve(m) : fetchMail(m.id)).then(function (full) { return full; }, function () { return m; }).then(function (full) {
      var nowIso = new Date().toISOString();
      notes.push({ id: 'n' + uid(), title: title, body: mailNoteText(full), cat: cat || '', pinned: false, created: nowIso, updated: nowIso });
      persist(); if (tab === 'notes') renderNotes(); flashToast('Saved to Notes' + (cat ? ' · ' + cat : ''));
    });
  }
  // ---- long-press an email: quick actions ----
  function mailActions(id) {
    var m = (MAIL.list || []).concat(mailPins, BMAIL.list || []).filter(function (x) { return x.id === id; })[0]; if (!m) return;
    var pinned = mailPins.some(function (x) { return x.id === id; });
    openSheet('<h2 style="text-transform:none;letter-spacing:0">' + esc(m.subject) + '</h2><p class="small">' + esc(m.from) + '</p>' +
      '<div class="actions" style="flex-direction:column;align-items:stretch">' +
      '<button class="btn primary" type="button" data-mact="note" data-id="' + esc(id) + '">📝 Save to Notes</button>' +
      '<button class="btn" type="button" data-mact="pin" data-id="' + esc(id) + '">' + (pinned ? 'Unpin' : '📌 Pin') + '</button>' +
      '<button class="btn" type="button" data-gmail="' + esc(m.threadId || m.id) + '">Open in Gmail</button>' +
      '<button class="btn" type="button" data-act="close">Cancel</button></div>');
  }
  // Open an email in the Gmail app. Google doesn't document a link to one email, so this uses the app's
  // "conversation" link (works on some versions); if the app doesn't open within 1.5 s, the web link opens instead.
  function openInGmail(thread) {
    var web = 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(thread), left = false;
    var onHide = function () { if (document.hidden) left = true; };
    document.addEventListener('visibilitychange', onHide);
    setTimeout(function () { document.removeEventListener('visibilitychange', onHide); if (!left) window.open(web, '_blank', 'noopener'); }, 1500);
    location.href = 'googlegmail:///cv=' + encodeURIComponent(thread) + '/accountId=1&create-new-tab';
  }
  $('sheet').addEventListener('click', function (e) { var g = e.target.closest('[data-gmail]'); if (g) { e.preventDefault(); openInGmail(g.getAttribute('data-gmail')); } });
  var lp = null, lpJust = false;
  function lpStart(e) {
    var el = e.target.closest('[data-mid],[data-bmid]'); if (!el) return;
    var id = el.getAttribute('data-mid') || el.getAttribute('data-bmid');
    lp = { x: e.clientX, y: e.clientY, t: setTimeout(function () {
      lp = null; lpJust = true; mJust = true; setTimeout(function () { lpJust = false; mJust = false; }, 450);
      if (navigator.vibrate) navigator.vibrate(10);
      mailActions(id);
    }, 550) };
  }
  function lpMove(e) { if (lp && (Math.abs(e.clientX - lp.x) > 8 || Math.abs(e.clientY - lp.y) > 8)) { clearTimeout(lp.t); lp = null; } }
  function lpEnd() { if (lp) { clearTimeout(lp.t); lp = null; } }
  ['mail', 'brief'].forEach(function (id) {
    $(id).addEventListener('pointerdown', lpStart);
    $(id).addEventListener('pointermove', lpMove);
    $(id).addEventListener('pointerup', lpEnd);
    $(id).addEventListener('pointercancel', lpEnd);
    $(id).addEventListener('contextmenu', function (e) { if (e.target.closest('[data-mid],[data-bmid]')) e.preventDefault(); });
  });
  $('ntchips').addEventListener('click', function (e) {
    if (e.target.closest('[data-ncatedit]')) { catSheet(); return; }
    var b = e.target.closest('[data-ncat]'); if (!b) return;
    noteFilter = b.getAttribute('data-ncat'); renderNotes(); SC().scrollTop = 0;
  });
  $('sheet').addEventListener('click', function (e) {
    var b = e.target.closest('[data-pickcat]');
    if (b) { $('catpick').querySelectorAll('[data-pickcat]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); $('catnewrow').hidden = true; return; }
    if (e.target.closest('[data-pickcat-new]')) { $('catpick').querySelectorAll('[data-pickcat]').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); }); $('catnewrow').hidden = false; $('cat-new').focus(); return; }
    b = e.target.closest('[data-ncdel]');
    if (b) {
      var c = b.getAttribute('data-ncdel');
      noteCats = noteCats.filter(function (x) { return x !== c; });
      notes.forEach(function (n) { if (n.cat === c) n.cat = ''; });
      if (noteFilter === c) noteFilter = 'all';
      persist(); catSheet(); if (tab === 'notes') renderNotes(); return;
    }
    b = e.target.closest('[data-restore]');
    if (b) {
      var pick = restoreList[Number(b.getAttribute('data-restore'))]; if (!pick) return;
      var full = b.getAttribute('data-full') === '1';
      if (full && !window.confirm('Replace everything (calendar, notes, pinned mail, watchlist) with this copy? Your current data is saved to this list first, so you can undo.')) return;
      persist.keep = true; persist.allowWipe = true; persist();   // current copy always goes into the history first
      saving.then(function () {
        closeSheet();
        if (full) { enterApp(pick.data); persist.allowWipe = true; persist(); flashToast('Restored'); return; }
        // add back: calendar entries and bills from the copy that you don't have now; everything else stays as it is
        var d = pick.data, have = {}, haveR = {}, addI = 0, addR = 0;
        items.forEach(function (i) { have[i.id] = 1; }); rules.forEach(function (r) { haveR[r.id] = 1; });
        (d.items || []).forEach(function (i) { if (i && i.id && !have[i.id]) { items.push(i); addI++; } });
        (d.rules || []).forEach(function (r) { if (r && r.id && !haveR[r.id]) { rules.push(r); addR++; } });
        Object.keys(d.paid || {}).forEach(function (k) { if (!(k in paid)) paid[k] = d.paid[k]; });
        var ht = {}; trips.forEach(function (t) { ht[t.id] = 1; }); (d.trips || []).forEach(function (t) { if (t && t.id && !ht[t.id]) { trips.push(t); addR++; } });
        var hs = {}; subs.forEach(function (s) { hs[s.id] = 1; }); (d.subs || []).forEach(function (s) { if (s && s.id && !hs[s.id]) { subs.push(s); addR++; } }); Tools.setSubs(subs);
        persist(); refresh(); if (tab === 'brief') renderBrief();
        flashToast(addI || addR ? 'Added back ' + addI + ' entries' + (addR ? ' and ' + addR + ' bills/recurring' : '') : 'Nothing missing: you already have everything in that copy');
      });
      return;
    }
    b = e.target.closest('[data-mact]');
    if (b) {
      var mid = b.getAttribute('data-id'), m = (MAIL.list || []).concat(mailPins, BMAIL.list || []).filter(function (x) { return x.id === mid; })[0];
      if (b.getAttribute('data-mact') === 'note' && m) mailToNoteSheet(mailCache[mid] || m);
      else if (b.getAttribute('data-mact') === 'pin') { closeSheet(); toggleMailPin(mid); }
    }
  });
  $('sheet').addEventListener('change', function (e) {
    if (e.target.id !== 'n-cat' || !noteEd) return;
    var v = e.target.value;
    if (v === '__new') {
      var name = addNoteCat(window.prompt('New category name') || '');
      if (!name) { e.target.value = noteEd.cat || ''; return; }
      v = name;
      e.target.innerHTML = noteCatOptions(v);
    }
    noteEd.cat = v; noteChanged();
  });
  function noteCatOptions(sel) {
    return [''].concat(noteCats).map(function (c) { return '<option value="' + esc(c) + '"' + ((sel || '') === c ? ' selected' : '') + '>' + (c ? esc(c) : 'No category') + '</option>'; }).join('') + '<option value="__new">+ New category…</option>';
  }
  var noteEd = null, noteTimer = null, noteDelArmed = false;
  function openNote(id) {
    var now = new Date().toISOString();
    noteEd = notes.filter(function (n) { return n.id === id; })[0] || { id: 'n' + uid(), title: '', body: '', cat: noteFilter !== 'all' ? noteFilter : '', pinned: false, created: now, updated: now };
    noteDelArmed = false;
    openSheet('<div class="ned f"><input id="n-title" placeholder="Title (optional)" value="' + esc(noteEd.title) + '">' +
      '<select id="n-cat" aria-label="Category">' + noteCatOptions(noteEd.cat) + '</select>' +
      '<div class="nfiles" id="n-files">' + filesHTML(noteEd) + '</div>' +
      '<div class="ntool" id="ntool">' +
        [['bullet', '•', 'Bullet list'], ['num', '1.', 'Numbered list'], ['check', '☐', 'Checklist'], ['tick', '☑', 'Tick or untick this line'],
         ['time', '🕐', 'Insert date and time'], ['line', '—', 'Divider'], ['share', 'Share', 'Share this note']].map(function (t) {
          return '<button type="button" class="key" data-fmt="' + t[0] + '" aria-label="' + t[2] + '">' + t[1] + '</button>';
        }).join('') + '</div>' +
      '<textarea id="n-body" placeholder="Write anything: call notes, levels to watch, ideas…">' + esc(noteEd.body) + '</textarea></div>' +
      '<div id="n-msg" class="small" hidden></div>' +
      '<div class="actions"><label class="btn natt">📎 Attach<input type="file" id="n-file" accept="application/pdf,image/*" multiple hidden></label>' +
      '<button class="btn" type="button" data-act="n-pin">' + (noteEd.pinned ? 'Unpin' : '📌 Pin') + '</button>' +

      '<button class="btn" type="button" data-act="n-events">Make events</button>' +
      '<button class="btn danger" type="button" data-act="n-del">Delete</button>' +
      '<button class="btn primary" type="button" data-act="n-done">Done</button></div>');
    if (!id) setTimeout(function () { if ($('n-body')) $('n-body').focus(); }, 60);
  }
  // ---------- attachments on notes (PDFs, photos): stored encrypted on this iPhone ----------
  var fileDelArmed = '';
  function fmtSize(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  function filesHTML(n) {
    return (n.files || []).map(function (f) {
      return '<div class="nfile"><button type="button" class="nfv" data-fview="' + esc(f.id) + '"><span class="nfi">' + (/^image\//.test(f.type) ? '🖼' : '📄') + '</span>' +
        '<span class="nfn"><b>' + esc(f.name) + '</b><span>' + fmtSize(f.size) + '</span></span></button>' +
        '<button type="button" class="px" data-fdel="' + esc(f.id) + '" aria-label="Remove ' + esc(f.name) + '">' + (fileDelArmed === f.id ? 'Remove?' : '✕') + '</button></div>';
    }).join('');
  }
  function redrawFiles() { if ($('n-files') && noteEd) $('n-files').innerHTML = filesHTML(noteEd); }
  async function attachFiles(list) {
    if (!noteEd || !list || !list.length) return;
    var MAX = 40 * 1048576, added = 0, skipped = [];
    noteMsg('Saving ' + list.length + ' file' + (list.length === 1 ? '' : 's') + '…');
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (f.size > MAX) { skipped.push(f.name); continue; }
      var id = 'f' + uid(), bytes = new Uint8Array(await f.arrayBuffer());
      await Vault.putFile(id, bytes);
      noteEd.files = (noteEd.files || []).concat([{ id: id, name: f.name || 'file', size: f.size, type: f.type || 'application/octet-stream', at: new Date().toISOString() }]);
      added++;
    }
    if (!noteEd.title && added && noteEd.files.length === added) { noteEd.title = noteEd.files[0].name.replace(/\.[a-z0-9]+$/i, ''); if ($('n-title')) $('n-title').value = noteEd.title; }
    noteChanged(); clearTimeout(noteTimer); persist(); redrawFiles();
    noteMsg((added ? added + ' file' + (added === 1 ? '' : 's') + ' attached. Stored encrypted on this iPhone and included in backups.' : '') + (skipped.length ? ' Too big (over 40 MB): ' + esc(skipped.join(', ')) : ''));
  }
  var viewUrl = null;
  async function viewFile(id) {
    var meta = null; notes.concat(noteEd ? [noteEd] : []).some(function (n) { return (n.files || []).some(function (f) { if (f.id === id) { meta = f; return true; } }); });
    if (!meta) return;
    var bytes = null; try { bytes = await Vault.getFile(id); } catch (e) { flashToast('This file can\u2019t be opened. Attach it again.'); return; }
    if (!bytes) { flashToast('That file is missing on this iPhone'); return; }
    var blob = new Blob([bytes], { type: meta.type }); if (viewUrl) URL.revokeObjectURL(viewUrl); viewUrl = URL.createObjectURL(blob);
    var v = $('fviewer'); v.hidden = false; v.dataset.fid = id;
    v.innerHTML = '<div class="fvh"><b>' + esc(meta.name) + '</b><button class="btn" type="button" data-fv="share">Share / Save</button>' +
      '<a class="btn" href="' + viewUrl + '" target="_blank" rel="noopener">Open</a><button class="btn primary" type="button" data-fv="close">Close</button></div>' +
      (/^image\//.test(meta.type) ? '<div class="fvb"><img src="' + viewUrl + '" alt=""></div>' : '<iframe class="fvb" src="' + viewUrl + '" title="' + esc(meta.name) + '"></iframe>');
    viewFile.meta = meta; viewFile.blob = blob;
  }
  function closeViewer() { var v = $('fviewer'); v.hidden = true; v.innerHTML = ''; if (viewUrl) { URL.revokeObjectURL(viewUrl); viewUrl = null; } }
  $('fviewer').addEventListener('click', function (e) {
    var b = e.target.closest('[data-fv]'); if (!b) return;
    if (b.getAttribute('data-fv') === 'close') return closeViewer();
    var m = viewFile.meta, file = null; try { file = new File([viewFile.blob], m.name, { type: m.type }); } catch (x) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(function () {});
    else flashToast('Use Open, then the share button');
  });
  $('sheet').addEventListener('change', function (e) { if (e.target.id === 'n-file') { attachFiles([].slice.call(e.target.files || [])).catch(function (x) { noteMsg('Could not save the file: ' + esc(x.message || x)); }); e.target.value = ''; } });
  $('sheet').addEventListener('click', function (e) {
    var v = e.target.closest('[data-fview]'); if (v) { viewFile(v.getAttribute('data-fview')); return; }
    var d = e.target.closest('[data-fdel]'); if (!d || !noteEd) return;
    var id = d.getAttribute('data-fdel');
    if (fileDelArmed !== id) { fileDelArmed = id; redrawFiles(); return; }
    fileDelArmed = ''; noteEd.files = (noteEd.files || []).filter(function (f) { return f.id !== id; });
    noteChanged(); clearTimeout(noteTimer); persist(); redrawFiles(); Vault.delFile(id).catch(function () {});
  });
  function noteChanged() {
    if (!noteEd) return;
    noteEd.title = $('n-title').value; noteEd.body = $('n-body').value; noteEd.updated = new Date().toISOString();
    if ((noteEd.title || noteEd.body || (noteEd.files || []).length) && notes.indexOf(noteEd) < 0) notes.push(noteEd);
    clearTimeout(noteTimer); noteTimer = setTimeout(persist, 600);
  }
  function noteMsg(html) { var m = $('n-msg'); if (m) { m.innerHTML = html; m.hidden = !html; } }
  // swipe left/right inside an open email
  var msx = null;
  $('sheet').addEventListener('touchstart', function (e) { msx = $('sheet').querySelector('.mbody') && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; }, { passive: true });
  $('sheet').addEventListener('touchend', function (e) {
    if (!msx) return;
    var t = e.changedTouches[0], dx = t.clientX - msx.x, dy = t.clientY - msx.y; msx = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) mailStep(dx < 0 ? 1 : -1);
  }, { passive: true });
  $('sheet').addEventListener('change', function (e) {
    if (e.target.id !== 'impfile' || !e.target.files || !e.target.files[0]) return;
    var r = new FileReader();
    r.onload = function () { restoreText(String(r.result)); };
    r.readAsText(e.target.files[0]);
  });
  $('sheet').addEventListener('input', function (e) { if (noteEd && (e.target.id === 'n-title' || e.target.id === 'n-body')) noteChanged(); });

  // ---- note formatting: plain text with list markers, so it stays readable anywhere you share it ----
  var LIST_RE = /^(\s*)(• |(\d+)\. |☐ |☑ )?(.*)$/;
  function lineBounds(v, a, b) {
    var s = v.lastIndexOf('\n', a - 1) + 1, e = v.indexOf('\n', b); if (e < 0) e = v.length;
    return [s, e];
  }
  function setBody(ta, v, caret) { ta.value = v; ta.focus(); try { ta.setSelectionRange(caret, caret); } catch (x) {} noteChanged(); }
  function fmtLines(kind) {
    var ta = $('n-body'), v = ta.value, r = lineBounds(v, ta.selectionStart, ta.selectionEnd);
    var lines = v.slice(r[0], r[1]).split('\n');
    var prev = v.slice(0, Math.max(0, r[0] - 1)).split('\n').pop(), pm = LIST_RE.exec(prev), n = pm && pm[3] ? +pm[3] + 1 : 1;
    var allSame = lines.every(function (l) { var m = LIST_RE.exec(l); return kind === 'bullet' ? m[2] === '• ' : kind === 'num' ? !!m[3] : (m[2] === '☐ ' || m[2] === '☑ '); });
    var out = lines.map(function (l) {
      var m = LIST_RE.exec(l), ind = m[1], txt = m[4];
      if (allSame) return ind + txt;                                   // tapping again removes the markers
      if (kind === 'bullet') return ind + '• ' + txt;
      if (kind === 'num') return ind + (n++) + '. ' + txt;
      return ind + (m[2] === '☑ ' ? '☑ ' : '☐ ') + txt;
    }).join('\n');
    setBody(ta, v.slice(0, r[0]) + out + v.slice(r[1]), r[0] + out.length);
  }
  function tickLines() {
    var ta = $('n-body'), v = ta.value, r = lineBounds(v, ta.selectionStart, ta.selectionEnd), pos = ta.selectionStart;
    var out = v.slice(r[0], r[1]).split('\n').map(function (l) {
      var m = LIST_RE.exec(l);
      return m[2] === '☐ ' ? m[1] + '☑ ' + m[4] : m[2] === '☑ ' ? m[1] + '☐ ' + m[4] : m[1] + '☐ ' + (m[2] || '') + m[4];
    }).join('\n');
    setBody(ta, v.slice(0, r[0]) + out + v.slice(r[1]), Math.min(pos + (out.length - (r[1] - r[0])), r[0] + out.length));
  }
  function insertText(t) {
    var ta = $('n-body'), v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    if (a > 0 && v[a - 1] !== '\n' && t.charAt(0) === '\n') t = t; else if (a === 0 || v[a - 1] === '\n') t = t.replace(/^\n/, '');
    setBody(ta, v.slice(0, a) + t + v.slice(b), a + t.length);
  }
  function shareNote() {
    noteChanged();
    var text = (noteEd.title ? noteEd.title + '\n\n' : '') + noteEd.body;
    if (navigator.share) navigator.share({ title: noteEd.title || 'Note', text: text }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { noteMsg('Copied to clipboard.'); });
  }
  // keep the keyboard up while tapping the formatting bar
  $('sheet').addEventListener('pointerdown', function (e) { if (e.target.closest('#ntool')) e.preventDefault(); });
  $('sheet').addEventListener('click', function (e) {
    var b = e.target.closest('[data-fmt]'); if (!b || !noteEd) return;
    var f = b.getAttribute('data-fmt'), now = new Date(), l = dLabel(GC.iso(now));
    if (f === 'bullet' || f === 'num' || f === 'check') fmtLines(f);
    else if (f === 'tick') tickLines();
    else if (f === 'time') insertText('\n[' + l.day + ' ' + l.mon.charAt(0) + l.mon.slice(1).toLowerCase() + ' ' + ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2) + '] ');
    else if (f === 'line') insertText('\n———————————\n');
    else if (f === 'share') shareNote();
  });
  // return on a list line starts the next item; return on an empty item ends the list
  $('sheet').addEventListener('keydown', function (e) {
    if (e.target.id !== 'n-body' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    var ta = e.target, v = ta.value, a = ta.selectionStart;
    if (a !== ta.selectionEnd) return;
    var s = v.lastIndexOf('\n', a - 1) + 1, line = v.slice(s, a), m = LIST_RE.exec(line);
    if (!m[2]) return;
    e.preventDefault();
    if (!m[4].trim() && v.slice(a, (v.indexOf('\n', a) + 1 || v.length + 1) - 1).trim() === '') { setBody(ta, v.slice(0, s) + m[1] + v.slice(a), s + m[1].length); return; }
    var next = m[3] ? (+m[3] + 1) + '. ' : m[2] === '☑ ' ? '☐ ' : m[2];
    var ins = '\n' + m[1] + next;
    setBody(ta, v.slice(0, a) + ins + v.slice(a), a + ins.length);
  });

  // =====================================================================
  // Mail (Gmail, read-only). Emails are fetched to the phone and shown; they are not stored.
  // =====================================================================
  var MAIL = { list: null, filter: 'all', q: '', loading: false, err: '', next: '', more: false };
  function isUnread(m) { return m.unread && !seenSet[m.id]; }
  // the Brief keeps its own list: inbox, past 7 days
  var BMAIL = { list: null, loading: false, at: 0 };
  function loadBriefMail() {
    if (!Gmail.token() || BMAIL.loading) return Promise.resolve();
    BMAIL.loading = true;
    return Gmail.page('in:inbox newer_than:7d', 30, '').then(function (r) { BMAIL.list = r.list; BMAIL.at = Date.now(); }, function () {})
      .then(function () { BMAIL.loading = false; if (tab === 'brief') renderBrief(); });
  }
  function markSeen(id) { if (!seenSet[id]) { seenSet[id] = 1; mailSeen.push(id); persist(); } }
  var MAIL_CHIPS = [['all', 'All mail'], ['inbox', 'Inbox'], ['unread', 'Unread'], ['banks', '🏦 Banks & bills']];
  var BANK_Q = '(from:dbs.com OR from:posb.com.sg OR from:uob.com.sg OR from:citibank.com OR from:citi.com OR from:hsbc.com.sg OR from:trustbank.sg OR from:ocbc.com OR from:sc.com OR from:spgroup.com.sg OR subject:(statement OR bill OR "payment due" OR transaction))';
  function mailQuery() {
    var base = { all: '', inbox: 'in:inbox', unread: 'is:unread', banks: BANK_Q, primary: 'in:inbox category:primary' }[MAIL.filter];
    return (base + (MAIL.q ? ' ' + MAIL.q : '')).trim();
  }
  function mailWhen(ms) {
    var d = new Date(ms), iso = GC.iso(d), hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    return iso === todayISO ? hm : (function () { var l = dLabel(iso); return l.day + ' ' + l.mon; })();
  }
  function loadMail() {
    if (!Gmail.token()) { MAIL.err = 'signin'; renderMail(); if (tab === 'brief') renderBrief(); return Promise.resolve(); }
    MAIL.loading = true; MAIL.err = ''; if (tab === 'mail') renderMail();
    return Gmail.page(mailQuery(), 40, '').then(function (r) { MAIL.list = r.list; MAIL.next = r.next; }, function (e) { MAIL.err = e.message || String(e); })
      .then(function () { MAIL.loading = false; if (tab === 'mail') renderMail(); if (tab === 'brief') renderBrief(); });
  }
  function loadOlder() {   // next 40, all the way back
    if (!MAIL.next || MAIL.more || !Gmail.token()) return;
    MAIL.more = true; if (tab === 'mail') renderMail();
    Gmail.page(mailQuery(), 40, MAIL.next).then(function (r) {
      var seen = {}; (MAIL.list || []).forEach(function (m) { seen[m.id] = 1; });
      MAIL.list = (MAIL.list || []).concat(r.list.filter(function (m) { return !seen[m.id]; }));
      MAIL.next = r.next;
    }, function (e) { MAIL.err = e.message || String(e); }).then(function () { MAIL.more = false; if (tab === 'mail') renderMail(); });
  }
  function signinCard(why) {
    return '<div class="mcard"><b>Connect Gmail</b><p class="small">' + esc(why) + ' You sign in on Google\'s own page; access is read-only and your emails go straight between this iPhone and Google. Google keeps you signed in for about an hour at a time.</p>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="gmail-go">Sign in with Google</button></div></div>';
  }
  function renderMailChips() {
    $('mchips').innerHTML = MAIL_CHIPS.map(function (c) { return '<button class="chip" type="button" data-m="' + c[0] + '" aria-pressed="' + (MAIL.filter === c[0]) + '">' + esc(c[1]) + '</button>'; }).join('');
  }
  function renderMail() {
    try { renderMail2(); } catch (e) { $('mail').innerHTML = '<p class="err" style="margin-top:1rem">Mail could not be shown: ' + esc(e.message || e) + '</p><p class="small">Gmail: ' + esc(Gmail.status()) + '</p>'; }
  }
  function renderMail2() {
    if (!Gmail.token()) { $('mail').innerHTML = signinCard('Read your Gmail here (and your Hotmail, if you forward it to Gmail).'); return; }
    var h = (MAIL.loading || MAIL.err) ? '<div class="nmeta">' + (MAIL.loading ? 'Loading…' : '<span class="err">' + esc(MAIL.err) + '</span>') + '</div>' : '';
    var pinned = {}; mailPins.forEach(function (p) { pinned[p.id] = 1; });
    var row = function (m) {
      return '<div class="mwrap"><div class="swipe-pin" aria-hidden="true">' + (pinned[m.id] ? 'UNPIN' : '📌 PIN') + '</div>' +
        '<button type="button" class="mrow' + (isUnread(m) ? '' : ' read') + '" data-mid="' + esc(m.id) + '"><span class="mt2">' + esc(mailWhen(m.date)) + '</span>' +
        '<span><span class="mf' + (isUnread(m) ? ' unread' : '') + '">' + (pinned[m.id] ? '📌 ' : '') + esc(m.from) + '</span><span class="ms">' + esc(m.subject) + '</span>' +
        (m.snippet ? '<span class="mp">' + esc(m.snippet) + '</span>' : '') + '</span></button></div>';
    };
    if (mailPins.length) h += '<h2 class="mbar"><span>📌 PINNED</span><span class="n">' + mailPins.length + '</span></h2>' +
      mailPins.slice().sort(function (a, b) { return b.date - a.date; }).map(row).join('');
    var lastDay = '';
    (MAIL.list || []).forEach(function (m) {
      var day = GC.iso(new Date(m.date));
      if (day !== lastDay) { var l = dLabel(day); h += '<h2 class="mbar"><span>' + (day === todayISO ? 'TODAY · ' : '') + l.dow + ' ' + l.day + ' ' + l.mon + '</span></h2>'; lastDay = day; }
      h += row(m);
    });
    if (MAIL.list && !MAIL.list.length) h += '<p class="empty">No emails here.</p>';
    if (MAIL.list && MAIL.list.length) h += MAIL.next
      ? '<div class="actions" style="justify-content:center;margin:0.8rem 0"><button class="btn" type="button" data-older="1"' + (MAIL.more ? ' disabled' : '') + '>' + (MAIL.more ? 'Loading older…' : 'Load older') + '</button></div>'
      : '<p class="empty">End of your mail.</p>';
    var y = SC().scrollTop;
    $('mail').innerHTML = h;
    SC().scrollTop = y;
  }
  // ---- quick summary: the most informative sentences plus key facts, worked out on the phone (no AI, nothing sent) ----
  var SUM_NOISE = /(unsubscribe|view (?:this|it) in (?:your )?browser|privacy (?:policy|notice)|all rights reserved|©|copyright|do not reply|no-?reply|this (?:e-?mail|message) (?:was|is) (?:sent|intended)|manage (?:your )?(?:preferences|subscription)|terms (?:and|&) conditions|click here|download (?:the|our) app|follow us|sent from my|confidential)/i;
  var SUM_GREET = /^(dear|hi|hello|hey|good (?:morning|afternoon|evening)|greetings|thank you for|thanks for|we hope|hope you|regards|best|cheers|warm regards|kind regards|sincerely|yours)\b/i;
  var SUM_USEFUL = /(due|deadline|by \d|confirm|confirmed|please|required|action|reminder|booked|booking|reservation|cancel|approved|declined|payment|paid|amount|invoice|statement|delivered|delivery|shipped|ready|reference|meeting|call|schedule|reschedul|interview|offer|update|change|expire|renew|password|verify|ticket|flight|check-in|order)/i;
  function mailSummary(m) {
    var raw = (m.text || m.snippet || '');
    // drop quoted replies and anything after a signature line
    var cut = raw.search(/\n\s*(?:on .{5,80} wrote:|-----\s*original message|from:\s.+\nsent:|--\s*\n|sent from my )/i);
    if (cut > 0) raw = raw.slice(0, cut);
    var lines = raw.split(/\n+/).map(function (l) { return l.replace(/^[>\s]+/, '').trim(); }).filter(function (l) { return l && !SUM_NOISE.test(l) && !(SUM_GREET.test(l) && l.length < 45); });
    var sents = [];
    lines.join(' ').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).forEach(function (x, i) {
      x = x.trim(); if (x.length < 25 || x.length > 260 || SUM_GREET.test(x)) return;
      var sc = (SUM_USEFUL.test(x) ? 3 : 0) + (/(SGD|S\$|USD|\$)\s?[\d,]+/.test(x) ? 2 : 0) + (/\b\d{1,2}\s?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{1,2}\/\d{1,2}|\d{1,2}(?::|\.)\d{2}\s?(?:am|pm)?/i.test(x) ? 2 : 0) + Math.max(0, 2 - i * 0.3);
      sents.push({ t: x, s: sc, i: i });
    });
    var top = sents.slice().sort(function (a, b) { return b.s - a.s; }).slice(0, 2).sort(function (a, b) { return a.i - b.i; })
      .map(function (x) { return x.t.length > 170 ? x.t.slice(0, 167).replace(/\s+\S*$/, '') + '…' : x.t; });
    if (!top.length && m.snippet) top = [m.snippet.slice(0, 170)];
    // key facts
    var body = raw.replace(/\s+/g, ' '), facts = [], seen = {};
    var add = function (f) { var k = f.toLowerCase(); if (!seen[k] && facts.length < 5) { seen[k] = 1; facts.push(f); } };
    (body.match(/(?:SGD|S\$|USD|US\$|EUR|GBP|JPY|AUD|MYR|HKD)\s?[\d,]+(?:\.\d{2})?|\$\s?[\d,]+\.\d{2}/gi) || []).slice(0, 2).forEach(function (a) { add(a.replace(/\s+/, ' ')); });
    (body.match(/\b\d{1,2}\s(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s\d{4})?\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s\d{1,2}(?:,?\s\d{4})?\b/gi) || []).slice(0, 2).forEach(add);
    (body.match(/\b\d{1,2}(?::|\.)\d{2}\s?(?:am|pm)\b|\b\d{1,2}\s?(?:am|pm)\b/gi) || []).slice(0, 1).forEach(add);
    var ref = /\b(?:ref(?:erence)?|booking|order|confirmation|reservation|ticket|case|invoice)\s*(?:no\.?|number|#|code|id)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{4,})\b/i.exec(body);
    if (ref && /\d/.test(ref[1])) add('Ref ' + ref[1]);
    return { lines: top, facts: facts };
  }
  var openMailMsg = null, mailNavId = null;
  function mailOrder() {   // same order as on screen: pinned first, then the list
    var seen = {}, out = [];
    (tab === 'brief' ? (BMAIL.list || []) : mailPins.slice().sort(function (a, b) { return b.date - a.date; }).concat(MAIL.list || [])).forEach(function (m) { if (!seen[m.id]) { seen[m.id] = 1; out.push(m.id); } });
    return out;
  }
  function mailStep(dir) {   // dir +1 = older (next), -1 = newer (previous)
    var order = mailOrder(), i = order.indexOf(mailNavId);
    if (i < 0) return;
    var j = i + dir;
    if (j >= 0 && j < order.length) { openMail(order[j]); return; }
    if (dir > 0 && MAIL.next) { openSheet('<h2>Mail</h2><p>Loading older…</p>'); loadOlder(); var tries = 0, wait = setInterval(function () { tries++; var o2 = mailOrder(); if (o2.length > order.length || tries > 40) { clearInterval(wait); if (o2[j]) openMail(o2[j]); else closeSheet(); } }, 250); }
  }
  // ---- email text: short links, no image placeholders or invisible spacers ----
  function mailBodyHTML(text) {
    var t = String(text || '').slice(0, 15000)
      .replace(/[\u034F\u00AD\u200B-\u200F\u2028\u2029\u202F\u2060-\u2064\uFEFF]/g, '')   // invisible spacers newsletters use
      .replace(/\[(?:image|cid|img)[^\]]*\]/gi, '')                                      // image placeholders
      .replace(/<(https?:\/\/[^>\s]+)>/g, ' $1 ')
      .replace(/\[\s*(https?:\/\/[^\]\s]+)\s*\]/g, ' $1 ')
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
    var out = '', last = 0, re = /https?:\/\/[^\s<>"')\]]+/g, mm;
    while ((mm = re.exec(t))) {
      out += esc(t.slice(last, mm.index));
      var url = mm[0].replace(/[.,;:!?]+$/, ''), host = '';
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { host = 'link'; }
      out += '<a class="mlink" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">🔗 ' + esc(host) + '</a>';
      last = mm.index + url.length;
    }
    return out + esc(t.slice(last));
  }
  // plain text for Notes: same clean-up, web addresses shortened to their site name
  function mailNoteText(m) {
    var t = String(m.text || m.snippet || '').slice(0, 15000)
      .replace(/[͏­​-‏\u2028\u2029 ⁠-⁤﻿]/g, '')
      .replace(/\[(?:image|cid|img)[^\]]*\]/gi, '')
      .replace(/<(https?:\/\/[^>\s]+)>/g, ' $1 ')
      .replace(/\[\s*(https?:\/\/[^\]\s]+)\s*\]/g, ' $1 ')
      .replace(/https?:\/\/[^\s<>"')\]]+/g, function (u) {
        u = u.replace(/[.,;:!?]+$/, '');
        var h = (/^https?:\/\/([^\/?#:]+)/i.exec(u) || [])[1] || 'link';
        return '🔗 ' + h.replace(/^www\./i, '');
      })
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
    return 'From: ' + m.from + '\n\n' + t.slice(0, 6000) + '\n\nOriginal in Gmail: https://mail.google.com/mail/u/0/#all/' + (m.threadId || m.id);
  }
  var mailCache = {}, mailCacheOrder = [];
  function cacheMail(m) { if (!mailCache[m.id]) { mailCacheOrder.push(m.id); if (mailCacheOrder.length > 30) delete mailCache[mailCacheOrder.shift()]; } mailCache[m.id] = m; }
  function fetchMail(id) { return mailCache[id] ? Promise.resolve(mailCache[id]) : Gmail.full(id).then(function (m) { cacheMail(m); return m; }); }
  function mailSheet(m, full, order, pos) {
    var d = new Date(m.date), l = dLabel(GC.iso(d));
    var sum = '';
    if (full) {
      var sm = mailSummary(m), line = sm.lines[0] || '';
      if (line.length > 120) line = line.slice(0, 117).replace(/\s+\S*$/, '') + '…';
      if (line || sm.facts.length) sum = '<div class="msum">' + (line ? '<p>' + esc(line) + '</p>' : '') + (sm.facts.length ? '<p class="mfacts">' + sm.facts.slice(0, 3).map(esc).join(' · ') + '</p>' : '') + '</div>';
    }
    openSheet('<div class="mtitle">' + esc(m.subject) + '</div>' +
      '<p class="mfrom">' + esc(m.from) + ' · ' + l.dow + ' ' + l.day + ' ' + l.mon + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + '</p>' + sum +
      '<div class="mbody">' + (full ? mailBodyHTML(m.text || m.snippet) : esc(m.snippet || '') + '<p class="small">Loading the full email…</p>') + '</div>' +
      '<div class="mnav"><button class="btn" type="button" data-act="m-prev"' + (pos <= 0 ? ' disabled' : '') + '>‹ Newer</button>' +
        '<span class="small">' + (pos >= 0 ? (pos + 1) + ' / ' + order.length + (MAIL.next ? '+' : '') : '') + '</span>' +
        '<button class="btn" type="button" data-act="m-next"' + (pos < 0 || (pos >= order.length - 1 && !MAIL.next) ? ' disabled' : '') + '>Older ›</button></div>' +
      '<div class="actions"><button class="btn grow" type="button" data-gmail="' + esc(m.threadId || m.id) + '">Open in Gmail</button>' +
      '<button class="btn" type="button" data-act="m-note">Save to Notes</button><button class="btn" type="button" data-act="m-events">Make events</button>' +
      '<button class="btn primary" type="button" data-act="close">Done</button></div>');
    $('sheet').classList.add('mailsheet');
  }
  function openMail(id) {
    mailNavId = id; markSeen(id);
    if (tab === 'mail') renderMail(); else if (tab === 'brief') renderBrief();
    var order = mailOrder(), pos = order.indexOf(id);
    var meta = (MAIL.list || []).concat(mailPins, BMAIL.list || []).filter(function (x) { return x.id === id; })[0];
    if (mailCache[id]) { openMailMsg = mailCache[id]; mailSheet(mailCache[id], true, order, pos); }
    else if (meta) { openMailMsg = meta; mailSheet(meta, false, order, pos); }   // header and preview straight away
    else openSheet('<h2>Mail</h2><p>Loading…</p>');
    fetchMail(id).then(function (m) {
      if (mailNavId !== id) return;   // already swiped on
      openMailMsg = m;
      var sc = $('sheet').scrollTop;
      mailSheet(m, true, mailOrder(), mailOrder().indexOf(id));
      $('sheet').scrollTop = sc;
      [order[pos + 1], order[pos - 1]].forEach(function (nid) { if (nid && !mailCache[nid]) fetchMail(nid).catch(function () {}); });   // ready for the next swipe
    }, function (e) { if (mailNavId === id) openSheet('<h2>Mail</h2><div class="err">' + esc(e.message || e) + '</div><div class="actions"><button class="btn primary" type="button" data-act="gmail-go">Sign in again</button></div>'); });
  }


  function setTab(t) {
    if (tab === 'news' && t !== 'news' && NEWS) { lastSeen = NEWS.items.length ? NEWS.items[0].t : lastSeen; prefs('newsSeen', lastSeen); }
    if (tab === 'fan' && t !== 'fan' && FAN) { fanSeen = FAN.items.length ? FAN.items[0].t : fanSeen; prefs('fanSeen', fanSeen); }
    tab = t;
    var cal = t === 'cal', news = t === 'news', fan = t === 'fan', tl = t === 'tools', br = t === 'brief', nt = t === 'notes', ml = t === 'mail', wt = t === 'watch';
    $('tab-mail').setAttribute('aria-pressed', ml); $('mail').hidden = !ml; $('mchips').hidden = !ml;
    $('tab-notes').setAttribute('aria-pressed', nt); $('notes').hidden = !nt; $('ntchips').hidden = !nt;
    $('tab-watch').setAttribute('aria-pressed', wt); $('watch').hidden = !wt; $('wchips').hidden = !wt; $('wren').hidden = !wt;
    $('tab-brief').setAttribute('aria-pressed', br); $('brief').hidden = !br;
    $('tab-cal').setAttribute('aria-pressed', cal); $('tab-news').setAttribute('aria-pressed', news); $('tab-fan').setAttribute('aria-pressed', fan); $('tab-tools').setAttribute('aria-pressed', tl);
    $('list').hidden = !cal; $('news').hidden = !news; $('fan').hidden = !fan; $('tools').hidden = !tl;
    $('chips').hidden = !cal; $('nchips').hidden = !news; $('fchips').hidden = !fan; $('tchips').hidden = !tl; $('openx').hidden = cal || tl || br || nt || ml || wt; $('cmdrow').hidden = tl || br || wt;
    $('brandtxt').hidden = !br; $('jump').hidden = true;   // TODAY button removed
    $('add').hidden = !cal;                                   // + ADD only on the Calendar
    $('tripsbtn').hidden = !cal;
    $('r1').hidden = br;                                      // the Brief has no top row; its menu sits by the greeting
    $('q').value = ''; $('qclear').hidden = true; $('q').placeholder = 'search';
    if (news) { renderNewsChips(); renderNews(); loadNews(); SC().scrollTop = 0; }
    else if (fan) { renderFantasyChips(); renderFantasy(); loadFantasy(); SC().scrollTop = 0; }
    else if (tl) { $('tchips').innerHTML = Tools.chips(); Tools.draw(); SC().scrollTop = 0; }
    else if (br) { renderBrief(); loadNews(); SC().scrollTop = 0; }
    else if (nt) { renderNotes(); SC().scrollTop = 0; }
    else if (wt) { renderWatchChips(); renderWatch(); loadMarkets(); SC().scrollTop = 0; }
    else if (ml) {
      if (!Gmail.token() && Gmail.canRenew()) { Gmail.renew(); return; }   // quick hop to Google and back, no typing
      renderMailChips(); renderMail(); if (!MAIL.list) loadMail();
      SC().scrollTop = 0;
    }
    else { showPast = false; render(); jumpToday(false); }
    syncHead(); fitAllChips();
  }
  // Category bars (Calendar, Mail, Notes, News): when they don't fit on one line, show two rows of
  // roughly equal width that scroll sideways together.
  var TWO_ROW = ['chips', 'mchips', 'ntchips', 'nchips'], fitting = false, chipObs = {};
  function fitChips(el) {
    if (!el || el.hidden || !el.offsetParent) return;
    fitting = true;
    var chips = [].slice.call(el.querySelectorAll('.chip'));
    // back to one plain line so natural widths can be measured
    el.classList.remove('two', 'grid'); el.style.gridTemplateColumns = '';
    chips.forEach(function (c) { el.appendChild(c); });
    [].slice.call(el.querySelectorAll('.crow')).forEach(function (r) { r.remove(); });
    var sl = el.scrollLeft, room = el.clientWidth, gap = 5, n = chips.length;
    var w = chips.map(function (c) { return Math.ceil(c.getBoundingClientRect().width); });
    function fits(cols) {   // chips laid out row by row in this many columns: does the widest chip of each column fit?
      var tot = gap * (cols - 1);
      for (var k = 0; k < cols; k++) { var m = 0; for (var i = k; i < n; i += cols) m = Math.max(m, w[i]); tot += m; }
      return tot <= room;
    }
    var cols = n && fits(n) ? n : n > 3 && fits(Math.ceil(n / 2)) ? Math.ceil(n / 2) : 0;
    if (cols) {   // even grid across the full width: one row, or two
      el.classList.add('grid'); el.style.gridTemplateColumns = 'repeat(' + cols + ', auto)';
    } else if (n > 3) {   // too many for an even grid: two rows that scroll sideways together
      var total = w.reduce(function (a, b) { return a + b + gap; }, 0), run = 0, cut = 0;
      for (var i = 0; i < n; i++) { if (run + (w[i] + gap) / 2 > total / 2) { cut = i; break; } run += w[i] + gap; cut = i + 1; }
      cut = Math.max(1, Math.min(n - 1, cut));
      var r1 = document.createElement('div'), r2 = document.createElement('div');
      r1.className = r2.className = 'crow';
      chips.forEach(function (c, i) { (i < cut ? r1 : r2).appendChild(c); });
      el.appendChild(r1); el.appendChild(r2); el.classList.add('two'); el.scrollLeft = sl;
    }
    if (chipObs[el.id]) chipObs[el.id].takeRecords();   // our own rearranging is not a new render: don't react to it
    fitting = false;
  }
  function fitAllChips() { TWO_ROW.forEach(function (id) { fitChips($(id)); }); }
  if (window.MutationObserver) TWO_ROW.forEach(function (id) {
    chipObs[id] = new MutationObserver(function () { if (!fitting) fitChips($(id)); });
    chipObs[id].observe($(id), { childList: true });
  });
  window.addEventListener('resize', fitAllChips);
  $('tab-brief').addEventListener('click', function () { setTab('brief'); });
  $('tab-notes').addEventListener('click', function () { setTab('notes'); });
  $('tab-watch').addEventListener('click', function () { setTab('watch'); });
  $('tab-mail').addEventListener('click', function () { setTab('mail'); });
  // older mail loads by itself when you scroll near the bottom
  SC().addEventListener('scroll', function () { if (tab === 'mail' && MAIL.next && !MAIL.more && SC().scrollTop + SC().clientHeight > SC().scrollHeight - 600) loadOlder(); }, { passive: true });
  var msw = null, mJust = false;
  function mSet(el, x, anim) { el.style.transition = anim ? 'transform 180ms ease' : 'none'; el.style.transform = x ? 'translateX(' + x + 'px)' : ''; }
  function toggleMailPin(id) {
    var i = mailPins.findIndex(function (p) { return p.id === id; });
    if (i >= 0) { mailPins.splice(i, 1); flashToast('Unpinned'); }
    else {
      var m = (MAIL.list || []).filter(function (x) { return x.id === id; })[0]; if (!m) return;
      mailPins.push({ id: m.id, threadId: m.threadId, subject: m.subject, from: m.from, date: m.date, unread: false, snippet: '' });
      flashToast('Pinned');
    }
    persist(); renderMail();
  }
  $('mail').addEventListener('pointerdown', function (e) {
    var el = e.target.closest('.mrow'); if (!el || !el.parentNode.classList.contains('mwrap')) return;
    msw = { el: el, x0: e.clientX, y0: e.clientY, dx: 0, horiz: null };
  });
  $('mail').addEventListener('pointermove', function (e) {
    if (!msw) return;
    var dx = e.clientX - msw.x0, dy = e.clientY - msw.y0;
    if (msw.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) msw.horiz = dx > 0 && Math.abs(dx) > Math.abs(dy);
    if (!msw.horiz) return;
    msw.dx = dx; mSet(msw.el, Math.max(0, Math.min(msw.el.offsetWidth * 0.5, dx)), false);
    var pinEl = msw.el.parentNode.querySelector('.swipe-pin'); if (pinEl) pinEl.classList.toggle('ready', dx > msw.el.offsetWidth * 0.33);
  });
  function mEnd() {
    if (!msw) return;
    var s2 = msw; msw = null;
    if (!s2.horiz) return;
    mJust = true; setTimeout(function () { mJust = false; }, 350);
    mSet(s2.el, 0, true);
    if (s2.dx > s2.el.offsetWidth * 0.33) { var id = s2.el.getAttribute('data-mid'); setTimeout(function () { toggleMailPin(id); }, 190); }
  }
  $('mail').addEventListener('pointerup', mEnd);
  $('mail').addEventListener('pointercancel', mEnd);
  $('mail').addEventListener('click', function (e) { if (mJust) return; if (e.target.closest('[data-older]')) { loadOlder(); return; } var b = e.target.closest('[data-mid]'); if (b) openMail(b.getAttribute('data-mid')); var g = e.target.closest('[data-act="gmail-go"]'); if (g) Gmail.start(); });
  $('mchips').addEventListener('click', function (e) { var b = e.target.closest('[data-m]'); if (!b) return; MAIL.filter = b.getAttribute('data-m'); renderMailChips(); loadMail(); SC().scrollTop = 0; });
  function syncClear() { $('qclear').hidden = !$('q').value; }
  $('q').addEventListener('input', syncClear);
  $('qclear').addEventListener('click', function (e) {
    e.preventDefault();
    $('q').value = ''; syncClear();
    if (tab === 'mail') { if (MAIL.q) { MAIL.q = ''; loadMail(); } }
    else $('q').dispatchEvent(new Event('input'));
  });
  $('q').addEventListener('keydown', function (e) { if (tab === 'mail' && e.key === 'Enter') { MAIL.q = $('q').value.trim(); loadMail(); $('q').blur(); } });
  // short swipe shows DELETE; a long swipe (past 60% of the width) deletes straight away. Undo for 6 seconds.
  var nsw = null, nOpen = null, nJust = false, noteUndo = null;
  function nSet(el, x, anim) { el.style.transition = anim ? 'transform 180ms ease' : 'none'; el.style.transform = x ? 'translateX(' + x + 'px)' : ''; }
  function nClose() { if (nOpen) { nSet(nOpen, 0, true); nOpen = null; } }
  function deleteNote(id) {
    var n = notes.filter(function (x) { return x.id === id; })[0]; if (!n) return;
    notes = notes.filter(function (x) { return x.id !== id; }); persist(); renderNotes();
    noteUndo = n; lastDeleted = null;
    $('undo').hidden = false; $('toastMsg').textContent = 'Deleted note: ' + noteTitle(n); $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { $('toast').hidden = true; noteUndo = null; }, 6000);
  }
  $('notes').addEventListener('pointerdown', function (e) {
    var el = e.target.closest('.nnote'); if (!el) return;
    if (nOpen && nOpen !== el) nClose();
    nsw = { el: el, x0: e.clientX, y0: e.clientY, base: el === nOpen ? -el.parentNode.querySelector('.swipe-del').offsetWidth : 0, dx: 0, horiz: null };
  });
  $('notes').addEventListener('pointermove', function (e) {
    if (!nsw) return;
    var dx = e.clientX - nsw.x0, dy = e.clientY - nsw.y0;
    if (nsw.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) nsw.horiz = Math.abs(dx) > Math.abs(dy);
    if (!nsw.horiz) return;
    nsw.dx = dx;
    var maxRight = nsw.base === 0 ? nsw.el.offsetWidth * 0.5 : 0;
    nSet(nsw.el, Math.max(-nsw.el.offsetWidth, Math.min(maxRight, nsw.base + dx)), false);
    var pinEl = nsw.el.parentNode.querySelector('.swipe-pin');
    if (pinEl) pinEl.classList.toggle('ready', nsw.base + dx > nsw.el.offsetWidth * 0.33);
  });
  function nEnd() {
    if (!nsw) return;
    var s2 = nsw; nsw = null;
    if (!s2.horiz) return;
    nJust = true; setTimeout(function () { nJust = false; }, 350);
    var w = s2.el.offsetWidth, act = s2.el.parentNode.querySelector('.swipe-del').offsetWidth, pos = s2.base + s2.dx;
    if (pos > 0.33 * w) {   // swipe right: pin / unpin
      var pid = s2.el.getAttribute('data-note'), pn = notes.filter(function (x) { return x.id === pid; })[0];
      nSet(s2.el, 0, true); nOpen = null;
      if (pn) { pn.pinned = !pn.pinned; persist(); setTimeout(function () { renderNotes(); flashToast(pn.pinned ? 'Pinned' : 'Unpinned'); }, 190); }
      return;
    }
    if (pos > 0) { nSet(s2.el, 0, true); return; }
    if (pos < -0.6 * w) { nSet(s2.el, -w, true); setTimeout(function () { deleteNote(s2.el.getAttribute('data-note')); }, 170); nOpen = null; }
    else if (pos < -act / 2) { nSet(s2.el, -act, true); nOpen = s2.el; }
    else { nSet(s2.el, 0, true); if (nOpen === s2.el) nOpen = null; }
  }
  $('notes').addEventListener('pointerup', nEnd);
  $('notes').addEventListener('pointercancel', nEnd);
  $('notes').addEventListener('click', function (e) {
    if (e.target.closest('[data-newnote]')) { openNote(null); return; }
    if (e.target.closest('[data-nall]')) { noteFilter = 'all'; renderNotes(); return; }
    var d = e.target.closest('[data-ndel]'); if (d) { nOpen = null; deleteNote(d.getAttribute('data-ndel')); return; }
    var b = e.target.closest('[data-note]'); if (!b || nJust) return;
    if (nOpen) { nClose(); return; }
    openNote(b.getAttribute('data-note'));
  });
  $('tab-cal').addEventListener('click', function () { setTab('cal'); });
  $('tab-news').addEventListener('click', function () { setTab('news'); });
  $('tab-fan').addEventListener('click', function () { setTab('fan'); });
  $('tab-tools').addEventListener('click', function () { setTab('tools'); });
  var tapeTimer = null;
  Tools.setCats(function () { return noteCats; }, function (name) {   // categories are shared with Notes
    name = String(name || '').trim().slice(0, 20); if (!name) return '';
    var have = noteCats.filter(function (c) { return c.toLowerCase() === name.toLowerCase(); })[0];
    if (have) return have;
    noteCats.push(name); persist(); return name;
  });
  Tools.onTool(function () { $('tchips').innerHTML = Tools.chips(); SC().scrollTop = 0; });
  Tools.init($('tools'), function () { return MKT; }, function (t) { calcTape = t; clearTimeout(tapeTimer); tapeTimer = setTimeout(persist, 800); }, showSaveToNote);
  var pendingSum = null;
  function showSaveToNote(sum) {
    pendingSum = sum;
    openSheet('<h2>Save to Notes</h2><div class="f"><label>Name<input id="sv-name" value="' + esc(sum.title) + '"></label>' +
      '<label>Description (optional)<textarea id="sv-desc" style="min-height:4.5rem" placeholder="e.g. dealer quote for the new car"></textarea></label></div>' +
      '<div class="src">' + esc(sum.body) + '</div>' +
      '<div class="actions"><button class="btn grow" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="sv-save">Save</button></div>');
  }
  function flashToast(msg) {
    $('undo').hidden = true; $('toastMsg').textContent = msg; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { $('toast').hidden = true; $('undo').hidden = false; }, 2500);
  }
  $('tchips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tool]'); if (!b) return;
    Tools.select(b.getAttribute('data-tool')); $('tchips').innerHTML = Tools.chips(); SC().scrollTop = 0;
  });
  $('nchips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-n]'); if (!b) return;
    var k = b.getAttribute('data-n');
    if (k === 'all') {
      if (Object.keys(newsHidden).length) newsHidden = {};
      else NEWS_CHIPS.forEach(function (c) { if (c[0] !== 'all') newsHidden[c[0]] = 1; });
    } else if (newsHidden[k]) delete newsHidden[k]; else newsHidden[k] = 1;
    prefs('newsHidden2', Object.keys(newsHidden).join(','));
    renderNewsChips(); renderNews(); SC().scrollTop = 0;
  });
  setInterval(function () { if (tab === 'news') loadNews(); if (tab === 'fan') loadFantasy(); }, 2 * 60000);

  // ---- Fantasy: RotoWire player alerts, Yahoo/ESPN/PFF headlines, Sleeper most-added ----
  var FAN = null, fanFilter = 'all', fanSeen = prefs('fanSeen') || '';
  // All = everything on; tap a category to switch it off. "Most added" is its own view, like ECON.
  var FAN_CHIPS = [['all', 'All'], ['alert', '🚨 Alerts'], ['news', '📰 Headlines'], ['NBA', '🏀 NBA'], ['NFL', '🏈 NFL'], ['trend', '📈 Most added']];
  var FAN_CATS = ['alert', 'news', 'NBA', 'NFL'];
  var fanHidden = {}, fanTrend = false;
  (prefs('fanHidden') || '').split(',').forEach(function (k) { if (k) fanHidden[k] = 1; });
  var ST_LABEL = { out: 'OUT', doubt: 'Q', in: 'IN' };
  function loadFantasy() {
    var u = mktURL(); if (!u || document.hidden) return Promise.resolve();
    return fetch(u.replace('/markets.json', '/fantasy.json'), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && d.items) { FAN = d; if (tab === 'fan') renderFantasy(); } }).catch(function () {});
  }
  function renderFantasyChips() {
    $('fchips').innerHTML = FAN_CHIPS.map(function (c) {
      var on = c[0] === 'trend' ? fanTrend : fanTrend ? false : c[0] === 'all' ? !Object.keys(fanHidden).length : !fanHidden[c[0]];
      var off = c[0] !== 'trend' && c[0] !== 'all' && !fanTrend && fanHidden[c[0]];
      return '<button class="chip' + (off ? ' off' : '') + '" type="button" data-f="' + c[0] + '" aria-pressed="' + on + '">' + esc(c[1]) + '</button>';
    }).join('');
  }
  function renderFantasy() {
    if (!FAN) { $('fan').innerHTML = '<p class="empty">Loading…</p>'; return; }
    var head = '<div class="nmeta">Updated ' + esc(FAN.updated.slice(11)) + ' Singapore · tap to open</div>';
    if (fanTrend) {
      $('fan').innerHTML = head + '<div class="trend">' + ['NBA', 'NFL'].map(function (sp) {
        var list = (FAN.trending || {})[sp] || [];
        return '<h3>' + (sp === 'NBA' ? '🏀' : '🏈') + ' ' + sp + ' · MOST ADDED ON SLEEPER, LAST 24H</h3>' + (list.length ? list.map(function (p, n) {
          return '<div class="tr"><span class="k">' + (n + 1) + '</span><span>' + esc(p.n) + ' <span class="pl">' + esc([p.pos, p.team].filter(Boolean).join(' · ')) + '</span></span>' +
            '<span class="a">+' + Number(p.adds || 0).toLocaleString('en-US') + '</span></div>';
        }).join('') : '<p class="small">No data.</p>');
      }).join('') + '</div>';
      return;
    }
    var q = $('q').value.trim().toLowerCase();
    var list = FAN.items.filter(function (x) {
      if (fanHidden[x.sport]) return false;                              // sport switched off
      if (fanHidden[x.kind === 'alert' ? 'alert' : 'news']) return false;   // alerts or headlines switched off
      return !q || (x.title + ' ' + (x.blurb || '')).toLowerCase().indexOf(q) >= 0;
    });
    var html = head, lastDay = '';
    list.forEach(function (x) {
      var day = x.t.slice(0, 10);
      if (day !== lastDay) {
        var l = dLabel(day), rel = day === todayISO ? 'TODAY · ' : day === GC.iso(GC.addDays(new Date(), -1)) ? 'YESTERDAY · ' : '';
        html += '<h2 class="mbar"><span>' + rel + l.dow + ' ' + l.day + ' ' + l.mon + '</span></h2>';
        lastDay = day;
      }
      html += '<a class="nrow' + (x.kind === 'alert' ? ' alert' : '') + (fanSeen && x.t > fanSeen ? ' new' : '') + '" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="nt">' + esc(x.t.slice(11)) + '</span><span class="ns"><span class="sp ' + x.sport + '">' + x.sport + '</span><br>' + esc(x.src) + '</span>' +
        '<span class="nh">' + (x.status ? '<span class="st ' + x.status + '">' + ST_LABEL[x.status] + '</span>' : '') + esc(x.title) +
        (x.blurb ? '<span class="fblurb">' + esc(x.blurb) + '</span>' : '') + '</span></a>';
    });
    if (!list.length) html += '<p class="empty">NO MATCHES</p>';
    $('fan').innerHTML = html;
  }
  $('fchips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-f]'); if (!b) return;
    var k = b.getAttribute('data-f');
    if (k === 'trend') fanTrend = !fanTrend;
    else if (fanTrend) fanTrend = false;                                       // leaving Most added returns to your filter
    else if (k === 'all') { if (Object.keys(fanHidden).length) fanHidden = {}; else FAN_CATS.forEach(function (c) { fanHidden[c] = 1; }); }
    else if (fanHidden[k]) delete fanHidden[k]; else fanHidden[k] = 1;
    prefs('fanHidden', Object.keys(fanHidden).join(','));
    renderFantasyChips(); renderFantasy(); SC().scrollTop = 0;
  });

  // =====================================================================
  // Feed
  // =====================================================================
  function setClock() { var l = dLabel(todayISO); $('clock').textContent = l.dow + ' ' + l.day + ' ' + l.mon + ' ' + todayISO.slice(0, 4); }
  var headH = 0, mbarH = 0;
  function syncHead() {
    headH = $('bar').offsetHeight;
    document.documentElement.style.setProperty('--headH', headH + 'px');
    var mb = document.querySelector('.mbar'); mbarH = mb ? mb.offsetHeight : 0;
  }
  // Singapore public holidays from holidays.js: 3 months back to 2 years ahead, rolling.
  function holidaysOn() { return prefs('holidays') !== 'off'; }
  function holidayItems() {
    if (!holidaysOn() || typeof SG_HOLIDAYS === 'undefined') return [];
    var lo = GC.iso(GC.addDays(new Date(), -90)), hi = GC.iso(GC.addDays(new Date(), 730));
    return SG_HOLIDAYS.filter(function (h) { return h.date >= lo && h.date <= hi; }).map(function (h) {
      return { id: 'hol-' + h.date + '-' + h.title.replace(/\W+/g, ''), date: h.date, title: h.title, time: '', place: '', note: '', cat: 'holiday', est: h.est, holiday: true, src: '' };
    });
  }
  // ---- Bills & recurring payments: generated from rules, 3 months back to 12 months ahead ----
  var KIND_LABEL = { statement: 'statement', bill: 'bill', debit: 'auto-debit', check: 'check' };
  function dayIn(y, m, day) {   // m 0-11; 'last' or a number clamped to the month's length
    var last = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, day === 'last' ? last : Math.min(+day, last));
  }
  var holidaySet = null;
  function isBizDay(d) {
    if (!holidaySet) { holidaySet = {}; (typeof SG_HOLIDAYS === 'undefined' ? [] : SG_HOLIDAYS).forEach(function (h) { holidaySet[h.date] = 1; }); }
    return d.getDay() !== 0 && d.getDay() !== 6 && !holidaySet[GC.iso(d)];
  }
  function shiftBiz(d, mode) {
    if (mode !== 'earlier' && mode !== 'later') return d;
    var step = mode === 'later' ? 1 : -1, x = new Date(d);
    while (!isBizDay(x)) x = GC.addDays(x, step);
    return x;
  }
  function short(d) { var l = dLabel(GC.iso(d)); return l.dow.charAt(0) + l.dow.slice(1).toLowerCase() + ' ' + l.day + ' ' + l.mon.charAt(0) + l.mon.slice(1).toLowerCase(); }
  function billItems() {
    var now = new Date(), lo = GC.iso(GC.addDays(now, -90)), hi = GC.iso(GC.addDays(now, 365)), out = [];
    rules.forEach(function (r) {
      for (var k = -4; k <= 13; k++) {
        var base = new Date(now.getFullYear(), now.getMonth() + k, 1), y = base.getFullYear(), m = base.getMonth();
        var ym = y + '-' + ('0' + (m + 1)).slice(-2);
        var main = dayIn(y, m, r.day), due = null, orig = null;
        if (r.dueWhen === 'same' || r.dueWhen === 'next') {
          orig = dayIn(y, m + (r.dueWhen === 'next' ? 1 : 0), r.dueDay);
          due = shiftBiz(orig, r.shift);
        }
        var mainISO = GC.iso(main);
        if (mainISO >= lo && mainISO <= hi) {
          out.push({ id: 'bill-' + r.id + '-' + ym + '-m', date: mainISO, time: '', place: '', cat: 'bills', bill: true, ruleId: r.id,
            title: r.name + ' ' + KIND_LABEL[r.kind || 'statement'],
            note: [due ? 'Pay by ' + short(due) : '', r.note || ''].filter(Boolean).join(' · ') });
        }
        if (due) {
          var dueISO = GC.iso(due), id = 'bill-' + r.id + '-' + ym + '-d';
          if (dueISO >= lo && dueISO <= hi) {
            out.push({ id: id, date: dueISO, time: '', place: '', cat: 'bills', bill: true, isDue: true, ruleId: r.id, paid: !!paid[id],
              title: r.name + ' payment',
              note: [ (r.kind === 'bill' ? 'Bill ' : 'Statement ') + short(main), GC.iso(orig) !== dueISO ? 'moved from ' + short(orig) : ''].filter(Boolean).join(' · ') });
          }
        }
      }
    });
    return out;
  }
  var REPEAT_NAMES = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month (same date)',
    mnth: 'Every month (same weekday, e.g. 2nd Tue)', mlast: 'Every month (last weekday, e.g. last Fri)', quarterly: 'Every 3 months', yearly: 'Every year', custom: 'Custom…' };
  var ORD = ['', '1st', '2nd', '3rd', '4th', '5th'], WDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var UNITS = { d: ['day', 'days'], w: ['week', 'weeks'], m: ['month', 'months'], y: ['year', 'years'] };
  function repeatText(it) {   // "Every month on the 2nd Tuesday until 31 Mar 2027"
    if (!it.repeat || it.repeat === 'none') return '';
    var st = GC.fromOK(it.date), t = REPEAT_NAMES[it.repeat] || '';
    if (it.repeat === 'monthly') t = 'Every month on the ' + (st ? st.getDate() : '') + ordSuffix(st ? st.getDate() : 0);
    if (it.repeat === 'mnth' && st) t = 'Every month on the ' + ORD[Math.ceil(st.getDate() / 7)] + ' ' + WDAY[st.getDay()];
    if (it.repeat === 'mlast' && st) t = 'Every month on the last ' + WDAY[st.getDay()];
    if (it.repeat === 'custom') { var e = it.every || {}, n = +e.n || 1, u = UNITS[e.u] || UNITS.w; t = 'Every ' + (n === 1 ? u[0] : n + ' ' + u[1]); }
    if (it.until && GC.fromISOok(it.until)) { var l = dLabel(it.until); t += ' until ' + l.day + ' ' + l.mon.charAt(0) + l.mon.slice(1).toLowerCase() + ' ' + it.until.slice(0, 4); }
    return t;
  }
  function ordSuffix(n) { return n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'; }
  function nthWeekday(y, m, w, o) {   // the o-th weekday w of a month (o = 1..5), or null if that month has none
    var first = new Date(y, m, 1), d = 1 + ((w - first.getDay() + 7) % 7) + (o - 1) * 7, x = new Date(y, m, d);
    return x.getMonth() === ((m % 12) + 12) % 12 ? x : null;
  }
  function lastWeekday(y, m, w) { var x = new Date(y, m + 1, 0); x.setDate(x.getDate() - ((x.getDay() - w + 7) % 7)); return x; }
  function occurrences(it) {
    if (!it.repeat || it.repeat === 'none' || !REPEAT_NAMES[it.repeat] || !GC.fromISOok(it.date)) return [it];
    var start = GC.fromISO(it.date), now = new Date(), r = it.repeat;
    var lo = GC.addDays(now, -90), hi = GC.addDays(now, r === 'yearly' ? 730 : 365), out = [];
    var until = it.until && GC.fromISOok(it.until) ? GC.fromISO(it.until) : null;
    if (until && until < hi) hi = until;
    var ev = it.every || {}, cn = Math.max(1, Math.min(999, +ev.n || 1)), cu = UNITS[ev.u] ? ev.u : 'w';
    // step size: days for day/week patterns, months for month/year patterns
    var days = r === 'daily' ? 1 : r === 'weekly' ? 7 : r === 'biweekly' ? 14 : r === 'custom' && cu === 'd' ? cn : r === 'custom' && cu === 'w' ? 7 * cn : 0;
    var months = r === 'monthly' || r === 'mnth' || r === 'mlast' ? 1 : r === 'quarterly' ? 3 : r === 'yearly' ? 12 : r === 'custom' && cu === 'm' ? cn : r === 'custom' && cu === 'y' ? 12 * cn : 0;
    if (!days && !months) return [it];
    // start near the visible window instead of stepping from a date years back
    var k0 = days ? Math.max(0, Math.floor((lo - start) / 864e5 / days) - 1)
      : Math.max(0, Math.floor(((lo.getFullYear() - start.getFullYear()) * 12 + lo.getMonth() - start.getMonth()) / months) - 1);
    var wd = start.getDay(), ord = Math.ceil(start.getDate() / 7);
    for (var n = k0; n < k0 + 2000; n++) {
      var d;
      if (days) d = GC.addDays(start, days * n);
      else {
        var y = start.getFullYear(), m = start.getMonth() + months * n;
        d = r === 'mnth' ? nthWeekday(y, m, wd, ord) : r === 'mlast' ? lastWeekday(y, m, wd) : dayIn(y, m, start.getDate());   // 31st -> last day; 29 Feb -> 28 Feb
        if (!d) { if (new Date(y, m, 1) > hi) break; continue; }   // e.g. no 5th Friday this month
      }
      if (d > hi) break;
      if (d < lo || d < start) continue;
      var iso = GC.iso(d);
      var o = Object.assign({}, it, { id: it.id + '@' + iso, date: iso, seriesId: it.id, recurring: true });
      // birthdays/anniversaries entered with the real original date (5+ years back) show the count
      if (r === 'yearly' && n > 0 && now.getFullYear() - start.getFullYear() >= 5 && /birthday|bday|b'day|anniversary/i.test(it.title)) o.age = n;
      out.push(o);
    }
    return out;
  }
  function expandAll(list) { var out = []; list.forEach(function (it) { out = out.concat(occurrences(it)); }); return out; }
  function subItems() {   // subscription renewals (Tools → Subs) in the Calendar, under Bills
    var now = new Date();
    return Tools.subRenewals(GC.iso(GC.addDays(now, -90)), GC.iso(GC.addDays(now, 365))).map(function (r) {
      var s = r.sub;
      return { id: r.id, date: r.date, time: '', place: '', cat: 'subs', emoji: '🔁', subId: s.id, title: s.name + (s.loan ? ' payment' : ' renews'),
        note: Tools.money(+s.amt, s.ccy) + (Tools.srcText(s) ? ' (' + Tools.srcText(s) + ')' : '') + (s.note ? ' · ' + s.note.split('\n')[0] : '') };
    });
  }
  function openSub(id) {   // a renewal tapped in the Calendar or Brief: open it in Tools → Subs
    var e = subItems().filter(function (x) { return x.id === id; })[0]; if (!e) return;
    Tools.edit(e.subId); setTab('tools');
  }
  function allEntries() { return expandAll(items).concat(holidayItems(), billItems(), subItems(), tripItems()); }

  // ---- Finance tab: official schedules (finance.js) + live high-impact feed (data/finance-live.json) ----
  var finLive = { items: [], updated: '' };
  function loadFinance() {
    return fetch('data/finance-live.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.items) return;
      finLive = d;
      if (unlocked) { renderChips(); if (econMode) render(); if (tab === 'brief') renderBrief(); }
    }).catch(function () {});
  }
  var CB_RE = /rate|monetary policy|policy statement|press conference|statement/i;
  // actual vs consensus: above / below / in line (tolerance depends on the units)
  function num(v) { var m = /(-?\d+(?:\.\d+)?)\s*([%KMBT])?/i.exec(String(v || '').replace(/,/g, '')); return m ? { n: +m[1], u: (m[2] || '').toUpperCase() } : null; }
  function surprise(a, f) {
    var x = num(a), y = num(f);
    if (!x || !y) return null;
    var tol = x.u === 'K' ? 5 : x.u === '%' ? 0.05 : Math.max(0.005 * Math.abs(y.n), 0.01);
    var d = x.n - y.n;
    if (d > tol) return { mark: '▲', cls: 'sup', word: 'above consensus' };
    if (d < -tol) return { mark: '▼', cls: 'sdn', word: 'below consensus' };
    return { mark: '=', cls: 'sin', word: 'in line with consensus' };
  }
  function financeItems() {
    var live = finLive.items || [], st = (typeof FIN_STATIC === 'undefined') ? [] : FIN_STATIC;
    var liveDates = live.map(function (x) { return x.date; }).sort();
    var lo = liveDates[0] || '', hi = liveDates[liveDates.length - 1] || '';
    var liveByKey = {};
    live.forEach(function (x) { var k = x.ccy + '|' + x.date; (liveByKey[k] = liveByKey[k] || []).push(x); });
    var dropLive = {}, out = [];
    st.forEach(function (x, n) {
      var same = liveByKey[x.ccy + '|' + x.date] || [];
      var inLive = lo && x.date >= lo && x.date <= hi;
      if (x.kind === 'data' && inLive && same.some(function (l) { return l.kind === 'data'; })) return;   // live feed has the detail
      var e = { id: 'fin-s' + n, date: x.date, time: x.time, ccy: x.ccy, kind: x.kind, raw: x.title, info: x.note, check: x.check, src: 'official' };
      if (x.kind === 'cb') {
        same.forEach(function (l) {
          if (l.kind === 'cb' || CB_RE.test(l.title)) {
            dropLive[l.id] = 1;
            if (l.forecast && !e.forecast) { e.forecast = l.forecast; e.previous = l.previous; e.liveTitle = l.title; }
            if (l.actual && !e.actual) { e.actual = l.actual; e.actualSrc = l.actualSrc; }
          }
        });
      }
      out.push(e);
    });
    live.forEach(function (l) {
      if (dropLive[l.id]) return;
      out.push({ id: 'fin-' + l.id, date: l.date, time: l.time, ccy: l.ccy, kind: l.kind, raw: l.title, forecast: l.forecast, previous: l.previous, actual: l.actual, actualSrc: l.actualSrc, src: 'live' });
    });
    return out.map(function (e) {
      var sp = e.actual ? surprise(e.actual, e.forecast) : null;
      var fp = [e.actual ? 'A ' + e.actual + (sp ? ' ' + sp.mark : '') : '', e.forecast ? 'F ' + e.forecast : '', e.previous ? 'P ' + e.previous : ''].filter(Boolean).join(' · ');
      e.noteHTML = [e.actual ? '<span class="' + (sp ? sp.cls : '') + '">A ' + esc(e.actual) + (sp ? ' ' + sp.mark : '') + '</span>' : '',
        e.forecast ? 'F ' + esc(e.forecast) : '', e.previous ? 'P ' + esc(e.previous) : ''].filter(Boolean).join(' · ');
      e.surprise = sp ? sp.word : '';
      e.title = e.ccy + ' ' + e.raw + (e.check ? ' (check)' : '');
      e.note = fp; e.place = ''; e.cat = 'finance'; e.finance = true; e.emoji = e.kind === 'cb' ? '🏦' : '📊';
      return e;
    });
  }
  function visible() {
    var q = $('q').value.trim().toLowerCase();
    return (econMode ? financeItems() : allEntries()).filter(function (i) {
      if (travelMode && !econMode) { if (!TRAVEL_CATS[catOf(i)]) return false; }
      else if (!econMode && hiddenCats[catOf(i)]) return false;
      return !q || [i.title, i.place, i.note, i.src].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  var ALWAYS = { bills: 1, finance: 1 };   // shown even when empty
  function chipOrder() {
    var ids = GC.CATS.map(function (c) { return c.id; });
    var def = ['bills', 'finance'].concat(ids.filter(function (id) { return !ALWAYS[id]; }));
    var saved = (prefs('chipOrder') || '').split(',').filter(function (id) { return GC.CAT_BY_ID[id]; });
    def.forEach(function (id) { if (saved.indexOf(id) < 0) saved.push(id); });
    return saved;
  }
  function chipLabel(id) { var c = GC.CAT_BY_ID[id]; return c.emoji + ' ' + c.name; }
  function renderChips() {
    var counts = {};
    var all = allEntries();
    all.forEach(function (i) { var c = catOf(i); counts[c] = (counts[c] || 0) + 1; });
    counts.finance = financeItems().filter(function (x) { return x.date >= todayISO; }).length;
    // three buttons: ALL, ECON, and FILTER (pick categories in a list, like a spreadsheet filter)
    renderChips.counts = counts;
    var off = Object.keys(hiddenCats).filter(function (id) { return GC.CAT_BY_ID[id] && id !== 'finance'; }).length;
    var shown = all.filter(function (i) { return !hiddenCats[catOf(i)]; }).length;
    $('chips').innerHTML = '<button class="chip" type="button" data-cat="all" aria-pressed="' + allOn() + '">All<span class="n">' + all.length + '</span></button>' +
      '<button class="chip fin" type="button" data-cat="finance" aria-pressed="' + econMode + '">' + esc(chipLabel('finance')) + '<span class="n">' + (counts.finance || 0) + '</span></button>' +
      '<button class="chip" type="button" data-cat="travel" aria-pressed="' + (travelMode && !econMode) + '">✈️ Travel<span class="n">' + ((counts.travel || 0) + (counts.trips || 0)) + '</span></button>' +
      '<button class="chip' + (off ? ' filt' : '') + '" type="button" data-cat="filter" aria-pressed="' + (!econMode && !travelMode && off > 0) + '">Filter' +
        (off ? '<span class="n">' + shown + ' · ' + off + ' off</span>' : ' ▾') + '</button>';
  }
  function showFilter() {   // tick the categories to show; "Select all" ticks or clears them all
    var counts = renderChips.counts || {}, ids = chipOrder().filter(function (id) { return id !== 'finance' && (counts[id] || ALWAYS[id] || hiddenCats[id]); });
    openSheet('<h2>Show in Calendar</h2><div class="f cfl">' +
      '<label class="chk cfrow cfall"><input type="checkbox" id="cf-all"' + (ids.every(function (id) { return !hiddenCats[id]; }) ? ' checked' : '') + '><span>Select all</span></label>' +
      ids.map(function (id) {
        return '<label class="chk cfrow"><input type="checkbox" class="cfx" data-cf="' + id + '"' + (hiddenCats[id] ? '' : ' checked') + '><span>' + esc(chipLabel(id)) + '</span><span class="n">' + (counts[id] || 0) + '</span></label>';
      }).join('') + '</div>' +
      '<div class="actions"><button class="btn link grow" type="button" data-act="arrange">Change order</button><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="cf-apply">Apply</button></div>');
  }
  $('sheet').addEventListener('change', function (e) {
    if (e.target.id === 'cf-all') $('sheet').querySelectorAll('.cfx').forEach(function (c) { c.checked = e.target.checked; });
    else if (e.target.classList && e.target.classList.contains('cfx')) { var cs = $('sheet').querySelectorAll('.cfx'); $('cf-all').checked = [].every.call(cs, function (c) { return c.checked; }); }
  });

  // ---- hold any category to rearrange the order ----
  function showArrange() {
    var order = chipOrder();
    openSheet('<h2>Arrange categories</h2><p>All always comes first. Categories with nothing in them stay hidden until they have entries.</p>' +
      order.map(function (id, n) {
        return '<div class="arr"><span class="lbl">' + esc(chipLabel(id)) + '</span>' +
          '<button class="btn" type="button" data-act="arr-move" data-id="' + id + '" data-dir="-1"' + (n === 0 ? ' disabled' : '') + ' aria-label="Move up">▲</button>' +
          '<button class="btn" type="button" data-act="arr-move" data-id="' + id + '" data-dir="1"' + (n === order.length - 1 ? ' disabled' : '') + ' aria-label="Move down">▼</button></div>';
      }).join('') +
      '<div class="actions"><button class="btn grow" type="button" data-act="arr-reset">Reset order</button><button class="btn primary" type="button" data-act="close">Done</button></div>');
  }
  function moveChip(id, dir) {
    var order = chipOrder(), i = order.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    order.splice(i, 1); order.splice(j, 0, id);
    prefs('chipOrder', order.join(','));
    renderChips(); showArrange();
  }

  var shownDates = [];
  function render() {
    var q = $('q').value.trim();
    var byDate = {};
    visible().forEach(function (i) { (byDate[i.date] = byDate[i.date] || []).push(i); });
    var dates = Object.keys(byDate);
    if (dates.length && !q && !byDate[todayISO]) dates.push(todayISO);
    dates.sort();
    var pastCount = dates.filter(function (d) { return d < todayISO; }).length;
    if (!showPast && !q) dates = dates.filter(function (d) { return d >= todayISO; });
    shownDates = dates;
    if (!dates.length) {
      $('list').innerHTML = (!q && !econMode && Object.keys(hiddenCats).length && !visible().length && allEntries().length) ? '<p class="empty">All categories are switched off. Tap a category to show it, or ALL for everything.</p>'
        : (q || econMode || Object.keys(hiddenCats).length) ? '<p class="empty">NO MATCHES</p>'
        : '<p class="empty">Nothing here yet. Tap + ADD and paste any text that has a date in it.</p>';
      return;
    }
    var byMonth = {};
    dates.forEach(function (d) { (byMonth[d.slice(0, 7)] = byMonth[d.slice(0, 7)] || []).push(d); });
    var html = '';
    Object.keys(byMonth).sort().forEach(function (mk) {
      var md = GC.fromISO(mk + '-01');
      var count = byMonth[mk].reduce(function (n, d) { return n + (byDate[d] ? byDate[d].length : 0); }, 0);
      var body = '';
      byMonth[mk].forEach(function (d) {
        var l = dLabel(d);
        if (!byDate[d]) { body += '<div class="nowline" id="d-' + d + '">TODAY ' + l.day + ' ' + l.mon + ' ' + l.dow + ' · NOTHING ON</div>'; return; }
        var list = byDate[d].slice().sort(function (a, b) { return (a.time || '').localeCompare(b.time || ''); });
        body += '<ul class="dgrp' + (d < todayISO ? ' past' : '') + (d === todayISO ? ' today' : '') + '" id="d-' + d + '">' +
          list.map(function (i, k) {
            var c = GC.CAT_BY_ID[catOf(i)];
            var days = Math.round((GC.fromISO(d) - GC.fromISO(todayISO)) / 86400000);
            return '<li' + (i.holiday ? ' class="hol"' : i.finance ? ' class="fin' + (i.kind === 'cb' ? ' cb' : '') + '"' : i.bill ? ' class="bill' + (i.paid ? ' paid' : '') + '"' : i.subId ? ' class="bill"' : '') + '>' +
              (i.holiday || i.finance || i.bill || i.subId || i.tripId ? '' : '<div class="swipe-del"><button type="button" data-del="' + esc(i.id) + '">DELETE</button></div>') +
              '<button class="item" type="button" data-id="' + esc(i.id) + '">' +
              '<span class="dc">' + (k === 0 ? l.day + ' <span class="w">' + l.dow + '</span>' : '') + '</span>' +
              '<span class="tm">' + (i.time ? tmHTML(i.time) : '') + '</span>' +
              '<span class="emo" aria-hidden="true">' + (i.emoji || c.emoji) + '</span>' +
              '<span class="t">' + (i.finance ? (i.kind === 'cb' ? '<span class="star">★</span> ' : '') + '<b>' + esc(i.ccy) + '</b> ' + esc(i.raw) + (i.check ? '<span class="pl"> (check)</span>' : '') : '<span class="tt">' + esc(i.title) + (i.age ? ' (' + i.age + ')' : '') + (i.recurring ? '<span class="pl"> ↻</span>' : '') + (i.est ? '<span class="pl"> (est.)</span>' : '') + (i.isDue ? '<span class="due">' + (i.paid ? 'PAID' : 'DUE') + '</span>' : '') + '</span>' + (i.place ? '<span class="pl2">@ ' + esc(i.place) + '</span>' : '')) +
              (i.noteHTML ? '<span class="note">' + i.noteHTML + '</span>' : i.note ? '<span class="note">' + esc(i.note) + '</span>' : '') + '</span>' +
              '<span class="cd">' + (k === 0 && days > 0 ? days + 'D' : '') + '</span></button></li>';
          }).join('') + '</ul>';
      });
      html += '<section class="mon"><h2 class="mbar" data-m="' + mk + '"><span>' + MONTH_FULL[md.getMonth()] + ' ' + md.getFullYear() + '</span><span class="n">' + count + '</span></h2>' + body + '</section>';
    });
    if (!showPast && !q && pastCount) html = '<div class="pasthint">↓ PULL DOWN FOR ' + pastCount + ' PAST DAY' + (pastCount === 1 ? '' : 'S') + '</div>' + html;
    $('list').innerHTML = html;
    syncHead();
  }
  var digestTimer = null;
  // ---- pull down at the top: calendar shows past days; news and fantasy refresh ----
  function SC() { return $('scroll'); }
  var showPast = false, PULL_AT = 70, pull = { y0: null, d: 0, on: false, busy: false };
  function pullText(d) {
    if (tab === 'cal') return showPast ? '' : d >= PULL_AT ? 'Release to show past events' : '↓ Pull to show past events';
    return pull.busy ? 'Refreshing…' : d >= PULL_AT ? 'Release to refresh' : '↓ Pull to refresh';   // news, fantasy, brief
  }
  function setPull(d, anim) {
    var pw = $('pw');
    pw.style.transition = anim ? 'transform 200ms ease' : 'none';
    pw.style.transform = d ? 'translateY(' + d + 'px)' : '';
    $('pull').textContent = d ? pullText(d) : '';
    $('pull').classList.toggle('ready', d >= PULL_AT);
  }
  // true if the finger is on a scrollable box inside the page (e.g. ECON in the brief) that can still scroll up
  function innerCanScrollUp(el) {
    for (; el && el !== SC(); el = el.parentNode) {
      if (el.nodeType !== 1) continue;
      var oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1 && el.scrollTop > 0) return true;
    }
    return false;
  }
  SC().addEventListener('touchstart', function (e) {
    var ok = SC().scrollTop <= 0 && e.touches.length === 1 && !pull.busy && !innerCanScrollUp(e.target);
    pull.y0 = ok ? e.touches[0].clientY : null; pull.d = 0;
  }, { passive: true });
  SC().addEventListener('touchmove', function (e) {
    if (pull.y0 === null) return;
    var dy = e.touches[0].clientY - pull.y0;
    if (dy <= 0 || SC().scrollTop > 0) { if (pull.on) setPull(0); pull.on = false; return; }
    if ((tab === 'cal' && showPast) || tab === 'tools' || tab === 'notes') return;   // mail and insights refresh on pull
    pull.on = true; e.preventDefault();
    pull.d = Math.min(130, dy * 0.45); setPull(pull.d);
  }, { passive: false });
  SC().addEventListener('touchend', function () {
    if (!pull.on) { pull.y0 = null; return; }
    var go = pull.d >= PULL_AT; pull.on = false; pull.y0 = null;
    if (!go) { setPull(0, true); return; }
    if (tab === 'cal') {
      showPast = true; setPull(0, true); render();
      var t = $('d-' + todayISO) || document.querySelector('#list .dgrp, #list .nowline');
      if (t) scrollToEl(t, false);
      setTimeout(function () { SC().scrollBy({ top: -120, behavior: 'smooth' }); }, 60);   // reveal the last few past days
      return;
    }
    pull.busy = true; setPull(48, true);
    (tab === 'news' ? loadNews() : tab === 'fan' ? loadFantasy() : tab === 'watch' ? (HIST = {}, loadMarkets()) : tab === 'mail' ? loadMail() : Promise.all([loadNews(), loadMarkets(), loadFinance(), (BMAIL.at = 0, loadBriefMail())])).then(function () { pull.busy = false; setPull(0, true); }, function () { pull.busy = false; setPull(0, true); });
  });
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });   // no pinch zoom
  // iOS can leave the page zoomed in after typing in a box; re-applying the viewport settings brings it back to 100%
  function resetZoom() {
    var m = document.querySelector('meta[name="viewport"]'); if (!m) return;
    var c = m.getAttribute('content'); m.setAttribute('content', c.replace(/,?\s*maximum-scale=[\d.]+/, '') + ', maximum-scale=1.0');
    setTimeout(function () { m.setAttribute('content', c); }, 60);
  }
  document.addEventListener('focusout', function (e) { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) setTimeout(resetZoom, 120); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) resetZoom(); });
  window.addEventListener('pageshow', resetZoom);

  function refresh() { renderChips(); syncHead(); render(); clearTimeout(digestTimer); digestTimer = setTimeout(writeDigest, 1500); }
  function writeDigest() {
    if (!unlocked) return;
    var lo = GC.iso(new Date()), hi = GC.iso(GC.addDays(new Date(), 60)), days = {};
    expandAll(items).concat(holidayItems(), billItems().filter(function (b) { return b.isDue && !b.paid; }))
      .filter(function (e) { return e.date >= lo && e.date <= hi; })
      .sort(function (a, b) { return (a.time || '') < (b.time || '') ? -1 : 1; })
      .forEach(function (e) {
        var line = (e.time ? GC.fmtTime(e.time) + ' ' : '') + e.title + (e.isDue ? ' (payment due)' : '');
        (days[e.date] = days[e.date] || []).push(line);
      });
    Vault.writeDigest({ made: new Date().toISOString(), days: days }).catch(function () {});
  }

  // ---------- jump panel: tap a month bar ----------
  function showJump(curMonth) {
    var byDate = {};
    visible().forEach(function (i) { (byDate[i.date] = byDate[i.date] || []).push(i); });
    var dates = Object.keys(byDate).sort(), byMonth = {};
    dates.forEach(function (d) { (byMonth[d.slice(0, 7)] = byMonth[d.slice(0, 7)] || []).push(d); });
    var html = '<h2>Jump to</h2><div class="actions"><button class="btn primary grow" type="button" data-act="jump-today">Today</button>' +
      '<button class="btn" type="button" data-act="close">Close</button></div>';
    Object.keys(byMonth).sort().forEach(function (mk) {
      var md = GC.fromISO(mk + '-01');
      html += '<div class="jm" id="jm-' + mk + '"><div class="jmh">' + MONTH_FULL[md.getMonth()] + ' ' + md.getFullYear() + '</div><div class="jd">' +
        byMonth[mk].map(function (d) {
          var l = dLabel(d), seen = {}, emo = '';
          byDate[d].forEach(function (i) { var e = GC.CAT_BY_ID[catOf(i)].emoji; if (!seen[e] && Object.keys(seen).length < 3) { seen[e] = 1; emo += e; } });
          return '<button class="jday' + (d < todayISO ? ' past' : '') + (d === todayISO ? ' today' : '') + '" type="button" data-act="jump" data-day="' + d + '">' +
            '<b>' + l.day + '</b><span class="w">' + l.dow + '</span><span class="e">' + emo + '</span></button>';
        }).join('') + '</div></div>';
    });
    if (!dates.length) html += '<p>Nothing to jump to yet.</p>';
    openSheet(html);
    var cur = $('jm-' + (curMonth || todayISO.slice(0, 7)));
    if (cur) $('sheet').scrollTop = cur.offsetTop - $('sheet').offsetTop - 8;
  }
  function scrollToEl(el, smooth) {
    if (!el) return;
    var y = el.getBoundingClientRect().top - SC().getBoundingClientRect().top + SC().scrollTop - mbarH;
    SC().scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
  }
  function jumpToday(smooth) {
    var el = $('d-' + todayISO);
    if (!el) { var after = shownDates.filter(function (d) { return d >= todayISO; })[0] || shownDates[shownDates.length - 1]; el = after ? $('d-' + after) : null; }
    scrollToEl(el, smooth);
  }

  // =====================================================================
  // Sheets: add, check, edit
  // =====================================================================
  function openSheet(html) { $('sheet').classList.remove('mailsheet'); $('sheet').innerHTML = html; $('scrim').hidden = false; }
  function closeSheet() { $('scrim').hidden = true; $('sheet').innerHTML = ''; }
  function catOptions(sel) {
    return GC.CATS.filter(function (c) { return c.id !== 'holiday' && c.id !== 'finance' && c.id !== 'bills' && c.id !== 'subs' && c.id !== 'trips'; }).map(function (c) { return '<option value="' + c.id + '"' + (c.id === sel ? ' selected' : '') + '>' + c.emoji + ' ' + esc(c.name) + '</option>'; }).join('');
  }
  function fieldsHTML(i, n) {
    return '<div class="f">' +
      '<label>What<textarea id="title-' + n + '" class="ttl" rows="2" placeholder="e.g. Meet Sarah">' + esc(i.title) + '</textarea></label>' +
      '<label>Date<input id="date-' + n + '" type="date" value="' + esc(i.date) + '"></label>' +
      '<div class="two"><label>Starts<span class="tmrow"><input id="time-' + n + '" type="time" value="' + esc(timeParts(i.time)[0]) + '">' +
          '<button type="button" class="tclr" data-tclr="time-' + n + '" aria-label="Clear start time"' + (timeParts(i.time)[0] ? '' : ' hidden') + '>✕</button></span></label>' +
        '<label>Ends (optional)<span class="tmrow"><input id="tend-' + n + '" type="time" value="' + esc(timeParts(i.time)[1]) + '">' +
          '<button type="button" class="tclr" data-tclr="tend-' + n + '" aria-label="Clear end time"' + (timeParts(i.time)[1] ? '' : ' hidden') + '>✕</button></span></label></div>' +
      '<label>Place (optional)<span class="plrow"><input id="place-' + n + '" value="' + esc(i.place) + '" placeholder="e.g. Jumbo Seafood Riverside"' +
        (i.geo ? ' data-lat="' + i.geo.lat + '" data-lng="' + i.geo.lng + '" data-picked="' + esc(i.place) + '"' : '') + ' enterkeyhint="search">' +
        '<button type="button" class="btn plbtn" data-plsearch="' + n + '" aria-label="Search maps">🔎</button></span></label>' +
      '<div class="plres" id="plres-' + n + '" hidden></div>' +
      '<label>Note (optional)<textarea id="note-' + n + '" class="nte" rows="3" placeholder="e.g. bring passport">' + esc(i.note) + '</textarea></label>' +
      '<label>Category<select id="cat-' + n + '">' + catOptions(catOf(i)) + '</select></label>' +
      '<label>Repeats<select id="rep-' + n + '">' + opts(REPEAT_NAMES, REPEAT_NAMES[i.repeat] ? i.repeat : 'none') + '</select></label>' +
      '<div class="repx" id="repx-' + n + '"' + (i.repeat && i.repeat !== 'none' ? '' : ' hidden') + '>' +
        '<span class="solve every" id="repc-' + n + '"' + (i.repeat === 'custom' ? '' : ' hidden') + '><span class="small">Every</span><input id="rn-' + n + '" inputmode="numeric" value="' + esc((i.every && i.every.n) || '2') + '">' +
          '<select id="ru-' + n + '">' + opts({ d: 'days', w: 'weeks', m: 'months', y: 'years' }, (i.every && i.every.u) || 'w') + '</select></span>' +
        '<label>Until (optional)<input id="until-' + n + '" type="date" value="' + esc(i.until || '') + '"></label></div></div>';
  }
  // ---- place search (OpenStreetMap via Photon: free, no key). Only what you type is sent, and only when you tap 🔎. ----
  function geoOf(el) {   // the picked pin, unless the place text was changed by hand afterwards
    return el && el.dataset.lat && el.value.trim() === el.dataset.picked ? { lat: +el.dataset.lat, lng: +el.dataset.lng } : null;
  }
  var plHits = {};
  function placeLabel(p) {
    var pr = p.properties || {}, street = [pr.housenumber, pr.street].filter(Boolean).join(' ');
    var area = pr.countrycode === 'SG' ? ['Singapore', pr.postcode].filter(Boolean).join(' ') : [pr.city || pr.county || pr.state, pr.country].filter(Boolean).join(', ');
    return { name: pr.name || street || pr.postcode || '', addr: [pr.name && street ? street : '', pr.district && !street ? pr.district : '', area].filter(Boolean).join(', ') };
  }
  function recentPlaces() {   // places already in your events and trips (with their pins), newest first
    var seen = {}, out = [];
    var add = function (full, geo, addr) {
      full = String(full || '').trim(); var k = full.toLowerCase(); if (!full || seen[k]) return; seen[k] = 1;
      var i = full.indexOf(',');
      out.push({ name: i > 0 ? full.slice(0, i) : full, addr: addr || (i > 0 ? full.slice(i + 1).trim() : ''), full: full, lat: geo ? geo.lat : null, lng: geo ? geo.lng : null, recent: true });
    };
    items.slice().reverse().forEach(function (it) { if (it.place) add(it.place, it.geo); });
    trips.forEach(function (t) { if (t.dest) add(t.dest, t.geo); (t.stays || []).forEach(function (h) { add(h.name + (h.addr ? ', ' + h.addr : ''), h.geo, h.addr); }); });
    return out;
  }
  var plTimer = null, plSeq = 0, plCtl = null, photonDownUntil = 0;   // Photon not answering: skip it for 5 minutes
  // mode: 'local' (as you type: only places used before), 'auto' (after a pause: map search too), 'tap' (🔎 or return)
  function placeSearch(n, mode) {
    var inp = $('place-' + n), box = $('plres-' + n); if (!inp || !box) return;
    var q = inp.value.trim(), ql = q.toLowerCase();
    if (inp.dataset.picked && q === inp.dataset.picked) { box.hidden = true; return; }   // just picked from the list
    if (!q) { box.hidden = true; if (mode === 'tap') inp.focus(); return; }
    var local = q.length >= 2 ? recentPlaces().filter(function (x) { return x.full.toLowerCase().indexOf(ql) >= 0; }).slice(0, 3) : [];
    var maps = '<div class="plmaps small">Not there? Look it up in <a href="https://maps.apple.com/?q=' + encodeURIComponent(q) + '" target="_blank" rel="noopener noreferrer">Apple Maps</a> or <a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) + '" target="_blank" rel="noopener noreferrer">Google Maps</a>, then type the name here.</div>';
    var draw = function (remote, state) {
      var seen = {}, list = local.concat(remote || []).filter(function (x) { var k = (x.name + '|' + x.addr).toLowerCase(); if (!x.name || seen[k]) return false; seen[k] = 1; return true; });
      plHits[n] = list;
      if (!list.length && !state) { box.hidden = true; return; }
      box.hidden = false; box.dataset.shown = Date.now();
      box.innerHTML = list.map(function (x, i) {
        return '<button type="button" class="plhit" data-plpick="' + n + ':' + i + '"><b>' + (x.recent ? '<i class="plr">🕘</i>' : '') + esc(x.name) + '</b><span>' + esc(x.addr || (x.recent ? 'used before' : '')) + '</span></button>';
      }).join('') +
        (state === 'busy' ? '<p class="small">Searching maps…</p>' : state === 'none' ? '<p class="small">No map matches for “' + esc(q) + '”.</p>' + maps
          : state === 'err' ? '<p class="small">Couldn\u2019t reach the map search (offline?). You can still type the place.</p>' + maps
          : state === 'slow' ? '<p class="small">Map suggestions aren\u2019t loading right now. Tap 🔎 to search.</p>' : state === 'done' ? maps : '');
    };
    if (mode === 'local' || (mode === 'auto' && q.length < 3)) { draw([], ''); return; }
    // as you type: Photon only (built for it). 🔎 / return: Photon, then OpenStreetMap's Nominatim if Photon is down or finds nothing.
    if (mode === 'auto' && Date.now() < photonDownUntil) { draw([], 'slow'); return; }
    draw([], 'busy');
    var seq = ++plSeq; if (plCtl && plCtl.abort) plCtl.abort();
    var ctl = plCtl = window.AbortController ? new AbortController() : null;
    var get = function (url, ms, ref) {   // fetch with a time limit, so the list never sits on "Searching…"
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
      return fetch(url, { referrerPolicy: ref || 'no-referrer', credentials: 'omit', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error(r.status); return r.json(); }, function (e) { clearTimeout(timer); throw e; });
    };
    var photon = Date.now() < photonDownUntil ? Promise.reject(new Error('down'))
      : get('https://photon.komoot.io/api/?q=' + encodeURIComponent(q) + '&limit=7&lang=en&lat=1.3521&lon=103.8198', 5000).then(function (d) {
          return (d.features || []).map(function (f) { var l = placeLabel(f), c = f.geometry && f.geometry.coordinates; return { name: l.name, addr: l.addr, lat: c ? +c[1] : null, lng: c ? +c[0] : null }; });
        }, function (e) { if (seq === plSeq) photonDownUntil = Date.now() + 5 * 60000; throw e; });
    photon.then(function (remote) {
      if (seq !== plSeq) return;
      if (remote.length || mode !== 'tap') { draw(remote, remote.length ? 'done' : 'none'); return; }
      return nominatim();
    }, function () {
      if (seq !== plSeq) return;
      if (mode === 'tap') return nominatim();
      draw([], 'slow');
    });
    function nominatim() {
      if (ctl && ctl.signal && ctl.signal.aborted) { ctl = plCtl = window.AbortController ? new AbortController() : null; }
      draw([], 'busy');
      return get('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=7&accept-language=en&q=' + encodeURIComponent(q), 8000, 'origin')
        .then(function (d) {
          if (seq !== plSeq) return;
          var remote = (d || []).map(function (r) {
            var ad = r.address || {}, street = [ad.house_number, ad.road].filter(Boolean).join(' ');
            var area = ad.country_code === 'sg' ? ['Singapore', ad.postcode].filter(Boolean).join(' ') : [ad.city || ad.town || ad.village || ad.suburb || ad.state, ad.country].filter(Boolean).join(', ');
            var name = r.name || String(r.display_name || '').split(',')[0];
            return { name: name, addr: [street && street !== name ? street : '', area].filter(Boolean).join(', '), lat: +r.lat, lng: +r.lon };
          });
          draw(remote, remote.length ? 'done' : 'none');
        })
        .catch(function () { if (seq === plSeq) draw([], 'err'); });
    }
  }
  function placePick(n, i) {
    var x = (plHits[n] || [])[i]; if (!x) return;
    var inp = $('place-' + n), hotel = /^h\d+$/.test(n);   // a hotel keeps just its name; the address goes with the pin
    inp.value = hotel ? x.name : (x.full || x.name + (x.addr ? ', ' + x.addr : ''));
    if (x.lat != null) { inp.dataset.lat = (+x.lat).toFixed(6); inp.dataset.lng = (+x.lng).toFixed(6); inp.dataset.picked = inp.value; inp.dataset.addr = x.addr || ''; }
    else { delete inp.dataset.lat; delete inp.dataset.lng; delete inp.dataset.picked; delete inp.dataset.addr; }
    $('plres-' + n).hidden = true; plSeq++;
  }
  // ---------- airports: suggested from a built-in list as you type (works offline, nothing sent) ----------
  var AP = null, apWait = [];
  function loadAirports(cb) {
    if (AP) { if (cb) cb(); return; }
    if (cb) apWait.push(cb);
    if (apWait.length > 1 || document.getElementById('apjs')) return;
    var sc = document.createElement('script'); sc.id = 'apjs'; sc.src = 'airports.js';
    sc.onload = function () {
      var by = {}, list = String(window.AIRPORTS || '').split('\n').map(function (l) {
        var p = l.split('|'), ll = (p[4] || '').split(',');
        var a = { code: p[0], name: p[1], city: p[2], country: p[3], lat: +ll[0], lng: +ll[1], hay: (p[0] + ' ' + p[1] + ' ' + p[2] + ' ' + p[3] + ' ' + (p[5] || '').replace(/,/g, ' ')).toLowerCase() };
        by[a.code] = a; return a;
      });
      AP = { list: list, by: by }; var w = apWait; apWait = []; w.forEach(function (f) { f(); });
    };
    document.head.appendChild(sc);
  }
  // terminals of busy airports (others: type the terminal yourself)
  var TERMINALS = { SIN: ['T1', 'T2', 'T3', 'T4'], HND: ['T1', 'T2', 'T3'], NRT: ['T1', 'T2', 'T3'], KIX: ['T1', 'T2'], HKG: ['T1', 'T2'], ICN: ['T1', 'T2'],
    TPE: ['T1', 'T2'], PVG: ['T1', 'T2'], PEK: ['T2', 'T3'], CAN: ['T1', 'T2'], KUL: ['T1', 'T2'], CGK: ['T1', 'T2', 'T3'], MNL: ['T1', 'T2', 'T3'], DMK: ['T1', 'T2'],
    DEL: ['T1', 'T2', 'T3'], BOM: ['T1', 'T2'], DXB: ['T1', 'T2', 'T3'], LHR: ['T2', 'T3', 'T4', 'T5'], LGW: ['North', 'South'], FRA: ['T1', 'T2'], MUC: ['T1', 'T2'],
    SYD: ['T1', 'T2', 'T3'], MEL: ['T1', 'T2', 'T3', 'T4'], PER: ['T1', 'T2', 'T3', 'T4'], AKL: ['International', 'Domestic'], JFK: ['T1', 'T4', 'T5', 'T7', 'T8'], SFO: ['T1', 'T2', 'T3', 'International'] };
  function termName(t) { return /^T\d+$/i.test(t) ? 'Terminal ' + t.slice(1) : /^(north|south)$/i.test(t) ? t + ' Terminal' : t + ' Terminal'; }
  function apFind(q) {   // [{a: airport, term: 'T3' or ''}]
    q = q.trim().toLowerCase().replace(/\s+/g, ' '); if (!q || !AP) return [];
    var term = '', m = q.match(/^(.*?)[\s,]*\b(?:terminal|term|t)\s*(\d{1,2}[a-z]?)$/) || q.match(/^(.*?)[\s,]*\b(north|south|international|domestic)(?:\s+terminal)?$/);
    var m2 = !m && q.match(/^(?:terminal|t)\s*(\d{1,2})\s+(.+)$/);
    if (m && m[1]) { q = m[1].trim(); term = m[2]; } else if (m2) { q = m2[2].trim(); term = m2[1]; }
    var toks = q.split(' ').filter(function (w) { return w && w !== 'airport' && w !== 'intl' && w !== 'international'; });
    if (!toks.length) toks = q.split(' ');
    var res = [];
    AP.list.forEach(function (a, i) {
      var c = a.code.toLowerCase(), hay = ' ' + a.hay, sc = -1;
      if (toks.length === 1) {
        var w = toks[0];
        sc = c === w ? 0 : c.indexOf(w) === 0 && w.length <= 3 ? 1 : a.city.toLowerCase().indexOf(w) === 0 ? 2 : hay.indexOf(' ' + w) >= 0 ? 3 : a.hay.indexOf(w) >= 0 ? 4 : -1;
      } else if (toks.every(function (w) { return hay.indexOf(' ' + w) >= 0 || c === w; })) sc = 3;
      else if (toks.every(function (w) { return a.hay.indexOf(w) >= 0; })) sc = 4;
      if (sc >= 0) res.push([sc, i, a]);
    });
    res.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
    var out = [];
    if (term) {   // "changi t3": that terminal first (or all terminals of the airport if that one isn't listed)
      res.slice(0, 3).forEach(function (r) {
        var ts = TERMINALS[r[2].code] || [], want = term.toLowerCase().replace(/^t/, '');
        var hit = ts.filter(function (t) { return t.toLowerCase().replace(/^t/, '') === want || t.toLowerCase().indexOf(term.toLowerCase()) === 0; });
        (hit.length ? hit : ts).forEach(function (t) { out.push({ a: r[2], term: t }); });
        if (!ts.length) out.push({ a: r[2], term: /^\d/.test(term) ? 'T' + term.toUpperCase() : term.charAt(0).toUpperCase() + term.slice(1) });
      });
    }
    res.slice(0, 6).forEach(function (r) { if (!out.some(function (o) { return o.a === r[2] && !o.term; })) out.push({ a: r[2], term: '' }); });
    return out.slice(0, 7);
  }
  function termChips(side) {   // under a terminal box: the terminals of the airport in the box next to it
    var k = side.split('-'), code = ($('f-' + k[0] + '-' + k[1]) || {}).value, box = $('tc-' + side); if (!box) return;
    var ts = TERMINALS[String(code || '').trim().toUpperCase()] || [];
    box.innerHTML = ts.map(function (t) { return '<button type="button" class="chip" data-term="' + side + ':' + t + '">' + esc(t) + '</button>'; }).join('');
    box.hidden = !ts.length;
  }
  function apSuggest(id) {
    var inp = $(id), side = id.slice(2), box = $('ap-' + side); if (!inp || !box) return;
    termChips(side);
    var list = apFind(inp.value);
    if (!list.length || (list.length === 1 && !list[0].term && list[0].a.code === inp.value.trim().toUpperCase())) { box.hidden = true; return; }
    box.hidden = false; box.dataset.shown = Date.now();
    box.innerHTML = list.map(function (o) {
      var a = o.a;
      return '<button type="button" class="plhit aphit" data-ap="' + id + ':' + a.code + ':' + esc(o.term) + '"><b><i class="apc">' + a.code + (o.term ? ' ' + esc(o.term) : '') + '</i>' +
        esc(o.term ? a.name.replace(/ (International )?Airport$/, '') + ' · ' + termName(o.term) : a.name) + '</b><span>' + esc([a.city, a.country].filter(Boolean).join(', ')) + '</span></button>';
    }).join('');
  }
  function apLabel(code) { var a = AP && AP.by[code]; return a ? a.city || a.name : ''; }
  function apText(code, term) { return (code || '?') + (term ? ' ' + term : ''); }
  function apLink(code, term) {
    var a = AP && AP.by[code]; if (!a) return esc(apText(code, term));
    return '<a href="https://maps.apple.com/?' + (term ? '' : 'll=' + a.lat + ',' + a.lng + '&') + 'q=' + encodeURIComponent(a.name + (term ? ' ' + termName(term) : '')) + '" target="_blank" rel="noopener noreferrer">' + esc(apText(code, term)) + '</a>';
  }
  $('sheet').addEventListener('input', function (e) {
    var id = e.target.id || '';
    if (id.indexOf('place-') === 0) {
      var n = id.slice(6); delete e.target.dataset.picked;
      placeSearch(n, 'local'); clearTimeout(plTimer); plTimer = setTimeout(function () { placeSearch(n, 'auto'); }, 450);
    } else if (/^f-(from|to)-\d+$/.test(id)) loadAirports(function () { apSuggest(id); });
  });
  $('sheet').addEventListener('focusout', function (e) {   // hide the list when you leave the box (unless it has just been redrawn)
    var id = e.target.id || '', box = id.indexOf('place-') === 0 ? $('plres-' + id.slice(6)) : /^f-(from|to)-\d+$/.test(id) ? $('ap-' + id.slice(2)) : null;
    if (box) setTimeout(function () { if (Date.now() - (+box.dataset.shown || 0) > 400 && !box.contains(document.activeElement)) box.hidden = true; }, 300);
  });
  $('sheet').addEventListener('click', function (e) {
    var b = e.target.closest('[data-plsearch]'); if (b) { placeSearch(b.getAttribute('data-plsearch'), 'tap'); return; }
    var ap = e.target.closest('[data-ap]');
    if (ap) {
      var kk = ap.getAttribute('data-ap').split(':'), side = kk[0].slice(2), tp = side.split('-');
      $(kk[0]).value = kk[1]; $('ap-' + side).hidden = true;
      var tb = $('f-' + tp[0] + 'T-' + tp[1]); if (tb && (kk[2] || TERMINALS[kk[1]])) tb.value = kk[2] || (tb.value && (TERMINALS[kk[1]] || []).indexOf(tb.value) >= 0 ? tb.value : '');
      termChips(side); return;
    }
    var tc = e.target.closest('[data-term]'); if (tc) { var tt = tc.getAttribute('data-term').split(':'), ts = tt[0].split('-'); $('f-' + ts[0] + 'T-' + ts[1]).value = tt[1]; return; }
    var h = e.target.closest('[data-plpick]'); if (h) { var k = h.getAttribute('data-plpick').split(':'); placePick(k[0], +k[1]); }
  });
  $('sheet').addEventListener('click', function (e) {
    var tr = e.target.closest('[data-trip]'); if (tr) { showTrip(tr.getAttribute('data-trip')); return; }
    var rm = e.target.closest('[data-trrm]'); if (rm) { tripRemove(rm.getAttribute('data-trrm')); return; }
    var ev = e.target.closest('button.trev[data-bid], .gsr[data-bid]'); if (ev) { showView(ev.getAttribute('data-bid')); return; }
    var g = e.target.closest('[data-gs]'); if (g) { gsOpen(g.getAttribute('data-gs'), g.getAttribute('data-gid')); }
  });
  $('sheet').addEventListener('keydown', function (e) {   // return in the place box searches
    if (e.key === 'Enter' && e.target.id && e.target.id.indexOf('place-') === 0) { e.preventDefault(); clearTimeout(plTimer); placeSearch(e.target.id.slice(6), 'tap'); }
  });
  $('sheet').addEventListener('change', function (e) {
    var id = e.target.id || '';
    var hm = id.match(/^h-in-(\d+)$/);
    if (hm && GC.fromISOok(e.target.value)) {   // check-out moves to at least the next day
      var ho = $('h-out-' + hm[1]); if (ho && (!GC.fromISOok(ho.value) || ho.value <= e.target.value)) ho.value = dayAfter(e.target.value);
      tripDateLimits();
    }
    if (id === 'tr-start' && GC.fromISOok(e.target.value)) {   // the last day moves to at least the first day
      var te = $('tr-end'); if (te && (!GC.fromISOok(te.value) || te.value < e.target.value)) te.value = e.target.value;
      tripDateLimits();
    }
    if (id.indexOf('rep-') === 0) {   // repeat extras: "every N …" for Custom, and an end date for any repeat
      var n = id.slice(4), v = e.target.value;
      if ($('repx-' + n)) $('repx-' + n).hidden = v === 'none';
      if ($('repc-' + n)) $('repc-' + n).hidden = v !== 'custom';
    }
  });
  // ---- time wheels: the phone's own picker, written into the time box as "10:30pm" or "10:30pm–11:15pm" ----
  function tmHTML(t) {   // "12:00–14:00" -> 12pm, with "–2pm" on a small second line (the time column is narrow)
    var p = timeParts(t);
    if (!p[0]) return esc(GC.fmtTime(t));
    return esc(GC.fmtTime(p[0])) + (p[1] ? '<span class="tme">–' + esc(GC.fmtTime(p[1])) + '</span>' : '');
  }
  function addMin(hm, d) { var m = Math.min(23 * 60 + 59, Math.max(0, +hm.slice(0, 2) * 60 + +hm.slice(3, 5) + d)); return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2); }
  function minsOf(hm) { return +hm.slice(0, 2) * 60 + +hm.slice(3, 5); }
  function timeParts(t) {   // "22:30–23:15" -> ["22:30", "23:15"]
    var v = GC.normTime(t || ''), m = /^(\d{2}:\d{2})(?:–(\d{2}:\d{2}))?$/.exec(v);
    return m ? [m[1], m[2] || ''] : ['', ''];
  }
  function endPrep(n) {   // before the end wheel opens: an hour after the start, and nothing earlier allowed
    var st = $('time-' + n), en = $('tend-' + n); if (!st || !en || !st.value) return;
    en.min = addMin(st.value, 1);
    if (!en.value) { en.value = addMin(st.value, 1); tclrSync(n); }
  }
  function tclrSync(n) {   // show ✕ only when the box has a time
    ['time-', 'tend-'].forEach(function (k) { var inp = $(k + n), b = $('sheet').querySelector('[data-tclr="' + k + n + '"]'); if (inp && b) b.hidden = !inp.value; });
  }
  $('sheet').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tclr]'); if (!b) return;
    var id = b.getAttribute('data-tclr'), n = id.replace(/^(time|tend)-/, '');
    $(id).value = ''; if (id.indexOf('time-') === 0 && $('tend-' + n)) $('tend-' + n).value = '';   // no start: all day, so no end either
    tclrSync(n);
  });
  $('sheet').addEventListener('pointerdown', function (e) { var m = (e.target.id || '').match(/^tend-(.+)$/); if (m) endPrep(m[1]); });
  $('sheet').addEventListener('focusin', function (e) {
    var id = e.target.id || '', m = id.match(/^tend-(.+)$/); if (m) endPrep(m[1]);
    var k = id.match(/^time-(.+)$/); if (k) e.target.dataset.prev = e.target.value;   // remember the start, to keep the length when it moves
  });
  $('sheet').addEventListener('change', function (e) {
    var id = e.target.id || '', m = id.match(/^(time|tend)-(.+)$/); if (!m) return;
    var st = $('time-' + m[2]), en = $('tend-' + m[2]); if (!st || !en) return;
    if (m[1] === 'time') {
      var prev = st.dataset.prev;
      if (st.value && en.value) {
        var len = prev && en.value > prev ? minsOf(en.value) - minsOf(prev) : 1;
        if (prev !== st.value || en.value <= st.value) en.value = addMin(st.value, len);
      }
      st.dataset.prev = st.value; en.min = st.value ? addMin(st.value, 1) : '';
      if (!st.value) en.value = '';
    } else if (st.value && en.value && en.value <= st.value) en.value = addMin(st.value, 1);   // an end at or before the start becomes a minute after it
    tclrSync(m[2]);
  });
  function readFields(n) {
    return { title: $('title-' + n).value.replace(/\s*\n\s*/g, ' ').trim(), date: $('date-' + n).value, time: (function () { var a = $('time-' + n).value, b = $('tend-' + n).value; return a ? a + (b && b > a ? '–' + b : '') : ''; })(),
      place: $('place-' + n).value.trim(), geo: geoOf($('place-' + n)), note: $('note-' + n).value.trim(), cat: $('cat-' + n).value, repeat: $('rep-' + n).value,
      every: $('rep-' + n).value === 'custom' ? { n: Math.max(1, Math.min(999, parseInt($('rn-' + n).value, 10) || 1)), u: $('ru-' + n).value } : undefined,
      until: $('rep-' + n).value !== 'none' && GC.fromISOok($('until-' + n).value) && $('until-' + n).value >= $('date-' + n).value ? $('until-' + n).value : undefined };
  }

  var lastPaste = '';
  function showPaste(prefill, msg) {
    openSheet('<h2>Add</h2><p>Type or paste anything: a message, an email, or your own rough notes.</p>' +
      '<textarea id="paste" placeholder="dinner w mum n dad sat 730 at jumbo&#10;&#10;23 Nov&#10;- Meet xxx&#10;- Submit xxx"></textarea>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<div class="actions"><button class="btn grow" type="button" data-act="close">Cancel</button>' +
      '<button class="btn primary" type="button" data-act="parse">Read dates</button></div>');
    if (prefill) $('paste').value = prefill;
    setTimeout(function () { if ($('paste')) $('paste').focus(); }, 50);
  }

  var drafts = [];
  function showConfirm(list, msg) {
    drafts = list.map(function (d) {
      var x = { id: uid(), title: d.title || '', date: d.date || '', time: d.time || '', place: d.place || '', note: d.note || '', src: d.src || '', flag: d.flag || '' };
      x.cat = (d.cat && GC.CAT_BY_ID[d.cat]) ? d.cat : GC.inferCat([x.title, x.place, x.note].join(' '));
      // suggest "every year" for birthdays and anniversaries (not for one-off drinks or dinners)
      x.repeat = d.repeat || (/birthday|bday|anniversary/i.test(x.title) && !/drinks|dinner|lunch|party|celebrat/i.test(x.title) ? 'yearly' : 'none');
      return x;
    });
    if (!drafts.length) {
      openSheet('<h2>No entries found</h2><p>Each entry needs some words describing it. Try one entry per line.</p>' +
        '<div class="actions"><button class="btn primary" type="button" data-act="back">Back</button></div>');
      return;
    }
    var html = '<h2>Check ' + drafts.length + (drafts.length === 1 ? ' entry' : ' entries') + '</h2><p>Fix anything that looks wrong, then save.</p>' +
      (msg ? '<div class="flag">' + esc(msg) + '</div>' : '');
    drafts.forEach(function (d, n) {
      var warn = !d.date ? 'No date found. Pick one.' : d.flag;
      html += '<div class="row" id="row-' + n + '"><div class="rowtop"><span>' + (n + 1) + '/' + drafts.length + '</span>' +
        '<button class="btn link" type="button" data-act="drop" data-n="' + n + '">Remove</button></div>' +
        (warn ? '<div class="flag">! ' + esc(warn) + '</div>' : '') + fieldsHTML(d, n) +
        (d.src ? '<div class="src">You wrote: ' + esc(d.src) + '</div>' : '') + '</div>';
    });
    html += '<div id="cerr" class="err" hidden></div><div class="actions"><button class="btn grow" type="button" data-act="back">Back</button>' +
      '<button class="btn primary" type="button" data-act="save-all">Save</button></div>';
    openSheet(html);
  }
  function saveAll() {
    var out = [], bad = 0, now = new Date().toISOString();
    drafts.forEach(function (d, n) {
      if (d.dropped) return;
      var f = readFields(n), ok = f.title && f.date;
      $('row-' + n).classList.toggle('bad', !ok);
      if (!ok) { bad++; return; }
      var row = { id: d.id, title: f.title, date: f.date, time: f.time, place: f.place, note: f.note, cat: f.cat, repeat: f.repeat, src: d.src, added: now };
      if (f.geo) row.geo = f.geo; if (f.every) row.every = f.every; if (f.until) row.until = f.until;
      out.push(row);
    });
    if (bad) { $('cerr').hidden = false; $('cerr').textContent = bad + (bad === 1 ? ' entry needs' : ' entries need') + ' a description and a date.'; return; }
    if (!out.length) { closeSheet(); return; }
    items = items.concat(out); persist();
    closeSheet(); econMode = false; refresh();
    if (out[0].date < todayISO && !showPast) { showPast = true; render(); }
    scrollToEl($('d-' + out[0].date), true);
  }

  var editing = null, delArmed = false;
  // ---------- one event, read only (Edit to change it) ----------
  var viewingId = null;
  function linkify(t) { return esc(t).replace(/https?:\/\/[^\s<]+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + (u.length > 40 ? u.slice(0, 37) + '…' : u) + '</a>'; }); }

  // ---------- trips: a name and a date range; every event on those days is part of the trip ----------
  var tripEd = null, tripDel = false;
  function tripState(t) {
    var a = GC.fromISO(t.start), b = GC.fromISO(t.end), td = GC.fromISO(todayISO), len = Math.round((b - a) / 864e5) + 1;
    if (td < a) { var dd = Math.round((a - td) / 864e5); return { len: len, label: dd === 1 ? 'Tomorrow' : 'In ' + dd + ' days', when: 'soon', days: dd }; }
    if (td > b) return { len: len, label: 'Ended', when: 'past', days: -1 };
    return { len: len, label: 'Day ' + (Math.round((td - a) / 864e5) + 1) + ' of ' + len, when: 'now', days: 0 };
  }
  function tripRange(t) {
    var a = dLabel(t.start), b = dLabel(t.end), cap = function (m) { return m.charAt(0) + m.slice(1).toLowerCase(); };
    return a.day + (a.mon !== b.mon ? ' ' + cap(a.mon) : '') + ' – ' + b.day + ' ' + cap(b.mon) + ' ' + t.end.slice(0, 4);
  }
  function sortedTrips() { return trips.slice().sort(function (x, y) { var px = x.end < todayISO, py = y.end < todayISO; return px !== py ? (px ? 1 : -1) : px ? (x.start < y.start ? 1 : -1) : (x.start < y.start ? -1 : 1); }); }
  function showTrips() {
    tripEd = null;
    var list = sortedTrips();
    openSheet('<h2>Trips</h2>' + (list.length ? '<div class="trlist">' + list.map(function (t) {
        var st = tripState(t);
        return '<button type="button" class="trrow ' + st.when + '" data-trip="' + esc(t.id) + '"><span class="trn">✈️ ' + esc(t.name) + '</span><span class="trs">' + st.label + '</span>' +
          '<span class="trd">' + tripRange(t) + (t.dest ? ' · ' + esc(t.dest.split(',')[0]) : '') + '</span></button>';
      }).join('') + '</div>' : '<p class="small">Add a trip to see everything on those days as a day-by-day plan, with a countdown on the Brief.</p>') +
      '<div class="actions"><button class="btn primary grow" type="button" data-act="trip-new">+ New trip</button><button class="btn" type="button" data-act="close">Close</button></div>');
  }
  // hotels and flights of a trip, by date
  function stayOn(t, iso) { return (t.stays || []).filter(function (h) { return h.in <= iso && iso < h.out; })[0] || null; }   // where you sleep that night
  function nightsOf(h) { return Math.round((GC.fromISO(h.out) - GC.fromISO(h.in)) / 864e5); }
  function flightArr(f) {   // arrival date: the next day when it lands "earlier" than it left
    return f.arr && f.dep && f.arr < f.dep ? GC.iso(GC.addDays(GC.fromISO(f.date), 1)) : f.date;
  }
  function hotelLinks(h) {
    var nm = encodeURIComponent(h.name), a = h.geo ? 'https://maps.apple.com/?ll=' + h.geo.lat + ',' + h.geo.lng + '&q=' + nm : 'https://maps.apple.com/?q=' + encodeURIComponent(h.name + (h.addr ? ', ' + h.addr : ''));
    return '<a href="' + a + '" target="_blank" rel="noopener noreferrer">' + esc(h.name) + '</a>';
  }
  function tripItems() {   // the Calendar's view of trips: one row a day (with that night's hotel) and one per flight
    var out = [];
    trips.forEach(function (t) {
      if (!GC.fromISOok(t.start) || !GC.fromISOok(t.end)) return;
      var len = Math.round((GC.fromISO(t.end) - GC.fromISO(t.start)) / 864e5) + 1, d = GC.fromISO(t.start);
      for (var k = 1; k <= len && k < 120; k++, d = GC.addDays(d, 1)) {
        var iso = GC.iso(d), h = stayOn(t, iso), bits = [];
        (t.stays || []).forEach(function (x) { if (x.in === iso) bits.push('check in ' + x.name); if (x.out === iso) bits.push('check out ' + x.name); });
        if (h && !bits.some(function (b) { return b === 'check in ' + h.name; })) bits.push('🏨 ' + h.name);
        out.push({ id: 'trip-' + t.id + '-' + iso, tripId: t.id, date: iso, time: '', place: '', cat: 'trips', emoji: '✈️',
          title: t.name + ' · Day ' + k + ' of ' + len, note: bits.join(' · ') });
      }
      (t.flights || []).forEach(function (f) {
        if (!GC.fromISOok(f.date)) return;
        var arr = flightArr(f);
        out.push({ id: 'tripf-' + t.id + '-' + f.id, tripId: t.id, date: f.date, time: f.dep || '', place: '', cat: 'trips', emoji: '🛫',
          title: (f.no || 'Flight') + (f.from || f.to ? ' ' + apText(f.from, f.fromT) + ' → ' + apText(f.to, f.toT) : ''),
          note: [f.arr ? 'lands ' + GC.fmtTime(f.arr) + (arr !== f.date ? ' (+1)' : '') : '', f.ref ? 'ref ' + f.ref : ''].filter(Boolean).join(' · ') });
      });
    });
    return out;
  }
  function showTrip(id) {
    var t = trips.filter(function (x) { return x.id === id; })[0]; if (!t) return showTrips();
    if (!AP && (t.flights || []).length) loadAirports(function () { if (!$('scrim').hidden && $('sheet').querySelector('.trdays[data-tid="' + id + '"]')) showTrip(id); });
    var st = tripState(t), cap = function (m) { return m.charAt(0) + m.slice(1).toLowerCase(); };
    var dl = function (iso) { var l = dLabel(iso); return cap(l.dow) + ' ' + l.day + ' ' + cap(l.mon); };
    var city = function (code) { return apLabel(code) || code || '?'; };
    // summary: flights and hotels, one line each (booking refs only here)
    var sum = '';
    if ((t.flights || []).length) sum += '<div class="tsh">Flights</div>' + t.flights.map(function (f) {
      return '<div class="tsr"><span class="tsd">' + dl(f.date) + '</span><span><span><b>' + esc(f.no || 'Flight') + '</b> ' + apLink(f.from, f.fromT) + ' → ' + apLink(f.to, f.toT) + '</span>' +
        '<span class="tss">' + [f.dep ? GC.fmtTime(f.dep) + (f.arr ? ' – ' + GC.fmtTime(f.arr) + (flightArr(f) !== f.date ? ' (+1)' : '') : '') : '', f.ref ? 'ref ' + esc(f.ref) : ''].filter(Boolean).join(' · ') + '</span></span></div>';
    }).join('');
    if ((t.stays || []).length) sum += '<div class="tsh">Hotels</div>' + t.stays.map(function (h) {
      var n = nightsOf(h), a = dLabel(h.in), b2 = dLabel(h.out);
      return '<div class="tsr"><span class="tsd">' + a.day + (a.mon !== b2.mon ? ' ' + cap(a.mon) : '') + '–' + b2.day + ' ' + cap(b2.mon) + '</span><span>' + hotelLinks(h) +
        '<span class="tss">' + n + ' night' + (n === 1 ? '' : 's') + (h.ref ? ' · ref ' + esc(h.ref) : '') + '</span></span></div>';
    }).join('');
    if ((t.stays || []).length) {   // nights with no hotel (not counting nights on a plane)
      var gaps = [], g = GC.fromISO(t.start), last = GC.fromISO(t.end);
      while (g < last) {
        var gi = GC.iso(g);
        if (!stayOn(t, gi) && !(t.flights || []).some(function (f) { return f.date === gi && flightArr(f) > gi; })) gaps.push(dl(gi));
        g = GC.addDays(g, 1);
      }
      if (gaps.length) sum += '<div class="tsgap">No hotel yet for ' + gaps.length + ' night' + (gaps.length === 1 ? '' : 's') + ': ' + gaps.join(', ') + '</div>';
    }
    // day by day: times on the left, plain text, hotels only when you check in or out
    var byDay = {}, all = allEntries().filter(function (e) { return e.date >= t.start && e.date <= t.end && tripOwn(e); });
    all.forEach(function (e) { (byDay[e.date] = byDay[e.date] || []).push(e); });
    var row = function (tm, html, sub) { return '<div class="trev"><span class="tm">' + tm + '</span><span class="tt"><span>' + html + '</span>' + (sub ? '<span class="pl2">' + sub + '</span>' : '') + '</span></div>'; };
    var days = '', d = GC.fromISO(t.start), end = GC.fromISO(t.end), k = 1;
    while (d <= end && k < 120) {
      var iso = GC.iso(d), lines = [];
      (t.flights || []).forEach(function (f) {
        if (f.date === iso) lines.push([f.dep || '00:00', row(f.dep ? esc(GC.fmtTime(f.dep)) : '', 'Fly to ' + esc(city(f.to)) + ' · ' + esc(f.no || 'flight'),
          esc(apText(f.from, f.fromT) + ' → ' + apText(f.to, f.toT)) + (f.arr && flightArr(f) === f.date ? ' · lands ' + esc(GC.fmtTime(f.arr)) : ''))]);
        else if (f.arr && flightArr(f) === iso) lines.push([f.arr, row(esc(GC.fmtTime(f.arr)), 'Land in ' + esc(city(f.to)), esc(f.no || '') + ' · ' + esc(apText(f.to, f.toT)))]);
      });
      (t.stays || []).forEach(function (h) {
        if (h.out === iso) lines.push(['11:00', row('', 'Check out · ' + esc(h.name))]);
        if (h.in === iso) lines.push(['15:00', row('', 'Check in · ' + hotelLinks(h))]);
      });
      (byDay[iso] || []).forEach(function (e) {
        lines.push([e.time || '', '<button type="button" class="trev" data-bid="' + esc(e.id) + '"><span class="tm">' + (e.time ? tmHTML(e.time) : '') + '</span>' +
          '<span class="tt"><span>' + esc(e.title) + '</span>' + (e.place ? '<span class="pl2">' + esc(e.place.split(',')[0]) + '</span>' : '') + '</span></button>']);
      });
      lines.sort(function (x, y) { return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0; });
      days += '<div class="trday' + (iso === todayISO ? ' today' : '') + (lines.length ? '' : ' free') + '"><div class="trdh"><b>Day ' + k + '</b> ' + dl(iso) + (lines.length ? '' : ' · free') + '</div>' +
        lines.map(function (x) { return x[1]; }).join('') + '</div>';
      d = GC.addDays(d, 1); k++;
    }
    var destUrl = t.dest ? (t.geo ? 'https://maps.apple.com/?ll=' + t.geo.lat + ',' + t.geo.lng + '&q=' + encodeURIComponent(t.dest.split(',')[0]) : 'https://maps.apple.com/?q=' + encodeURIComponent(t.dest)) : '';
    openSheet('<div class="ev trv"><div class="evt">' + esc(t.name) + '</div>' +
      '<div class="trhead"><span>' + tripRange(t) + ' · ' + st.len + ' day' + (st.len === 1 ? '' : 's') + (t.dest ? ' · <a href="' + destUrl + '" target="_blank" rel="noopener noreferrer">' + esc(t.dest.split(',')[0]) + '</a>' : '') + '</span>' +
        '<span class="evrel' + (st.when === 'past' ? ' past' : ' soon') + '">' + st.label + '</span></div>' +
      (sum ? '<div class="trsum">' + sum + '</div>' : '') +
      (t.note ? '<div class="evnote">' + linkify(t.note) + '</div>' : '') +
      '<div class="tsh">Day by day</div><div class="trdays" data-tid="' + esc(t.id) + '">' + days + '</div></div>' +
      '<div class="actions"><button class="btn primary grow" type="button" data-act="trip-edit" data-tid="' + esc(t.id) + '">Edit</button>' +
      '<button class="btn" type="button" data-act="trip-share" data-tid="' + esc(t.id) + '">Share</button><button class="btn" type="button" data-act="trips">All trips</button><button class="btn" type="button" data-act="close">Close</button></div>');
  }
  // ---- the trip form: name, place, dates, hotels, flights ----
  function tripDraft(t) {   // a working copy, so Cancel leaves the saved trip alone
    return { id: t.id || '', name: t.name || '', dest: t.dest || '', geo: t.geo || null, start: t.start || '', end: t.end || '', note: t.note || '',
      stays: (t.stays || []).map(function (h) { return Object.assign({}, h); }), flights: (t.flights || []).map(function (f) { return Object.assign({}, f); }) };
  }
  function tripCollect() {   // read what's on screen into the draft
    var t = tripEd, v = function (id) { return $(id) ? $(id).value : ''; };
    t.name = v('tr-name').trim(); t.start = v('tr-start'); t.end = v('tr-end'); t.note = v('tr-note').replace(/\s+$/, '');
    t.dest = v('place-tr').trim(); t.geo = geoOf($('place-tr'));
    t.stays.forEach(function (h, i) {
      var el = $('place-h' + i); if (!el) return;
      h.name = el.value.trim(); var g = geoOf(el); h.geo = g; h.addr = g && el.dataset.addr ? el.dataset.addr : (g ? h.addr : '');
      h.in = v('h-in-' + i); h.out = v('h-out-' + i); h.ref = v('h-ref-' + i).trim();
    });
    t.flights.forEach(function (f, i) {
      if (!$('f-no-' + i)) return;
      f.no = v('f-no-' + i).trim().toUpperCase(); f.date = v('f-date-' + i); f.dep = GC.normTime(v('f-dep-' + i)); f.arr = GC.normTime(v('f-arr-' + i));
      f.from = v('f-from-' + i).trim().toUpperCase(); f.to = v('f-to-' + i).trim().toUpperCase(); f.ref = v('f-ref-' + i).trim();
      var normT = function (x) { x = x.trim(); return /^\d{1,2}[a-z]?$/i.test(x) ? 'T' + x.toUpperCase() : /^t\d/i.test(x) ? x.toUpperCase() : x; };
      f.fromT = normT(v('f-fromT-' + i)); f.toT = normT(v('f-toT-' + i));
    });
  }
  function tripForm(t, keepDraft) {
    if (!keepDraft) { tripEd = tripDraft(t); tripDel = false; }
    t = tripEd;
    var geoAttrs = function (geo, val) { return geo ? ' data-lat="' + geo.lat + '" data-lng="' + geo.lng + '" data-picked="' + esc(val) + '"' : ''; };
    var hotels = t.stays.map(function (h, i) {
      return '<div class="trbox"><div class="trboxh">Hotel ' + (i + 1) + '<button type="button" class="px" data-trrm="h' + i + '" aria-label="Remove hotel">✕</button></div>' +
        '<span class="plrow"><input id="place-h' + i + '" value="' + esc(h.name || '') + '" placeholder="Hotel name"' + geoAttrs(h.geo, h.name) + '>' +
        '<button type="button" class="btn plbtn" data-plsearch="h' + i + '" aria-label="Search maps">🔎</button></span><div class="plres" id="plres-h' + i + '" hidden></div>' +
        '<div class="two"><label>Check in<input id="h-in-' + i + '" type="date" value="' + esc(h.in || '') + '"></label><label>Check out<input id="h-out-' + i + '" type="date" value="' + esc(h.out || '') + '"></label></div>' +
        '<label>Booking ref (optional)<input id="h-ref-' + i + '" value="' + esc(h.ref || '') + '" autocomplete="off"></label></div>';
    }).join('');
    var flights = t.flights.map(function (f, i) {
      return '<div class="trbox"><div class="trboxh">Flight ' + (i + 1) + '<button type="button" class="px" data-trrm="f' + i + '" aria-label="Remove flight">✕</button></div>' +
        '<div class="two"><label>Flight<input id="f-no-' + i + '" value="' + esc(f.no || '') + '" placeholder="SQ636" autocomplete="off"></label><label>Date<input id="f-date-' + i + '" type="date" value="' + esc(f.date || '') + '"></label></div>' +
        '<div class="two"><label>From<input id="f-from-' + i + '" value="' + esc(f.from || '') + '" placeholder="city or code" autocomplete="off" autocapitalize="characters"></label><label>To<input id="f-to-' + i + '" value="' + esc(f.to || '') + '" placeholder="city or code" autocomplete="off" autocapitalize="characters"></label></div>' +
        '<div class="plres" id="ap-from-' + i + '" hidden></div><div class="plres" id="ap-to-' + i + '" hidden></div>' +
        '<div class="two"><label>From terminal<input id="f-fromT-' + i + '" value="' + esc(f.fromT || '') + '" placeholder="e.g. T3" autocomplete="off" autocapitalize="characters"><div class="tchips" id="tc-from-' + i + '" hidden></div></label>' +
        '<label>To terminal<input id="f-toT-' + i + '" value="' + esc(f.toT || '') + '" placeholder="e.g. T3" autocomplete="off" autocapitalize="characters"><div class="tchips" id="tc-to-' + i + '" hidden></div></label></div>' +
        '<div class="two"><label>Departs<input id="f-dep-' + i + '" type="time" value="' + esc(f.dep || '') + '"></label><label>Lands (local)<input id="f-arr-' + i + '" type="time" value="' + esc(f.arr || '') + '"></label></div>' +
        '<label>Booking ref (optional)<input id="f-ref-' + i + '" value="' + esc(f.ref || '') + '" autocomplete="off"></label></div>';
    }).join('');
    loadAirports();   // ready before the first letter is typed
    openSheet('<h2>' + (t.id ? 'Edit trip' : 'New trip') + '</h2><div class="f">' +
      '<label>Name<input id="tr-name" value="' + esc(t.name) + '" placeholder="e.g. Tokyo"></label>' +
      '<label>Destination (optional)<span class="plrow"><input id="place-tr" value="' + esc(t.dest) + '" placeholder="e.g. Tokyo, Japan"' + geoAttrs(t.geo, t.dest) + '>' +
        '<button type="button" class="btn plbtn" data-plsearch="tr" aria-label="Search maps">🔎</button></span></label><div class="plres" id="plres-tr" hidden></div>' +
      '<div class="two"><label>First day<input id="tr-start" type="date" value="' + esc(t.start) + '"></label><label>Last day<input id="tr-end" type="date" value="' + esc(t.end) + '"></label></div>' +
      '<div class="trsec">🏨 Hotels</div>' + hotels + '<button type="button" class="btn" data-act="trip-addh">+ Add hotel</button>' +
      '<div class="trsec">🛫 Flights</div>' + flights + '<button type="button" class="btn" data-act="trip-addf">+ Add flight</button>' +
      '<label>Note (optional)<textarea id="tr-note" class="nte" rows="3" placeholder="e.g. who is going, visa, insurance">' + esc(t.note) + '</textarea></label></div>' +
      '<div id="tr-err" class="err" hidden></div>' +
      '<div class="actions">' + (t.id ? '<button class="btn danger grow" type="button" data-act="trip-del">Delete</button>' : '') +
      '<button class="btn' + (t.id ? '' : ' grow') + '" type="button" data-act="' + (t.id ? 'trip-view' : 'trips') + '" data-tid="' + esc(t.id) + '">Cancel</button><button class="btn primary" type="button" data-act="trip-save">Save</button></div>');
    t.flights.forEach(function (f, i) { termChips('from-' + i); termChips('to-' + i); });
    tripDateLimits();
  }
  function dayAfter(iso, n) { return GC.iso(GC.addDays(GC.fromISO(iso), n == null ? 1 : n)); }
  function tripDateLimits() {   // the date pickers don't offer a last day before the first, or a check-out before the check-in
    if ($('tr-end')) $('tr-end').min = GC.fromISOok($('tr-start').value) ? $('tr-start').value : '';
    for (var i = 0; $('h-in-' + i); i++) $('h-out-' + i).min = GC.fromISOok($('h-in-' + i).value) ? dayAfter($('h-in-' + i).value) : '';
  }
  function tripAdd(kind) {
    tripCollect(); var t = tripEd;
    if (kind === 'h') {   // the next hotel starts where the last one ends
      var last = t.stays[t.stays.length - 1];
      var hin = last ? last.out : t.start, hout = t.end && hin && t.end > hin ? t.end : GC.fromISOok(hin) ? dayAfter(hin) : t.end;
      t.stays.push({ id: 'h' + uid(), name: '', in: hin, out: hout, ref: '' });
    } else {
      var lf = t.flights[t.flights.length - 1];
      t.flights.push({ id: 'f' + uid(), no: '', date: lf ? t.end : t.start, dep: '', arr: '', from: lf ? lf.to : '', to: lf ? lf.from : '', ref: '' });
    }
    tripForm(null, true);
    var el = kind === 'h' ? $('place-h' + (t.stays.length - 1)) : $('f-no-' + (t.flights.length - 1)); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); }
  }
  function tripRemove(key) { tripCollect(); var list = key.charAt(0) === 'h' ? tripEd.stays : tripEd.flights; list.splice(+key.slice(1), 1); tripForm(null, true); }
  function tripSave() {
    tripCollect();
    var t = tripEd, err = $('tr-err'), bad = '';
    t.stays = t.stays.filter(function (h) { return h.name || h.ref; });
    t.flights = t.flights.filter(function (f) { return f.no || f.from || f.to; });
    if (!t.name) bad = 'Give the trip a name.';
    else if (!GC.fromISOok(t.start) || !GC.fromISOok(t.end)) bad = 'Pick the first and last day.';
    else if (t.end < t.start) bad = 'The last day is before the first.';
    t.stays.forEach(function (h) { if (!bad && (!h.name || !GC.fromISOok(h.in) || !GC.fromISOok(h.out) || h.out <= h.in)) bad = 'Each hotel needs a name, and a check-out after its check-in.'; });
    t.flights.forEach(function (f) { if (!bad && !GC.fromISOok(f.date)) bad = 'Each flight needs a date.'; });
    if (bad) { err.hidden = false; err.textContent = bad; err.scrollIntoView({ block: 'center' }); return; }
    // the trip stretches to cover its hotels and flights
    t.stays.forEach(function (h) { if (h.in < t.start) t.start = h.in; if (h.out > t.end) t.end = h.out; });
    t.flights.forEach(function (f) { if (f.date < t.start) t.start = f.date; var a = flightArr(f); if (a > t.end) t.end = a; });
    t.stays.sort(function (a, b) { return a.in < b.in ? -1 : 1; }); t.flights.sort(function (a, b) { return (a.date + a.dep) < (b.date + b.dep) ? -1 : 1; });
    var rec = { id: t.id || 't' + uid(), name: t.name.slice(0, 60), dest: t.dest, start: t.start, end: t.end, note: t.note,
      stays: t.stays.map(function (h) { var o = { id: h.id || 'h' + uid(), name: h.name.slice(0, 80), in: h.in, out: h.out, ref: h.ref || '' }; if (h.geo) { o.geo = h.geo; if (h.addr) o.addr = h.addr; } return o; }),
      flights: t.flights.map(function (f) { return { id: f.id || 'f' + uid(), no: f.no, date: f.date, dep: f.dep || '', arr: f.arr || '', from: f.from || '', to: f.to || '', fromT: f.fromT || '', toT: f.toT || '', ref: f.ref || '' }; }) };
    if (t.geo) rec.geo = t.geo;
    trips = trips.filter(function (x) { return x.id !== rec.id; }).concat([rec]);
    persist(); refresh(); showTrip(rec.id); if (tab === 'brief') renderBrief();
  }
  function tripOwn(e) { return !e.finance && !e.tripId && !e.bill && !e.subId && !e.holiday; }   // your own events, not renewals, bills or holidays
  function tripText(t) {
    var cap = function (m) { return m.charAt(0) + m.slice(1).toLowerCase(); }, dl = function (iso) { var l = dLabel(iso); return cap(l.dow) + ' ' + l.day + ' ' + cap(l.mon); };
    var st = tripState(t), L = ['✈️ ' + t.name, tripRange(t) + ' · ' + st.len + ' day' + (st.len === 1 ? '' : 's')];
    if (t.dest) L.push('📍 ' + t.dest);
    if ((t.stays || []).length) { L.push('', 'Hotels'); t.stays.forEach(function (h) { L.push('• ' + h.name + (h.addr ? ', ' + h.addr : '') + ' · ' + dl(h.in) + ' – ' + dl(h.out) + ' (' + nightsOf(h) + ' night' + (nightsOf(h) === 1 ? '' : 's') + ')' + (h.ref ? ' · ref ' + h.ref : '')); }); }
    if ((t.flights || []).length) { L.push('', 'Flights'); t.flights.forEach(function (f) {
      L.push('• ' + (f.no || 'Flight') + ' ' + apText(f.from, f.fromT) + ' → ' + apText(f.to, f.toT) + ' · ' + dl(f.date) + (f.dep ? ' ' + GC.fmtTime(f.dep) : '') + (f.arr ? ', lands ' + GC.fmtTime(f.arr) + (flightArr(f) !== f.date ? ' (+1)' : '') : '') + (f.ref ? ' · ref ' + f.ref : ''));
    }); }
    var all = allEntries().filter(function (e) { return e.date >= t.start && e.date <= t.end && tripOwn(e); });
    var d = GC.fromISO(t.start), end = GC.fromISO(t.end), k = 1;
    while (d <= end && k < 120) {
      var iso = GC.iso(d), day = all.filter(function (e) { return e.date === iso; }).sort(function (a, b) { return (a.time || '') < (b.time || '') ? -1 : 1; }), lines = [];
      (t.flights || []).forEach(function (f) { if (f.date === iso) lines.push((f.dep ? GC.fmtTime(f.dep) + ' ' : '') + 'Flight ' + (f.no || '') + ' ' + apText(f.from, f.fromT) + ' → ' + apText(f.to, f.toT)); else if (f.arr && flightArr(f) === iso) lines.push(GC.fmtTime(f.arr) + ' Land at ' + apText(f.to, f.toT)); });
      (t.stays || []).forEach(function (h) { if (h.out === iso) lines.push('Check out ' + h.name); if (h.in === iso) lines.push('Check in ' + h.name); });
      day.forEach(function (e) { lines.push((e.time ? GC.fmtTime(e.time) + ' ' : '') + e.title + (e.place ? ' @ ' + e.place.split(',')[0] : '')); });
      L.push('', 'Day ' + k + ' · ' + dl(iso)); lines.length ? lines.forEach(function (x) { L.push('  ' + x); }) : L.push('  Free day');
      d = GC.addDays(d, 1); k++;
    }
    if (t.note) L.push('', t.note);
    return L.join('\n');
  }
  function shareTrip(id) {
    var t = trips.filter(function (x) { return x.id === id; })[0]; if (!t) return;
    var text = tripText(t);
    if (navigator.share) navigator.share({ title: t.name, text: text }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { flashToast('Trip copied'); });
  }


  // ---------- search everything: events, notes, subscriptions, trips, pinned mail ----------
  function showSearch(q) {
    openSheet('<h2>Search everything</h2><div class="f"><input id="gs-q" type="search" placeholder="events, notes, subscriptions, trips, mail…" value="' + esc(q || '') + '" autocomplete="off" enterkeyhint="search"></div><div id="gs-res" class="gsres"></div>' +
      '<div class="actions"><button class="btn" type="button" data-act="close">Close</button></div>');
    gsRun(); setTimeout(function () { if ($('gs-q')) $('gs-q').focus(); }, 60);
  }
  function gsMark(text, q) {
    var t = String(text || ''), i = t.toLowerCase().indexOf(q);
    if (i < 0) return esc(t.length > 90 ? t.slice(0, 87) + '…' : t);
    var a = Math.max(0, i - 30), b = Math.min(t.length, i + q.length + 50);
    return (a ? '…' : '') + esc(t.slice(a, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length, b)) + (b < t.length ? '…' : '');
  }
  function gsRun() {
    var box = $('gs-res'); if (!box) return;
    var q = ($('gs-q').value || '').trim().toLowerCase();
    if (q.length < 2) { box.innerHTML = '<p class="small">Type at least 2 letters.</p>'; return; }
    var hit = function (arr) { return arr.join(' ').toLowerCase().indexOf(q) >= 0; }, groups = [];
    var ev = items.filter(function (it) { return hit([it.title, it.place, it.note]); }).map(function (it) {
      var occ = occurrences(it), next = occ.filter(function (o) { return o.date >= todayISO; })[0] || occ[occ.length - 1] || it;
      return { it: it, occ: next };
    }).sort(function (a, b) { var x = a.occ.date >= todayISO, y = b.occ.date >= todayISO; return x !== y ? (x ? -1 : 1) : x ? (a.occ.date < b.occ.date ? -1 : 1) : (a.occ.date < b.occ.date ? 1 : -1); });
    if (ev.length) groups.push(['Events', ev.slice(0, 12).map(function (x) {
      var l = dLabel(x.occ.date), sub = [l.dow + ' ' + l.day + ' ' + l.mon + ' ' + x.occ.date.slice(0, 4), x.it.place, x.it.note].filter(Boolean).join(' · ');
      return '<button type="button" class="gsr" data-bid="' + esc(x.occ.id) + '"><b>' + gsMark(x.it.title, q) + '</b><span>' + gsMark(sub, q) + '</span></button>';
    })]);
    var nt = notes.filter(function (n) { return hit([n.title, n.body, n.cat].concat((n.files || []).map(function (f) { return f.name; }))); });
    if (nt.length) groups.push(['Notes', nt.slice(0, 10).map(function (n) {
      return '<button type="button" class="gsr" data-gs="note" data-gid="' + esc(n.id) + '"><b>' + gsMark(n.title || (n.body || '').split('\n')[0] || 'Note', q) + '</b><span>' + gsMark((n.cat ? n.cat + ' · ' : '') + (n.body || '').replace(/\s+/g, ' '), q) + '</span></button>';
    })]);
    var sb = Tools.find(q);
    if (sb.length) groups.push(['Subscriptions', sb.slice(0, 10).map(function (s) {
      return '<button type="button" class="gsr" data-gs="sub" data-gid="' + esc(s.id) + '"><b>' + gsMark(s.name, q) + '</b><span>' + gsMark([s.loan ? 'Loan' : '', s.cat, s.price, s.note.replace(/\s+/g, ' ')].filter(Boolean).join(' · '), q) + '</span></button>';
    })]);
    var tp = trips.filter(function (t) { return hit([t.name, t.dest, t.note]); });
    if (tp.length) groups.push(['Trips', tp.slice(0, 6).map(function (t) {
      return '<button type="button" class="gsr" data-trip="' + esc(t.id) + '"><b>✈️ ' + gsMark(t.name, q) + '</b><span>' + gsMark(tripRange(t) + (t.dest ? ' · ' + t.dest : ''), q) + '</span></button>';
    })]);
    var ml = mailPins.filter(function (m) { return hit([m.subject, m.from]); });
    if (ml.length) groups.push(['Pinned mail', ml.slice(0, 8).map(function (m) {
      return '<button type="button" class="gsr" data-gs="mail" data-gid="' + esc(m.id) + '"><b>' + gsMark(m.subject || '(no subject)', q) + '</b><span>' + gsMark(m.from || '', q) + '</span></button>';
    })]);
    box.innerHTML = groups.length ? groups.map(function (g) { return '<div class="gsh">' + g[0] + ' <span>' + g[1].length + '</span></div>' + g[1].join(''); }).join('')
      : '<p class="small">Nothing found for “' + esc(q) + '”.</p>';
  }
  function gsOpen(kind, id) {
    if (kind === 'note') { closeSheet(); setTab('notes'); openNote(id); }
    else if (kind === 'sub') { closeSheet(); Tools.edit(id); setTab('tools'); }
    else if (kind === 'mail') { closeSheet(); setTab('mail'); openMail(id); }
  }
  $('sheet').addEventListener('input', function (e) { if (e.target.id === 'gs-q') gsRun(); });

  // ---------- month view (📅 on the Brief): a month grid with dots; tap a day to list it below ----------
  var monthCtx = null;
  function monthEntries() {
    var by = {};
    allEntries().forEach(function (e) { if (e.finance || (e.bill && !e.isDue)) return; (by[e.date] = by[e.date] || []).push(e); });
    return by;
  }
  function showMonth(y, m, sel) {
    var now = new Date();
    if (y == null) { y = now.getFullYear(); m = now.getMonth(); sel = todayISO; }
    var first = new Date(y, m, 1); y = first.getFullYear(); m = first.getMonth();   // m may have run past 11 or below 0
    if (!sel || GC.fromISO(sel).getMonth() !== m || GC.fromISO(sel).getFullYear() !== y) sel = y === now.getFullYear() && m === now.getMonth() ? todayISO : GC.iso(first);
    monthCtx = { y: y, m: m, sel: sel };
    var by = monthEntries(), lead = first.getDay(), dim = new Date(y, m + 1, 0).getDate(), cells = '';
    var tripDay = {}; trips.forEach(function (t) { if (!GC.fromISOok(t.start) || !GC.fromISOok(t.end)) return; for (var d = GC.fromISO(t.start), k = 0; d <= GC.fromISO(t.end) && k < 120; d = GC.addDays(d, 1), k++) tripDay[GC.iso(d)] = 1; });
    for (var i = 0; i < lead; i++) cells += '<span class="mcd blank"></span>';
    for (var dd = 1; dd <= dim; dd++) {
      var iso = GC.iso(new Date(y, m, dd)), list = (by[iso] || []).filter(function (e) { return !e.tripId; });
      var dots = list.slice(0, 3).map(function (e) { return '<i class="' + (e.subId || e.bill ? 'g' : e.holiday ? 'h' : '') + '"></i>'; }).join('');
      cells += '<button type="button" class="mcd' + (iso === todayISO ? ' today' : '') + (iso === sel ? ' sel' : '') + (tripDay[iso] ? ' trip' : '') + (iso < todayISO ? ' past' : '') + '" data-md="' + iso + '">' +
        '<span class="mn">' + dd + '</span><span class="mdots">' + dots + '</span></button>';
    }
    var dayList = (by[sel] || []).slice().sort(function (a, b) { var ta = a.tripId ? '' : a.time || '~', tb = b.tripId ? '' : b.time || '~'; return ta < tb ? -1 : ta > tb ? 1 : 0; });
    var l = dLabel(sel), cap = function (x) { return x.charAt(0) + x.slice(1).toLowerCase(); };
    var rows = dayList.length ? dayList.map(function (e) {
      var c = GC.CAT_BY_ID[catOf(e)] || GC.CAT_BY_ID.other, grey = e.subId || e.bill;
      return '<button type="button" class="mdrow' + (grey ? ' grey' : '') + '" data-mid="' + esc(e.id) + '"><span class="tm">' + (e.time ? tmHTML(e.time) : 'all-day') + '</span>' +
        '<span class="emo">' + (e.emoji || c.emoji) + '</span><span class="tt"><span>' + esc(e.title) + (e.age ? ' (' + e.age + ')' : '') + '</span>' +
        (e.place ? '<span class="pl2">' + esc(e.place.split(',')[0]) + '</span>' : e.note && (e.tripId || grey) ? '<span class="pl2">' + esc(e.note) + '</span>' : '') + '</span></button>';
    }).join('') : '<div class="mnone">No events</div>';
    var title = new Date(y, m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    openSheet('<div class="mview"><div class="mhead"><button type="button" class="key" data-mnav="-1" aria-label="Previous month">‹</button><b>' + title + '</b>' +
        '<button type="button" class="key" data-mnav="1" aria-label="Next month">›</button><button type="button" class="key" data-mnav="0">Today</button></div>' +
      '<div class="mwk"><span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span></div>' +
      '<div class="mgrid">' + cells + '</div>' +
      '<div class="mday"><div class="mdh">' + cap(l.dow) + ' ' + l.day + ' ' + cap(l.mon) + (sel === todayISO ? ' · Today' : '') + '</div>' + rows + '</div></div>' +
      '<div class="actions"><button class="btn primary grow" type="button" data-act="month-add">+ Add on this day</button><button class="btn" type="button" data-act="month-cal">Calendar</button><button class="btn" type="button" data-act="close">Close</button></div>');
  }
  function monthOpen(id) {   // an entry tapped in the month view; its card gets a way back
    if (id.indexOf('hol-') === 0) return showHoliday(id);
    if (id.indexOf('bill-') === 0) return showBill(id);
    if (id.indexOf('sub-') === 0) { closeSheet(); return openSub(id); }
    if (id.indexOf('trip') === 0) { var tb = allEntries().filter(function (x) { return x.id === id; })[0]; return tb ? showTrip(tb.tripId) : null; }
    showView(id, true);
  }
  var msw0 = null;
  $('sheet').addEventListener('touchstart', function (e) { msw0 = e.target.closest('.mgrid') && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  $('sheet').addEventListener('touchend', function (e) {   // swipe the grid to change month
    if (!msw0 || !monthCtx) return;
    var t = e.changedTouches[0], dx = t.clientX - msw0.x, dy = t.clientY - msw0.y; msw0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) showMonth(monthCtx.y, monthCtx.m + (dx < 0 ? 1 : -1));
  }, { passive: true });
  $('sheet').addEventListener('click', function (e) {
    var d = e.target.closest('[data-md]'); if (d && monthCtx) { showMonth(monthCtx.y, monthCtx.m, d.getAttribute('data-md')); return; }
    var n = e.target.closest('[data-mnav]'); if (n && monthCtx) { var k = +n.getAttribute('data-mnav'); if (k) showMonth(monthCtx.y, monthCtx.m + k); else showMonth(); return; }
    var r = e.target.closest('[data-mid]'); if (r) { monthOpen(r.getAttribute('data-mid')); }
  });
  function isBirthday(e) { return /birthday|bday|b'day/i.test(e.title || ''); }
  function showView(id, fromMonth) {
    var sid = String(id).split('@')[0], base = items.filter(function (i) { return i.id === sid; })[0];
    if (!base) return;
    var e = expandAll([base]).filter(function (x) { return x.id === id; })[0] || base;   // this occurrence of a repeating event
    viewingId = id;
    var c = GC.CAT_BY_ID[catOf(e)] || GC.CAT_BY_ID.other, d = GC.fromISO(e.date);
    var days = Math.round((d - GC.fromISO(todayISO)) / 864e5);
    var when = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : days > 0 ? 'In ' + days + ' days' : Math.abs(days) + ' days ago';
    var wd = d.toLocaleDateString('en-GB', { weekday: 'long' }), mon = d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
    var line = function (icon, html, cls) { return '<div class="evl' + (cls ? ' ' + cls : '') + '"><span class="evi" aria-hidden="true">' + icon + '</span><span>' + html + '</span></div>'; };
    var h = '<div class="ev">' +
      '<div class="evcat">' + (e.emoji || c.emoji) + ' ' + esc(c.name) + '</div>' +
      '<div class="evt">' + esc(e.title) + (e.age ? ' <span class="eva">(' + e.age + ')</span>' : '') + '</div>' +
      '<div class="evwhen"><div class="evd"><b>' + d.getDate() + '</b><span>' + mon + '</span></div>' +
        '<div class="evw"><div class="evwd">' + wd + (d.getFullYear() !== new Date().getFullYear() ? ' · ' + d.getFullYear() : '') + '</div>' +
        '<div class="evtm">' + (e.time ? esc(GC.fmtTime(e.time)) : 'All day') + '</div>' +
        '<div class="evrel' + (days < 0 ? ' past' : days <= 1 ? ' soon' : '') + '">' + when + '</div></div></div>' +
      (e.place ? (function () {
        var g = base.geo, nm = e.place.split(',')[0];
        var apple = g ? 'https://maps.apple.com/?ll=' + g.lat + ',' + g.lng + '&q=' + encodeURIComponent(nm) : 'https://maps.apple.com/?q=' + encodeURIComponent(e.place);
        var goo = 'https://www.google.com/maps/search/?api=1&query=' + (g ? g.lat + ',' + g.lng : encodeURIComponent(e.place));
        return line('📍', '<a href="' + apple + '" target="_blank" rel="noopener noreferrer">' + esc(e.place) + '</a>' +
          '<span class="evmaps"><a class="chip" href="' + apple + '" target="_blank" rel="noopener noreferrer">Apple Maps</a><a class="chip" href="' + goo + '" target="_blank" rel="noopener noreferrer">Google Maps</a>' +
          (g ? '' : '<span class="small">no pin: tap Edit → 🔎 to pick the exact place</span>') + '</span>', 'evplace');
      })() : '') +
      (base.repeat && base.repeat !== 'none' ? line('🔁', esc(repeatText(base)) + (base.date !== e.date ? ' <span class="small">· since ' + esc(dLabel(base.date).day + ' ' + dLabel(base.date).mon + ' ' + base.date.slice(0, 4)) + '</span>' : '')) : '') +
      (isBirthday(e) && e.age ? line('🎂', 'Turns <b>' + e.age + '</b>') : '') +
      (isBirthday(e) ? '<div class="evsec">🎁 Gift ideas &amp; notes</div>' + (e.note ? '<div class="evnote">' + linkify(e.note) + '</div>' : '<div class="small">Nothing yet. Tap Edit to jot down gift ideas.</div>')
        : e.note ? '<div class="evnote">' + linkify(e.note) + '</div>' : '') +
      (base.src && base.src !== e.title ? '<details class="evsrc"><summary>Original text</summary><div class="src">' + esc(base.src) + '</div></details>' : '') +
      '</div>' +
      '<div class="actions"><button class="btn primary grow" type="button" data-act="ev-edit">Edit</button>' +
      (navigator.share ? '<button class="btn" type="button" data-act="ev-share">Share</button>' : '') +
      (fromMonth && monthCtx ? '<button class="btn" type="button" data-act="month-back">‹ Month</button>' : '') +
      '<button class="btn" type="button" data-act="close">Close</button></div>';
    openSheet(h);
  }
  function shareEvent() {
    var sid = String(viewingId).split('@')[0], base = items.filter(function (i) { return i.id === sid; })[0]; if (!base) return;
    var e = expandAll([base]).filter(function (x) { return x.id === viewingId; })[0] || base, d = GC.fromISO(e.date);
    var text = e.title + '\n' + d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + (e.time ? ', ' + GC.fmtTime(e.time) : '') +
      (e.place ? '\n' + e.place : '') + (e.note ? '\n\n' + e.note : '');
    navigator.share({ title: e.title, text: text }).catch(function () {});
  }
  function showNew(date) {
    var blank = { title: '', date: date || todayISO, time: '', place: '', note: '', cat: '', repeat: 'none' };
    openSheet('<h2>New event</h2>' + fieldsHTML(blank, 'n') + '<div id="nerr" class="err" hidden></div>' +
      '<div class="actions"><button class="btn link grow" type="button" data-act="to-paste">Paste text instead</button>' +
      '<button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="save-new">Save</button></div>');
    $('cat-n').value = 'other';
    setTimeout(function () { if ($('title-n')) $('title-n').focus(); }, 60);
  }
  // the category follows what you type, until you pick one yourself
  $('sheet').addEventListener('input', function (e) {
    if (e.target.id !== 'title-n' && e.target.id !== 'place-n' && e.target.id !== 'note-n') return;
    var c = $('cat-n'); if (!c || c.dataset.touched) return;
    c.value = GC.inferCat([$('title-n').value, $('place-n').value, $('note-n').value].join(' '));
  });
  $('sheet').addEventListener('change', function (e) { if (e.target.id === 'cat-n') e.target.dataset.touched = '1'; });
  function saveNew() {
    var f = readFields('n');
    if (!f.title || !f.date) { $('nerr').hidden = false; $('nerr').textContent = !f.title ? 'Add what it is.' : 'Pick a date.'; return; }
    var it = { id: uid(), title: f.title, date: f.date, time: f.time, place: f.place, note: f.note, cat: f.cat, repeat: f.repeat, src: '', added: new Date().toISOString() };
    if (f.geo) it.geo = f.geo; if (f.every) it.every = f.every; if (f.until) it.until = f.until;
    items.push(it); persist(); closeSheet(); econMode = false; travelMode = false; refresh();
    var l = dLabel(f.date); flashToast('Added · ' + l.dow + ' ' + l.day + ' ' + l.mon);
    if (tab === 'brief') renderBrief();
  }
  function showEdit(id) {
    var sid = String(id).split('@')[0];
    editing = items.filter(function (i) { return i.id === sid; })[0];
    if (!editing) return;
    delArmed = false;
    openSheet('<h2>Edit</h2>' + (editing.repeat && editing.repeat !== 'none' ? '<p class="small">' + esc(repeatText(editing)) + '. Changes and delete apply to every occurrence; Date is the first one.</p>' : '') + fieldsHTML(editing, 'e') +
      (editing.src ? '<div><p>Original text</p><div class="src">' + esc(editing.src) + '</div></div>' : '') +
      '<div id="eerr" class="err" hidden></div>' +
      '<div class="actions"><button class="btn danger grow" type="button" data-act="del">Delete</button>' +
      '<button class="btn" type="button" data-act="' + (viewingId ? 'ev-back' : 'close') + '">Cancel</button>' +
      '<button class="btn primary" type="button" data-act="save-one">Save</button></div>');
  }
  function showHoliday(id) {
    var h = holidayItems().filter(function (x) { return x.id === id; })[0];
    if (!h) return;
    openSheet('<h2>🇸🇬 ' + esc(h.title) + '</h2><p>' + longLabel(h.date) + ' ' + h.date.slice(0, 4) + '. Singapore public holiday.</p>' +
      '<p class="small">' + (h.est
        ? 'Estimated. MOM has not published the ' + h.date.slice(0, 4) + ' dates yet; holidays that follow the lunar or Islamic calendar may move by a day. The official date will replace this once it is announced.'
        : 'Official date from the Ministry of Manpower.') + '</p>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="close">OK</button></div>');
  }
  var KIND_NAMES = { statement: 'Card statement', bill: 'Bill', debit: 'Auto-debit (no action needed)', check: 'Check / reminder' };
  var SHIFT_NAMES = { earlier: 'Move to the business day before', later: 'Move to the business day after', none: 'Keep the date' };
  function dayOptions(sel) {
    var h = '';
    for (var n = 1; n <= 31; n++) h += '<option value="' + n + '"' + (String(sel) === String(n) ? ' selected' : '') + '>' + n + '</option>';
    return h + '<option value="last"' + (sel === 'last' ? ' selected' : '') + '>Last day</option>';
  }
  function opts(map, sel) { return Object.keys(map).map(function (k) { return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + map[k] + '</option>'; }).join(''); }

  function showBill(id) {
    var b = billItems().filter(function (x) { return x.id === id; })[0];
    if (!b) return;
    var r = rules.filter(function (x) { return x.id === b.ruleId; })[0] || {};
    openSheet('<h2>💳 ' + esc(b.title) + '</h2><p>' + longLabel(b.date) + ' ' + b.date.slice(0, 4) + '</p>' +
      (b.note ? '<p class="small">' + esc(b.note) + '</p>' : '') +
      '<div class="actions">' + '<button class="btn grow" type="button" data-act="rule-edit" data-rule="' + esc(r.id || '') + '">Edit recurring</button>' +
      '<button class="btn" type="button" data-act="close">Close</button>' +
      (b.isDue ? '<button class="btn primary" type="button" data-act="bill-paid" data-bill="' + esc(b.id) + '">' + (b.paid ? 'Mark unpaid' : 'Mark paid') + '</button>' : '') +
      '</div>');
  }
  function showRules() {
    var h = '<h2>Bills &amp; recurring</h2><p>Monthly statements, payment due dates, auto-debits and checks. They show in All and under 💳 Bills, 3 months back to 12 months ahead.</p>';
    h += rules.length ? rules.map(function (r) {
      var due = r.dueWhen === 'same' || r.dueWhen === 'next' ? 'due ' + (r.dueDay === 'last' ? 'last day' : r.dueDay) + (r.dueWhen === 'next' ? ' next mth' : '') : '';
      return '<button class="rule" type="button" data-act="rule-edit" data-rule="' + esc(r.id) + '"><span>' + esc(r.name) + '</span><span class="small">' +
        esc(KIND_LABEL[r.kind] || '') + ' ' + (r.day === 'last' ? 'last day' : r.day) + (due ? ' · ' + due : '') + '</span></button>';
    }).join('') : '<p class="small">Nothing yet.</p>';
    h += '<div class="actions"><button class="btn grow" type="button" data-act="close">Close</button><button class="btn" type="button" data-act="paste-import">Paste list</button><button class="btn primary" type="button" data-act="rule-edit" data-rule="">Add</button></div>';
    openSheet(h);
  }
  function showRuleForm(id, msg) {
    var r = rules.filter(function (x) { return x.id === id; })[0] || { id: '', name: '', kind: 'statement', day: 1, dueWhen: 'none', dueDay: 1, shift: 'earlier', note: '' };
    openSheet('<h2>' + (r.id ? 'Edit recurring' : 'Add recurring') + '</h2>' + (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<div class="f"><label>Name<input id="r-name" value="' + esc(r.name) + '" placeholder="e.g. Visa card"></label>' +
      '<div class="two"><label>Type<select id="r-kind">' + opts(KIND_NAMES, r.kind) + '</select></label>' +
      '<label>Day each month<select id="r-day">' + dayOptions(r.day) + '</select></label></div>' +
      '<div class="two"><label>Payment due<select id="r-duewhen">' + opts({ none: 'No due date', same: 'Same month', next: 'Next month' }, r.dueWhen) + '</select></label>' +
      '<label>Due day<select id="r-dueday">' + dayOptions(r.dueDay) + '</select></label></div>' +
      '<label>If due date is a weekend or SG public holiday<select id="r-shift">' + opts(SHIFT_NAMES, r.shift) + '</select></label>' +
      '<label>Note (optional)<input id="r-note" value="' + esc(r.note || '') + '" placeholder="e.g. Pay full amount"></label></div>' +
      '<div class="actions">' + (r.id ? '<button class="btn danger grow" type="button" data-act="rule-del" data-rule="' + esc(r.id) + '">Delete</button>' : '<span class="grow"></span>') +
      '<button class="btn" type="button" data-act="rules">Back</button><button class="btn primary" type="button" data-act="rule-save" data-rule="' + esc(r.id) + '">Save</button></div>');
  }
  function saveRule(id) {
    var r = { id: id || 'r' + uid(), name: $('r-name').value.trim(), kind: $('r-kind').value, day: $('r-day').value === 'last' ? 'last' : +$('r-day').value,
      dueWhen: $('r-duewhen').value, dueDay: $('r-dueday').value === 'last' ? 'last' : +$('r-dueday').value, shift: $('r-shift').value, note: $('r-note').value.trim() };
    if (!r.name) return showRuleForm(id, 'Give it a name, e.g. "Visa card".');
    rules = rules.filter(function (x) { return x.id !== r.id; }).concat([r]);
    persist(); refresh(); showRules();
  }
  // ---- evening notification (push) ----
  function b64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function showNotify(msg, subJSON) {
    var ready = typeof PUSH_PUBLIC_KEY === 'string' && PUSH_PUBLIC_KEY.length > 20;
    var perm = ('Notification' in window) ? Notification.permission : 'unsupported';
    openSheet('<h2>Evening notification</h2><p>Each evening at about 8pm Singapore time, GlenCal shows tomorrow\'s events and payments due. ' +
      'The signal from the server carries no calendar data: this iPhone builds the message from its own encrypted copy.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      (!ready ? '<p class="small">Not set up yet: the sending key hasn\'t been created. Ask Claude to finish the setup.</p>'
        : perm === 'unsupported' ? '<p class="small">Notifications need GlenCal opened from its Home Screen icon (iOS 16.4 or later).</p>'
        : '<p class="small">Permission: ' + perm + '.</p>' +
          (subJSON ? '<p>Last step: copy this and send it to Claude in your chat. It lets the evening job reach this iPhone (it contains no calendar data).</p><textarea id="subjson" readonly style="min-height:6rem">' + esc(subJSON) + '</textarea>' : '')) +
      '<div class="actions"><button class="btn grow" type="button" data-act="close">Close</button>' +
      (ready && perm !== 'unsupported' ? '<button class="btn" type="button" data-act="notify-test">Test</button>' : '') +
      (subJSON ? '<button class="btn primary" type="button" data-act="notify-copy">Copy</button>' : ready && perm !== 'unsupported' ? '<button class="btn primary" type="button" data-act="notify-on">Turn on</button>' : '') +
      '</div>');
  }
  function turnOnNotify() {
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') return showNotify('Notifications are blocked. Allow them in Settings → Notifications → GlenCal.');
      return navigator.serviceWorker.ready.then(function (reg) {
        return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(PUSH_PUBLIC_KEY) }); });
      }).then(function (sub) { writeDigest(); showNotify('', JSON.stringify(sub)); });
    }).catch(function (e) { showNotify('Could not turn on: ' + (e.message || e)); });
  }
  // ---- Gmail test: sign in and list the latest subjects ----
  function showGmail() {
    if (!Gmail.token()) {
      openSheet('<h2>Gmail (test)</h2><p>Sign in with Google to let GlenCal read your Gmail (read-only). Your emails go straight between this iPhone and Google.</p>' +
        '<p class="small">This is a test: it lists your 10 latest emails to check that sign-in comes back into the app. Google will warn that the app is unverified, because it\'s your own app in testing. Tap <b>Continue</b>.</p>' +
        '<div class="actions"><button class="btn grow" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="gmail-go">Connect Gmail</button></div>');
      return;
    }
    openSheet('<h2>Gmail (test)</h2><p>Loading your latest emails…</p>');
    Gmail.latest(10).then(function (list) {
      openSheet('<h2>Gmail ✓ connected</h2><p class="small">Sign-in worked inside the app. Your 10 latest emails:</p>' +
        list.map(function (m) { return '<div class="row"><b>' + esc(m.subject) + '</b><span class="small">' + esc(m.from) + ' · ' + esc(m.date.replace(/\s\(.*\)$/, '').slice(0, 25)) + '</span></div>'; }).join('') +
        '<div class="actions"><button class="btn grow" type="button" data-act="gmail-off">Disconnect</button><button class="btn primary" type="button" data-act="close">Done</button></div>');
    }, function (e) {
      openSheet('<h2>Gmail (test)</h2><div class="err">' + esc(e.message || e) + '</div><div class="actions"><button class="btn grow" type="button" data-act="close">Close</button><button class="btn primary" type="button" data-act="gmail-go">Sign in again</button></div>');
    });
  }
  function showFinance(id) {
    var f = financeItems().filter(function (x) { return x.id === id; })[0];
    if (!f) return;
    var rows = [['When', longLabel(f.date) + ' ' + f.date.slice(0, 4) + (f.time ? ', ' + GC.fmtTime(f.time) + ' Singapore' : ', time not fixed')],
      ['Currency', f.ccy]];
    if (f.actual) rows.push(['Actual', f.actual + (f.surprise ? ' (' + f.surprise + ')' : '')]);
    if (f.forecast) rows.push(['Forecast', f.forecast]);
    if (f.previous) rows.push(['Previous', f.previous]);
    openSheet('<h2>' + f.emoji + ' ' + esc(f.ccy + ' ' + f.raw) + '</h2><div class="kv">' +
      rows.map(function (r) { return '<span>' + r[0] + '</span><span>' + esc(r[1]) + '</span>'; }).join('') + '</div>' +
      (f.info ? '<p class="small">' + esc(f.info) + '</p>' : '') +
      (f.actual ? '<p class="small">' + (f.actualSrc === 'bls' ? 'Actual: official figure from the US Bureau of Labor Statistics (calculated from the published index, so the last decimal can differ from the headline).'
        : 'Actual: taken from the next release\'s "previous" figure, so it may include revisions.') + '</p>' : '') +
      '<p class="small">' + (f.src === 'official' ? 'Date from the official published schedule.' + (f.liveTitle ? ' Forecast from the live calendar (' + esc(f.liveTitle) + ').' : '')
        : 'From the live high-impact calendar' + (finLive.updated ? ', updated ' + esc(finLive.updated) + ' Singapore time' : '') + '. Forecasts are market consensus and can change.') + '</p>' +
      '<div class="actions"><button class="btn primary" type="button" data-act="close">OK</button></div>');
  }
  function saveOne() {
    var f = readFields('e');
    if (!f.title || !f.date) { $('eerr').hidden = false; $('eerr').textContent = 'Add a description and a date before saving.'; return; }
    Object.assign(editing, f); ['geo', 'every', 'until'].forEach(function (k) { if (!f[k]) delete editing[k]; }); persist();
    refresh();
    if (viewingId) { var back = editing.repeat && editing.repeat !== 'none' ? viewingId : editing.id; if (!items.some(function (i) { return i.id === String(back).split('@')[0]; })) back = null; if (back && back.indexOf('@') > 0 && !expandAll([editing]).some(function (x) { return x.id === back; })) back = editing.id; if (back) { showView(back); return; } }
    closeSheet();
  }

  // ---------- delete with undo ----------
  var toastTimer = null, lastDeleted = null;
  function removeItem(id) {
    id = String(id).split('@')[0];
    var it = items.filter(function (i) { return i.id === id; })[0];
    if (!it) return;
    var y = SC().scrollTop;
    items = items.filter(function (i) { return i.id !== id; }); persist();
    lastDeleted = it;
    refresh(); SC().scrollTop = y;
    $('undo').hidden = false; $('toastMsg').textContent = 'Deleted: ' + it.title;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('toast').hidden = true; lastDeleted = null; }, 6000);
  }
  $('undo').addEventListener('click', function () {
    if (typeof noteUndo !== 'undefined' && noteUndo) { notes.push(noteUndo); noteUndo = null; persist(); $('toast').hidden = true; clearTimeout(toastTimer); if (tab === 'notes') renderNotes(); return; }
    if (!lastDeleted) return;
    var y = SC().scrollTop;
    items.push(lastDeleted); persist();
    lastDeleted = null; $('toast').hidden = true; clearTimeout(toastTimer);
    refresh(); SC().scrollTop = y;
  });

  // ---------- swipe left to show Delete ----------
  var sw = null, openRow = null, justSwiped = false;
  function actW(el) { return el.parentNode.querySelector('.swipe-del').offsetWidth; }
  function setX(el, x, anim) { el.classList.toggle('anim', !!anim); el.style.transform = x ? 'translateX(' + x + 'px)' : ''; }
  function closeOpen() { if (openRow) { setX(openRow, 0, true); openRow = null; } }
  $('list').addEventListener('pointerdown', function (e) {
    var el = e.target.closest('.item'); if (!el || !el.parentNode.querySelector('.swipe-del')) return;
    if (openRow && openRow !== el) closeOpen();
    sw = { el: el, x0: e.clientX, y0: e.clientY, base: el === openRow ? -actW(el) : 0, dx: 0, horiz: null };
  });
  $('list').addEventListener('pointermove', function (e) {
    if (!sw) return;
    var dx = e.clientX - sw.x0, dy = e.clientY - sw.y0;
    if (sw.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) sw.horiz = Math.abs(dx) > Math.abs(dy);
    if (!sw.horiz) return;
    sw.dx = dx;
    setX(sw.el, Math.max(-actW(sw.el) * 1.25, Math.min(0, sw.base + dx)), false);
  });
  function endSwipe() {
    if (!sw) return;
    if (sw.horiz) {
      var w = actW(sw.el), pos = sw.base + sw.dx;
      justSwiped = true; setTimeout(function () { justSwiped = false; }, 350);
      if (pos < -w / 2) { setX(sw.el, -w, true); openRow = sw.el; } else { setX(sw.el, 0, true); if (openRow === sw.el) openRow = null; }
    }
    sw = null;
  }
  $('list').addEventListener('pointerup', endSwipe);
  $('list').addEventListener('pointercancel', endSwipe);
  document.addEventListener('pointerdown', function (e) { if (openRow && !e.target.closest('li')) closeOpen(); });

  // =====================================================================
  // Menu: backup, lock, update
  // =====================================================================
  function showMenu() {
    openSheet('<h2>Menu</h2><div class="menu">' +
      '<button class="btn" type="button" data-act="rules">Bills &amp; recurring</button>' +
      '<button class="btn" type="button" data-act="gmail">Gmail: ' + (Gmail.token() ? 'connected (sign out)' : 'sign in') + '</button>' +
      '<button class="btn" type="button" data-act="notify">Evening notification</button>' +
      '<button class="btn" type="button" data-act="hol-toggle">' + (holidaysOn() ? 'Hide' : 'Show') + ' Singapore holidays</button>' +
      '<button class="btn" type="button" data-act="import">Import entries</button>' +
      '<button class="btn" type="button" data-act="export">Export backup</button>' +
      '<button class="btn" type="button" data-act="restore">Restore an earlier copy</button>' +
      (Vault.method() === 'device'
        ? '<button class="btn" type="button" data-act="lock-on">Turn on Face ID lock</button>'
        : '<button class="btn" type="button" data-act="lock">Lock now</button><button class="btn" type="button" data-act="lock-off">Turn off Face ID lock</button>') +
      (updateReady ? '<button class="btn primary" type="button" data-act="update">Install update</button>' : '') +
      '</div><p class="small">Entries are encrypted on this iPhone. ' + (Vault.method() === 'device' ? 'Opens without Face ID.' : 'Unlocked with ' + (Vault.method() === 'passkey' ? 'Face ID' : 'a passphrase') + '. Locks after 30 seconds in the background.') + '<br>Version c9c3048763a6</p>' +
      '<div class="actions"><button class="btn" type="button" data-act="close">Close</button></div>');
  }
  function showImport(msg) {
    openSheet('<h2>Import entries</h2><p>Paste a GlenCal backup, or the data copied from the Scriptable version. Entries with the same id are replaced, others are added.</p>' +
      '<label class="btn" style="text-align:center">Choose backup file<input id="impfile" type="file" accept=".json,application/json,text/plain" hidden></label>' +
      '<p class="small">or paste the text:</p>' +
      '<textarea id="imp" placeholder="[ { &quot;date&quot;: ... } ]"></textarea>' + (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<div class="actions"><button class="btn grow" type="button" data-act="close">Cancel</button><button class="btn" type="button" data-act="paste-import">Paste from clipboard</button><button class="btn primary" type="button" data-act="do-import">Import</button></div>');
  }
  async function doImport(text) {
    if (text == null) text = $('imp').value;
    var src = null; try { src = JSON.parse(text); } catch (e) {}
    var has = function (k) { return src && Array.isArray(src[k]) && src[k].length; };
    if (!(Array.isArray(src) && src.length) && !['items', 'rules', 'notes', 'subs', 'trips', 'mailPins'].some(has)) return showImport('That isn\'t a GlenCal backup. Paste the whole text, starting with [ or {.');
    var fids = src.files && typeof src.files === 'object' ? Object.keys(src.files) : [], fileOK = 0, fileBad = [];
    if (fids.length) {
      openSheet('<h2>Restore backup</h2><p>Restoring ' + fids.length + ' file' + (fids.length === 1 ? '' : 's') + '…</p>');
      var fname = {}; (src.notes || []).forEach(function (n) { ((n && n.files) || []).forEach(function (f) { fname[f.id] = f.name; }); });
      for (var fi = 0; fi < fids.length; fi++) { try { await Vault.putFile(fids[fi], unb64(src.files[fids[fi]])); fileOK++; } catch (e) { fileBad.push(fname[fids[fi]] || 'a file'); } }
    }
    var list;
    var newRules = [];
    try { var d = JSON.parse(text != null ? text : $('imp').value); list = Array.isArray(d) ? d : (d && (d.items || [])); newRules = (d && d.rules) || []; if (d && d.paid) Object.assign(paid, d.paid); } catch (e) {}
    newRules = newRules.filter(function (r) { return r && r.name && r.day; }).map(function (r) {
      return { id: r.id || 'r' + uid(), name: String(r.name), kind: KIND_LABEL[r.kind] ? r.kind : 'statement', day: r.day === 'last' ? 'last' : +r.day,
        dueWhen: r.dueWhen === 'same' || r.dueWhen === 'next' ? r.dueWhen : 'none', dueDay: r.dueDay === 'last' ? 'last' : +(r.dueDay || 1),
        shift: SHIFT_NAMES[r.shift] ? r.shift : 'earlier', note: r.note || '' };
    });
    try { var dn = JSON.parse(text != null ? text : $('imp').value); if (dn && Array.isArray(dn.notes)) { var nid = {}; dn.notes.forEach(function (n) { if (n && n.id) nid[n.id] = 1; }); notes = notes.filter(function (n) { return !nid[n.id]; }).concat(dn.notes.filter(function (n) { return n && n.id; })); } } catch (e) {}
    try { var dc = JSON.parse(text != null ? text : $('imp').value); if (dc && Array.isArray(dc.calc) && !calcTape.length) { calcTape = dc.calc.slice(0, 30); Tools.setTape(calcTape); } } catch (e) {}
    if (newRules.length) { var rid = {}; newRules.forEach(function (r) { rid[r.id] = 1; }); rules = rules.filter(function (r) { return !rid[r.id]; }).concat(newRules); }
    try {   // v3 backups: pinned mail, watchlist and note categories
      var dx = JSON.parse(text != null ? text : $('imp').value);
      if (dx && Array.isArray(dx.mailPins)) { var pid = {}; mailPins.forEach(function (m) { pid[m.id] = 1; }); dx.mailPins.forEach(function (m) { if (m && m.id && !pid[m.id]) mailPins.push(m); }); }
      if (dx && Array.isArray(dx.noteCats)) dx.noteCats.forEach(function (c) { if (noteCats.indexOf(c) < 0) noteCats.push(c); });
      if (dx && dx.watch && dx.watch.list) { WL = dx.watch; normWL(); }
      if (dx && Array.isArray(dx.trips)) { var tid = {}; trips.forEach(function (t) { tid[t.id] = 1; }); dx.trips.forEach(function (t) { if (t && t.id && t.name && !tid[t.id]) trips.push(t); }); }
      if (dx && Array.isArray(dx.subs)) { var sid = {}; subs.forEach(function (s) { sid[s.id] = 1; }); dx.subs.forEach(function (s) { if (s && s.id && s.name && !sid[s.id]) subs.push(s); }); Tools.setSubs(subs); }
    } catch (e) {}
    var clean = list.filter(function (x) { return x && x.title && GC.fromISOok(x.date); }).map(function (x) {
      return { id: x.id || uid(), date: x.date, title: String(x.title), time: x.time || '', place: x.place || '', note: x.note || '', cat: x.cat || '', repeat: REPEAT_NAMES[x.repeat] ? x.repeat : 'none', src: x.src || '', added: x.added || '',
        geo: x.geo && isFinite(x.geo.lat) && isFinite(x.geo.lng) ? { lat: +x.geo.lat, lng: +x.geo.lng } : undefined,
        every: x.every && UNITS[x.every.u] ? { n: Math.max(1, +x.every.n || 1), u: x.every.u } : undefined, until: GC.fromISOok(x.until) ? x.until : undefined };
    });
    var byId = {}; clean.forEach(function (x) { byId[x.id] = x; });
    items = items.filter(function (i) { return !byId[i.id]; }).concat(clean);
    persist(); refresh(); if (tab === 'brief') renderBrief(); else if (tab === 'notes') renderNotes();
    var got = [[clean.length, 'event'], [newRules.length, 'recurring item'], [(src.notes || []).length, 'note'], [(src.subs || []).length, 'subscription'], [(src.trips || []).length, 'trip'], [fileOK, 'file']]
      .filter(function (g) { return g[0]; }).map(function (g) { return g[0] + ' ' + g[1] + (g[0] === 1 ? '' : 's'); });
    openSheet('<h2>Imported</h2><p>' + got.join(', ') + ' imported.</p>' +
      (fileBad.length ? '<div class="err">Could not restore: ' + esc(fileBad.join(', ')) + '. Your iPhone may be low on storage. Free some space and restore the same backup again.</div>' : '') + '<div class="actions"><button class="btn primary" type="button" data-act="close">Done</button></div>');
  }
  // Backup: AES-GCM with a key from your password (PBKDF2, 600,000 rounds). Without the password the file can't be read.
  function bkKey(pass, salt) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: 600000 }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function b64(u8) { var s2 = ''; for (var i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s2); }
  function unb64(t) { return Uint8Array.from(atob(t), function (c) { return c.charCodeAt(0); }); }
  function backupJSON() { return JSON.stringify({ v: 3, made: new Date().toISOString(), items: items, rules: rules, paid: paid, notes: notes, calc: calcTape, subs: subs, trips: trips, mailPins: mailPins, watch: WL, noteCats: noteCats }); }
  async function makeBackup(pass) {
    var plain = backupJSON(), ids = [], names = {};
    makeBackup.missing = [];   // attachments that couldn't be read, so they are reported rather than silently left out
    notes.forEach(function (n) { (n.files || []).forEach(function (f) { ids.push(f.id); names[f.id] = f.name; }); });
    if (ids.length) {   // attachments ride along (base64), so a restore brings them back
      var o = JSON.parse(plain); o.files = {};
      for (var i = 0; i < ids.length; i++) { var bytes = await Vault.getFile(ids[i]).catch(function () { return null; }); if (bytes) o.files[ids[i]] = b64(bytes); else makeBackup.missing.push(names[ids[i]]); }
      plain = JSON.stringify(o);
    }
    if (!pass) return plain;
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await bkKey(pass, salt), new TextEncoder().encode(plain)));
    return JSON.stringify({ glencalBackup: 1, enc: 'AES-GCM, PBKDF2-SHA256 600000', made: new Date().toISOString(), salt: b64(salt), iv: b64(iv), data: b64(ct) });
  }
  async function openBackup(text, pass) {
    var o = JSON.parse(text);
    if (!o || !o.glencalBackup) return text;
    var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, await bkKey(pass, unb64(o.salt)), unb64(o.data));
    return new TextDecoder().decode(pt);
  }
  function showExport(msg) {
    if (bkPass && !msg) {   // password already chosen: one tap
      openSheet('<h2>Back up to iCloud Drive</h2><p>Tap <b>Save backup</b>, then choose <b>Save to Files</b> → <b>iCloud Drive</b> in the share sheet. The file is encrypted with your backup password.</p>' +
        '<div class="actions"><button class="btn link grow" type="button" data-act="bk-change">Change password</button><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="bk-saved">Save backup</button></div>');
      return;
    }
    openSheet('<h2>Export backup</h2><p>Choose a password for the backup file. You\'ll need it to restore. It can\'t be recovered if you forget it.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<div class="f"><input class="pw" id="bk-p1" type="password" autocomplete="new-password" placeholder="backup password (8+ characters)">' +
      '<input class="pw" id="bk-p2" type="password" autocomplete="new-password" placeholder="type it again"></div>' +
      '<label class="small" style="display:flex;gap:0.4rem;align-items:center"><input type="checkbox" id="bk-rem" checked> Remember on this iPhone, so weekly backups are one tap (kept inside the encrypted app data)</label>' +
      '<div class="actions"><button class="btn link grow" type="button" data-act="bk-plain">Export without a password (readable)</button>' +
      '<button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="bk-enc">Export</button></div>');
  }
  function markBackedUp() { lastBackup = Date.now(); persist(); if (tab === 'brief') renderBrief(); }
  async function exportBackup(pass) {
    var text, name = 'glencal-backup-' + todayISO + (pass ? '' : '-readable') + '.json';
    openSheet('<h2>Back up</h2><p>Preparing the backup…</p>');
    try { text = await makeBackup(pass); }
    catch (e) { openSheet('<h2>Backup failed</h2><p>' + esc((e && e.message) || e) + '</p><p>Nothing was saved.</p><div class="actions"><button class="btn" type="button" data-act="close">Close</button></div>'); return; }
    bkReady = { file: new File([text], name, { type: 'application/json' }), missing: makeBackup.missing };
    if (bkReady.missing.length || !bkShareable()) return showBkReady();
    shareBackup();
  }
  // iOS only opens the share sheet shortly after a tap. A large backup can take longer to prepare, so if it refuses, ask for one more tap.
  var bkReady = null, bkUrl = null;
  function bkShareable() { try { return !!(navigator.canShare && navigator.canShare({ files: [bkReady.file] })); } catch (e) { return false; } }
  function shareBackup() {
    if (!bkReady) return;
    navigator.share({ files: [bkReady.file] }).then(function () { bkReady = null; markBackedUp(); closeSheet(); flashToast('Backup saved'); },
      function (e) { if (e && e.name === 'AbortError') { bkReady = null; closeSheet(); } else showBkReady(); });
  }
  function showBkReady() {
    var miss = bkReady.missing, share = bkShareable();
    if (!share) { if (bkUrl) URL.revokeObjectURL(bkUrl); bkUrl = URL.createObjectURL(bkReady.file); }
    openSheet('<h2>Backup ready</h2><p>' + fmtSize(bkReady.file.size) + '. ' + (share ? 'Tap <b>Save backup</b>, then <b>Save to Files</b> → <b>iCloud Drive</b>.' : 'Download it and keep it somewhere safe.') + '</p>' +
      (miss.length ? '<div class="err">Not included, because they can\u2019t be read on this iPhone: ' + esc(miss.join(', ')) + '. Attach them to their notes again.</div>' : '') +
      '<div class="actions"><button class="btn grow" type="button" data-act="close">Cancel</button>' +
      (share ? '<button class="btn primary" type="button" data-act="bk-share">Save backup</button>' : '<a class="btn primary" data-act="bk-dl" href="' + bkUrl + '" download="' + esc(bkReady.file.name) + '">Download</a>') + '</div>');
  }
  var pendingBackup = null;
  function askBackupPassword(msg) {
    openSheet('<h2>Restore backup</h2><p>This backup is password-protected. Enter the password you chose when you exported it.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<input class="pw" id="bk-in" type="password" autocomplete="current-password" placeholder="backup password">' +
      '<div class="actions"><button class="btn grow" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="bk-open">Restore</button></div>');
  }
  function restoreText(text) {
    var o = null; try { o = JSON.parse(text); } catch (e) {}
    if (o && o.glencalBackup) { pendingBackup = text; askBackupPassword(); return; }
    doImport(text).catch(function (e) { notice('Restore failed: ' + e.message); });
  }
  function doExport() {
    var json = JSON.stringify({ v: 2, items: items, rules: rules, paid: paid, notes: notes }, null, 1);
    var file = null;
    try { file = new File([json], 'glencal-backup-' + todayISO + '.json', { type: 'application/json' }); } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(function () {});
    } else {
      openSheet('<h2>Export backup</h2><p>Copy this text and keep it somewhere safe. It is not encrypted.</p><textarea readonly>' + esc(json) + '</textarea>' +
        '<div class="actions"><button class="btn primary" type="button" data-act="close">Done</button></div>');
    }
  }

  // ---------- updates (service worker) ----------
  var updateReady = false, swReg = null;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      swReg = reg;
      function check() { if (reg.waiting && navigator.serviceWorker.controller) { updateReady = true; $('more').textContent = '··· ●'; if (tab === 'brief') renderBrief(); } }
      check();
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (w) w.addEventListener('statechange', function () { if (w.state === 'installed') check(); });
      });
    }).catch(function () {});
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (!reloading) { reloading = true; location.reload(); } });
  }
  function installUpdate() { if (swReg && swReg.waiting) swReg.waiting.postMessage('skip-waiting'); }

  // =====================================================================
  // Events
  // =====================================================================
  $('q').addEventListener('input', function () { if (tab === 'mail') { if (!$('q').value && MAIL.q) { MAIL.q = ''; loadMail(); } return; } if (tab === 'notes') { renderNotes(); return; } if (tab === 'news') { renderNews(); return; } if (tab === 'fan') { renderFantasy(); return; } render(); if (!$('q').value) jumpToday(false); });
  $('jump').addEventListener('click', function () { $('q').value = ''; render(); jumpToday(true); });
  var holdTimer = null, held = false, hold0 = null;
  $('chips').addEventListener('pointerdown', function (e) {
    if (!e.target.closest('[data-cat]')) return;
    held = false; hold0 = { x: e.clientX, y: e.clientY };
    clearTimeout(holdTimer);
    holdTimer = setTimeout(function () { held = true; if (navigator.vibrate) navigator.vibrate(10); showArrange(); }, 550);
  });
  $('chips').addEventListener('pointermove', function (e) {
    if (hold0 && (Math.abs(e.clientX - hold0.x) > 8 || Math.abs(e.clientY - hold0.y) > 8)) { clearTimeout(holdTimer); hold0 = null; }
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { $('chips').addEventListener(ev, function () { clearTimeout(holdTimer); hold0 = null; }); });
  $('chips').addEventListener('contextmenu', function (e) { e.preventDefault(); });
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-cat]'); if (!b) return;
    if (held) { held = false; return; }
    var cat = b.getAttribute('data-cat');
    if (cat === 'filter') { showFilter(); return; }
    if (cat === 'all') { hiddenCats = {}; econMode = false; travelMode = false; }   // ALL: everything on
    else if (cat === 'travel') { travelMode = !travelMode || econMode; econMode = false; }   // TRAVEL: its own view, on/off
    else if (cat === 'finance') { econMode = !econMode; travelMode = false; }   // ECON: its own view, on/off
    else if (econMode) econMode = false;                                // leaving ECON returns to your filter
    else { if (hiddenCats[cat]) delete hiddenCats[cat]; else hiddenCats[cat] = 1; }   // switch one category off/on
    saveHidden(); refresh(); jumpToday(false);
  });
  $('tripsbtn').addEventListener('click', showTrips);
  $('add').addEventListener('click', function () { if (tab === 'notes') openNote(null); else showNew(); });
  $('more').addEventListener('click', showMenu);
  $('list').addEventListener('click', function (e) {
    if (e.target.closest('[data-open="rules"]')) { showRules(); return; }
    var mb = e.target.closest('.mbar');
    if (mb) { showJump(mb.getAttribute('data-m')); return; }
    var d = e.target.closest('[data-del]');
    if (d) { openRow = null; removeItem(d.getAttribute('data-del')); return; }
    var b = e.target.closest('button[data-id]'); if (!b) return;
    if (justSwiped) return;
    if (openRow) { closeOpen(); return; }
    var id = b.getAttribute('data-id');
    if (id.indexOf('hol-') === 0) { showHoliday(id); return; }
    if (id.indexOf('fin-') === 0) { showFinance(id); return; }
    if (id.indexOf('bill-') === 0) { showBill(id); return; }
    if (id.indexOf('sub-') === 0) { openSub(id); return; }
    if (id.indexOf('trip') === 0) { var tc = allEntries().filter(function (x) { return x.id === id; })[0]; if (tc) showTrip(tc.tripId); return; }
    showView(id);
  });
  $('scrim').addEventListener('click', function (e) { if (e.target === $('scrim')) { if (noteEd) { noteChanged(); noteEd = null; persist(); } closeSheet(); if (tab === 'notes') renderNotes(); } });
  $('sheet').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    var act = b.getAttribute('data-act');
    if (act === 'close') closeSheet();
    else if (act === 'parse') { lastPaste = $('paste').value; showConfirm(GC.parseText(lastPaste, new Date()).map(function (d) { d.src = d.src; return d; })); }
    else if (act === 'back') showPaste(lastPaste);
    else if (act === 'drop') { var n = +b.getAttribute('data-n'); drafts[n].dropped = true; $('row-' + n).hidden = true; }
    else if (act === 'save-all') saveAll();
    else if (act === 'save-one') saveOne();
    else if (act === 'save-new') saveNew();
    else if (act === 'to-paste') showPaste('');
    else if (act === 'month-add') showNew(monthCtx && monthCtx.sel);
    else if (act === 'month-back') showMonth(monthCtx.y, monthCtx.m, monthCtx.sel);
    else if (act === 'month-cal') { var gotoDay = monthCtx && monthCtx.sel; closeSheet(); setTab('cal'); if (gotoDay) { var el = document.getElementById('d-' + gotoDay); if (el) el.scrollIntoView({ block: 'start' }); } }
    else if (act === 'cf-apply') {
      var none = true; hiddenCats = {};
      $('sheet').querySelectorAll('.cfx').forEach(function (c) { if (!c.checked) hiddenCats[c.getAttribute('data-cf')] = 1; else none = false; });
      econMode = false; travelMode = false; saveHidden(); closeSheet(); refresh(); jumpToday(false);
    }
    else if (act === 'arrange') showArrange();
    else if (act === 'trips') showTrips();
    else if (act === 'trip-new') tripForm({});
    else if (act === 'trip-edit') tripForm(trips.filter(function (x) { return x.id === b.getAttribute('data-tid'); })[0] || {});
    else if (act === 'trip-addh') tripAdd('h');
    else if (act === 'trip-share') shareTrip(b.getAttribute('data-tid'));
    else if (act === 'trip-addf') tripAdd('f');
    else if (act === 'trip-view') showTrip(b.getAttribute('data-tid'));
    else if (act === 'trip-save') tripSave();
    else if (act === 'trip-del') { if (!tripDel) { tripDel = true; b.textContent = 'Tap again to delete'; } else { var dt = tripEd.id; trips = trips.filter(function (x) { return x.id !== dt; }); persist(); showTrips(); if (tab === 'brief') renderBrief(); } }
    else if (act === 'ev-edit') showEdit(viewingId);
    else if (act === 'ev-back') showView(viewingId);
    else if (act === 'ev-share') shareEvent();
    else if (act === 'del') { if (!delArmed) { delArmed = true; b.textContent = 'Tap again to delete'; } else { closeSheet(); removeItem(editing.id); } }
    else if (act === 'import') showImport();
    else if (act === 'rules') showRules();
    else if (act === 'gmail') showGmail();
    else if (act === 'm-prev') mailStep(-1);
    else if (act === 'm-next') mailStep(1);
    else if (act === 'm-note' && openMailMsg) mailToNoteSheet(openMailMsg);
    else if (act === 'mn-save') saveMailNote();
    else if (act === 'restore') {
      openSheet('<h2>Restore an earlier copy</h2><p>Loading…</p>');
      Vault.history().then(function (h) {
        restoreList = h;
        openSheet('<h2>Restore an earlier copy</h2><p class="small">The app keeps up to 20 earlier copies on this iPhone, at least 30 minutes apart. <b>Add back</b> returns calendar entries and bills from that copy that you no longer have, and changes nothing else. <b>Replace all</b> swaps everything for that copy. Either way your current data is saved to this list first.</p>' +
          (h.length ? '<div class="catlist">' + h.map(function (x, i) {
            var c = counts(x.data), d = new Date(x.at);
            return '<div><span>' + d.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) +
              '<br><span class="small">' + c.items + ' entries · ' + (x.data.rules || []).length + ' bills/recurring · ' + c.notes + ' notes · ' + c.pins + ' pinned mail</span></span>' +
              '<span style="display:flex;flex-direction:column;gap:0.25rem"><button class="btn primary" type="button" data-restore="' + i + '">Add back</button><button class="btn" type="button" data-restore="' + i + '" data-full="1">Replace all</button></span></div>';
          }).join('') + '</div>' : '<p>No earlier copies yet. They build up as you use the app.</p>') +
          '<div class="actions"><button class="btn primary" type="button" data-act="close">Close</button></div>');
      }, function (e) { openSheet('<h2>Restore</h2><div class="err">' + esc(e.message || e) + '</div><div class="actions"><button class="btn primary" type="button" data-act="close">Close</button></div>'); });
    }
    else if (act === 'nc-add') { var nn = addNoteCat($('nc-new').value); if (nn) { catSheet(); if (tab === 'notes') renderNotes(); } }
    else if (act === 'm-events' && openMailMsg) { var mt = openMailMsg.subject + '\n' + (openMailMsg.text || '').slice(0, 1500); closeSheet(); showPaste(mt); }
    else if (act === 'gmail-go') Gmail.start();
    else if (act === 'gmail-off') { Gmail.forget(); Gmail.markOK(false); MAIL.list = null; showGmail(); }
    else if (act === 'sv-save') {
      if (!pendingSum) return;
      var nm = $('sv-name').value.trim() || pendingSum.title, ds = $('sv-desc').value.trim(), nowIso = new Date().toISOString();
      notes.push({ id: 'n' + uid(), title: nm, body: (ds ? ds + '\n\n' : '') + pendingSum.body, pinned: false, created: nowIso, updated: nowIso });
      pendingSum = null; persist(); closeSheet(); flashToast('Saved to Notes');
    }
    else if (act === 'n-done') { noteChanged(); noteEd = null; persist(); closeSheet(); if (tab === 'notes') renderNotes(); }
    else if (act === 'n-pin') { noteEd.pinned = !noteEd.pinned; b.textContent = noteEd.pinned ? 'Unpin' : '📌 Pin'; noteChanged(); }
    else if (act === 'n-events') { noteChanged(); var txt = $('n-body').value; noteEd = null; persist(); closeSheet(); showPaste(txt); }
    else if (act === 'n-del') {
      if (!noteDelArmed) { noteDelArmed = true; b.textContent = 'Tap again to delete'; }
      else { var did = noteEd.id; notes = notes.filter(function (n) { return n.id !== did; }); noteEd = null; persist(); closeSheet(); if (tab === 'notes') renderNotes(); }
    }
    else if (act === 'notify') showNotify();
    else if (act === 'notify-on') turnOnNotify();
    else if (act === 'notify-copy') { var t = $('subjson').value; navigator.clipboard.writeText(t).then(function () { b.textContent = 'Copied'; }, function () { $('subjson').select(); }); }
    else if (act === 'notify-test') { writeDigest(); navigator.serviceWorker.ready.then(function (r) { return r.showNotification('GlenCal', { body: 'Test: notifications are working.', icon: 'icon-192.png' }); }).catch(function (e) { showNotify('Test failed: ' + (e.message || e)); }); }
    else if (act === 'arr-move') moveChip(b.getAttribute('data-id'), +b.getAttribute('data-dir'));
    else if (act === 'arr-reset') { prefs('chipOrder', ''); renderChips(); showArrange(); }
    else if (act === 'rule-edit') showRuleForm(b.getAttribute('data-rule'));
    else if (act === 'rule-save') saveRule(b.getAttribute('data-rule'));
    else if (act === 'rule-del') { if (b.textContent !== 'Tap again to delete') { b.textContent = 'Tap again to delete'; } else { var rd = b.getAttribute('data-rule'); rules = rules.filter(function (r) { return r.id !== rd; }); persist(); refresh(); showRules(); } }
    else if (act === 'bill-paid') { var bid = b.getAttribute('data-bill'); if (paid[bid]) delete paid[bid]; else paid[bid] = 1; persist(); refresh(); showBill(bid); }
    else if (act === 'hol-toggle') { prefs('holidays', holidaysOn() ? 'off' : 'on'); refresh(); showMenu(); }
    else if (act === 'do-import') restoreText($('imp').value);
    else if (act === 'paste-import') {
      if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (t) { restoreText(t); }, function () { showImport('Couldn\'t read the clipboard. Paste into the box instead.'); });
      else showImport('Paste into the box instead.');
    }
    else if (act === 'export') showExport();
    else if (act === 'bk-plain') exportBackup('');
    else if (act === 'bk-enc') { var p1 = $('bk-p1').value, p2 = $('bk-p2').value; if (p1.length < 8) showExport('Use at least 8 characters.'); else if (p1 !== p2) showExport('The two passwords don\'t match.'); else { if ($('bk-rem').checked) { bkPass = p1; persist(); } exportBackup(p1); } }
    else if (act === 'bk-saved') exportBackup(bkPass);
    else if (act === 'bk-share') shareBackup();
    else if (act === 'bk-dl') markBackedUp();
    else if (act === 'bk-change') { bkPass = ''; persist(); showExport(); }
    else if (act === 'bk-later') { prefs('bkSnooze', String(Date.now())); renderBrief(); }
    else if (act === 'bk-open') { var pw = $('bk-in').value; openBackup(pendingBackup, pw).then(function (t) { pendingBackup = null; doImport(t); }, function () { askBackupPassword('Wrong password, or the file is damaged.'); }); }
    else if (act === 'lock') lockNow();
    else if (act === 'lock-off') { prefs('lock', 'off'); Vault.rekey('device').then(showMenu, function (e) { notice('Could not turn off the lock: ' + e.message); }); }
    else if (act === 'lock-on') { closeSheet(); prefs('lock', 'on'); showLockOn(); }
    else if (act === 'update') installUpdate();
    else if (act === 'jump') { var day = b.getAttribute('data-day'); closeSheet(); if (day < todayISO && !showPast) { showPast = true; render(); } scrollToEl($('d-' + day), true); }
    else if (act === 'jump-today') { closeSheet(); $('q').value = ''; render(); jumpToday(true); }
  });
  window.addEventListener('resize', function () { if (unlocked) syncHead(); });

  // =====================================================================
  // Start
  // =====================================================================
  // Ask the browser to keep this app's storage (reduces the chance iOS clears it when space runs low).
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  Vault.status().then(async function (st) {
    if (st === 'new' && prefs('vaultSeen') === '1') {   // storage was used before but is now empty: never start over silently
      lockScreen('<div class="err">Your saved GlenCal data wasn\'t found on this iPhone.</div>' +
        '<p>This can happen if iOS cleared website data, or the app was removed and added again. Nothing has been changed yet.</p>' +
        '<p>If you have a backup file (··· → Export backup), restore it now. Otherwise you can start with an empty calendar.</p>' +
        '<div class="actions" style="flex-direction:column;align-items:stretch"><button class="btn primary" type="button" id="lk-restore">Restore from a backup file</button>' +
        '<button class="btn" type="button" id="lk-fresh">Start with an empty calendar</button></div>');
      $('lk-restore').onclick = async function () { await Vault.create('device'); enterApp(await Vault.read()); setTimeout(function () { showImport(); }, 300); };
      $('lk-fresh').onclick = async function () { if (!window.confirm('Start with an empty calendar? Your old entries can only come back from a backup file.')) return; await Vault.create('device'); enterApp(await Vault.read()); };
      return;
    }
    if (st === 'new' && prefs('lock') !== 'on') { await Vault.create('device'); return enterApp(await Vault.read()); }
    if (st === 'new') return showSetup();
    if (Vault.method() === 'device') return enterApp(await Vault.unlock());
    showUnlock();
  })
    .catch(function (e) { lockScreen('<div class="err">GlenCal couldn\'t open its storage: ' + esc(e.message || e) + '</div>'); });
})();
