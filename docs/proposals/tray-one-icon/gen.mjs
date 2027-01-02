// Builds the four tray proposals and the index (DK.TRAY.ONE-ICON.DESIGN). Run: node gen.mjs  (from this folder).
// Pure text out: each page is self-contained (inline CSS and script, inline icons, no outside request).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (f) => fs.readFileSync(path.join(here, 'src', f), 'utf8');
const FACE = src('face.js');
const ENGINE_CSS = src('engine.css');
const JS_COMMON = [FACE, src('engine.js'), src('common.js')].join('\n');
const kit = new Function(`${FACE}\nreturn { faceSVG, APP_DEFS, MODULE_DEFS };`)();
const face = kit.faceSVG;

const NAV = [
  ['a', 'a-one-menu.html', 'A', 'One icon, one menu'],
  ['b', 'b-flyout-panel.html', 'B', 'One icon, a flyout panel'],
  ['c', 'c-desktop-kit-app.html', 'C', 'A Desktop Kit app'],
  ['d', 'd-kit-plus-app-icons.html', 'D', 'Kit icon plus icons of apps with news'],
];

const MOCK_NOTE = 'This is a mock: no service runs. Every click shows, in the log under the scene, the line the service and the PowerShell host would exchange. The numbers and entries are samples; the real ones come from each app\'s page and its services.';

// ---- the four choices: text ---------------------------------------------------------------------------------------

const CH = {
  a: {
    short: 'One Desktop Kit icon in the notification area. One menu with a section for each app (or a sub-menu for each).',
    idea: 'The five per-app icons become one: the Desktop Kit icon. It carries the total of every app\'s news as its red number, and one tooltip that names the apps with news. Its menu is today\'s app menu once for each app: a bold header with the app\'s count, then Open, the page\'s quick actions, the services\' own entries, Changes waiting, Pause timed jobs, Exit. The health of the service is the first line. A switch under the scene folds the sections into one sub-menu per app.',
    controls: '<div><h3>This choice</h3><label><input type="radio" name="layout" value="sections" checked>Sections: every app\'s entries in the one menu</label><label><input type="radio" name="layout" value="submenus">Sub-menus: one row per app, its entries in the fly-out</label><h3 style="margin-top:8px">Left click</h3><label><input type="radio" name="left" value="menu" checked>Shows the same menu</label><label><input type="radio" name="left" value="most">Opens the app with the most news (no menu)</label></div>',
    css: '',
    js: 'choice-a.js',
    points: [
      ['Counts', 'The total as the icon\'s red number (1 to 99, then 99+). The tooltip names the apps with news, the busiest first. In the menu each app\'s header says "BrickBudget · 3 new", and a paused or exited app says so.'],
      ['Services\' own entries', 'In the app\'s section, after its quick actions, with the same wording and check marks as today ("Check prices now", "Check automatically"). Sub-menu layout: the same rows inside the app\'s fly-out.'],
      ['Open, per app', 'The bold first row of each section. With the left-click switch on "most", a left click opens the app with the most news without a menu.'],
      ['Pause / exit: one and all', 'One app: "Pause timed jobs" and "Exit <app>" in its section. All: "Pause timed jobs: all apps" and "Exit all apps" at the bottom. An exited app\'s section shrinks to "Open <app> (brings it back)".'],
      ['Health', 'The first menu line: running / a module failed (with "Try ... again") / update ready (with a bold "Restart to update") / all apps exited. The icon gets a small corner mark (red "!", amber arrow, grey bar) and the tooltip ends with the note. One balloon when a module fails or an update becomes ready.'],
      ['Start at sign-in', 'One check row at the bottom of the menu: "Start with Windows". It is the service\'s, so it is no longer repeated on each app.'],
      ['Balloons', 'From the Desktop Kit icon, the app\'s name in the title ("BrickBudget: 1 new"). Windows shows "Windows PowerShell" as the source, as today.'],
    ],
    cost: [
      ['May an app keep an icon of its own?', '<b>No.</b> Every app is a section of the one icon. "Hide this icon until next close" goes away (there is no app icon to hide).'],
      ['The PowerShell host must change', '<ul><li><b>A health mark</b>: the view gets a <code>health</code> field (fail / upd / off); <code>Face</code> draws a corner dot for it and adds it to the face key (a few statements).</li><li><b>Left click shows the menu</b>: today a left click sends <code>click: open</code>. To show the menu instead, the host calls NotifyIcon\'s own <code>ShowContextMenu</code> through reflection (no compiled code). Not run here: the build item proves it on the PC. Without it the left click could only open an app ("most" switch).</li><li><b>Sub-menus</b> (only the sub-menu layout): <code>SetMenu</code> must recurse over a nested <code>items</code> list (<code>DropDownItems.Add</code>). The sections layout needs nothing.</li></ul>The message types stay: <code>set</code>, <code>notify</code>, <code>close</code>, <code>remove</code>, <code>exit</code>. One <code>set</code> line with key <code>kit</code> replaces five.'],
      ['The service must change', 'One <code>kitView</code> that merges every app (the count, the tooltip, the menu with the app in each click id, e.g. <code>open:brickbudget</code>) and the new health field; a kit icon file in the package (the 2 x 2 tile here is a placeholder). <code>tray.json</code>, the <code>tray app</code> setting and the exit/pause logic stay as they are.'],
      ['What is weak', 'The sections menu gets long: with these samples it is <b>45 rows and 7 separators, about 1040 px</b> (the page shows the number when you open it): the whole work area of a 1080 px screen at 100 % scaling. On a smaller screen, or at 125 % (PowerShell 5.1 is not DPI-aware, so Windows stretches its menus), it scrolls with arrows. The sub-menu layout is 9 rows but needs the host\'s recursion. A menu that long on a left click is also easy to open by accident.'],
    ],
  },
  b: {
    short: 'One Desktop Kit icon. A left click opens a small panel above the tray with a card for each app.',
    idea: 'One icon with the total as its red number. A left click opens a flyout panel above the tray (a borderless dark form the host draws): a header with the service\'s health and its action, a card for each app (face with its count, status line, Open, quick actions, the services\' entries as buttons, a Pause switch, Exit), and a footer with Pause all, Start with Windows and Exit all apps. A right click gives a short menu for the user who prefers one. The panel is drawn here with what a WinForms form in PowerShell can do: flat and square, no blur, no rounded corners.',
    controls: '',
    css: 'choice-b.css',
    js: 'choice-b.js',
    points: [
      ['Counts', 'The total as the icon\'s red number; each card shows the app\'s face with its own count pill, its status line ("checking wishlist prices") and the changes waiting. The tooltip is as in A.'],
      ['Services\' own entries', 'Buttons on the app\'s card: a check box entry shows ✓ or ○ and toggles when clicked ("Check automatically"), the others run ("Back up now").'],
      ['Open, per app', 'The teal "Open" button on each card; quick actions are buttons under it. The right-click menu also has "Open <app>" rows.'],
      ['Pause / exit: one and all', 'One app: its card\'s "Pause timed jobs" switch and "Exit <app>" button. All: "Pause all" and "Exit all apps" in the footer (and in the short menu).'],
      ['Health', 'The panel header shows the state in words and colour with its action ("Try again", "Restart to update"); the icon has the corner mark; the tooltip ends with the note. A balloon says it once.'],
      ['Start at sign-in', 'A switch in the panel footer (and a check row in the short menu).'],
      ['Balloons', 'From the Desktop Kit icon, the app\'s name in the title. A click on the balloon could open the panel (the host would report <code>BalloonTipClicked</code>; two more lines).'],
    ],
    cost: [
      ['May an app keep an icon of its own?', '<b>No.</b> One icon only; "Hide this icon until next close" goes away.'],
      ['The PowerShell host must change', '<ul><li><b>The biggest change of the four.</b> The host has to build a form: borderless, top-most, placed at the work area\'s bottom right, closing when it loses focus (<code>Deactivate</code>), with a header, a card per app, buttons and switches, each sending <code>{app:kit, click:&lt;id&gt;}</code>. That is roughly 60 to 100 more statements in the one-line script that is fed on stdin, plus a new <code>panel</code> message carrying the data.</li><li>The same health mark and left-click routing as A (here the left click opens the panel, so no reflection call is needed).</li><li><b>Look:</b> PowerShell 5.1 is not DPI-aware, so on a 125 to 150 % screen Windows stretches the form as a bitmap and the text looks soft (as far as I know; today\'s menus have the same problem). Windows 11\'s rounded corners, dark title and blur need P/Invoke, that is compiled code, which the README rules out for the host. So the real panel looks plainer than a web page; this mock draws it that way on purpose.</li></ul>'],
      ['The service must change', 'A <code>panel</code> view builder (the data, not the drawing: testable), the short menu, the same click ids as A. The panel re-sends itself when a count or a state changes while it is open.'],
      ['What is weak', 'The host is the one part with no automated test (it is a script on stdin): a 100-statement form is the hardest thing to keep right there. Keyboard and screen-reader use come from the WinForms defaults only. A panel that closes on focus loss also closes when the user clicks a quick action and the app window takes focus, which is what is wanted, but a toggle (a check entry) then needs the panel to stay open: one more rule in the host.'],
    ],
  },
  c: {
    short: 'One Desktop Kit icon that opens a Desktop Kit app: a window of its own with the apps, the service and the activity.',
    idea: 'The icon is only a doorway. A left click opens the Desktop Kit app: a page the service serves, shown in a Chrome app window like the user\'s other apps (its own taskbar button, its own X). It has three tabs: Apps (a card for each app with count, Open, quick actions, the services\' entries, Pause, Exit), Service (the modules with their state, the update, Start with Windows, all-apps controls) and Activity (what the balloons said, so a missed balloon is not lost). The tray menu is short. This is the user\'s "1 desktop kit app, with always running and answering services".',
    controls: '',
    css: 'choice-c.css',
    js: 'choice-c.js',
    points: [
      ['Counts', 'The total as the icon\'s red number; in the window each app card shows its face with its count pill, the status line and a "N changes waiting" button.'],
      ['Services\' own entries', 'In the app\'s card under "Service entries", as buttons; check box entries show ✓ or ○.'],
      ['Open, per app', 'The "Open" button on each card, and "Open <app>" rows in the tray\'s short menu. The window stays open while apps are used.'],
      ['Pause / exit: one and all', 'One app: its card\'s switch and "Exit <app>". All: the "All apps" block on the Service tab and two rows in the tray menu.'],
      ['Health', 'A coloured banner at the top of the window with its action, and the Service tab: each module with its state ("failed: could not reach the shop (timeout)", a Try again button) and the update row. The icon has the corner mark.'],
      ['Start at sign-in', 'A switch on the Service tab, and a check row in the tray menu.'],
      ['Balloons', 'From the Desktop Kit icon. The Activity tab keeps them (a list with the app\'s face and the time), so one that was missed can still be read.'],
    ],
    cost: [
      ['May an app keep an icon of its own?', '<b>No.</b> The window is the place for an app\'s details; the tray has one doorway icon.'],
      ['The PowerShell host must change', '<b>The least.</b> A health corner mark is the only change. A left click already sends <code>click: open</code>; the service maps it for key <code>kit</code> to opening its own page. The menu is a short flat list (no sub-menus, no reflection).'],
      ['The service must change', '<ul><li><b>The largest new code of the four, but in a place that can be tested:</b> a Desktop Kit page (HTML, script, styles, served from the service\'s own port), the routes it calls (read the state, act on an id: the same handlers the host\'s click lines reach today), live updates (a stream or a poll of what <code>/health</code> already reports), and the window launch: <code>chrome --app=&lt;url&gt;</code> (pwa-kit\'s <code>openApp</code> takes an app id today; a URL launch is one more mode, to check in the build).</li><li>The short tray menu and the kit view.</li></ul>'],
      ['What is weak', 'Two steps for a quick action (icon, then the window) where today is one right click: the window must open fast. A second Chrome window in the taskbar. Until the service has started, the icon has nothing to open. The window is the first page of the kit that the service itself serves, so it needs the same origin and access rules as the service\'s other routes (the build decides).'],
    ],
  },
  d: {
    short: 'A Desktop Kit icon for the service next to an icon of an app\'s own while that app has news (a hybrid).',
    idea: 'The Desktop Kit icon is always there and is about the service: a corner mark for health, no number, a menu with "Open <app>" for every app and the all-apps controls. An app keeps an icon of its own only while it has news (its red number, its menu: today\'s, with "Keep this icon" in place of "Hide this icon until next close") or while the user keeps it. With all apps quiet there is one icon; with three apps talking there are four. Balloons come from the app\'s own icon.',
    controls: '',
    css: '',
    js: 'choice-d.js',
    points: [
      ['Counts', 'Each app\'s own red number on its own icon while it has news (as today). The Desktop Kit icon has no number, so nothing is counted twice; its menu lists each app with its count.'],
      ['Services\' own entries', 'On the app\'s own icon menu, where they are today. An app without an icon is reached through "Open <app>", or "Keep this icon" from its menu once it has one.'],
      ['Open, per app', 'A left click on an app\'s icon opens it (as today). The kit menu has "Open <app>" for all five, with counts, also for apps that have no icon.'],
      ['Pause / exit: one and all', 'One app: "Pause timed jobs" and "Exit" on its own menu (as today). All: "Pause timed jobs: all apps" and "Exit all apps" on the kit menu.'],
      ['Health', 'The kit icon\'s corner mark and the first lines of its menu ("Try ... again", "Restart to update"). The app whose module failed also shows its icon with the mark, so the user sees which one. "Restart to update" stays on every app menu as today.'],
      ['Start at sign-in', 'On the kit menu only; it leaves the app menus (it is the service\'s setting, not an app\'s).'],
      ['Balloons', 'From the app\'s own icon, so its face and count are beside it. When the app has no icon (the news icons are switched off) the balloon comes from the kit icon, with the app\'s name in the title.'],
    ],
    cost: [
      ['May an app keep an icon of its own?', '<b>Yes</b>: while it has news, or always when the user picks "Keep this icon". The kit menu can switch the news icons off (then only kept icons show).'],
      ['The PowerShell host must change', '<b>Almost nothing.</b> Several icons, <code>set</code> and <code>remove</code> are what the host does today. New: the health corner mark, and (for the kit icon only) a left click that shows its menu, by NotifyIcon\'s own <code>ShowContextMenu</code> through reflection (not run here; the build item proves it). Or the kit icon\'s left click does nothing but the right click shows the menu.'],
      ['The service must change', 'A visibility rule (count above 0, or kept, or its module failed) in place of the <code>hidden</code> set; "Keep this icon" saved in <code>tray.json</code>; the kit view and its menu. The app menus stay as they are but lose "Start with Windows" and "Hide".'],
      ['What is weak', 'Icons come and go, so Windows 11 may put a new one in the ^ overflow (the page\'s switch shows both); Windows lists the program "Windows PowerShell" once for all of them, so the user pins or unpins them together (as far as I know; the build checks it on the PC). A count going 1, 0, 1 makes an icon flicker; a minimum time on the tray (for example 60 s after the last news) would calm it. A balloon can only come from an icon that is visible. It is the most moving parts of the four.'],
    ],
  },
};

// ---- the page frame -----------------------------------------------------------------------------------------------

const htmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function navHtml(current) {
  return '<p class="tag"><a class="back" href="index.html">← The pick (index)</a> · ' +
    NAV.map(([id, f, L, t]) => (id === current ? '<b>' + L + '</b>' : '<a href="' + f + '">' + L + '</a>')).join(' · ') + '</p>';
}

function choicePage(id) {
  const c = CH[id];
  const [, file, L, title] = NAV.find((n) => n[0] === id);
  const css = ENGINE_CSS + (c.css ? '\n' + src(c.css) : '');
  const js = JS_COMMON + '\n' + src(c.js) + '\nstart();';
  const adds = kit.APP_DEFS.map((a) => '<button data-app="' + a.id + '">' + htmlEsc(a.name) + ': a new notification</button>').join('');
  const rows = (list) => list.map(([k, v]) => '<tr><td class="k">' + k + '</td><td>' + v + '</td></tr>').join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Desktop Kit tray, choice ${L}: ${htmlEsc(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
${css}
</style></head><body><main>
${navHtml(id)}
<h1><span class="letter">${L}</span>${htmlEsc(title)}</h1>
<p>${c.idea}</p>
<div class="note">${MOCK_NOTE}</div>

<div class="stage" id="stage">
  <div class="hint" id="hint"></div><div class="flash" id="flash"></div>
  <div id="wins"></div>
  <div class="ovf" id="ovf"></div>
  <div class="toasts" id="toasts"></div>
  <div class="tip" id="tip"></div>
  <div id="layer"></div>
  <div class="tb"><div class="tb-c" id="tbc"></div><div class="tb-r" id="tbr"></div></div>
</div>

<div class="ctl">
  <div><h3>Service news</h3><div id="c-add">${adds}</div><button id="c-read">Mark all as read</button></div>
  <div><h3>The service's health</h3>
    <label><input type="checkbox" id="c-failed">A module failed (bb-prices, BrickBudget)</label>
    <label><input type="radio" name="upd" value="none" checked>No update waiting</label>
    <label><input type="radio" name="upd" value="ready">An update is ready (restart to load it)</label>
    <label><input type="radio" name="upd" value="waiting">A restart is asked, a job still runs</label></div>
  <div><h3>Windows' notification area</h3>
    <label><input type="radio" name="pin" value="bar" checked>Icons shown on the bar</label>
    <label><input type="radio" name="pin" value="ovf">Icons in the ^ overflow</label>
    <button id="c-reset">Reset the scene</button></div>
  ${c.controls}
</div>
<p class="tag" id="tipcount" style="margin:6px 0 0"></p>
<p class="tag" id="menucount" style="margin:2px 0 0"></p>

<h2>The icon's faces</h2>
<p class="tag">The same 32 px face the host draws: the red count pill top right (as today), the health mark bottom right (new). The line under each is the tooltip (63 characters at most).</p>
<div class="faces" id="faces"></div>

<h2>How the brief's points show</h2>
<table>${rows(c.points)}</table>

<h2>What it costs</h2>
<table>${rows(c.cost)}</table>

<h2>What the service and the PowerShell host say to each other</h2>
<p class="tag">The lines of the host's protocol (one JSON object per line on stdin and stdout) that the clicks above would cause. Only the <code>health</code> field and (in B) the <code>panel</code> line are new.</p>
<pre class="wire" id="wire"></pre>
${navHtml(id)}
</main>
<script>
${js}
</script></body></html>
`;
}

// ---- the index ---------------------------------------------------------------------------------------------------

function tile(cap, inner) { return '<div class="th"><div class="trayb">' + inner + '</div><span>' + cap + '</span></div>'; }

function sketch(id) {
  const ln = (w, b) => '<i style="width:' + w + '%' + (b ? ';background:#222' : '') + '"></i>';
  if (id === 'a') return '<div class="sk menu">' + ln(70, 1) + ln(55) + ln(60) + ln(40) + '<hr>' + ln(66, 1) + ln(52) + ln(58) + ln(46) + ln(36) + '<hr>' + ln(62, 1) + ln(50) + ln(44) + '</div>';
  if (id === 'b') return '<div class="sk pnl"><div class="ph"></div><div class="cd"><b></b><em></em><em></em></div><div class="cd"><b></b><em></em><em></em></div><div class="cd"><b></b><em></em></div></div>';
  if (id === 'c') return '<div class="sk wnd"><div class="wt"></div><div class="tabs"><u class="on"></u><u></u><u></u></div><div class="cd"><b></b><em></em></div><div class="cd"><b></b><em></em></div></div>';
  return '<div class="sk menu small">' + ln(70, 1) + ln(52) + ln(60) + ln(44) + '</div>';
}

const mini = {
  a: tile('one icon', face({ mark: 'kit', n: 5, size: 30 })),
  b: tile('one icon, panel', face({ mark: 'kit', n: 5, size: 30 })),
  c: tile('one icon, window', face({ mark: 'kit', n: 5, size: 30 })),
  d: tile('kit + apps with news', face({ mark: 'kit', health: '', size: 30 }) + face({ mark: 'brickbudget', n: 3, size: 30 }) + face({ mark: 'blokai', n: 1, size: 30 }) + face({ mark: 'smakmal', n: 1, size: 30 })),
};

const QUESTIONS = [
  { id: 'q1', q: 'Which design do you want?', opts: ['A: one icon, one menu', 'B: one icon, a flyout panel', 'C: a Desktop Kit app (window)', 'D: kit icon plus icons of apps with news', 'A mix (say which parts in the comment)', 'None of them (say what you want in the comment)'] },
  { id: 'q2', q: 'May an app keep an icon of its own?', opts: ['Never: one icon only (A, B, C)', 'Only while it has news (D)', 'Only while it has news, and always when I keep it (D as drawn)', 'Each app may ask for it in the tray setting'] },
  { id: 'q3', q: 'What should a left click on the Desktop Kit icon do?', opts: ['Show the menu (A, D)', 'Open the flyout panel (B)', 'Open the Desktop Kit window (C)', 'Open the app with the most news, no menu (A, "most")'] },
  { id: 'q4', q: 'Should the Desktop Kit icon show a number?', opts: ['Yes: the total of every app\'s news (A, B, C)', 'No: health only, the numbers are on the apps\' own icons (D)'] },
  { id: 'q5', q: 'How loud should a failed module or a waiting update be?', opts: ['Corner mark on the icon, one balloon, and a line in the menu (as drawn)', 'Corner mark and menu line, no balloon', 'Menu line and tooltip only: the icon stays calm'] },
  { id: 'q6', q: 'Whose icon should a balloon come from?', opts: ['The Desktop Kit icon, the app\'s name in the title (A, B, C)', 'The app\'s own icon when it has one (D)', 'The Desktop Kit icon, and several apps speaking within a minute are one grouped balloon'] },
  { id: 'q7', q: 'Where should "Start with Windows" live?', opts: ['On the Desktop Kit menu or window only (as drawn)', 'Also on each app\'s menu, as today'] },
];

function indexPage() {
  const cards = NAV.map(([id, file, L, t]) => `<div class="card"><h3><span class="letter">${L}</span>${htmlEsc(t)}</h3>${mini[id]}<p>${CH[id].short}</p>${sketch(id)}<p><a href="${file}"><b>Open ${L}</b></a> (the scene, the faces, what it costs)</p></div>`).join('');
  const cmp = [
    ['Icons in the notification area', '1', '1', '1', '1, plus one for each app with news'],
    ['Left click', 'the menu (or the busiest app)', 'the flyout panel', 'the Desktop Kit window', 'kit: its menu; an app icon: opens the app'],
    ['Right click', 'the same menu', 'a short menu', 'a short menu', 'kit menu; the app\'s own menu'],
    ['Counts', 'total on the icon; each app in the menu', 'total on the icon; each app on its card', 'total on the icon; each app in the window', 'each app on its own icon; none on the kit icon'],
    ['Services\' own entries', 'in each app\'s section or sub-menu', 'buttons on the app\'s card', 'buttons on the app\'s card', 'on the app\'s own menu, as today'],
    ['Pause / exit, one and all', 'section rows and two bottom rows', 'card and footer', 'card and Service tab', 'app menu and kit menu'],
    ['Health', 'first menu line, corner mark', 'panel header, corner mark', 'banner, Service tab, corner mark', 'kit icon\'s corner mark and menu'],
    ['App may keep its own icon', 'no', 'no', 'no', '<b>yes</b>, while it has news or is kept'],
    ['PowerShell host changes', '<span class="pill p-ok">small</span> health mark, left click shows the menu, (sub-menus)', '<span class="pill p-hi">large</span> a WinForms panel', '<span class="pill p-ok">smallest</span> health mark', '<span class="pill p-ok">small</span> health mark, kit icon\'s left click'],
    ['Service changes', '<span class="pill p-mid">medium</span> one view for all apps', '<span class="pill p-mid">medium</span> a panel view', '<span class="pill p-hi">large</span> a web page, its routes, a window launch', '<span class="pill p-mid">medium</span> visibility rule, Keep this icon'],
    ['Main weakness', 'a 45-row menu, about 1040 px: scrolls on a small or scaled screen', 'the host\'s form: square, soft on a scaled screen, untestable', 'two steps to a quick action', 'icons come and go; Windows 11 overflow'],
  ];
  const cmpHtml = '<table><tr><th></th><th>A One menu</th><th>B Flyout panel</th><th>C Desktop Kit app</th><th>D Kit + app icons</th></tr>' +
    cmp.map((r) => '<tr><td class="k">' + r[0] + '</td>' + r.slice(1).map((x) => '<td>' + x + '</td>').join('') + '</tr>').join('') + '</table>';
  const qHtml = QUESTIONS.map((q, i) => `<div class="q" data-q="${q.id}"><h3>${i + 1}. ${htmlEsc(q.q)}</h3><div class="opts">${q.opts.map((o, j) => `<label><input type="radio" name="${q.id}" value="${j}">${htmlEsc(o)}</label>`).join('')}</div><label class="cm">Comment (optional)<textarea id="${q.id}-c" rows="2" placeholder="Anything you want to add about this question"></textarea></label></div>`).join('');
  const qJson = JSON.stringify(QUESTIONS.map((q) => ({ id: q.id, q: q.q, opts: q.opts }))).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Desktop Kit tray: one icon that serves every app (pick)</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
${ENGINE_CSS}
.card .th{display:flex;align-items:center;gap:10px;margin:6px 0}.trayb{display:flex;gap:6px;background:#202020;border-radius:6px;padding:6px 8px}.th span{color:var(--mut);font-size:12px}
.sk{margin:8px 0;border-radius:4px;padding:6px;height:120px;overflow:hidden}.sk i{display:block;height:7px;background:#999;margin:5px 0;border-radius:2px}
.sk.menu{background:#f2f2f2;border:1px solid #979797;width:62%}.sk.menu hr{border:0;border-top:1px solid #c9c9c9;margin:4px 0}.sk.small{height:90px;width:50%}
.sk.pnl{background:#202020;border:1px solid #4a4a4a;width:62%}.sk .ph{height:14px;background:#2f2f2f;margin-bottom:5px}.sk .cd{background:#2b2b2b;margin:3px 0;padding:3px 5px}.sk .cd b{display:block;height:6px;width:50%;background:#ddd;margin:2px 0}.sk .cd em{display:inline-block;height:9px;width:30px;background:#3f3f3f;margin:2px 3px 0 0}.sk .cd b+em{background:#0f766e}
.sk.wnd{background:#1c1f26;border:1px solid #444;width:80%}.sk .wt{height:10px;background:#14161b;margin-bottom:4px}.sk .tabs{display:flex;gap:6px;margin-bottom:5px}.sk .tabs u{width:28px;height:6px;background:#3a4052}.sk .tabs u.on{background:#14b8a6}
.q{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 16px;margin:12px 0}.q h3{font-size:15px;margin:0 0 4px}
.opts label{display:block;margin:2px 0}.opts input{margin-right:7px}
.cm{display:block;margin-top:6px;color:var(--mut);font-size:13px}.cm textarea,#extra{display:block;width:100%;margin-top:3px;background:#0e1015;color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:13.5px/1.4 "Segoe UI",Arial,sans-serif;resize:vertical}
#out{width:100%;min-height:300px;background:#0e1015;color:#d8dce8;border:1px solid var(--line);border-radius:8px;padding:10px 12px;font:12.5px/1.5 Consolas,monospace;resize:vertical}
.copy{background:var(--acc);color:#222;border:0;border-radius:6px;padding:8px 18px;font:700 14px "Segoe UI",Arial,sans-serif;cursor:pointer;margin:8px 10px 8px 0}
.copy:hover{filter:brightness(1.08)}
</style></head><body><main>
<h1>Desktop Kit tray: one icon that serves every app</h1>
<p>Today each Chrome app the tray setting names has its own icon in the Windows notification area (BLOK.AI, BrickBudget, Brick Tracker, SmakMål, Rawe Ceek): its count, its menu, its balloons. You asked for <i>1 desktop kit app, with always running and answering services</i>. Here are four genuinely different ways to do that. Each page is a mock of the Windows 11 notification area with the menus the host draws, a panel to make the service fail, update or speak, and a list of what it costs (whether an app may keep an icon of its own, and what the PowerShell tray host must change). D is the hybrid. Nothing is built yet: your pick decides the build item.</p>
<div class="note">Open each page, click the tray icon and right-click it, use the panel under the scene. Then answer below and press <b>Copy</b>; paste the text in M's chat.</div>

<div class="grid">${cards}</div>

<h2>The four side by side</h2>
${cmpHtml}

<h2>Your pick</h2>
<p class="tag">Each question has a comment box (optional). The text at the end updates as you answer: it is what Copy gives.</p>
${qHtml}
<div class="q"><h3>Additional comments</h3><textarea id="extra" rows="4" placeholder="Anything else: a mix, a worry, a detail you noticed"></textarea></div>

<h2>The answer to paste</h2>
<button class="copy" id="copy" type="button">Copy the answer</button><span id="copied" class="tag"></span>
<textarea id="out" readonly></textarea>
<p class="tag">If Copy is blocked by the browser, select the text above (Ctrl+A in the box) and copy it by hand.</p>
</main>
<script>
var QS = ${qJson};
function val(id) { return document.getElementById(id).value.replace(/\\s+$/, ''); }
function build() {
  var out = ['DESKTOP KIT TRAY: ONE ICON (DK.TRAY.ONE-ICON.DESIGN), my pick', ''];
  QS.forEach(function (q, i) {
    var picked = document.querySelector('input[name=' + q.id + ']:checked');
    out.push('Q' + (i + 1) + '. ' + q.q);
    out.push('  Answer: ' + (picked ? q.opts[Number(picked.value)] : '(not answered)'));
    var c = val(q.id + '-c');
    out.push('  Comment: ' + (c ? c.replace(/\\n/g, '\\n    ') : '(none)'));
    out.push('');
  });
  var e = val('extra');
  out.push('Additional comments: ' + (e ? e.replace(/\\n/g, '\\n  ') : '(none)'));
  return out.join('\\n');
}
function refresh() { document.getElementById('out').value = build(); }
document.addEventListener('input', refresh);
document.addEventListener('change', refresh);
document.getElementById('copy').addEventListener('click', function () {
  refresh();
  var box = document.getElementById('out'), note = document.getElementById('copied');
  function done(ok) { note.textContent = ok ? 'Copied: paste it in the chat.' : 'Copy was blocked: select the text and copy it by hand.'; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(box.value).then(function () { done(true); }, function () { box.select(); done(document.execCommand('copy')); });
  } else { box.select(); done(document.execCommand('copy')); }
});
refresh();
</script></body></html>
`;
}

// ---- write -------------------------------------------------------------------------------------------------------

for (const [id, file] of NAV) fs.writeFileSync(path.join(here, file), choicePage(id));
fs.writeFileSync(path.join(here, 'index.html'), indexPage());
console.log('wrote index.html and ' + NAV.map((n) => n[1]).join(', '));
