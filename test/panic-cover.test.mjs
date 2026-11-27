// public/js/panic.js's cover screen — the local page that masks ZoFHub when
// the panic key is pressed.
//
// A cover only works if nothing on it reads as a cover, so what follows is not
// a style guide. Every assertion here is a detail that has actually given the
// screen away: an exit control captioned "Return to ZoFHub" sitting in the app
// bar, which named the hidden site to anyone glancing at the monitor; grey
// skeleton bars where a document's sentences belong, which read as a page still
// loading; a favicon fetched from a CDN, which arrives late, or never, onto a
// screen whose whole job is to paint instantly; and a filename taken from the
// configured safe destination, which is how a word processor came to have
// "Google" written where its title goes.
//
// Asserted against the SOURCE: panic.js needs a DOM to run and this suite has
// no DOM library — the same reasoning as test/panic-guard.test.mjs.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = readFileSync(join(ROOT, 'public', 'js', 'panic.js'), 'utf8');

// Slice out just the overlay's markup template. Scoping matters: the PRESETS
// list elsewhere in this file legitimately names Google half a dozen times, and
// a whole-file search for brand names would match those instead of the cover.
function slice(startMarker, endMarker) {
  const at = SRC.indexOf(startMarker);
  if (at < 0) throw new Error(`cannot find ${startMarker} — this test needs updating, not the source`);
  const from = at + startMarker.length;
  const end = SRC.indexOf(endMarker, from);
  if (end < 0) throw new Error(`unterminated block after ${startMarker}`);
  return SRC.slice(from, end);
}

const MARKUP = slice('overlayEl.innerHTML = `', '`;');
const PRESETS = slice('const PRESETS = [', '];');
// Only the cover's own rules, not the settings panel's. Taken as one region
// rather than by filtering lines: most of these rules wrap over several lines,
// and a line filter silently keeps the selector while dropping the half of the
// declarations that happen to sit underneath it.
const COVER_CSS = slice('.panic-overlay{position:fixed', '.pq-concealed{');
// What an onlooker can actually read: tags and attributes stripped away.
const VISIBLE = MARKUP.replace(/<[^>]*>/g, ' ').replace(/\$\{[^}]*\}/g, ' ');

describe('the cover never names what it is hiding', () => {
  test('the exit control carries its wording as a tooltip and a label, never as caption text', () => {
    const btn = MARKUP.match(/<button[^>]*id="pqBack"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(btn, 'the cover must render a #pqBack button');
    const [openTag] = btn[0].split('>');
    assert.match(openTag, /aria-label="Return to ZoFHub"/, 'screen-reader users need the real wording');
    assert.match(openTag, /title="Return to ZoFHub"/, 'hovering should still explain it');
    assert.ok(!/ZoFHub/.test(btn[1]), 'the button must not SAY "ZoFHub" on screen — that is the giveaway');
  });

  test('no text rendered on the cover mentions ZoFHub at all', () => {
    assert.ok(!/ZoFHub/.test(VISIBLE), `visible cover text names ZoFHub: ${VISIBLE.trim().slice(0, 160)}`);
  });

  test('the cover imitates no real company product', () => {
    for (const brand of ['Google', 'Classroom', 'Drive', 'Microsoft', 'Office', 'gstatic']) {
      assert.ok(!new RegExp(brand, 'i').test(MARKUP), `the cover must stay generic, found "${brand}"`);
    }
  });
});

describe('the cover renders a document, not a placeholder', () => {
  test('the grey skeleton bars are gone for good', () => {
    assert.ok(!/pq-line/.test(SRC), 'skeleton bars read as a page still loading, not as text');
  });

  test('the page holds real sentences and a real list', () => {
    const words = VISIBLE.trim().split(/\s+/).filter(Boolean);
    assert.ok(words.length >= 60, `only ${words.length} words of cover text — too sparse to read as a document`);
    assert.ok((MARKUP.match(/<li>/g) || []).length >= 3, 'a list is what notes actually look like');
    assert.match(MARKUP, /<h1>/, 'the document needs a heading');
  });

  test('a caret marks where the writer stopped typing', () => {
    assert.match(MARKUP, /pq-caret/, 'the blinking caret is what sells an open editor');
    assert.match(COVER_CSS, /\.pq-caret\{[^}]*animation:/, 'the caret has to actually blink');
  });

  test('the caret stops blinking for anyone who asked for less motion', () => {
    assert.match(SRC, /prefers-reduced-motion:reduce\)\{\.pq-caret\{animation:none\}\}/);
  });

  test('the chrome a word processor has is all present', () => {
    for (const part of ['pq-app', 'pq-doc', 'pq-menu', 'pq-tools', 'pq-ruler', 'pq-sheet']) {
      assert.match(MARKUP, new RegExp(part), `missing ${part}`);
    }
  });
});

describe('the cover paints instantly, with nothing to fetch', () => {
  test('the markup requests nothing over the network', () => {
    assert.ok(!/https?:\/\//.test(MARKUP), 'a cover that waits on a request is a cover that flashes');
  });

  test('the disguise favicon is drawn inline rather than fetched from a CDN', () => {
    assert.match(SRC, /icon: 'data:image\/svg\+xml,'/, 'the favicon must be a data URI');
    assert.ok(!/gstatic|kastatic|favicon\.ico/.test(SRC), 'no remote favicon may come back');
  });
});

describe('the cover and the tab strip tell the same story', () => {
  test('the tab title is the document name, not the chosen safe destination', () => {
    assert.match(SRC, /document\.title = COVER\.docName/);
  });

  test('the preset destinations carry no titles or icons to disagree with', () => {
    assert.ok(!/title:/.test(PRESETS), 'a per-destination title is what put "Google" in the title bar');
    assert.ok(!/icon:/.test(PRESETS), 'a per-destination favicon contradicts the document on screen');
  });

  test('coming back restores the favicon type as well as its href', () => {
    assert.match(SRC, /realIconType/, 'the old build left a PNG favicon declared as an .ico');
    assert.match(SRC, /removeAttribute\('type'\)/, 'a tab that never had a type must not gain one');
  });
});

describe('the cover can always be left', () => {
  test('the exit button is not hidden from assistive technology', () => {
    const btn = MARKUP.match(/<button[^>]*id="pqBack"[^>]*>/)[0];
    assert.ok(!/aria-hidden/.test(btn), 'the one real control must stay in the accessibility tree');
  });

  test('the container holding the exit button is not aria-hidden either', () => {
    const wrap = MARKUP.match(/<span class="pq-right"[^>]*>/);
    assert.ok(wrap, 'the exit button needs its own non-hidden container');
    assert.ok(!/aria-hidden/.test(wrap[0]),
      'aria-hidden here would hide the only way out from the only users who cannot see it');
  });

  test('the exit button takes focus as the cover appears, so the ring shows where it is', () => {
    assert.match(SRC, /pqBack'\)\?\.focus\(\)/);
  });

  test('Escape is handled before the typing guard, so it works from a text field too', () => {
    const esc = SRC.indexOf("e.key === 'Escape' && isPanicked()");
    const guard = SRC.indexOf('if (isEditableTarget(e.target)) return;');
    assert.ok(esc > 0, 'Escape must leave the cover');
    assert.ok(guard > esc, 'Escape must be checked before the editable-target guard swallows the event');
  });
});

describe('the cover cannot inherit ZoFHub theme', () => {
  test('no cover rule reads a site colour token', () => {
    assert.ok(!/var\(--/.test(COVER_CSS),
      'a var(--text) here would paint the fake document in ZoFHub dark-mode colours');
  });

  test('the overlay states its own background, colour and font outright', () => {
    // The remainder of the .panic-overlay declaration block, which is where a
    // cover that forgot to set one of these would start showing through.
    const base = COVER_CSS.slice(0, COVER_CSS.indexOf('}'));
    assert.match(base, /background:#fff/);
    assert.match(base, /color:#1f1f1f/);
    assert.match(base, /font:400 14px/);
  });

  test('desktop-only chrome is dropped on a phone', () => {
    const at = COVER_CSS.indexOf('@media (max-width:760px){');
    assert.ok(at > 0, 'the cover needs a narrow-screen layout');
    const phone = COVER_CSS.slice(at, at + 400);
    for (const part of ['.pq-menu', '.pq-rulerwrap', '.pq-share']) {
      assert.match(phone, new RegExp(part.replace('.', '\\.')), `${part} should not survive on a narrow screen`);
    }
  });
});
