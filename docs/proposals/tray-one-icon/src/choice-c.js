/* Choice C: one icon that opens a Desktop Kit app, a window of its own (a page the service serves, in a Chrome app window).
   The tray menu is short; everything else is in the window. */

function kitTab(t) { return '<button class="kt' + (S.tab === t ? ' on' : '') + '" data-tab="' + t + '">' + ({ apps: 'Apps', service: 'Service', activity: 'Activity' })[t] + '</button>'; }

function kitApp(a) {
  var n = cnt(a), st = a.status || a.svcStatus;
  if (a.exited) {
    return '<div class="ka off"><div class="kr">' + faceSVG({ mark: a.id, size: 34 }) + '<div class="kn"><b>' + esc(a.name) + '</b><span>exited: its timed jobs and services are stopped</span></div>' +
      '<button class="kb main" data-id="open:' + a.id + '">Open (brings it back)</button></div></div>';
  }
  var qa = a.actions.map(function (q) { return '<button class="kb" data-id="qa:' + a.id + ':' + q.id + '">' + esc(q.t) + '</button>'; }).join('');
  var en = a.entries.map(function (e) { return '<button class="kb' + (e.c ? ' on' : '') + '" data-id="svc:' + a.id + ':' + e.id + '">' + (e.c === undefined ? '' : (e.c ? '✓ ' : '○ ')) + esc(e.t) + '</button>'; }).join('');
  return '<div class="ka"><div class="kr">' + faceSVG({ mark: a.id, n: n, size: 34 }) +
    '<div class="kn"><b>' + esc(a.name) + (a.paused ? ' <i>paused</i>' : '') + '</b><span>' + esc(st ? st : (n ? n + ' new' : 'nothing new')) + '</span></div>' +
    (a.pending ? '<button class="kb" data-id="pending:' + a.id + '">' + a.pending + ' changes waiting</button>' : '') +
    '<button class="kb main" data-id="open:' + a.id + '">Open</button></div>' +
    (qa ? '<div class="kl"><em>Quick actions</em>' + qa + '</div>' : '') +
    (en ? '<div class="kl"><em>Service entries</em>' + en + '</div>' : '') +
    '<div class="kl"><label class="ksw"><input type="checkbox" data-id="pause:' + a.id + '"' + (a.paused ? ' checked' : '') + '><i></i>Pause timed jobs</label>' +
    '<span class="sp2"></span><button class="kb warn" data-id="exit:' + a.id + '">Exit ' + esc(a.name) + '</button></div></div>';
}

function kitService() {
  var h = health(), rows = MODULE_DEFS.map(function (m) {
    var a = appBy(m.app), state, cls = 'ok';
    if (a.exited) { state = 'stopped (app exited)'; cls = 'off'; }
    else if (m.fail && S.failed) { state = 'failed: ' + m.fail; cls = 'fail'; }
    else state = 'running';
    return '<tr><td><code>' + m.name + '</code></td><td>' + esc(a.name) + '</td><td>' + m.kind + '</td><td class="st ' + cls + '">' + esc(state) + '</td><td>' +
      (cls === 'fail' ? '<button class="kb main" data-id="retry">Try again</button>' : '') + '</td></tr>';
  }).join('');
  var up;
  if (S.update === 'ready') up = 'An update is ready <button class="kb main" data-id="update">Restart to update</button>';
  else if (S.update === 'waiting') up = 'Restart asked: waits for the running jobs to finish';
  else if (S.update === 'restarting') up = 'Restarting...';
  else up = 'Up to date';
  return '<div class="ksec"><h4>Service</h4><p class="hl ' + (h.kind || 'ok') + '">' + esc(h.text) + '</p>' +
    '<table class="kt2"><tr><th>Module</th><th>App</th><th>Kind</th><th>State</th><th></th></tr>' + rows + '</table></div>' +
    '<div class="ksec"><h4>Update</h4><p>' + up + '</p></div>' +
    '<div class="ksec"><h4>All apps</h4><button class="kb" data-id="pause:*">' + (allPaused() ? 'Resume timed jobs' : 'Pause timed jobs') + '</button>' +
    '<button class="kb warn" data-id="exit:*"' + (running().length ? '' : ' disabled') + '>Exit all apps</button>' +
    '<label class="ksw"><input type="checkbox" data-id="autostart"' + (S.autostart ? ' checked' : '') + '><i></i>Start with Windows</label></div>' +
    '<div class="ksec"><p class="mut">Stopping the service itself stays the command line\'s: <code>desktop-kit-service stop</code>. Exit here ends the apps, not the service: it keeps answering.</p></div>';
}

function kitActivity() {
  if (!S.history.length) return '<div class="ksec"><p class="mut">No notifications yet. Use “A new notification” under the scene.</p></div>';
  return '<div class="ksec">' + S.history.map(function (h) {
    return '<div class="kh">' + faceSVG({ mark: h.mark, size: 22 }) + '<div><b>' + esc(h.title) + '</b><span>' + esc(h.text) + '</span></div><time>' + h.time + '</time></div>';
  }).join('') + '</div>';
}

function kitBodyC(body) {
  var h = health(), banner = '';
  if (h.kind === 'fail') banner = '<div class="kban fail">' + esc(h.text) + '<button class="kb main" data-id="retry">Try again</button></div>';
  else if (h.kind === 'upd') banner = '<div class="kban upd">' + esc(h.text) + (S.update === 'ready' ? '<button class="kb main" data-id="update">Restart to update</button>' : '') + '</div>';
  else if (h.kind === 'off') banner = '<div class="kban off">' + esc(h.text) + '</div>';
  body.innerHTML = banner + '<div class="ktabs">' + kitTab('apps') + kitTab('service') + kitTab('activity') + '</div>' +
    '<div class="kbody">' + (S.tab === 'apps' ? S.apps.map(kitApp).join('') : S.tab === 'service' ? kitService() : kitActivity()) + '</div>';
  body.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  body.addEventListener('click', function (e) {
    var tb = e.target.closest ? e.target.closest('[data-tab]') : null;
    if (tb) { S.tab = tb.getAttribute('data-tab'); render(); return; }
    var t = e.target.closest ? e.target.closest('[data-id]') : null;
    if (!t || t.disabled) return;
    var id = t.getAttribute('data-id');
    wire('note', 'Desktop Kit page → service: POST /kit/act {"id":"' + id + '"} (the same handler the tray host\'s click lines reach)');
    act(id);
  });
}

CHOICE = {
  hint: 'Left-click the Desktop Kit icon (teal tile at the bottom right): the Desktop Kit app opens in its own window. Right-click it: a short menu. The taskbar shows the window like any app.',
  icons: function () {
    return [{
      key: 'kit', mark: 'kit', n: total(), health: health().kind, tip: kitTip(),
      menu: function () { return shortMenu('Open Desktop Kit'); },
      left: function () { wire('host', { app: 'kit', click: 'open' }); wire('note', 'the service opens its own page: chrome --app=http://127.0.0.1:<port>/kit'); openKitWindow(); render(); }
    }];
  },
  act: function (id) { if (id === 'kit') openKitWindow(); },
  kitBody: kitBodyC,
  balloon: function (a) { return { key: 'kit', mark: 'kit', n: total(), health: health().kind, title: a.name + ': 1 new', text: a.balloon }; },
  faces: faceSet,
  bind: function () { }
};
