// ZoFHub · panic.js
// ---------------------------------------------------------------------------
// Quick-escape / cloak system. A top-right "Panic" button opens a DROPDOWN
// panel with all the details + settings. A user-customizable hotkey (default
// Ctrl+`) instantly runs the chosen action anywhere on the site.
//
// Three actions (cfg.mode):
//   - cloak    : open the chosen safe page in a NEW tab and cover ZoFHub in
//                this one. Falls back to redirect if pop-ups are blocked.
//   - redirect : location.replace(url) — the traditional "bail to another page".
//   - screen   : cover ZoFHub with a locally-rendered document page, leaving the
//                URL alone. ('overlay' is the retired name for this mode.)
//
// Settings persist in localStorage via store.panic (storage.js).
// ---------------------------------------------------------------------------

import { store } from './storage.js';
import { $, el, toast, trapFocus } from './utils.js';

// Preset cloak/escape destinations. Google is first, so it is the default
// selection and the out-of-the-box destination.
const PRESETS = [
  { value: 'https://www.google.com',                        label: 'Google' },
  { value: 'https://classroom.google.com/h',                label: 'Google Classroom' },
  { value: 'https://docs.google.com/document/u/0/',         label: 'Google Docs' },
  { value: 'https://drive.google.com',                      label: 'Google Drive' },
  { value: 'https://www.khanacademy.org',                   label: 'Khan Academy' },
  { value: 'https://en.wikipedia.org/wiki/Main_Page',       label: 'Wikipedia' },
  { value: 'https://outlook.office.com',                    label: 'Outlook' },
  { value: 'https://www.google.com/search?q=homework+help', label: 'Google Search' },
];

// The identity the cover screen presents: ONE source of truth for the name on
// the document, the tab title and the favicon, so the tab strip and the screen
// can never contradict each other. These used to be taken from the chosen SAFE
// DESTINATION, which is how a word processor ended up with "Google" written
// where its filename goes, and how a document cover ended up sitting in a tab
// badged with a search engine's favicon.
//
// The icon is drawn inline. A remote favicon is a network request that can be
// slow, blocked or a cache miss, and a cover that paints instantly and THEN
// swaps in a broken icon draws exactly the attention it exists to avoid.
const COVER = {
  docName: 'Reading response — Chapter 4',
  icon: 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<rect width="24" height="24" rx="4" fill="#1a73e8"/>' +
    '<g fill="#fff"><rect x="7" y="7.1" width="10" height="1.8" rx=".9"/>' +
    '<rect x="7" y="11.1" width="10" height="1.8" rx=".9"/>' +
    '<rect x="7" y="15.1" width="6" height="1.8" rx=".9"/></g></svg>'),
};

// Inline icons for the cover's chrome, written out here so the cover has no
// sprite, no font and no requests to wait on.
const pqSvg = (d, w = 18) =>
  '<svg viewBox="0 0 24 24" width="' + w + '" height="' + w + '" fill="none" stroke="currentColor" ' +
  'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
const ICON = {
  doc:    '<path d="M8 8h8M8 12h8M8 16h5"/>',
  undo:   '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-1"/>',
  redo:   '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h1"/>',
  print:  '<path d="M6 9V3h12v6"/><path d="M6 18H4v-6h16v6h-2"/><path d="M8 13h8v8H8z"/>',
  spell:  '<path d="m3 17 4.5-11L12 17"/><path d="M4.8 13.5h5.4"/><path d="m14 13 2.5 2.5L21 11"/>',
  align:  '<path d="M4 7h16M4 12h10M4 17h16"/>',
  list:   '<path d="M8 7h12M8 12h12M8 17h12"/><circle cx="4" cy="7" r="1.1" fill="currentColor"/>'
        + '<circle cx="4" cy="12" r="1.1" fill="currentColor"/><circle cx="4" cy="17" r="1.1" fill="currentColor"/>',
  caret:  '<path d="m6 9 6 6 6-6"/>',
  star:   '<path d="m12 4 2.5 5.2 5.5.8-4 3.9.9 5.6-4.9-2.7-4.9 2.7.9-5.6-4-3.9 5.5-.8z"/>',
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h7A1.5 1.5 0 0 1 19 9.5v7A1.5 1.5 0 0 1 17.5 18h-13A1.5 1.5 0 0 1 3 16.5z"/>',
  cloud:  '<path d="M7 18h10a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6-1.2A3.9 3.9 0 0 0 7 18z"/>',
  lock:   '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
};

let panelEl, overlayEl, recording = false;

// Turn whatever the user typed into a real, absolute URL. A bare "google.com"
// is otherwise treated as a path on THIS origin — which is exactly the 404 the
// panic destination kept landing on. Anything unusable falls back to Google so
// the escape never dead-ends.
const SAFE_FALLBACK = 'https://www.google.com';
function normalizeUrl(input, fallback = SAFE_FALLBACK) {
  let s = (input || '').trim();
  if (!s) return fallback;
  // Already has a scheme (https:, about:, etc.)? Leave it alone.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try { return new URL(s).href; } catch { return fallback; }
}

// ── Hotkey helpers ─────────────────────────────────────────────────────────
const MOD_CODES = ['ControlLeft','ControlRight','MetaLeft','MetaRight','AltLeft','AltRight','ShiftLeft','ShiftRight'];
function comboFromEvent(e) {
  if (MOD_CODES.includes(e.code)) return null;        // modifier-only press
  const parts = [];
  if (e.ctrlKey)  parts.push('ctrl');
  if (e.metaKey)  parts.push('meta');
  if (e.altKey)   parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  parts.push(e.code || e.key);
  return parts.join('+');
}
function eventMatchesCombo(e, combo) {
  if (!combo) return false;
  const got = comboFromEvent(e);
  if (got && got.toLowerCase() === combo.toLowerCase()) return true;
  // Back-compat with the legacy e.key format (e.g. 'ctrl+`').
  const parts = [];
  if (e.ctrlKey)  parts.push('ctrl');
  if (e.metaKey)  parts.push('meta');
  if (e.altKey)   parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  parts.push((e.key || '').toLowerCase());
  return parts.join('+') === combo.toLowerCase();
}
function prettyKey(combo) {
  if (!combo) return 'Not set';
  const map = { ctrl: 'Ctrl', meta: '⌘', alt: 'Alt', shift: 'Shift' };
  return combo.split('+').map(p => map[p] ||
    p.replace(/^Key/, '').replace(/^Digit/, '')
     .replace('Backquote', '`').replace('Escape', 'Esc')
     .replace('Space', 'Space').replace('Slash', '/').replace('Period', '.')
  ).join(' + ');
}

// ── Styles (self-contained so the panel works on every page) ────────────────
function injectStyles() {
  if (document.getElementById('panic-css')) return;
  const s = document.createElement('style');
  s.id = 'panic-css';
  s.textContent = `
  .panic-panel{position:fixed;z-index:10000;top:58px;right:12px;width:min(360px,calc(100vw - 20px));
    background:#0e2247;color:#f7f4ff;border:1px solid rgba(255,255,255,.24);border-radius:16px;
    box-shadow:0 28px 70px rgba(0,0,0,.62);padding:16px;font-family:Inter,system-ui,sans-serif;
    animation:panicIn .18s ease both}
  @keyframes panicIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
  .panic-panel h2{margin:0 0 4px;font-size:16px;display:flex;align-items:center;gap:8px}
  .panic-panel .panic-sub{margin:0 0 12px;font-size:12px;line-height:1.5;color:#c3b6ee}
  .panic-panel label{display:block;font-size:11px;font-weight:700;letter-spacing:.04em;
    text-transform:uppercase;color:#8aa2cf;margin:12px 0 5px}
  .panic-panel select,.panic-panel input[type=url]{width:100%;box-sizing:border-box;padding:9px 10px;
    background:#0a1a38;color:#f7f4ff;border:1px solid rgba(255,255,255,.24);border-radius:9px;font-size:13px}
  .panic-panel select option,.panic-panel select optgroup{background:#0a1a38;color:#f7f4ff}
  .panic-key{display:flex;align-items:center;gap:8px}
  .panic-key kbd{flex:1;display:inline-block;padding:8px 10px;background:#0a1a38;border:1px solid rgba(255,255,255,.24);
    border-radius:9px;font-size:13px;font-family:inherit;text-align:center;letter-spacing:.02em}
  .panic-key kbd.recording{border-color:#ffd426;color:#ffd426;animation:panicPulse 1s ease infinite}
  @keyframes panicPulse{50%{opacity:.55}}
  .panic-row-check{display:flex;align-items:center;justify-content:space-between;gap:10px;
    font-size:12.5px;color:#cbd9f4;text-transform:none;letter-spacing:0;font-weight:500;margin-top:12px}
  .panic-btns{display:flex;gap:8px;margin-top:14px}
  .panic-btns button{flex:1;cursor:pointer;border-radius:10px;padding:10px;font-size:13px;font-weight:700;
    border:1px solid rgba(255,255,255,.30);background:transparent;color:#f7f4ff}
  .panic-btns button:hover{border-color:rgba(255,255,255,.6)}
  .panic-now{width:100%;cursor:pointer;border:0;border-radius:11px;padding:12px;font-size:14px;font-weight:800;
    color:#241a00;background:linear-gradient(135deg,#ffd426,#ffb800);margin-bottom:4px}
  .panic-now:hover{filter:brightness(1.05)}
  .panic-mini{font-size:11px;color:#7f96c2;margin:8px 0 0;line-height:1.45}
  /* ── The cover screen ─────────────────────────────────────────────────────
     Rendered LOCALLY and never from a remote URL: the old build dropped an
     <iframe> of Google Classroom/Docs/Drive on top of the page, and every one
     of those sends X-Frame-Options, so the "cover" was a blank box that
     announced something was being hidden. A local screen also paints
     instantly, works offline, and cannot break when somebody else changes a
     header.

     What it renders is the chrome of an ordinary word processor — generic by
     design, carrying no real company's logo, wordmark or product name. The
     realism comes from the things an onlooker takes in without meaning to:
     real prose instead of grey skeleton bars, a toolbar whose controls are
     legible rather than five words in a strip, a page the proportions of a
     sheet of paper, and a caret blinking where the writer stopped typing.

     Every colour and font is written out in full instead of using a site
     token, so the cover cannot inherit ZoFHub's dark palette or display font
     and end up as a white page with purple headings. */
  .panic-overlay{position:fixed;inset:0;z-index:2147483600;background:#fff;overflow:hidden;
    display:flex;flex-direction:column;text-align:left;letter-spacing:normal;
    font:400 14px/normal "Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;color:#1f1f1f}
  .panic-overlay[hidden]{display:none}
  .panic-overlay *{box-sizing:border-box}
  /* App bar: document icon, filename, menus, and the way back. */
  .pq-app{flex:none;display:flex;align-items:flex-start;gap:11px;padding:9px 15px 0;background:#fff}
  .pq-ic{flex:none;display:grid;place-items:center;width:32px;height:32px;margin-top:2px;
    border-radius:5px;background:#1a73e8;color:#fff}
  .pq-id{flex:1;min-width:0}
  .pq-titlerow{display:flex;align-items:center;gap:8px}
  .pq-doc{font-size:17px;color:#1f1f1f;padding:2px 6px;border-radius:4px;border:1px solid transparent;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:42vw}
  .pq-chip{flex:none;display:inline-flex;color:#444746}
  .pq-menu{display:flex;flex-wrap:wrap;gap:1px;margin:2px 0 0 -6px}
  .pq-menu span{padding:3px 7px;border-radius:5px;font-size:13px;color:#444746;white-space:nowrap}
  .pq-right{flex:none;display:flex;align-items:center;gap:11px;margin-left:auto;padding-top:2px}
  .pq-share{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 15px;border-radius:999px;
    background:#c2e7ff;color:#001d35;font-size:13.5px;font-weight:600;white-space:nowrap}
  /* The way back. An emergency screen that traps the user is a bug, not a
     safety feature, so this is always rendered, always focusable and never
     underneath anything. It no longer SHOUTS, though: the old build put a pill
     reading "Return to ZoFHub" in the app bar, which told anyone glancing at
     the screen exactly what the screen was hiding. It now sits where an
     account button sits, carries the real wording as its tooltip and its
     screen-reader label, and takes focus the moment the cover appears — so the
     focus ring shows the user where it is. It is one of three ways out,
     alongside Esc and pressing the hotkey again. */
  .pq-back{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;
    border:0;border-radius:50%;background:#5f6368;color:#fff;cursor:pointer}
  .pq-back:hover{background:#3c4043;box-shadow:0 1px 3px rgba(60,64,67,.45)}
  .pq-back:focus-visible{outline:2px solid #0b57d0;outline-offset:3px}
  /* Toolbar. */
  .pq-toolwrap{flex:none;padding:7px 15px 9px;background:#fff}
  .pq-tools{display:flex;align-items:center;gap:2px;height:40px;padding:0 10px;
    border-radius:999px;background:#edf2fa;overflow:hidden}
  .pq-tb{flex:none;display:grid;place-items:center;width:29px;height:29px;border-radius:50%;
    font-size:14px;color:#1f1f1f}
  .pq-sel{flex:none;display:inline-flex;align-items:center;gap:5px;height:29px;padding:0 7px;
    border-radius:5px;font-size:13px;color:#1f1f1f;white-space:nowrap}
  .pq-sep{flex:none;width:1px;height:20px;margin:0 5px;background:#c4c7c5}
  .pq-bold{font-weight:700}
  .pq-ital{font-style:italic}
  .pq-und{text-decoration:underline}
  /* Ruler. Peripheral, but its absence is one of the tells that turns a fake
     editor back into a web page wearing a toolbar. */
  .pq-rulerwrap{flex:none;padding:0 15px 4px;background:#fff;border-bottom:1px solid #e1e3e1}
  .pq-ruler{position:relative;max-width:816px;height:14px;margin:0 auto;background:#fff;
    background-image:repeating-linear-gradient(to right,#bdc1c6 0 1px,transparent 1px 48px);
    background-size:100% 4px;background-position:0 100%;background-repeat:no-repeat}
  .pq-ruler::before,.pq-ruler::after{content:"";position:absolute;top:0;bottom:0;width:90px;background:#dadce0}
  .pq-ruler::before{left:0}
  .pq-ruler::after{right:0}
  /* The page. 816px is US Letter at 96dpi, and 11pt Arial on 1.5 leading is
     what a word processor actually puts on it — so the block of text is the
     size and shape the eye expects at a glance. */
  .pq-page{flex:1;min-height:0;overflow:auto;padding:22px 15px 64px;background:#f9fbfd}
  .pq-sheet{max-width:816px;min-height:1010px;margin:0 auto;padding:82px 94px;
    background:#fff;border:1px solid #e1e3e1;box-shadow:0 1px 3px rgba(60,64,67,.14)}
  .pq-sheet h1{margin:0 0 14px;font:400 20pt/1.3 Arial,Helvetica,sans-serif;color:#1f1f1f}
  .pq-sheet p{margin:0 0 11pt;font:400 11pt/1.5 Arial,Helvetica,sans-serif;color:#1f1f1f}
  .pq-sheet ul{margin:0 0 11pt;padding-left:34px}
  .pq-sheet li{margin:0 0 5pt;font:400 11pt/1.5 Arial,Helvetica,sans-serif;color:#1f1f1f}
  /* The writer stopped mid-sentence. Nothing else sells "somebody is working
     in this document" for 1.5px of width. */
  .pq-caret{display:inline-block;width:1.5px;height:1.05em;margin-left:1px;vertical-align:-.17em;
    background:#1f1f1f;animation:pqBlink 1.08s steps(1) infinite}
  @keyframes pqBlink{50%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.pq-caret{animation:none}}
  /* On a phone a desktop app bar is itself the giveaway, so the menus, ruler
     and share pill go, and the sheet becomes the full width of the screen —
     which is how a document editor looks on a phone. */
  @media (max-width:760px){
    .pq-menu,.pq-rulerwrap,.pq-share,.pq-hide-sm{display:none}
    .pq-doc{max-width:54vw;font-size:15px}
    .pq-page{padding:0 0 40px;background:#fff}
    .pq-sheet{min-height:76vh;padding:28px 20px;border:0;box-shadow:none}
  }
  /* Everything the cover is hiding. Raising the overlay's z-index instead would
     be a race against every future banner, toast and dialog on the site — the
     cookie-consent bar already won that race and stayed on screen through a
     panic. visibility:hidden keeps the layout intact so nothing jumps on the way
     back, and removes the element from hit-testing as well as from view. */
  .pq-concealed{visibility:hidden!important}
  @media (max-width:560px){.panic-panel{top:auto;bottom:0;right:0;left:0;width:auto;border-radius:16px 16px 0 0}}`;
  document.head.appendChild(s);
}

// ── Dropdown panel ──────────────────────────────────────────────────────────
function buildPanel() {
  if (panelEl) return panelEl;
  injectStyles();
  panelEl = el('div', { class: 'panic-panel', id: 'panicPanel', hidden: true, role: 'dialog', 'aria-label': 'Panic settings' });
  const cfg = store.panic.get();
  panelEl.innerHTML = `
    <h2>🛡️ Panic / Cloak</h2>
    <p class="panic-sub">Instantly hide ZoFHub. Press your hotkey anywhere, or use the button below.</p>

    <button class="panic-now" id="panicNow" type="button">Hide site now</button>
    <p class="panic-mini" id="panicNowHint"></p>

    <label>Hotkey</label>
    <div class="panic-key">
      <kbd id="panicKey" tabindex="0">${prettyKey(cfg.key)}</kbd>
      <button class="panic-rec-btn" id="panicRec" type="button" style="cursor:pointer;border-radius:9px;padding:8px 12px;font-size:12px;font-weight:700;border:1px solid rgba(255,255,255,.3);background:transparent;color:#f7f4ff">Change</button>
    </div>

    <label>When triggered</label>
    <select id="panicMode">
      <option value="cloak">Safe tab — open the safe page in a new tab &amp; hide ZoFHub here (best)</option>
      <option value="redirect">Redirect — leave this tab for the safe page</option>
      <option value="screen">Cover screen — hide ZoFHub behind a document page</option>
    </select>

    <label>Safe destination</label>
    <select id="panicPreset">
      ${PRESETS.map(p => `<option value="${p.value}">${p.label}</option>`).join('')}
      <option value="__custom">Custom URL…</option>
    </select>
    <input id="panicCustom" type="url" placeholder="https://example.com" hidden style="margin-top:8px" />

    <label class="panic-row-check"><span>Disguise tab title &amp; favicon</span><input type="checkbox" id="panicDisguise" /></label>

    <div class="panic-btns">
      <button id="panicClose" type="button">Close</button>
      <button id="panicSave" type="button" style="background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.4)">Save</button>
    </div>`;
  document.body.appendChild(panelEl);

  const preset = $('#panicPreset', panelEl);
  const custom = $('#panicCustom', panelEl);
  const mode   = $('#panicMode', panelEl);
  const dis    = $('#panicDisguise', panelEl);
  const keyEl  = $('#panicKey', panelEl);

  // hydrate from saved config
  const matched = PRESETS.find(p => p.value === cfg.url);
  if (matched) { preset.value = matched.value; custom.hidden = true; }
  else { preset.value = '__custom'; custom.hidden = false; custom.value = cfg.url || ''; }
  // 'overlay' is the retired name for 'screen'; a saved setting must not read
  // back as an empty select.
  mode.value = cfg.mode === 'overlay' ? 'screen' : (cfg.mode || 'cloak');
  dis.checked = cfg.disguise !== false;
  updateNowHint(mode.value);

  preset.addEventListener('change', () => {
    custom.hidden = preset.value !== '__custom';
    if (!custom.hidden) custom.focus();
  });
  mode.addEventListener('change', () => updateNowHint(mode.value));

  function readForm() {
    let url;
    if (preset.value === '__custom') {
      const raw = (custom.value || '').trim();
      url = raw ? normalizeUrl(raw) : '';   // leave empty so Save can still warn
    } else {
      url = preset.value;
    }
    return { url, mode: mode.value, disguise: dis.checked, key: store.panic.get().key };
  }
  function updateNowHint(m) {
    const hint = $('#panicNowHint', panelEl);
    if (hint) hint.textContent = m === 'cloak'
      ? 'Opens the safe page in a new tab (needs pop-ups allowed) and hides ZoFHub here. Press Esc to come back.'
      : m === 'screen' ? 'Instantly covers ZoFHub with a document page and mutes any game. Your URL stays the same; press Esc to come back.'
      : 'Replaces this tab with the safe page.';
  }

  $('#panicNow', panelEl).addEventListener('click', () => { store.panic.set(readForm()); hidePanel(); panic(); });
  $('#panicSave', panelEl).addEventListener('click', () => {
    const next = readForm();
    if (!next.url) { toast('Enter a destination URL', 'err'); return; }
    store.panic.set(next);
    toast('Panic settings saved', 'ok');
    hidePanel();
  });
  $('#panicClose', panelEl).addEventListener('click', hidePanel);

  // hotkey recorder
  $('#panicRec', panelEl).addEventListener('click', () => startRecording(keyEl));
  keyEl.addEventListener('click', () => startRecording(keyEl));

  return panelEl;
}

function startRecording(keyEl) {
  recording = true;
  keyEl.textContent = 'Press keys…';
  keyEl.classList.add('recording');
  toast('Press your new hotkey (Esc to cancel)', 'ok');
}
function stopRecording(keyEl) {
  recording = false;
  keyEl?.classList.remove('recording');
  keyEl && (keyEl.textContent = prettyKey(store.panic.get().key));
}

let releasePanelFocus = null;
function showPanel() {
  buildPanel();
  panelEl.hidden = false;
  // This panel captures keystrokes to record a custom hotkey, so it matters
  // more than most that Tab can't walk out of it mid-recording.
  releasePanelFocus = trapFocus(panelEl);
}
function hidePanel() {
  if (panelEl) panelEl.hidden = true;
  if (recording) stopRecording($('#panicKey', panelEl));
  releasePanelFocus?.(); releasePanelFocus = null;
}
export function showSettings() { showPanel(); }

// ── Actions ─────────────────────────────────────────────────────────────────
function ensureOverlay() {
  // injectStyles() used to run only from buildPanel(), so a user who clicked
  // Panic without ever opening settings got an overlay with no stylesheet.
  injectStyles();
  if (overlayEl) return overlayEl;
  overlayEl = el('div', {
    class: 'panic-overlay', id: 'panicOverlay', hidden: true,
    role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Private mode',
  });
  // The fake chrome and the fake document are aria-hidden: a screen-reader user
  // gains nothing from having an invented toolbar and an invented essay read to
  // them, and needs only the one real control. The exit button is therefore NOT
  // inside an aria-hidden container — putting it there would hide the only way
  // out from the only users who cannot see where it is.
  overlayEl.innerHTML = `
    <div class="pq-app">
      <span class="pq-ic" aria-hidden="true">${pqSvg(ICON.doc, 20)}</span>
      <span class="pq-id" aria-hidden="true">
        <span class="pq-titlerow">
          <span class="pq-doc" id="pqDocName">${COVER.docName}</span>
          <span class="pq-chip">${pqSvg(ICON.star, 17)}</span>
          <span class="pq-chip">${pqSvg(ICON.folder, 17)}</span>
          <span class="pq-chip">${pqSvg(ICON.cloud, 17)}</span>
        </span>
        <span class="pq-menu"><span>File</span><span>Edit</span><span>View</span><span>Insert</span><span>Format</span><span>Tools</span><span>Extensions</span><span>Help</span></span>
      </span>
      <span class="pq-right">
        <span class="pq-share" aria-hidden="true">${pqSvg(ICON.lock, 15)}Share</span>
        <button type="button" class="pq-back" id="pqBack" title="Return to ZoFHub" aria-label="Return to ZoFHub">${pqSvg(ICON.person, 18)}</button>
      </span>
    </div>
    <div class="pq-toolwrap" aria-hidden="true">
      <div class="pq-tools">
        <span class="pq-tb">${pqSvg(ICON.undo, 17)}</span>
        <span class="pq-tb">${pqSvg(ICON.redo, 17)}</span>
        <span class="pq-tb">${pqSvg(ICON.print, 17)}</span>
        <span class="pq-tb">${pqSvg(ICON.spell, 17)}</span>
        <span class="pq-sep"></span>
        <span class="pq-sel">100%${pqSvg(ICON.caret, 13)}</span>
        <span class="pq-sep"></span>
        <span class="pq-sel pq-hide-sm">Normal text${pqSvg(ICON.caret, 13)}</span>
        <span class="pq-sep pq-hide-sm"></span>
        <span class="pq-sel pq-hide-sm">Arial${pqSvg(ICON.caret, 13)}</span>
        <span class="pq-sep"></span>
        <span class="pq-sel">11${pqSvg(ICON.caret, 13)}</span>
        <span class="pq-sep"></span>
        <span class="pq-tb pq-bold">B</span>
        <span class="pq-tb pq-ital">I</span>
        <span class="pq-tb pq-und">U</span>
        <span class="pq-sep pq-hide-sm"></span>
        <span class="pq-tb pq-hide-sm">${pqSvg(ICON.align, 17)}</span>
        <span class="pq-tb pq-hide-sm">${pqSvg(ICON.list, 17)}</span>
      </div>
    </div>
    <div class="pq-rulerwrap" aria-hidden="true"><div class="pq-ruler"></div></div>
    <div class="pq-page" aria-hidden="true">
      <div class="pq-sheet">
        <h1>${COVER.docName}</h1>
        <p>The chapter states its argument early and then spends most of its
          length defending it against the obvious objection. The second half is
          the stronger half — it stops leaning on the examples from the
          introduction and works through the reasoning a step at a time.</p>
        <p>Three things worth raising in the discussion on Thursday:</p>
        <ul>
          <li>The distinction drawn on page 112 is doing more work than the author admits.</li>
          <li>The second case study seems to cut against the claim made at the start of the chapter.</li>
          <li>Nothing here explains what happens when both conditions fail at once.</li>
        </ul>
        <p>Need to reread the last few pages before writing the conclusion<span class="pq-caret"></span></p>
      </div>
    </div>`;
  document.body.appendChild(overlayEl);
  overlayEl.querySelector('#pqBack').addEventListener('click', unpanic);
  return overlayEl;
}

// ── Silencing ───────────────────────────────────────────────────────────────
// A cover screen that leaves a game's audio playing is not concealment. Page
// media is paused; a cross-origin game iframe cannot be controlled from here, so
// its src is parked and restored on the way back. That does restart the game —
// worth saying plainly in the UI, and still the right trade when the point of
// the button is that the room has gone quiet.
const parked = [];
function silenceMedia() {
  for (const m of document.querySelectorAll('audio, video')) {
    try { if (!m.paused) { m.pause(); parked.push({ media: m }); } } catch { /* ignore */ }
  }
  for (const f of document.querySelectorAll('iframe')) {
    if (f.closest('.panic-overlay')) continue;
    const src = f.getAttribute('src');
    if (!src || src === 'about:blank') continue;
    parked.push({ frame: f, src });
    try { f.setAttribute('src', 'about:blank'); } catch { /* ignore */ }
  }
}
function restoreMedia() {
  for (const p of parked.splice(0)) {
    try {
      if (p.frame) p.frame.setAttribute('src', p.src);
      else if (p.media) p.media.play?.().catch(() => {});
    } catch { /* ignore */ }
  }
}

// Dress the TAB to match the screen. The tab strip and the cover have to agree:
// a word processor on screen sitting in a tab titled "Google", badged with a
// search engine's favicon, is a worse disguise than no disguise at all.
function disguise() {
  if (!store.panic.get().disguise) return;
  document.title = COVER.docName;
  const fav = document.querySelector('link[rel*="icon"]') || el('link', { rel: 'icon' });
  // The TYPE is remembered as well as the href. The old build set type to
  // image/x-icon and restored only the href, so coming back out of a panic left
  // ZoFHub's real PNG favicon declared as an .ico.
  if (realIcon === null) {
    realIcon = fav.getAttribute('href') || '';
    realIconType = fav.getAttribute('type') || '';
  }
  fav.setAttribute('type', 'image/svg+xml');
  fav.setAttribute('href', COVER.icon);
  if (!fav.parentNode) document.head.appendChild(fav);
}

/** Is the cover screen currently up? */
export const isPanicked = () => !!overlayEl && !overlayEl.hidden;

// Remembered so the way back restores the real tab identity, not a guess.
let realTitle = null, realIcon = null, realIconType = null;
// Siblings hidden while the cover is up, with the inline value they had before,
// so restoring puts each one back exactly as it was rather than blanking it.
const concealed = [];

export function panic() {
  const cfg = store.panic.get();
  const mode = cfg.mode === 'overlay' ? 'screen' : (cfg.mode || 'cloak');

  if (mode === 'cloak')    { openSafeTabAndHide(); return; }
  if (mode === 'redirect') {
    const dest = normalizeUrl(cfg.url);
    try { location.replace(dest); } catch { location.href = dest; }
    return;
  }
  // 'screen', and the fallback whenever nothing else applies.
  coverScreen();
}

// Cover ZoFHub in THIS tab with a locally-rendered blank document. No iframe and
// no network, so it paints instantly and can't be blocked by frame headers.
function coverScreen() {
  if (isPanicked()) return;
  hidePanel();
  if (realTitle === null) realTitle = document.title;
  disguise();

  // Nothing to fill in: the document's name belongs to the COVER, not to
  // whichever safe destination happens to be configured.
  const ov = ensureOverlay();
  silenceMedia();
  // Flag on <html> so any page's own CSS can react, and so tests have one
  // authoritative thing to assert on instead of poking at an element.
  document.documentElement.dataset.privacy = 'on';
  // The real app is hidden from assistive tech too — a screen reader reading out
  // the page behind an opaque cover would defeat the entire point.
  // Inline, not a class. A class depends on this stylesheet outranking whatever
  // the hidden element brought with it, and the cookie-consent bar won that
  // fight and stayed on screen through a panic. An inline declaration has no
  // such argument to lose. visibility (not display) keeps the layout intact so
  // nothing jumps on the way back, and it removes the node from hit-testing too.
  concealed.length = 0;
  for (const n of document.body.children) {
    if (n === ov) continue;
    concealed.push({ el: n, prev: n.style.visibility });
    n.style.visibility = 'hidden';
    n.setAttribute('aria-hidden', 'true');
  }
  ov.hidden = false;
  ov.querySelector('#pqBack')?.focus();
}

export function unpanic() {
  if (!overlayEl || overlayEl.hidden) return;
  overlayEl.hidden = true;
  delete document.documentElement.dataset.privacy;
  for (const { el: n, prev } of concealed.splice(0)) {
    n.style.visibility = prev || '';
    n.removeAttribute('aria-hidden');
  }
  for (const n of document.body.children) n.removeAttribute('aria-hidden');
  restoreMedia();
  if (realTitle !== null) { document.title = realTitle; realTitle = null; }
  if (realIcon !== null) {
    const fav = document.querySelector('link[rel*="icon"]');
    if (fav) {
      fav.setAttribute('href', realIcon);
      if (realIconType) fav.setAttribute('type', realIconType);
      else fav.removeAttribute('type');
    }
    realIcon = null; realIconType = null;
  }
  document.getElementById('panicBtn')?.focus();
}

// Open the safe page in a NEW tab, then hide ZoFHub in this one. ZoFHub serves
// its own pages with frame-ancestors 'none' / X-Frame-Options: DENY (a
// deliberate clickjacking defence), so the old trick of hosting ZoFHub inside
// an about:blank <iframe> could only ever render a blocked, blank frame — which
// is exactly why it "wasn't working". A real top-level tab always loads the
// EXACT safe page the user chose, and the local cover screen hides ZoFHub here
// without needing to frame anything.
export function openSafeTabAndHide() {
  const safe = normalizeUrl(store.panic.get().url);
  let win = null;
  try { win = window.open(safe, '_blank'); } catch { win = null; }
  if (win) {
    try { win.focus(); } catch { /* ignore */ }
    coverScreen();
    return;
  }
  // Pop-ups blocked: bail THIS tab to the safe page so the escape still works.
  toast('Pop-ups blocked — leaving for the safe page. Allow pop-ups to keep ZoFHub open behind it.', 'warn');
  try { location.replace(safe); } catch { location.href = safe; }
}

// Is the user typing somewhere? The hotkey must never fire mid-keystroke in a
// text field — a custom combo that happens to be a plain letter must not
// interrupt a form, a chat box, or any other input. Exported and
// pure (no DOM event needed, just the target) so it is testable without a
// browser — see test/panic-guard.test.mjs.
export function isEditableTarget(t) {
  if (!t) return false;
  return Boolean(t.isContentEditable) || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
}

// ── Global wire-up ──────────────────────────────────────────────────────────
function onKey(e) {
  // Recording a new hotkey?
  if (recording) {
    if (e.key === 'Escape') { e.preventDefault(); stopRecording($('#panicKey', panelEl)); return; }
    const combo = comboFromEvent(e);
    if (!combo) return;               // wait for a non-modifier key
    e.preventDefault();
    store.panic.set({ key: combo });
    stopRecording($('#panicKey', panelEl));
    toast(`Hotkey set to ${prettyKey(combo)}`, 'ok');
    return;
  }
  // Escape leaves the cover screen. Checked before the hotkey so the way out
  // works even if someone has bound their hotkey to something unreachable, and
  // before the editable-target guard: Escape must always work, even from a
  // text field, because it never types a character.
  if (e.key === 'Escape' && isPanicked()) { e.preventDefault(); unpanic(); return; }

  if (isEditableTarget(e.target)) return;

  // Trigger the configured action on the user's hotkey.
  if (eventMatchesCombo(e, store.panic.get().key)) {
    e.preventDefault();
    if (isPanicked()) { unpanic(); return; }   // same key toggles back
    panic();
  }
}
document.addEventListener('keydown', onKey, true);

// Header "Panic" button (auto-injected if the page didn't author one).
function wireHeaderButton() {
  let btn = $('#panicBtn') || $('.panic-btn');
  if (!btn) {
    const header = $('.site-header .header-inner') || $('.topbar');
    if (!header) return;
    btn = el('button', { class: 'panic-btn', id: 'panicBtn', title: 'Panic / cloak', 'aria-label': 'Panic / cloak' });
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg><span>Panic</span>`;
    header.appendChild(btn);
  }
  // THE FIX. This button used to open a settings dropdown. A control labelled
  // "Panic" that responds to a click by presenting a form is the one behaviour
  // it must never have — in the moment it exists for, the user has no time to
  // read a panel. Clicking it now panics, immediately. Settings moved to their
  // own adjacent control.
  btn.setAttribute('title', 'Hide this site now');
  btn.setAttribute('aria-label', 'Panic — hide this site now');
  btn.addEventListener('click', (e) => { e.preventDefault(); hidePanel(); panic(); });

  if (!$('#panicGear')) {
    const gear = el('button', {
      class: 'panic-gear', id: 'panicGear', type: 'button',
      title: 'Panic settings', 'aria-label': 'Panic settings',
      'aria-expanded': 'false', 'aria-haspopup': 'dialog',
    });
    gear.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" ' +
      'stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/>' +
      '<path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg>';
    gear.addEventListener('click', (e) => {
      e.preventDefault();
      buildPanel();
      if (panelEl.hidden) showPanel(); else hidePanel();
      gear.setAttribute('aria-expanded', String(!panelEl.hidden));
    });
    btn.insertAdjacentElement('afterend', gear);
  }
}

// Close the panel on outside-click.
document.addEventListener('click', (e) => {
  if (!panelEl || panelEl.hidden) return;
  if (panelEl.contains(e.target)) return;
  if (e.target.closest('#panicBtn, .panic-btn, #panicGear, .panic-gear')) return;
  hidePanel();
});

if (document.readyState !== 'loading') wireHeaderButton();
else document.addEventListener('DOMContentLoaded', wireHeaderButton);
