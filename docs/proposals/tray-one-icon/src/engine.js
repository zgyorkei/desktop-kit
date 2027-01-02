/* The shared mock: a Windows 11 desktop, its notification area, the host's own menu, tooltips, balloons and the Chrome
   windows the apps open. Each choice page adds a CHOICE (its icons, menus and left click). Nothing here talks to anything:
   it only draws what the service would tell the PowerShell host, and shows those lines in the log under the scene. */

var S = null;
var CHOICE = {};

function $(id) { return document.getElementById(id); }
function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function cut(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function appBy(id) { for (var i = 0; i < S.apps.length; i++) if (S.apps[i].id === id) return S.apps[i]; return null; }
function cnt(a) { return a.page + a.svc; }
function total() { var n = 0; S.apps.forEach(function (a) { if (!a.exited) n += cnt(a); }); return n; }
function running() { return S.apps.filter(function (a) { return !a.exited; }); }
function nowTime() { return '14:32'; }

function initState(keep) {
  var k = keep || {};
  S = {
    apps: APP_DEFS.map(function (d) { var a = clone(d); a.paused = false; a.exited = false; a.keep = false; return a; }),
    failed: false, update: 'none', autostart: true, wins: [], z: 10, pinned: k.pinned !== false, history: [], last: {}, log: [],
    layout: k.layout || 'sections', leftMode: k.leftMode || 'menu', tab: 'apps', newsIcons: true, panelOpen: false
  };
}

/* ---- the service's health, as one answer ---- */
function health() {
  var run = running();
  var mods = MODULE_DEFS.filter(function (m) { return !appBy(m.app).exited; }).length;
  if (S.failed && !appBy('brickbudget').exited) return { kind: 'fail', text: 'a module failed (bb-prices, BrickBudget)', short: 'bb-prices failed' };
  if (S.update === 'ready') return { kind: 'upd', text: 'update ready, restart to load it', short: 'update ready' };
  if (S.update === 'waiting') return { kind: 'upd', text: 'update waits for the running jobs', short: 'update waits for jobs' };
  if (S.update === 'restarting') return { kind: 'upd', text: 'restarting...', short: 'restarting' };
  if (!run.length) return { kind: 'off', text: 'all apps exited, the service still answers', short: 'all apps exited' };
  return { kind: '', text: 'running, ' + run.length + ' apps, ' + mods + ' modules', short: '' };
}

/* The kit icon's tooltip: 63 characters at most (Windows Forms' limit), the update or failure note is never cut. */
function kitTip() {
  var h = health(), n = total();
  var parts = running().filter(function (a) { return cnt(a) > 0; }).sort(function (x, y) { return cnt(y) - cnt(x); })
    .map(function (a) { return a.name + ' ' + cnt(a); });
  var note = h.short ? ' - ' + h.short : '';
  var body = 'Desktop Kit: ' + (n ? n + ' new (' + parts.join(', ') + ')' : 'nothing new');
  return cut(body, 63 - note.length) + note;
}

/* An app's own tooltip, today's wording (tray.ts trayTip). */
function appTip(a) {
  var n = cnt(a);
  var line = a.status ? a.status : n + ' new' + (n ? '' : ' (none)');
  var note = S.update === 'ready' ? ' - update ready' : S.update === 'waiting' ? ' - update waits for jobs' : S.update === 'restarting' ? ' - restarting' : '';
  var body = a.name + ': ' + line + (a.pending ? ', ' + a.pending + ' changes waiting' : '') + (a.paused ? ' (timed jobs paused)' : '') +
    (a.svcStatus ? ' - ' + a.svcStatus : '');
  return cut(body, 63 - note.length) + note;
}

/* ---- the lines between the service and the host ---- */
function wire(dir, obj) {
  var txt = typeof obj === 'string' ? obj : JSON.stringify(obj);
  S.log.push({ dir: dir, txt: cut(txt, 300) });
  if (S.log.length > 60) S.log.shift();
  var w = $('wire');
  if (!w) return;
  w.innerHTML = S.log.map(function (l) {
    if (l.dir === 'svc') return '<span class="sv">service → host</span>  ' + esc(l.txt);
    if (l.dir === 'host') return '<span class="hs">host → service</span>  ' + esc(l.txt);
    return '<span class="tag">service</span>  ' + esc(l.txt);
  }).join('\n');
  w.scrollTop = w.scrollHeight;
}
function countItems(items) {
  var n = 0;
  (items || []).forEach(function (it) { if (it.sep) return; n++; if (it.sub) n += countItems(it.sub); });
  return n;
}

/* ---- actions (what a click means, whichever icon or window it came from) ---- */
function flash(msg) {
  var f = $('flash');
  if (!f) return;
  f.textContent = msg; f.style.display = 'block';
  clearTimeout(flash.t); flash.t = setTimeout(function () { f.style.display = 'none'; }, 4200);
}

function openApp(id, qaId) {
  var a = appBy(id);
  if (a.exited) {
    a.exited = false;
    wire('note', a.name + ': a page opened its event stream, so the app is back (icon, timed jobs and services start again)');
  }
  a.page = 0;
  var title = a.name;
  if (qaId) { a.actions.forEach(function (q) { if (q.id === qaId) title = a.name + ' - ' + q.t; }); wire('note', a.name + ': the quick action "' + qaId + '" opens the app at its page'); }
  var found = null;
  S.wins.forEach(function (w) { if (w.app === id) found = w; });
  if (found) { found.title = title; found.z = ++S.z; } else S.wins.push({ app: id, title: title, z: ++S.z });
}

function openKitWindow() {
  var found = null;
  S.wins.forEach(function (w) { if (w.app === 'kit') found = w; });
  if (found) found.z = ++S.z; else S.wins.push({ app: 'kit', title: 'Desktop Kit', z: ++S.z });
}

function exitApp(id) {
  var a = appBy(id);
  var n = S.wins.filter(function (w) { return w.app === id; }).length;
  a.exited = true;
  S.wins = S.wins.filter(function (w) { return w.app !== id; });
  wire('note', a.name + ': exited (kept in tray.json); its timed jobs and services stop; the page gets the exit event');
  wire('svc', { close: { app: id, names: [a.name] } });
  wire('host', { closed: id, n: n });
}

function act(id) {
  var p = id.split(':'), k = p[0];
  if (k === 'open' || k === 'pending') openApp(p[1]);
  else if (k === 'qa') openApp(p[1], p[2]);
  else if (k === 'svc') {
    var a = appBy(p[1]), eid = p.slice(2).join(':');
    a.entries.forEach(function (e) {
      if (e.id !== eid) return;
      if (e.c !== undefined) { e.c = !e.c; wire('note', a.name + ': ctx.tray.onClick("' + eid + '") ran; the service set the entries again with checked=' + e.c); }
      else { wire('note', a.name + ': ctx.tray.onClick("' + eid + '") ran'); flash(a.name + ': "' + e.t + '" is handled by its service'); }
    });
  }
  else if (k === 'pause') {
    if (p[1] === '*') {
      var every = running().every(function (a2) { return a2.paused; });
      running().forEach(function (a2) { a2.paused = !every; });
      wire('note', 'all apps: timed jobs ' + (every ? 'resumed' : 'paused'));
    } else { var b = appBy(p[1]); b.paused = !b.paused; wire('note', b.name + ': timed jobs ' + (b.paused ? 'paused' : 'resumed')); }
  }
  else if (k === 'exit') {
    if (p[1] === '*') running().forEach(function (a2) { exitApp(a2.id); }); else exitApp(p[1]);
  }
  else if (k === 'autostart') { S.autostart = !S.autostart; wire('note', 'start at sign-in ' + (S.autostart ? 'on (the Startup shortcut is written)' : 'off (the shortcut is removed)')); }
  else if (k === 'retry') { S.failed = false; syncControls(); wire('note', 'bb-prices: reloaded, running'); flash('bb-prices is running again'); }
  else if (k === 'update') {
    if (S.update !== 'ready') return;
    S.update = 'restarting'; render(); syncControls();
    setTimeout(function () { S.update = 'none'; syncControls(); flash('Restarted: the service loaded the new code'); wire('note', 'the service restarted itself; the tray host came back with it'); render(); }, 2200);
    return;
  }
  else if (k === 'hide') { wire('note', 'hide is not part of this design'); }
  else if (CHOICE.act) CHOICE.act(id);
  render();
}

/* ---- balloons ---- */
function toast(src, title, text) {
  var t = el('div', 'toast',
    '<div class="th">' + faceSVG({ mark: src.mark, n: src.n || 0, health: src.health || '', size: 16 }) + '<span>Windows PowerShell</span><span class="sp2"></span><span>✕</span></div>' +
    '<div class="tt">' + esc(title) + '</div><div class="tx">' + esc(text) + '</div>');
  $('toasts').appendChild(t);
  setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 6000);
  S.history.unshift({ time: nowTime(), title: title, text: text, mark: src.mark });
  if (S.history.length > 12) S.history.pop();
  wire('svc', { notify: { app: src.key, title: title, text: text } });
}
function notifyApp(id) {
  var a = appBy(id);
  if (a.exited) { flash(a.name + ' has exited: its services are stopped, so there is nothing to tell'); return; }
  a.svc += 1;
  var b = CHOICE.balloon(a);
  toast(b, b.title, b.text);
  render();
}
function kitToast(title, text) { toast({ key: 'kit', mark: 'kit', n: CHOICE.noKitCount ? 0 : total(), health: health().kind }, title, text); }

/* ---- windows ---- */
function renderWins() {
  var box = $('wins'), keepScroll = 0;
  var old = box.querySelector('.kitwin .body');
  if (old) keepScroll = old.scrollTop;
  box.innerHTML = '';
  var bar = $('tbwin'); bar.innerHTML = '';
  S.wins.slice().forEach(function (w, i) {
    var isKit = w.app === 'kit';
    var mark = isKit ? 'kit' : w.app;
    var d = el('div', 'win' + (isKit ? ' kitwin' : ''));
    d.style.left = (isKit ? 30 : 70 + i * 34) + 'px'; d.style.top = (isKit ? 100 : 130 + i * 30) + 'px'; d.style.zIndex = w.z;
    d.innerHTML = '<div class="bar">' + faceSVG({ mark: mark, size: 16 }) + '<span class="t">' + esc(w.title) + '</span><span class="wb">&minus;</span><span class="wb">□</span><span class="wb x" data-x="1">✕</span></div><div class="body"></div>';
    var body = d.querySelector('.body');
    if (isKit) CHOICE.kitBody(body);
    else body.innerHTML = '<div class="ln" style="width:38%"></div><div class="ln" style="width:90%"></div><div class="ln" style="width:76%"></div><div class="ln" style="width:84%"></div><p><b>' + esc(appBy(w.app).name) + '</b>: the app’s own page (a Chrome app window). Its X only closes the window; the tray icon stays.</p>';
    d.addEventListener('mousedown', function () { w.z = ++S.z; d.style.zIndex = w.z; });
    d.querySelector('[data-x]').addEventListener('click', function (e) { e.stopPropagation(); S.wins = S.wins.filter(function (x) { return x !== w; }); render(); });
    box.appendChild(d);
    var b = el('div', 'tbi act', faceSVG({ mark: mark, size: 22 }));
    bar.appendChild(b);
  });
  var nb = box.querySelector('.kitwin .body');
  if (nb) nb.scrollTop = keepScroll;
}

/* ---- the notification area ---- */
function bindIcon(c, ic) {
  var tip = $('tip');
  var timer = null;
  c.addEventListener('mouseenter', function () {
    timer = setTimeout(function () {
      var R = stage().getBoundingClientRect(), r = c.getBoundingClientRect();
      tip.textContent = ic.tip; tip.style.display = 'block';
      var w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(4, Math.min(R.width - w - 4, r.left - R.left + r.width / 2 - w / 2)) + 'px';
      tip.style.top = (R.height - 48 - h - 10) + 'px';
      var ch = $('tipcount'); if (ch) ch.textContent = ic.tip.length + ' of 63 characters';
    }, 350);
  });
  c.addEventListener('mouseleave', function () { clearTimeout(timer); tip.style.display = 'none'; });
  c.addEventListener('click', function (e) {
    e.stopPropagation(); tip.style.display = 'none';
    closeMenu();
    if (ic.left) ic.left(e, ic); else openMenu(ic.menu(), e, ic.key);
  });
  c.addEventListener('contextmenu', function (e) {
    e.preventDefault(); e.stopPropagation(); tip.style.display = 'none';
    if (CHOICE.closePanel) CHOICE.closePanel();
    openMenu(ic.menu(), e, ic.key);
  });
}

function renderTray() {
  var icons = CHOICE.icons().filter(function (i) { return i.show !== false; });
  var tray = $('tray'), ovf = $('ovf');
  tray.innerHTML = ''; ovf.innerHTML = '';
  var seen = {};
  icons.forEach(function (ic) {
    seen[ic.key] = true;
    var c = el('div', 'tcell', faceSVG({ mark: ic.mark, n: ic.n, health: ic.health, size: 18 }));
    c.setAttribute('data-key', ic.key);
    bindIcon(c, ic);
    (S.pinned ? tray : ovf).appendChild(c);
    var set = { app: ic.key, tip: ic.tip, label: badgeLabel(ic.n || 0) || undefined, health: ic.health || undefined, visible: true, menu: '[' + countItems(ic.menu()) + ' items]' };
    var js = JSON.stringify(set);
    if (S.last[ic.key] !== js) { S.last[ic.key] = js; wire('svc', { set: set }); }
  });
  Object.keys(S.last).forEach(function (k) { if (!seen[k]) { delete S.last[k]; wire('svc', { remove: k }); } });
  $('chev').style.display = '';
}

function stage() { return $('stage'); }

/* ---- the host's menu (a Windows Forms ContextMenuStrip) ---- */
function hasSub(items) { return items.some(function (i) { return i.sub; }); }
function buildMenu(items, key) {
  var m = el('div', 'wm');
  items.forEach(function (it) {
    if (it.sep) { m.appendChild(el('div', 'sp')); return; }
    var d = el('div', 'mi' + (it.d ? ' dis' : '') + (it.b ? ' b' : '') + (it.hd ? ' hd' : ''));
    d.innerHTML = '<span class="ck">' + (it.c === true ? '✓' : '') + '</span><span class="tx">' + esc(it.t) + '</span>' +
      (it.hint ? '<span class="hn">' + esc(it.hint) + '</span>' : '') + '<span class="ar">' + (it.sub ? '▸' : '') + '</span>';
    if (it.sub) d.appendChild(buildMenu(it.sub, key));
    else if (!it.d) d.addEventListener('click', function (e) {
      e.stopPropagation(); closeMenu();
      wire('host', { app: key, click: it.id });
      act(it.act || it.id);
    });
    m.appendChild(d);
  });
  return m;
}
function openMenu(items, ev, key) {
  closeMenu();
  var layer = $('layer'), m = buildMenu(items, key);
  m.setAttribute('data-root', '1');
  layer.appendChild(m);
  var R = stage().getBoundingClientRect(), x = ev.clientX - R.left, W = R.width, H = R.height;
  m.style.maxHeight = (H - 48 - 8) + 'px';
  if (!hasSub(items)) m.className += ' scroll';
  var w = m.offsetWidth, h = m.offsetHeight;
  var mc = $('menucount');
  if (mc) {
    var rows = items.filter(function (i) { return !i.sep; }).length, seps = items.length - rows;
    mc.textContent = 'This menu: ' + rows + ' rows and ' + seps + ' separators, about ' + (rows * 22 + seps * 7) + ' px tall (a 1080 px screen has about 1040 px of work area; a taller menu scrolls)';
  }
  var left = x + w > W - 4 ? x - w : x;
  left = Math.max(4, Math.min(left, W - w - 4));
  m.style.left = left + 'px'; m.style.top = Math.max(4, H - 48 - h - 2) + 'px';
}
function closeMenu() { var l = $('layer'); qsa('[data-root]', l).forEach(function (m) { m.parentNode.removeChild(m); }); }
function closeOverflow() { $('ovf').className = 'ovf'; }
function closeAll() { closeMenu(); closeOverflow(); if (CHOICE.closePanel) CHOICE.closePanel(); }

/* ---- the faces strip, the page controls ---- */
function renderFaces() {
  var box = $('faces');
  if (!box || !CHOICE.faces) return;
  box.innerHTML = CHOICE.faces().map(function (f) {
    return '<div class="fc"><div class="fi">' + faceSVG({ mark: f.mark, n: f.n, health: f.health, size: 56 }) + '<b>' + esc(f.cap) + '</b></div><div class="tp">' + esc(f.tip) + '</div></div>';
  }).join('');
}

function syncControls() {
  var f = $('c-failed'); if (f) f.checked = S.failed;
  qsa('input[name=upd]').forEach(function (r) { r.checked = r.value === S.update || (S.update === 'restarting' && r.value === 'none'); });
}

function render() {
  renderTray(); renderWins(); renderFaces();
  if (CHOICE.afterRender) CHOICE.afterRender();
}

function readControls() {
  var pin = qsa('input[name=pin]').filter(function (r) { return r.checked; })[0];
  return { pinned: pin ? pin.value === 'bar' : true };
}

function bindControls() {
  var f = $('c-failed');
  if (f) f.addEventListener('change', function () {
    S.failed = f.checked;
    if (S.failed) kitToast('Desktop Kit', 'BrickBudget: the module bb-prices failed (could not reach the shop). It is tried again on the next reload.');
    render();
  });
  qsa('input[name=upd]').forEach(function (r) {
    r.addEventListener('change', function () {
      S.update = r.value;
      if (S.update === 'ready') kitToast('Desktop Kit', 'An update is ready. Restart the service to load it.');
      render();
    });
  });
  qsa('input[name=pin]').forEach(function (r) { r.addEventListener('change', function () { S.pinned = r.value === 'bar'; closeOverflow(); render(); }); });
  qsa('#c-add button[data-app]').forEach(function (b) { b.addEventListener('click', function () { notifyApp(b.getAttribute('data-app')); }); });
  var rd = $('c-read'); if (rd) rd.addEventListener('click', function () { S.apps.forEach(function (a) { a.page = 0; a.svc = 0; }); render(); });
  var rs = $('c-reset'); if (rs) rs.addEventListener('click', function () {
    var c = readControls(); var keep = { pinned: c.pinned, layout: S.layout, leftMode: S.leftMode };
    initState(keep); S.log = []; wire('note', 'reset'); syncControls(); closeAll(); $('wins').innerHTML = ''; render();
  });
  $('chev').addEventListener('click', function (e) { e.stopPropagation(); closeMenu(); var o = $('ovf'); o.className = o.className.indexOf('on') > -1 ? 'ovf' : 'ovf on'; });
  document.addEventListener('mousedown', function (e) {
    var t = e.target;
    if (t.closest && (t.closest('.wm') || t.closest('.tcell') || t.closest('.chev') || t.closest('.ovf') || t.closest('.panel'))) return;
    closeAll();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAll(); });
  if (CHOICE.bind) CHOICE.bind();
}

/* ---- the Windows 11 taskbar around it ---- */
function buildTaskbar() {
  var ic = {
    start: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8.5" height="8.5" fill="#60cdff"/><rect x="12.5" y="3" width="8.5" height="8.5" fill="#60cdff"/><rect x="3" y="12.5" width="8.5" height="8.5" fill="#60cdff"/><rect x="12.5" y="12.5" width="8.5" height="8.5" fill="#60cdff"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="5.5" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M14.2 14.2L20 20" stroke="#fff" stroke-width="1.8"/></svg>',
    view: '<svg viewBox="0 0 24 24"><rect x="3.5" y="6" width="11" height="12" rx="2" fill="none" stroke="#fff" stroke-width="1.6"/><rect x="10" y="4" width="10.5" height="12" rx="2" fill="#2b2b2b" stroke="#fff" stroke-width="1.6"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M2.5 7a2 2 0 0 1 2-2h5l2 2.2h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" fill="#f8c44f"/></svg>',
    edge: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5" fill="#1a8fce"/><path d="M5 13a7 7 0 0 1 13.5-2.4c-2-2.6-8-2.8-9.6 1.2-.9 2.4 1 4 3.4 4 2.2 0 3.8-.8 4.8-2-1 3.2-4.6 5-7.6 4.4A7 7 0 0 1 5 13z" fill="#47d99b"/></svg>',
    chrome: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5" fill="#ea4335"/><path d="M12 12L2.6 7.2A9.5 9.5 0 0 0 12 21.5z" fill="#34a853"/><path d="M12 12l9.4-4.8A9.5 9.5 0 0 1 12 21.5z" fill="#fbbc05"/><circle cx="12" cy="12" r="4.2" fill="#fff"/><circle cx="12" cy="12" r="3.2" fill="#4285f4"/></svg>'
  };
  $('tbc').innerHTML = ['start', 'search', 'view', 'folder', 'edge', 'chrome'].map(function (k) { return '<div class="tbi' + (k === 'chrome' ? ' run' : '') + '">' + ic[k] + '</div>'; }).join('') + '<span id="tbwin" style="display:flex;gap:3px"></span>';
  $('tbr').innerHTML =
    '<div class="chev" id="chev"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 8l4-4 4 4" fill="none" stroke="#ddd" stroke-width="1.5"/></svg></div>' +
    '<div id="tray" style="display:flex"></div>' +
    '<div class="sys"><svg viewBox="0 0 16 16"><path d="M1 6a10 10 0 0 1 14 0M3.5 8.6a6.5 6.5 0 0 1 9 0M6 11.2a3 3 0 0 1 4 0" fill="none" stroke="#fff" stroke-width="1.3"/><circle cx="8" cy="13" r="1" fill="#fff"/></svg><svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2z" fill="#fff"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5" fill="none" stroke="#fff" stroke-width="1.2"/></svg><svg viewBox="0 0 16 16"><rect x="1.5" y="4.5" width="11" height="7" rx="1.5" fill="none" stroke="#fff" stroke-width="1.2"/><rect x="3" y="6" width="7" height="4" fill="#fff"/><rect x="13" y="6.5" width="1.5" height="3" fill="#fff"/></svg></div>' +
    '<div class="clk"><span>' + nowTime() + '</span><span>2027-01-02</span></div>';
}

function start() {
  initState({});
  stage();
  buildTaskbar();
  $('hint').innerHTML = CHOICE.hint || '';
  $('stage').addEventListener('contextmenu', function (e) { e.preventDefault(); });
  wire('note', 'the scene is a mock: these lines are what the service and the PowerShell host would say to each other');
  bindControls();
  render();
  var first = qsa('#tray .tcell')[0];
  if (first) first.className += ' pulse';
}
