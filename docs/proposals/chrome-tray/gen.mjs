// Builds the four tray proposals and the index (CHROME.TRAY.DESIGN). Run: node gen.mjs  (from this folder).
// Pure text out: each page is self-contained (inline CSS and script, inline icons, no outside request).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const lt = fs.readFileSync(process.env.LT_ICON, 'base64');

// The apps' real icons (BrickBudget: electron/icons/tray.svg and icon.svg; Brick Tracker: public/icons/icon-192.png;
// SmakMal: public/chef-small.svg and icon-192.png's chef).
const BB_TRAY = '<svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg"><g transform="translate(128 128) scale(1.04) translate(-128 -128)"><g stroke="#5A3F00" stroke-width="9"><circle cx="76" cy="76" r="48" fill="#FFD84D"/><circle cx="180" cy="76" r="48" fill="#FFD84D"/><circle cx="76" cy="180" r="48" fill="#FFD84D"/><circle cx="180" cy="180" r="48" fill="#16A34A"/></g></g></svg>';
const BB_APP = '<svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg"><rect width="256" height="256" rx="56" fill="#FFC81A"/><g transform="translate(128 128) scale(.92) translate(-128 -128)"><circle cx="88" cy="88" r="38" fill="#E2A200"/><circle cx="88" cy="84" r="34" fill="#FFE680" stroke="#E2A200" stroke-width="4"/><circle cx="168" cy="88" r="38" fill="#E2A200"/><circle cx="168" cy="84" r="34" fill="#FFE680" stroke="#E2A200" stroke-width="4"/><circle cx="88" cy="168" r="38" fill="#E2A200"/><circle cx="88" cy="164" r="34" fill="#FFE680" stroke="#E2A200" stroke-width="4"/><circle cx="168" cy="164" r="40" fill="#0B5A2A"/><circle cx="168" cy="160" r="36" fill="#16A34A"/><text x="168" y="178" text-anchor="middle" font-family="Segoe UI,Arial" font-weight="700" font-size="52" fill="#fff">$</text></g></svg>';
const LT = `<img alt="" src="data:image/png;base64,${lt}">`;
const SM = '<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="33.5" r="12.5" stroke="#B07D35" stroke-width="3.5" stroke-linejoin="round" fill="#F7E6C4"/><circle cx="19.5" cy="31.5" r="2.4" fill="#4F3510"/><circle cx="28.5" cy="31.5" r="2.4" fill="#4F3510"/><path d="M19.5 37Q24 41 28.5 37" stroke="#4F3510" stroke-width="2.4" stroke-linecap="round" fill="none"/><path d="M9 21C4 20 3 12 8 10C8 4 15 2 19 6C21 2 27 2 29 6C33 2 40 4 40 10C45 12 44 20 39 21Z" stroke="#8A8A8A" stroke-width="3.5" stroke-linejoin="round" fill="#FFFFFF"/><rect x="10" y="18.5" width="28" height="7" rx="2" stroke="#8A8A8A" stroke-width="3.5" stroke-linejoin="round" fill="#FFFFFF"/></svg>';
// The shared icon: the three marks in a 2 x 2 grid (the fourth cell empty), drawn small enough to read at 16 px.
const SHARED = `<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><rect width="32" height="32" rx="7" fill="#2b2f3a"/><circle cx="10" cy="10" r="5" fill="#FFD84D" stroke="#5A3F00" stroke-width="1.2"/><circle cx="22" cy="10" r="5" fill="#E24A3B" stroke="#7a1d14" stroke-width="1.2"/><circle cx="10" cy="22" r="5" fill="#F7E6C4" stroke="#B07D35" stroke-width="1.2"/><circle cx="22" cy="22" r="5" fill="#16A34A" stroke="#0B5A2A" stroke-width="1.2"/></svg>`;

const APPS = [
  { id: 'bb', name: 'BrickBudget', icon: BB_TRAY, appIcon: BB_APP, today: 'Electron today: tray icon, click opens the app, menu: Open, Check wishlist prices now, Check prices automatically, Keep running when closed, Start with Windows, Quit. Tooltip: "BrickBudget - checking wishlist prices".',
    actions: ['Add expense', 'Add joint expense', 'Add wishlist item'], count: 'new films, deals and magazines', n: 5, pend: 1 },
  { id: 'lt', name: 'Brick Tracker', icon: LT, appIcon: LT, today: 'Electron today: tray icon, menu: Open Brick Tracker, Settings, Start with Windows, Quit. Tooltip follows the sync state ("Brick Tracker: 3 changes waiting").',
    actions: ['Track a set', 'Log a purchase', 'Refresh planned prices'], count: 'price drops and set alerts', n: 3, pend: 3 },
  { id: 'sm', name: 'SmakMal', icon: SM, appIcon: SM, today: 'Electron today: no tray (the window is plain, X quits). The tray is new for SmakMal. Its quick actions here are placeholders, to be matched with its manifest.',
    actions: ['Add a recipe', 'Today\'s meal plan'], count: 'meal plan reminders', n: 0, pend: 0 },
];

const HELPER_Q = {
  key: 'helper', title: 'How does the service draw the tray icon on Windows?',
  help: 'The Node service has no window system of its own. Rules on this machine: no freshly packaged or unsigned exe, no downloaded unsigned native binary, no -EncodedCommand, no script file written to disk. A count on the icon is drawn the same way in every option that can draw (a 16 px bitmap with the number, cached per count 1 to 99, "99+" above), and it is compatible with SKB\'s tray (src/tray.ts: same host, a `tip`/`icon` line to its stdin).',
  options: [
    { id: 'ps', rec: true, label: 'Windows\' signed PowerShell with a NotifyIcon, script fed over stdin (what SKB already does)',
      why: 'Proven here (SKB src/tray.ts): signed System32 powershell.exe, hidden, -STA, the script on stdin with -Command -, JSON lines both ways, no Add-Type compile, no -EncodedCommand, restarts when Explorer restarts, ends when the service ends. Nothing new to sign or install. Cost: a PowerShell process per tray (about 40 MB), one host can serve all the icons (one NotifyIcon each). The count bitmap is drawn with System.Drawing in the same script. Recommended: also lets CHROME.SERVICE and SKB.V1.TRAY share one small module.' },
    { id: 'electron', label: 'A tray-only process on the signed Electron runtime the apps already use',
      why: 'Signed, rich menus and badge drawing (nativeImage). A step back from CHROME.RETIRE: the Electron runtime stays installed (about 250 MB) only to draw an icon, with a second JS runtime and its updates. No exe is freshly packaged if it runs the existing runtime with a main script, but it is the heaviest option.' },
    { id: 'ffi', label: 'Call Shell_NotifyIcon through a native FFI addon (koffi or ffi-napi)',
      why: 'No window message loop in Node, and the addon ships as a downloaded unsigned .node binary: refused by the machine\'s rule. Listed only to rule it out.' },
    { id: 'systray2', label: 'systray2 (a prebuilt Go binary)',
      why: 'Refused: a downloaded unsigned native binary. Listed only to rule it out.' },
    { id: 'badgeonly', label: 'No tray: rely on the Chrome app\'s own taskbar badge (navigator.setAppBadge) and Windows toasts',
      why: 'Fully supported and nothing to run, but it works only while the window exists: it cannot show anything after X, so it does not meet "a tray icon when X is pressed". Keep it as the fallback for when the tray is off.' },
  ],
};

const LEARN = {
  closed: 'How the service learns that a window closed: each Chrome app keeps a connection to the service on 127.0.0.1 (a WebSocket, reconnecting) while it is open; when the connection drops, the service shows the icon. Chrome\'s Local Network Access: an https page reaching 127.0.0.1 is a "public to local" request, so the service must answer the preflight (Access-Control-Allow-Origin with the app\'s exact origin and Access-Control-Allow-Private-Network: true) and the user allows "Local network access" once per app, kept for the installed app. A fallback that needs no permission: the service looks for the app window by its title (as SKB does with UI Automation, 1 to 3 s a look, every 5 s).',
  counts: 'Where the counts come from while no window is open: the service\'s own timed jobs (BrickBudget: the CHROME.BADGE count of new films, deals and magazines; prices and alerts for Brick Tracker), else the count each app reported last, which the service keeps in its state file and marks "as of" its time.',
};

const COMMON_FOOT = 'No code is changed in this item: these are pictures of the choice. Windows 11 keeps a new tray icon under the ^ until the user drags it onto the taskbar (SKB\'s tooltip hint says so); the mock shows the icon on the taskbar side.';

const PAGES = [
  {
    file: 'a-icon-per-app-when-closed.html', letter: 'A', name: 'One icon per app, shown when its window is closed',
    tag: 'Closest to what the user said: press X, the app\'s icon appears, with its number.',
    per: 'app', when: 'closed', count: 'number', left: 'open',
    summary: ['Three icons at most, one per app: each appears the moment that app\'s window closes and goes when it opens again.', 'The count is a red number on the icon (1 to 99, 99+).', 'Left click opens the app (focuses it if open); right click: its quick actions and its chores.'],
    menu: (a) => [
      { t: `Open ${a.name}`, bold: true, r: `Opens the ${a.name} Chrome app, or focuses its window when open` },
      { sep: 1 }, ...a.actions.map((x) => ({ t: x, r: `${x}: runs in the open window, or opens the app on it (one window)` })), { sep: 1 },
      { t: `Changes waiting for the desktop: ${a.pend}`, dis: !a.pend, r: 'Shows the changes the desktop side has not taken yet' },
      { t: 'Pause timed jobs', chk: 1, r: 'Pauses this app\'s timed jobs in the service (price checks and the like)' },
      { sep: 1 }, { t: 'Hide this icon until next close', r: 'Hides the icon until the window is closed again' },
    ],
    tip: (a, s) => `${a.name}: ${s.n} new${s.n ? '' : ' (none)'}${s.pend ? `, ${s.pend} changes waiting` : ''}`,
    qs: [
      { key: 'shape', title: 'One icon per app, or the one shared icon?', help: 'Here: per app. A separate icon gives each its own number and a one-click open; three icons use more of the tray.',
        options: [{ id: 'per', rec: true, label: 'Per app (this page)', why: 'Each app\'s identity and count at a glance; matches the user\'s sentence and the Electron apps today.' }, { id: 'shared', label: 'One shared icon (see B and D)', why: 'One tray slot, counts in the menu.' }] },
      { key: 'when', title: 'When does the icon show?', help: 'Here: only while that app\'s window is closed.',
        options: [{ id: 'closed', rec: true, label: 'Only while the window is closed', why: 'Exactly "a tray icon when X is pressed". Needs the window-closed signal (connection drop).' }, { id: 'always', label: 'Always while the service runs (see B and C)', why: 'No dependence on the signal; the tray is always the same.' }, { id: 'closedOrWaiting', label: 'While closed, or open but with something new', why: 'Hides only when you are looking at the app with nothing new.' }] },
      { key: 'menu', title: 'What goes in the right-click menu?', help: 'Pick what belongs there (comment for more).',
        options: [{ id: 'full', rec: true, label: 'Open, quick actions, changes waiting, pause timed jobs, hide, no Quit', why: 'No Quit per app: the service quits from SKB or the Start menu.' }, { id: 'quit', label: 'Same plus Quit the service', why: 'One click from the tray, but it ends every app\'s jobs.' }, { id: 'small', label: 'Only Open and Pause timed jobs', why: 'Smallest, nothing to misclick.' }] },
    ],
  },
  {
    file: 'b-one-shared-icon-always.html', letter: 'B', name: 'One shared icon, always there, total count on it',
    tag: 'The service owns one tray icon for all three apps; it never depends on a window signal.',
    per: 'shared', when: 'always', count: 'number', left: 'busiest',
    summary: ['One icon for the service, always shown while it runs (the three marks in a grid), with the total of all three counts as a red number.', 'Tooltip lists each app\'s count; left click opens the app with the most waiting (if none, the menu).', 'Right click: each app as a section (open, count, quick actions), the changes waiting, pause timed jobs, Quit the service.'],
    menu: null,
    tip: null,
    qs: [
      { key: 'left', title: 'What does a left click do on the shared icon?', help: 'Here: opens the app with the most waiting.',
        options: [{ id: 'busiest', rec: true, label: 'Open the app with the most waiting (the menu when none)', why: 'One click does the useful thing; the menu is one right click away.' }, { id: 'menu', label: 'Show the same menu as a right click', why: 'Predictable, one more click to open an app.' }, { id: 'last', label: 'Open the app closed last', why: 'Matches "I pressed X, now bring it back".' }] },
      { key: 'badge', title: 'The number on the icon: the total, or the largest app?', help: 'Here: the total of all three.',
        options: [{ id: 'total', rec: true, label: 'The total of the three counts', why: 'Simple; the tooltip and menu split it by app.' }, { id: 'max', label: 'The count of the app with most waiting', why: 'Matches what a left click opens.' }, { id: 'none', label: 'No number on the icon (a dot when anything is new)', why: 'Calmer, less exact.' }] },
      { key: 'quit', title: 'Does the menu offer Quit the service, and ask first?', help: 'Quitting the service stops the timed jobs and the counts.',
        options: [{ id: 'ask', rec: true, label: 'Yes, with a Yes/No question naming what stops (as SKB\'s Quit)', why: 'Same behaviour as SKB; no accidental stop.' }, { id: 'noask', label: 'Yes, no question', why: 'Quicker.' }, { id: 'no', label: 'No Quit (stop it from Task Manager or the Start menu)', why: 'Safest for the jobs.' }] },
    ],
  },
  {
    file: 'c-per-app-always-dot.html', letter: 'C', name: 'One icon per app, always there, a dot for news',
    tag: 'The icons stay while the service runs, like the Electron trays did; a calm dot, the number in the tooltip.',
    per: 'app', when: 'always', count: 'dot', left: 'open',
    summary: ['Three icons, always shown while the service runs (also while the window is open; then a click just focuses it).', 'A dot (not a number) marks something new; the exact number is in the tooltip.', 'Short right-click menu: Open, changes waiting, pause timed jobs.'],
    menu: (a) => [
      { t: `Open ${a.name}`, bold: true, r: `Opens the ${a.name} Chrome app, or focuses its window when open` },
      { t: `Changes waiting for the desktop: ${a.pend}`, dis: !a.pend, r: 'Shows the changes the desktop side has not taken yet' },
      { sep: 1 }, { t: 'Pause timed jobs', chk: 1, r: 'Pauses this app\'s timed jobs in the service' },
    ],
    tip: (a, s) => `${a.name}: ${s.n} new${s.pend ? `, ${s.pend} changes waiting` : ''}${s.open ? ' (open)' : ''}`,
    qs: [
      { key: 'always', title: 'Is it right that three icons are always in the tray?', help: 'The tray is a shared space and Windows 11 hides new icons under ^.',
        options: [{ id: 'yes', rec: true, label: 'Yes, always while the service runs (this page)', why: 'Never appears or vanishes; no dependence on the window signal.' }, { id: 'closed', label: 'Only while closed (A)', why: 'The user\'s sentence, taken literally.' }, { id: 'perapp', label: 'Each app\'s own switch in its settings', why: 'The user decides which apps get an icon; one more setting.' }] },
      { key: 'dot', title: 'A dot, a number, or only the tooltip?', help: 'Here: a dot; the number in the tooltip.',
        options: [{ id: 'dot', rec: true, label: 'A dot, the number in the tooltip', why: 'Readable at 16 px, calm, matches a Windows unread mark.' }, { id: 'number', label: 'A number on the icon (A)', why: 'Exact, but crowded at 16 px with two digits.' }, { id: 'tip', label: 'Tooltip only', why: 'Quietest; easy to miss.' }] },
      { key: 'openfocus', title: 'Left click while the window is already open?', help: 'The service can focus the window (UI Automation, as SKB) or ask the app over its connection.',
        options: [{ id: 'focus', rec: true, label: 'Focus it (restore if minimised)', why: 'Never a second window, as the one-window items already ensure.' }, { id: 'nothing', label: 'Do nothing', why: 'Surprising.' }] },
    ],
  },
  {
    file: 'd-shared-icon-tooltip-only.html', letter: 'D', name: 'One shared icon, shown only when it is useful, count in the tooltip',
    tag: 'The quietest: no number on the icon; it is there when an app is closed or something is waiting.',
    per: 'shared', when: 'anyclosed', count: 'tip', left: 'last',
    summary: ['One shared icon that shows only while at least one app window is closed or something waits; with all three open and nothing new it is gone.', 'No mark on the icon: the counts are in the tooltip.', 'Left click opens the app closed last; right click: the apps (open each, with its count), the changes waiting, pause timed jobs.'],
    menu: null, tip: null,
    qs: [
      { key: 'quiet', title: 'Is "no number on the icon" acceptable?', help: 'The user said "it should show the number of notifications".',
        options: [{ id: 'number', rec: true, label: 'No: put the number on the icon (choose A or B instead)', why: 'The user asked for the number, so this page is the quiet extreme, shown for comparison.' }, { id: 'tip', label: 'Yes, tooltip and menu suffice', why: 'A clean tray.' }] },
      { key: 'hide', title: 'May the icon disappear when all apps are open and nothing is new?', help: 'Here: yes.',
        options: [{ id: 'hide', rec: true, label: 'Yes, hide it', why: 'Nothing to say, nothing to show.' }, { id: 'stay', label: 'No, keep it (B)', why: 'A stable place for the menu and for Quit.' }] },
      { key: 'left', title: 'Left click opens which app?', help: 'Here: the one closed last.',
        options: [{ id: 'last', rec: true, label: 'The app closed last', why: 'What the user just pressed X on.' }, { id: 'busiest', label: 'The one with the most waiting', why: 'Most useful news first.' }, { id: 'menu', label: 'A menu', why: 'Always explicit.' }] },
    ],
  },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CSS = `
:root{--bg:#14161c;--panel:#1d2029;--ink:#e8eaf0;--mut:#a3a9b8;--line:#343948;--acc:#ffc81a;--ok:#16a34a;--red:#e5342b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 "Segoe UI",Arial,sans-serif}
main{max-width:980px;margin:0 auto;padding:24px 20px 64px}h1{font-size:24px;margin:.2em 0}h2{font-size:18px;margin:1.6em 0 .4em}
a{color:var(--acc)}.letter{display:inline-block;background:var(--acc);color:#222;font-weight:700;border-radius:6px;padding:0 9px;margin-right:8px}
.tag{color:var(--mut)}ul.sum{margin:.4em 0 0;padding-left:20px}
.stage{background:linear-gradient(135deg,#3d5a80,#293241 60%,#1f2430);border:1px solid var(--line);border-radius:10px;height:340px;position:relative;overflow:hidden;margin:14px 0}
.hint{position:absolute;left:16px;top:12px;color:#d8dde8;font-size:13px;max-width:60%}
.result{position:absolute;left:16px;top:64px;right:16px;background:rgba(20,22,28,.88);border:1px solid var(--line);border-radius:8px;padding:10px 14px;min-height:44px;font-size:14px}
.taskbar{position:absolute;left:0;right:0;bottom:0;height:48px;background:rgba(28,30,38,.96);border-top:1px solid #444a5a;display:flex;align-items:center;justify-content:space-between;padding:0 10px}
.tb-l{display:flex;gap:8px;align-items:center}.tb-app{width:30px;height:30px;border-radius:6px;background:#3a3f50}.tb-app.on{border-bottom:3px solid #6ea8ff}
.tray{display:flex;align-items:center;gap:2px;height:100%}.chev{color:#cfd5e3;padding:0 8px;font-size:12px}
.tico{position:relative;width:32px;height:32px;border-radius:5px;display:flex;align-items:center;justify-content:center;cursor:default;border:0;background:transparent;padding:0}
.tico:hover{background:rgba(255,255,255,.12)}.tico svg,.tico img{width:18px;height:18px}.tico.shared svg{width:20px;height:20px}
.bn{position:absolute;right:1px;bottom:1px;min-width:13px;height:13px;border-radius:7px;background:var(--red);color:#fff;font-size:9px;font-weight:700;line-height:13px;text-align:center;padding:0 2px;border:1px solid #1c1e26}
.bd{position:absolute;right:4px;top:4px;width:9px;height:9px;border-radius:50%;background:var(--red);border:1.5px solid #1c1e26}
.clock{color:#e8eaf0;font-size:12px;text-align:right;padding:0 8px;line-height:1.2}
.tip{position:absolute;display:none;background:#2b2f3a;border:1px solid #4a5066;border-radius:6px;padding:6px 10px;font-size:12.5px;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.5);pointer-events:none;max-width:280px;z-index:5;white-space:pre-line}
.menu{position:absolute;display:none;background:#2b2f3a;border:1px solid #4a5066;border-radius:8px;padding:5px;min-width:270px;box-shadow:0 8px 24px rgba(0,0,0,.55);z-index:6;font-size:13px}
.menu .mi{padding:6px 12px;border-radius:5px;cursor:default;display:flex;gap:8px;align-items:center;color:#f2f4fa}.menu .mi:hover{background:#3d4358}
.menu .mi.dis{color:#7d8498}.menu .mi.b{font-weight:700}.menu .sep{height:1px;background:#444a5e;margin:4px 6px}.menu .hd{padding:4px 12px;color:#9aa1b5;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em}
.menu .ck{width:14px;display:inline-block}.menu .ic{width:16px;height:16px;display:inline-flex}.menu .ic svg,.menu .ic img{width:16px;height:16px}.menu .ct{margin-left:auto;background:var(--red);color:#fff;border-radius:8px;font-size:11px;padding:0 6px}
.ctl{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 16px;display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.ctl h3{margin:0 0 4px;font-size:14px;display:flex;gap:6px;align-items:center}.ctl h3 span.i svg,.ctl h3 span.i img{width:18px;height:18px}.ctl label{display:block;font-size:13px;color:var(--mut)}.ctl input[type=number]{width:60px}
.note{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--acc);border-radius:6px;padding:10px 14px;margin:10px 0;font-size:14px;color:#d4d8e4}
.q{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 18px;margin:14px 0}.q h3{margin:0 0 4px;font-size:16px}.q .help{color:var(--mut);font-size:13.5px;margin:0 0 8px}
.opt{display:block;padding:7px 10px;border:1px solid transparent;border-radius:7px;cursor:pointer}.opt:hover{border-color:var(--line)}.opt .l{font-weight:600}.opt .w{color:var(--mut);font-size:13.5px;margin-left:24px}
.rec{background:var(--ok);color:#fff;font-size:11.5px;border-radius:10px;padding:1px 8px;margin-left:6px;font-weight:700}
textarea{width:100%;min-height:52px;background:#12141a;color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:8px;font:inherit;margin-top:8px}
button.act{background:var(--acc);color:#1b1b1b;border:0;border-radius:7px;padding:9px 16px;font:inherit;font-weight:700;cursor:pointer;margin-right:8px}
pre#out{background:#0e1015;border:1px solid var(--line);border-radius:8px;padding:12px;white-space:pre-wrap;display:none}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 18px}.card h3{margin:0 0 4px}
table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{background:#222633}
`;

// The page's script: state, the tray render, tooltips, menus, the answer copy and save. Plain ES5-ish, no outside call.
function script(cfg) {
  return `
var APPS=${JSON.stringify(APPS.map((a) => ({ id: a.id, name: a.name, actions: a.actions, n: a.n, pend: a.pend })))};
var ICON=${JSON.stringify(Object.fromEntries(APPS.map((a) => [a.id, a.icon])))};
var APPICON=${JSON.stringify(Object.fromEntries(APPS.map((a) => [a.id, a.appIcon])))};
var SHARED=${JSON.stringify(SHARED)};
var CFG=${JSON.stringify({ per: cfg.per, when: cfg.when, count: cfg.count, left: cfg.left, id: cfg.letter })};
var S={};APPS.forEach(function(a){S[a.id]={open:a.id==='sm',n:a.n,pend:a.pend,paused:false,closedAt:a.id==='bb'?2:(a.id==='lt'?1:0)}});
var clock=2;
function $(i){return document.getElementById(i)}
function tipOf(a){var s=S[a.id];return a.name+': '+s.n+' new'+(s.pend?', '+s.pend+' changes waiting':'')+(s.paused?' (timed jobs paused)':'')+(s.open?' (window open)':'')}
function sharedTip(){var t=APPS.map(function(a){return a.name+': '+S[a.id].n+(S[a.id].open?' (open)':'')}).join('\\n');var tot=APPS.reduce(function(x,a){return x+S[a.id].n},0);return 'Brick apps service: '+tot+' new\\n'+t}
function total(){return APPS.reduce(function(x,a){return x+S[a.id].n},0)}
function fmt(n){return n>99?'99+':String(n)}
function mark(n){if(CFG.count==='number')return n?'<span class="bn">'+fmt(n)+'</span>':'';if(CFG.count==='dot')return n?'<span class="bd"></span>':'';return ''}
function visible(a){var s=S[a.id];if(CFG.per!=='app')return true;if(CFG.when==='always')return true;return !s.open}
function sharedVisible(){if(CFG.when==='always')return true;return APPS.some(function(a){return !S[a.id].open})||total()>0}
function render(){var h='';
 if(CFG.per==='app'){APPS.forEach(function(a){if(visible(a)){h+='<button class="tico" data-app="'+a.id+'">'+ICON[a.id]+mark(S[a.id].n)+'</button>'}})}
 else if(sharedVisible()){h+='<button class="tico shared" data-app="all">'+SHARED+mark(total())+'</button>'}
 $('tray').innerHTML=h;
 $('tbapps').innerHTML=APPS.map(function(a){return '<div class="tb-app'+(S[a.id].open?' on':'')+'" style="padding:5px" title="'+a.name+(S[a.id].open?' (open)':'')+'">'+(S[a.id].open?APPICON[a.id]:'')+'</div>'}).join('')+'<div class="tb-app"></div>';
 Array.prototype.forEach.call($('tray').querySelectorAll('.tico'),function(b){
  b.onmouseenter=function(e){showTip(b)};b.onmouseleave=function(){$('tip').style.display='none'};
  b.onclick=function(e){e.stopPropagation();hideMenu();leftClick(b.getAttribute('data-app'))};
  b.oncontextmenu=function(e){e.preventDefault();showMenu(b)};
 });
 var nowOpen=APPS.filter(function(a){return S[a.id].open}).length;
 $('state').textContent=CFG.per==='app'?APPS.map(function(a){return a.name+': '+(visible(a)?'icon shown':'no icon')}).join('; '):(sharedVisible()?'The shared icon is shown ('+(3-nowOpen)+' window(s) closed, '+total()+' new)':'The shared icon is hidden: all windows open and nothing new');
}
function place(el,b,up){var r=b.getBoundingClientRect(),st=$('stage').getBoundingClientRect();el.style.display='block';var w=el.offsetWidth,h=el.offsetHeight;var x=r.left-st.left+r.width/2-w/2;x=Math.max(6,Math.min(x,st.width-w-6));el.style.left=x+'px';el.style.top=(r.top-st.top-h-8)+'px'}
function showTip(b){var id=b.getAttribute('data-app');var a=APPS.filter(function(x){return x.id===id})[0];var t=id==='all'?sharedTip():tipOf(a);if(CFG.count==='tip'&&id!=='all'){}$('tip').textContent=t;place($('tip'),b)}
function hideMenu(){$('menu').style.display='none'}
function setRes(t){$('result').innerHTML=t}
function leftClick(id){
 if(id!=='all'){var a=APPS.filter(function(x){return x.id===id})[0];var s=S[id];setRes('<b>Left click</b>: '+(s.open?'the '+a.name+' window is open, so it is focused (restored if minimised).':'opens the '+a.name+' Chrome app (a new window).')+' The icon '+(CFG.when==='closed'?'goes away while the window is open.':'stays.'));if(CFG.when==='closed'){s.open=true;s.closedAt=0}else{s.open=true}render();return}
 var pick;
 if(CFG.left==='busiest'){pick=APPS.slice().sort(function(a,b){return S[b.id].n-S[a.id].n})[0];if(!S[pick.id].n){setRes('<b>Left click</b>: nothing waiting, so the menu opens.');showMenu($('tray').querySelector('.tico'));return}}
 else if(CFG.left==='last'){pick=APPS.filter(function(a){return !S[a.id].open}).sort(function(a,b){return S[b.id].closedAt-S[a.id].closedAt})[0]||APPS[0]}
 else{setRes('<b>Left click</b>: shows the menu.');showMenu($('tray').querySelector('.tico'));return}
 setRes('<b>Left click</b>: '+(S[pick.id].open?'focuses ':'opens ')+pick.name+(CFG.left==='busiest'?' (the one with the most waiting: '+S[pick.id].n+')':' (the app closed last)')+'.');S[pick.id].open=true;render()}
function mi(o){if(o.sep)return '<div class="sep"></div>';if(o.hd)return '<div class="hd">'+o.hd+'</div>';return '<div class="mi'+(o.dis?' dis':'')+(o.bold?' b':'')+'" data-r="'+(o.r||'').replace(/"/g,'&quot;')+'">'+(o.ic?'<span class="ic">'+o.ic+'</span>':'<span class="ck">'+(o.chk?(o.on?'\\u2713':''):'')+'</span>')+'<span>'+o.t+'</span>'+(o.ct?'<span class="ct">'+o.ct+'</span>':'')+'</div>'}
function menuFor(id){var out=[];
 if(id!=='all'){var a=APPS.filter(function(x){return x.id===id})[0],s=S[id];${cfg.menu ? `out=(${cfg.menu.toString()})(a,s);` : ''}return out.map(function(o){if(o.chk)o.on=s.paused;return o})}
 ${cfg.menuShared || ''}
 return out}
function showMenu(b){var id=b.getAttribute('data-app');var it=menuFor(id);$('menu').innerHTML=it.map(mi).join('');place($('menu'),b);$('tip').style.display='none';
 Array.prototype.forEach.call($('menu').querySelectorAll('.mi'),function(e){e.onclick=function(ev){ev.stopPropagation();if(e.className.indexOf('dis')>-1)return;var r=e.getAttribute('data-r');setRes('<b>Menu</b>: '+r);hideMenu();
  if(r.indexOf('Pauses')===0||r.indexOf('Pause')===0){var t=e.textContent;APPS.forEach(function(a){if(id==='all'||a.id===id)S[a.id].paused=!S[a.id].paused})}
  if(/^Opens|^Open /.test(r)&&id!=='all'){S[id].open=true;render()}
  if(/Opens .* app/.test(r)&&id==='all'){}
  render()}})}
document.addEventListener('click',function(){hideMenu()});
// controls
function buildCtl(){$('ctl').innerHTML=APPS.map(function(a){return '<div><h3><span class="i">'+APPICON[a.id]+'</span>'+a.name+'</h3><label><input type="checkbox" id="o_'+a.id+'" '+(S[a.id].open?'checked':'')+'> window open (untick = X pressed)</label><label>new: <input type="number" min="0" max="150" id="n_'+a.id+'" value="'+S[a.id].n+'"></label></div>'}).join('');
 APPS.forEach(function(a){$('o_'+a.id).onchange=function(){S[a.id].open=this.checked;if(!this.checked){clock++;S[a.id].closedAt=clock;setRes('<b>X pressed</b> on '+a.name+': its connection to the service drops.')}else setRes('<b>'+a.name+' opened</b>: its connection to the service is back.');render()};
  $('n_'+a.id).oninput=function(){S[a.id].n=Math.max(0,parseInt(this.value||'0',10));render()}})}
// answers
function collect(){var L=['# ${cfg.letter}: ${esc(cfg.name).replace(/'/g, "\\'")}','','Page: ${cfg.file}',''];
 Array.prototype.forEach.call(document.querySelectorAll('.q'),function(q,i){var t=q.querySelector('h3').textContent;var r=q.querySelector('input[type=radio]:checked');var c=q.querySelector('textarea').value.trim();
  L.push('## '+t);L.push('Answer: '+(r?r.parentNode.querySelector('.l').textContent.replace(/\\s*Recommended$/,'').trim():'(none picked)'));L.push('Comment: '+(c||'(none)'));L.push('')});
 var ad=$('extra').value.trim();L.push('## Additional comments');L.push(ad||'(none)');return L.join('\\n')}
$('copy').onclick=function(){var t=collect();$('out').style.display='block';$('out').textContent=t;if(navigator.clipboard){navigator.clipboard.writeText(t).then(function(){$('cs').textContent='Copied.'},function(){$('cs').textContent='Select the text below and copy it.'})}else{$('cs').textContent='Select the text below and copy it.'}};
$('save').onclick=function(){var t=collect();var a=document.createElement('a');a.href='data:text/markdown;charset=utf-8,'+encodeURIComponent(t);a.download='chrome-tray-answers-${cfg.letter}.md';document.body.appendChild(a);a.click();a.remove();$('cs').textContent='Saved as a download.'};
buildCtl();render();
`;
}

// Menus for the shared icon (B and D), written as script text over the page's state.
const SHARED_MENU_B = `
 APPS.forEach(function(a){var s=S[a.id];out.push({hd:a.name,ct:''});out.push({t:'Open '+a.name,ic:ICON[a.id],bold:true,ct:s.n?String(s.n):'',r:'Opens the '+a.name+' Chrome app, or focuses its window when open'});a.actions.forEach(function(x){out.push({t:x,r:x+': runs in the open window, or opens the app on it'})})});
 out.push({sep:1});var pend=APPS.reduce(function(x,a){return x+S[a.id].pend},0);
 out.push({t:'Changes waiting for the desktop: '+pend,dis:!pend,r:'Shows the changes the desktop side has not taken yet, by app'});
 out.push({t:'Pause timed jobs',chk:1,on:APPS.every(function(a){return S[a.id].paused}),r:'Pauses all timed jobs in the service'});
 out.push({sep:1});out.push({t:'Quit the service...',r:'Asks first (Yes/No, naming what stops): then the icon and the timed jobs end until the next sign-in'});`;
const SHARED_MENU_D = `
 APPS.forEach(function(a){var s=S[a.id];out.push({t:'Open '+a.name+(s.open?' (open)':''),ic:ICON[a.id],ct:s.n?String(s.n):'',bold:!s.open,r:'Opens the '+a.name+' Chrome app, or focuses its window when open'})});
 out.push({sep:1});var pend=APPS.reduce(function(x,a){return x+S[a.id].pend},0);
 out.push({t:'Changes waiting for the desktop: '+pend,dis:!pend,r:'Shows the changes the desktop side has not taken yet, by app'});
 out.push({t:'Pause timed jobs',chk:1,on:APPS.every(function(a){return S[a.id].paused}),r:'Pauses all timed jobs in the service'});`;

function qHtml(q, n) {
  return `<div class="q"><h3>${n}. ${esc(q.title)}</h3><p class="help">${esc(q.help)}</p>${q.options.map((o) => `<label class="opt"><input type="radio" name="q${n}"${o.rec ? ' checked' : ''}> <span class="l">${esc(o.label)}${o.rec ? ' <span class="rec">Recommended</span>' : ''}</span><div class="w">${esc(o.why)}</div></label>`).join('')}<textarea placeholder="Comment on question ${n} (optional)" aria-label="Comment on question ${n}"></textarea></div>`;
}

function page(p) {
  const cfg = { ...p, menuShared: p.letter === 'B' ? SHARED_MENU_B : p.letter === 'D' ? SHARED_MENU_D : '' };
  const qs = [HELPER_Q, ...p.qs];
  const today = APPS.map((a) => `<tr><td>${esc(a.name)}</td><td>${esc(a.today)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${p.letter}: ${esc(p.name)} (CHROME.TRAY.DESIGN)</title><style>${CSS}</style></head><body><main>
<p><a href="index.html">All four choices</a></p>
<h1><span class="letter">${p.letter}</span>${esc(p.name)}</h1>
<p class="tag">${esc(p.tag)}</p>
<ul class="sum">${p.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
<h2>The tray, where it sits</h2>
<p class="tag">Try it: untick a window below (that is X pressed), set the count, hover an icon for its tooltip, left click it, right click it.</p>
<div class="stage" id="stage"><div class="hint">Mock Windows 11 desktop</div><div class="result" id="result">Press X on an app below, or click a tray icon.</div>
<div class="taskbar"><div class="tb-l" id="tbapps"></div><div class="tray"><span class="chev">^</span><span id="tray" class="tray"></span><div class="clock">15:42<br>21/11/2026</div></div></div>
<div class="tip" id="tip"></div><div class="menu" id="menu"></div></div>
<p id="state" class="tag"></p>
<div class="ctl" id="ctl"></div>
<div class="note">${esc(LEARN.closed)}</div>
<div class="note">${esc(LEARN.counts)}</div>
<h2>What the Electron apps do today (parity)</h2>
<table><tr><th>App</th><th>Tray in its Electron build</th></tr>${today}</table>
<p class="tag">${esc(COMMON_FOOT)}</p>
<h2>Open questions</h2>
${qs.map((q, i) => qHtml(q, i + 1)).join('')}
<div class="q"><h3>Additional comments</h3><textarea id="extra" placeholder="Anything else (optional)" aria-label="Additional comments"></textarea></div>
<p><button class="act" id="copy">Copy my answers</button><button class="act" id="save">Save my answers (.md)</button><span id="cs" class="tag"></span></p>
<pre id="out"></pre>
</main><script>${script(cfg)}</script></body></html>`;
}

for (const p of PAGES) fs.writeFileSync(path.join(here, p.file), page(p), 'utf8');

const index = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tray icon for the Chrome apps: four choices (CHROME.TRAY.DESIGN)</title><style>${CSS}</style></head><body><main>
<h1>Tray icon for the Chrome apps: four choices</h1>
<p class="tag">The user, 2026-11-21: "actually have a tray icon when X is pressed, and it should show the number of notifications, and clicking it would open the chrome app". A Chrome app cannot close to the tray, so the tray icon belongs to the small local service (CHROME.SERVICE). Each page is a working mock of a Windows 11 taskbar with the icon, its tooltip, left click and right-click menu, and its open questions.</p>
<div class="grid">${PAGES.map((p) => `<div class="card"><h3><span class="letter">${p.letter}</span><a href="${p.file}">${esc(p.name)}</a></h3><p class="tag">${esc(p.tag)}</p><ul class="sum">${p.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`).join('')}</div>
<h2>Compared</h2>
<table><tr><th></th><th>Icons</th><th>Shown</th><th>Count</th><th>Left click</th></tr>
<tr><td>A</td><td>One per app</td><td>While its window is closed</td><td>Number on the icon</td><td>Open or focus that app</td></tr>
<tr><td>B</td><td>One shared</td><td>Always while the service runs</td><td>Total on the icon, split in tooltip and menu</td><td>Open the app with most waiting</td></tr>
<tr><td>C</td><td>One per app</td><td>Always while the service runs</td><td>A dot, number in tooltip</td><td>Open or focus that app</td></tr>
<tr><td>D</td><td>One shared</td><td>When a window is closed or something waits</td><td>Tooltip and menu only</td><td>Open the app closed last</td></tr></table>
<h2>The question on every page: how the icon is drawn</h2>
<table><tr><th>Option</th><th>Verdict</th></tr>${HELPER_Q.options.map((o) => `<tr><td>${esc(o.label)}${o.rec ? ' <span class="rec">Recommended</span>' : ''}</td><td>${esc(o.why)}</td></tr>`).join('')}</table>
<p class="tag">${esc(COMMON_FOOT)}</p>
</main></body></html>`;
fs.writeFileSync(path.join(here, 'index.html'), index, 'utf8');
console.log('written', PAGES.length + 1, 'pages');
