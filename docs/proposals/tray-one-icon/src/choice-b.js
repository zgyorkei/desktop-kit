/* Choice B: one icon, a left click opens a flyout panel above the tray (a borderless dark form the host draws). */

function closePanelB() {
  S.panelOpen = false;
  var p = $('panel');
  if (p && p.parentNode) p.parentNode.removeChild(p);
}

function panelCard(a) {
  var n = cnt(a), st = a.status || a.svcStatus;
  if (a.exited) {
    return '<div class="pc off"><div class="pr">' + faceSVG({ mark: a.id, size: 24 }) + '<div class="pn"><b>' + esc(a.name) + '</b><span>exited: no icon, no jobs</span></div>' +
      '<button class="pb main" data-id="open:' + a.id + '">Open (brings it back)</button></div></div>';
  }
  var chips = a.actions.map(function (q) { return '<button class="pb" data-id="qa:' + a.id + ':' + q.id + '">' + esc(q.t) + '</button>'; }).join('') +
    a.entries.map(function (e) { return '<button class="pb' + (e.c ? ' on' : '') + '" data-id="svc:' + a.id + ':' + e.id + '">' + (e.c === undefined ? '' : (e.c ? '✓ ' : '○ ')) + esc(e.t) + '</button>'; }).join('');
  return '<div class="pc"><div class="pr">' + faceSVG({ mark: a.id, n: n, size: 24 }) +
    '<div class="pn"><b>' + esc(a.name) + (a.paused ? ' <i>paused</i>' : '') + '</b><span>' + esc(st ? st : (n ? n + ' new' : 'nothing new')) + (a.pending ? ' · ' + a.pending + ' changes waiting' : '') + '</span></div>' +
    '<button class="pb main" data-id="open:' + a.id + '">Open</button></div>' +
    '<div class="pchips">' + chips + '</div>' +
    '<div class="pfoot"><label class="sw"><input type="checkbox" data-id="pause:' + a.id + '"' + (a.paused ? ' checked' : '') + '><i></i>Pause timed jobs</label>' +
    '<button class="pb warn" data-id="exit:' + a.id + '">Exit ' + esc(a.name) + '</button></div></div>';
}

function renderPanel() {
  var old = $('panel'), keep = 0;
  if (old) { var b0 = old.querySelector('.pbody'); if (b0) keep = b0.scrollTop; old.parentNode.removeChild(old); }
  if (!S.panelOpen) return;
  var h = health(), act2 = '';
  if (S.failed && !appBy('brickbudget').exited) act2 = '<button class="pb main" data-id="retry">Try again</button>';
  else if (S.update === 'ready') act2 = '<button class="pb main" data-id="update">Restart to update</button>';
  else if (S.update === 'waiting' || S.update === 'restarting') act2 = '<button class="pb" disabled>' + (S.update === 'waiting' ? 'Restarting after the jobs...' : 'Restarting...') + '</button>';
  var p = el('div', 'panel');
  p.id = 'panel';
  p.innerHTML =
    '<div class="phead">' + faceSVG({ mark: 'kit', n: total(), health: h.kind, size: 30 }) +
    '<div class="pn"><b>Desktop Kit</b><span class="hl ' + (h.kind || 'ok') + '">' + esc(h.text) + '</span></div>' + act2 + '</div>' +
    '<div class="pbody">' + S.apps.map(panelCard).join('') + '</div>' +
    '<div class="pbottom"><button class="pb" data-id="pause:*">' + (allPaused() ? 'Resume all' : 'Pause all') + '</button>' +
    '<label class="sw"><input type="checkbox" data-id="autostart"' + (S.autostart ? ' checked' : '') + '><i></i>Start with Windows</label>' +
    '<span class="sp2"></span><button class="pb warn" data-id="exit:*"' + (running().length ? '' : ' disabled') + '>Exit all apps</button></div>';
  p.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  p.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-id]') : null;
    if (!t || t.disabled) return;
    var id = t.getAttribute('data-id');
    wire('host', { app: 'kit', click: id });
    act(id);
  });
  $('layer').appendChild(p);
  p.querySelector('.pbody').scrollTop = keep;
}

CHOICE = {
  hint: 'Left-click the Desktop Kit icon (teal tile at the bottom right): the flyout panel opens above the tray. Right-click it: a short menu. Use the panel under the scene to fail a module, ready an update, or send a notification.',
  icons: function () {
    return [{
      key: 'kit', mark: 'kit', n: total(), health: health().kind, tip: kitTip(),
      menu: function () { return shortMenu('Open the Desktop Kit panel'); },
      left: function () {
        if (S.panelOpen) { closePanelB(); return; }
        S.panelOpen = true;
        wire('host', { app: 'kit', click: 'panel' });
        wire('svc', { panel: { apps: S.apps.length, health: health().kind || 'ok' } });
        renderPanel();
      }
    }];
  },
  act: function (id) { if (id === 'kit') S.panelOpen = true; },
  closePanel: closePanelB,
  afterRender: renderPanel,
  balloon: function (a) { return { key: 'kit', mark: 'kit', n: total(), health: health().kind, title: a.name + ': 1 new', text: a.balloon }; },
  faces: faceSet,
  bind: function () { }
};
