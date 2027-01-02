/* Choice D (the hybrid): a Desktop Kit icon for the service (health, no number) next to an icon of an app's own while that
   app has news, or the user keeps it. The app's menu is today's; the kit icon's menu is the service's. */

function failedFor(a) { return S.failed && !a.exited && MODULE_DEFS.some(function (m) { return m.app === a.id && m.fail; }); }
function shownD(a) { return !a.exited && (a.keep || (S.newsIcons && (cnt(a) > 0 || failedFor(a)))); }

function kitTipD() {
  var h = health(), run = running().length;
  var head = 'Desktop Kit: ' + (h.kind ? h.text : 'running, ' + run + ' apps');
  return cut(head, 63);
}

function menuAppD(a) {
  var items = [{ t: 'Open ' + a.name, id: 'open:' + a.id, b: true }];
  a.actions.forEach(function (q) { items.push({ t: q.t, id: 'qa:' + a.id + ':' + q.id }); });
  a.entries.forEach(function (e) { items.push({ t: e.t, id: 'svc:' + a.id + ':' + e.id, c: e.c }); });
  items.push({ t: 'Changes waiting for the desktop: ' + a.pending, id: 'pending:' + a.id, d: !a.pending });
  items.push({ t: 'Pause timed jobs', id: 'pause:' + a.id, c: a.paused });
  items.push({ t: 'Keep this icon', id: 'keep:' + a.id, c: a.keep });
  if (failedFor(a)) { items.push({ sep: true }); items.push({ t: 'Try bb-prices again (could not reach the shop)', id: 'retry' }); }
  if (S.update === 'ready') { items.push({ sep: true }); items.push({ t: 'Restart to update', id: 'update', b: true }); }
  else if (S.update === 'waiting') { items.push({ sep: true }); items.push({ t: 'Restarting when the running jobs finish...', id: 'update', d: true }); }
  items.push({ sep: true });
  items.push({ t: 'Exit', id: 'exit:' + a.id });
  return items;
}

function menuKitD() {
  var items = healthItems();
  items.push({ sep: true });
  S.apps.forEach(function (a) {
    items.push({ t: 'Open ' + a.name + (a.exited ? ' (brings it back)' : ''), id: 'open:' + a.id, hint: a.exited ? 'exited' : (cnt(a) ? cnt(a) + ' new' : '') });
  });
  items.push({ sep: true });
  items.push({ t: 'Show icons of apps with news', id: 'news', c: S.newsIcons });
  items.push({ t: 'Pause timed jobs: all apps', id: 'pause:*', c: allPaused() });
  items.push({ t: 'Start with Windows', id: 'autostart', c: S.autostart });
  items.push({ sep: true });
  items.push({ t: 'Exit all apps', id: 'exit:*', d: !running().length });
  return items;
}

CHOICE = {
  noKitCount: true,
  hint: 'The Desktop Kit icon (teal tile) is always there: health only, no number. An app gets its own icon while it has news: send a notification and watch one appear; “Keep this icon” on its menu pins it.',
  icons: function () {
    var out = [{
      key: 'kit', mark: 'kit', n: 0, health: health().kind, tip: kitTipD(), menu: menuKitD,
      left: function (e) { openMenu(menuKitD(), e, 'kit'); }
    }];
    S.apps.forEach(function (a) {
      out.push({
        key: a.id, mark: a.id, n: cnt(a), health: failedFor(a) ? 'fail' : '', tip: appTip(a), menu: function () { return menuAppD(a); },
        show: shownD(a),
        left: function () { wire('host', { app: a.id, click: 'open' }); act('open:' + a.id); }
      });
    });
    return out;
  },
  act: function (id) {
    var p = id.split(':');
    if (p[0] === 'keep') { var a = appBy(p[1]); a.keep = !a.keep; wire('note', a.name + ': "Keep this icon" ' + (a.keep ? 'on (saved in tray.json; the icon stays at 0 new)' : 'off (the icon goes when it has no news)')); }
    else if (p[0] === 'news') { S.newsIcons = !S.newsIcons; wire('note', 'icons of apps with news ' + (S.newsIcons ? 'on' : 'off: only kept icons show')); }
  },
  /* the balloon comes from the app's own icon while it shows one; the host shows a balloon only on a visible icon, so an
     app without an icon (its news icon switched off) speaks through the kit icon, with its name in the title */
  balloon: function (a) {
    if (shownD(a)) return { key: a.id, mark: a.id, n: cnt(a), health: failedFor(a) ? 'fail' : '', title: a.name + ': 1 new', text: a.balloon };
    return { key: 'kit', mark: 'kit', n: 0, health: health().kind, title: a.name + ': 1 new', text: a.balloon };
  },
  faces: function () {
    var out = [];
    var snap = clone({ apps: S.apps, failed: S.failed, update: S.update });
    var keep = { apps: S.apps, failed: S.failed, update: S.update };
    function one(cap, mark, n, h, tip) { out.push({ cap: cap, mark: mark, n: n, health: h, tip: tip }); }
    S.apps = clone(snap.apps); S.failed = false; S.update = 'none';
    one('Kit, running', 'kit', 0, '', kitTipD());
    S.failed = true; one('Kit, module failed', 'kit', 0, 'fail', kitTipD());
    S.failed = false; S.update = 'ready'; one('Kit, update ready', 'kit', 0, 'upd', kitTipD());
    S.update = 'none';
    S.apps.forEach(function (a) { a.page = 0; a.svc = 0; }); S.apps[1].page = 3;
    one('BrickBudget, 3 new', 'brickbudget', 3, '', appTip(S.apps[1]));
    S.failed = true; one('BrickBudget, module failed', 'brickbudget', 3, 'fail', appTip(S.apps[1]));
    S.failed = false; S.apps[1].page = 120; one('Over 99', 'brickbudget', 120, '', appTip(S.apps[1]));
    S.apps = keep.apps; S.failed = keep.failed; S.update = keep.update;
    return out;
  },
  bind: function () { }
};
