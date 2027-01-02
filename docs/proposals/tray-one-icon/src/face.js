/* The sample data and the icon faces, shared by every page (and by gen.mjs for the index page's thumbnails).
   Sample numbers and entries only: the real ones come from each app's page and its services. */

var APP_DEFS = [
  { id: 'blokai', name: 'BLOK.AI', page: 1, svc: 0, pending: 0, status: '', svcStatus: '',
    actions: [{ id: 'new', t: 'New block' }],
    entries: [],
    balloon: 'A block you follow has a new result.' },
  { id: 'brickbudget', name: 'BrickBudget', page: 2, svc: 1, pending: 2, status: '', svcStatus: 'checking wishlist prices',
    actions: [{ id: 'deals', t: 'Open the deals' }, { id: 'wishlist', t: 'Wishlist' }],
    entries: [{ id: 'bb-prices:check', t: 'Check prices now' }, { id: 'bb-prices:auto', t: 'Check automatically', c: true }],
    balloon: 'Set 75192 is 12% cheaper at a shop you watch.' },
  { id: 'lego-tracker', name: 'Brick Tracker', page: 0, svc: 0, pending: 0, status: '57 sets in Firebase, prices 1 Dec, 04:02', svcStatus: '',
    actions: [{ id: 'deals', t: 'Deals' }, { id: 'collection', t: 'Collection' }],
    entries: [{ id: 'lt-backup:now', t: 'Back up now' }, { id: 'lt-prices:now', t: 'Refresh prices now' }],
    balloon: 'Prices refreshed: 3 sets changed.' },
  { id: 'smakmal', name: 'SmakMål', page: 1, svc: 0, pending: 0, status: '', svcStatus: '',
    actions: [{ id: 'today', t: "Today's menu" }],
    entries: [{ id: 'sm-reminders:on', t: 'Reminders every 15 minutes', c: true }],
    balloon: 'Time to plan tomorrow’s dinner.' },
  { id: 'rawe-ceek', name: 'Rawe Ceek', page: 0, svc: 0, pending: 0, status: '', svcStatus: '',
    actions: [{ id: 'calendar', t: 'Race calendar' }, { id: 'standings', t: 'Standings' }],
    entries: [{ id: 'rc-sync:now', t: 'Sync data now' }],
    balloon: 'New results: round 4 is in.' }
];

/* The service's modules as /health lists them (sample). */
var MODULE_DEFS = [
  { name: 'bb-prices', app: 'brickbudget', kind: 'leased', fail: 'could not reach the shop (timeout)' },
  { name: 'lt-prices', app: 'lego-tracker', kind: 'leased', fail: '' },
  { name: 'lt-backup', app: 'lego-tracker', kind: 'local', fail: '' },
  { name: 'lt-lookup', app: 'lego-tracker', kind: 'local', fail: '' },
  { name: 'sm-reminders', app: 'smakmal', kind: 'leased', fail: '' },
  { name: 'sm-claude', app: 'smakmal', kind: 'local', fail: '' },
  { name: 'rc-sync', app: 'rawe-ceek', kind: 'leased', fail: '' }
];

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

/* What the host draws: a 32 px face, with the red count pill at the top right (the host's own algorithm: 19 px high, at
   least 19 and at most 32 wide, a white ring) and, new in every choice, a small health mark at the bottom right. */
function badgeLabel(n) { return n > 99 ? '99+' : (n > 0 ? String(n) : ''); }

function tileInner(mark) {
  var w = '#fff';
  switch (mark) {
    case 'kit':
      return '<rect x="1" y="1" width="30" height="30" rx="7" fill="#0f766e"/>' +
        '<rect x="6" y="6" width="9" height="9" rx="2" fill="' + w + '"/><rect x="17" y="6" width="9" height="9" rx="2" fill="#99f6e4"/>' +
        '<rect x="6" y="17" width="9" height="9" rx="2" fill="' + w + '"/><rect x="17" y="17" width="9" height="9" rx="2" fill="' + w + '"/>';
    case 'blokai':
      var g = '<rect x="1" y="1" width="30" height="30" rx="7" fill="#6d4aff"/>';
      for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) g += '<rect x="' + (7 + c * 7) + '" y="' + (7 + r * 7) + '" width="5" height="5" rx="1" fill="' + (r === 1 && c === 1 ? '#fde047' : w) + '"/>';
      return g;
    case 'brickbudget':
      return '<rect x="1" y="1" width="30" height="30" rx="7" fill="#dc2626"/><rect x="5" y="13" width="22" height="12" rx="2" fill="' + w + '"/>' +
        '<circle cx="10" cy="10" r="3" fill="' + w + '"/><circle cx="16" cy="10" r="3" fill="' + w + '"/><circle cx="22" cy="10" r="3" fill="' + w + '"/>';
    case 'lego-tracker':
      return '<rect x="1" y="1" width="30" height="30" rx="7" fill="#2563eb"/><rect x="5" y="13" width="22" height="12" rx="2" fill="' + w + '"/>' +
        '<circle cx="10" cy="10" r="3" fill="' + w + '"/><circle cx="16" cy="10" r="3" fill="' + w + '"/><circle cx="22" cy="10" r="3" fill="' + w + '"/>' +
        '<path d="M10 19l4 3 8-6" stroke="#2563eb" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    case 'smakmal':
      return '<rect x="1" y="1" width="30" height="30" rx="7" fill="#ea580c"/><text x="16" y="23.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="700" font-size="20" fill="' + w + '">S</text>';
    case 'rawe-ceek':
      var f = '<rect x="1" y="1" width="30" height="30" rx="7" fill="#111827"/>';
      for (var rr = 0; rr < 4; rr++) for (var cc = 0; cc < 4; cc++) f += '<rect x="' + (6 + cc * 5) + '" y="' + (6 + rr * 5) + '" width="5" height="5" fill="' + ((rr + cc) % 2 ? '#9ca3af' : w) + '"/>';
      return f;
  }
  return '<rect x="1" y="1" width="30" height="30" rx="7" fill="#475569"/>';
}

/* o: { mark, n, health: ''|'fail'|'upd'|'off', size } */
function faceSVG(o) {
  var size = o.size || 16;
  var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="' + size + '" height="' + size + '" style="display:block">';
  s += '<g' + (o.health === 'off' ? ' opacity=".4"' : '') + '>' + tileInner(o.mark) + '</g>';
  var lab = badgeLabel(o.n || 0);
  if (lab) {
    var tw = 0;
    for (var i = 0; i < lab.length; i++) tw += lab[i] === '+' ? 8.2 : 7.4;
    var w = Math.min(32, Math.max(19, Math.ceil(tw) + 8)), x = 32 - w;
    s += '<rect x="' + x + '" y="0" width="' + w + '" height="19" rx="9.5" fill="#fff"/>' +
      '<rect x="' + (x + 1) + '" y="1" width="' + (w - 2) + '" height="17" rx="8.5" fill="#e81123"/>' +
      '<text x="' + (x + w / 2) + '" y="13.6" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="700" font-size="13" fill="#fff">' + esc(lab) + '</text>';
  }
  if (o.health === 'fail' || o.health === 'upd' || o.health === 'off') {
    var col = o.health === 'fail' ? '#b91c1c' : o.health === 'upd' ? '#f59e0b' : '#6b7280';
    s += '<circle cx="24.5" cy="24.5" r="7.2" fill="#fff"/><circle cx="24.5" cy="24.5" r="5.9" fill="' + col + '"/>';
    if (o.health === 'fail') s += '<rect x="23.6" y="20.4" width="1.9" height="5.2" rx=".9" fill="#fff"/><circle cx="24.55" cy="27.8" r="1.1" fill="#fff"/>';
    if (o.health === 'upd') s += '<path d="M24.5 28V21.6M21.7 24.2l2.8-2.8 2.8 2.8" stroke="#fff" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    if (o.health === 'off') s += '<rect x="21.5" y="23.6" width="6" height="1.9" rx=".9" fill="#fff"/>';
  }
  return s + '</svg>';
}
