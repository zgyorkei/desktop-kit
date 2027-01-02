/* Menu pieces shared by the choices. Texts are the tray's own wording where the tray has one (tray.ts: "Open <name>",
   "Changes waiting for the desktop: N", "Pause timed jobs", "Start with Windows", "Restart to update", "Exit"). */

function appItems(a, sections) {
  var items = [];
  if (a.exited) {
    items.push({ t: 'Open ' + a.name + ' (brings it back)', id: 'open:' + a.id, b: true });
    return items;
  }
  items.push({ t: 'Open ' + a.name, id: 'open:' + a.id, b: true });
  a.actions.forEach(function (q) { items.push({ t: q.t, id: 'qa:' + a.id + ':' + q.id }); });
  a.entries.forEach(function (e) { items.push({ t: e.t, id: 'svc:' + a.id + ':' + e.id, c: e.c }); });
  items.push({ t: 'Changes waiting for the desktop: ' + a.pending, id: 'pending:' + a.id, d: !a.pending });
  items.push({ t: 'Pause timed jobs', id: 'pause:' + a.id, c: a.paused });
  items.push({ t: sections ? 'Exit ' + a.name : 'Exit', id: 'exit:' + a.id });
  return items;
}

/* The service's health as menu lines: new in every choice (today's tray knows only "Restart to update"). */
function healthItems() {
  var h = health(), items = [{ t: 'Desktop Kit: ' + h.text, d: true, b: true, id: 'health' }];
  if (S.failed && !appBy('brickbudget').exited) items.push({ t: 'Try bb-prices again (could not reach the shop)', id: 'retry' });
  if (S.update === 'ready') items.push({ t: 'Restart to update', id: 'update', b: true });
  else if (S.update === 'waiting') items.push({ t: 'Restarting when the running jobs finish...', id: 'update', d: true });
  else if (S.update === 'restarting') items.push({ t: 'Restarting...', id: 'update', d: true });
  return items;
}

function allPaused() { return running().length > 0 && running().every(function (a) { return a.paused; }); }

/* The faces strip for a kit icon that carries the total: the same icon in the states the brief lists. */
function faceSet() {
  var out = [], snap = clone({ apps: S.apps, failed: S.failed, update: S.update });
  var one = function (cap, mut) {
    var keep = { apps: S.apps, failed: S.failed, update: S.update };
    S.apps = clone(snap.apps); S.failed = false; S.update = 'none';
    mut();
    out.push({ cap: cap, mark: 'kit', n: total(), health: health().kind, tip: kitTip() });
    S.apps = keep.apps; S.failed = keep.failed; S.update = keep.update;
  };
  one('Quiet', function () { S.apps.forEach(function (a) { a.page = 0; a.svc = 0; }); });
  one('News in 3 apps', function () { });
  one('Over 99', function () { S.apps[1].page = 120; });
  one('A module failed', function () { S.failed = true; });
  one('Update ready', function () { S.update = 'ready'; });
  one('All apps exited', function () { S.apps.forEach(function (a) { a.exited = true; }); });
  return out;
}

/* A short menu (B and C): Open for each app, the health, the all-apps controls. */
function shortMenu(firstText) {
  var items = [{ t: firstText, id: 'kit', b: true }, { sep: true }];
  S.apps.forEach(function (a) { items.push({ t: 'Open ' + a.name, id: 'open:' + a.id, hint: a.exited ? 'exited' : (cnt(a) ? cnt(a) + ' new' : '') }); });
  var h = healthItems();
  items.push({ sep: true });
  h.forEach(function (i) { items.push(i); });
  items.push({ sep: true });
  items.push({ t: 'Pause timed jobs: all apps', id: 'pause:*', c: allPaused() });
  items.push({ t: 'Start with Windows', id: 'autostart', c: S.autostart });
  items.push({ sep: true });
  items.push({ t: 'Exit all apps', id: 'exit:*', d: !running().length });
  return items;
}
