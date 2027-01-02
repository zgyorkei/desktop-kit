/* Choice A: one icon, one menu with a section for each app. */

function appHeader(a) {
  var n = cnt(a), bits = [];
  if (a.exited) return a.name + ' · exited';
  bits.push(n ? n + ' new' : 'nothing new');
  if (a.paused) bits.push('paused');
  return a.name + ' · ' + bits.join(' · ');
}

function menuA() {
  var items = healthItems();
  S.apps.forEach(function (a) {
    items.push({ sep: true });
    if (S.layout === 'sections') {
      items.push({ t: appHeader(a), d: true, b: true, id: 'hd:' + a.id });
      var st = a.status || a.svcStatus;
      if (st && !a.exited) items.push({ t: '    ' + st, d: true, id: 'st:' + a.id });
      appItems(a, true).forEach(function (i) { items.push(i); });
    } else {
      items.push({ t: a.name, hint: a.exited ? 'exited' : (cnt(a) ? cnt(a) + ' new' : ''), sub: appItems(a, false), id: 'sub:' + a.id });
    }
  });
  items.push({ sep: true });
  items.push({ t: 'Pause timed jobs: all apps', id: 'pause:*', c: allPaused() });
  items.push({ t: 'Start with Windows', id: 'autostart', c: S.autostart });
  items.push({ sep: true });
  items.push({ t: 'Exit all apps', id: 'exit:*', d: !running().length });
  return items;
}

CHOICE = {
  hint: 'Hover the Desktop Kit icon (the teal tile at the bottom right) for its tooltip, click it, or right-click it. Use the panel under the scene: a failed module, an update, a new notification.',
  icons: function () {
    return [{
      key: 'kit', mark: 'kit', n: total(), health: health().kind, tip: kitTip(), menu: menuA,
      left: function (e) {
        if (S.leftMode === 'most') {
          var best = null;
          running().forEach(function (a) { if (cnt(a) > 0 && (!best || cnt(a) > cnt(best))) best = a; });
          if (best) { wire('host', { app: 'kit', click: 'open:' + best.id }); act('open:' + best.id); return; }
        }
        openMenu(menuA(), e, 'kit');
      }
    }];
  },
  balloon: function (a) { return { key: 'kit', mark: 'kit', n: total(), health: health().kind, title: a.name + ': 1 new', text: a.balloon }; },
  faces: faceSet,
  bind: function () {
    qsa('input[name=layout]').forEach(function (r) { r.addEventListener('change', function () { S.layout = r.value; closeMenu(); render(); }); });
    qsa('input[name=left]').forEach(function (r) { r.addEventListener('change', function () { S.leftMode = r.value; }); });
  }
};
