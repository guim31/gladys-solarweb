// -----------------------------------------------------------------------------
// Every text shown to the user exists in the four languages of the Gladys
// interface (en, fr, de, es), is not empty, fits where it is shown, and the
// German one says "du" (the register chosen for guim31's integrations).
//
// The manifest is walked whole: any object carrying a language key is a
// multi-language text. The code texts all live in src/i18n.js, and a scan of
// the sources makes sure none is written anywhere else. The four user docs
// (docs/<lang>.md) must have the same sections.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import {
  BATTERY_MODES,
  DEVICE_NAMES,
  ERROR_TEXTS,
  FEATURE_NAMES,
  LANGUAGES,
  MESSAGES,
  WIDGET_MESSAGES,
  WIDGET_TEXT,
} from '../src/i18n.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const manifest = JSON.parse(await read('../gladys-assistant-integration.json'));

const LANGUAGE_KEYS = new Set(['en', 'fr', 'de', 'es', 'it', 'nl', 'pt', 'pl']);
// The formal German address, capitalized ("Sie", "Ihr"...): never, German
// says "du". Lowercase "sie"/"ihr" (they, her) stay allowed.
const FORMAL_GERMAN = /\b(Sie|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres|Ihnen)\b/;

/**
 * Check one multi-language object.
 * @param {object} text
 * @param {string} path where it was found, for the messages
 * @param {number} max the bound, in characters per language
 */
function checkText(text, path, max) {
  assert.deepEqual(Object.keys(text).sort(), [...LANGUAGES].sort(), `${path}: en, fr, de, es`);
  for (const lang of LANGUAGES) {
    const value = text[lang];
    assert.equal(typeof value, 'string', `${path}.${lang} is a string`);
    assert.ok(value.trim().length > 0, `${path}.${lang} is empty`);
    assert.ok(value.length <= max, `${path}.${lang} is ${value.length} characters, ${max} max`);
  }
  assert.doesNotMatch(text.de, FORMAL_GERMAN, `${path}.de must say "du"`);
}

/** The bound of a manifest text, from where it sits. */
function manifestBound(path) {
  if (path === 'description') return 100;
  if (/^widgets\[\d+\]\.label$/.test(path)) return 30;
  if (/^widgets\[\d+\]\.description$/.test(path)) return 100;
  if (/\.label$/.test(path)) return 60;
  return 400;
}

/** Every multi-language object of a JSON tree, with its path. */
function* multiLanguageObjects(node, path = '') {
  if (Array.isArray(node)) {
    for (const [index, item] of node.entries()) {
      yield* multiLanguageObjects(item, `${path}[${index}]`);
    }
    return;
  }
  if (node === null || typeof node !== 'object') return;
  if (Object.keys(node).some((key) => LANGUAGE_KEYS.has(key))) {
    yield [path, node];
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    yield* multiLanguageObjects(value, path ? `${path}.${key}` : key);
  }
}

test('every multi-language text of the manifest has en, fr, de and es', () => {
  const found = [...multiLanguageObjects(manifest)];
  // Guard against a walk that silently finds nothing.
  assert.ok(found.length >= 40, `only ${found.length} texts found in the manifest`);
  for (const [path, text] of found) {
    checkText(text, path, manifestBound(path));
  }
});

test('device and feature names, text states: four languages, short', () => {
  checkText(DEVICE_NAMES.system, 'DEVICE_NAMES.system', 40);
  for (const [key, name] of Object.entries(FEATURE_NAMES)) {
    checkText(name, `FEATURE_NAMES.${key}`, 40);
  }
  // Shown as status values in the widget: 40 characters at most.
  for (const [key, text] of Object.entries(BATTERY_MODES)) {
    checkText(text, `BATTERY_MODES.${key}`, 20);
  }
  checkText(ERROR_TEXTS.none, 'ERROR_TEXTS.none', 40);
  checkText(ERROR_TEXTS.code(65535), 'ERROR_TEXTS.code', 40);
});

test('widget texts: tile and status labels within the SDK bounds', () => {
  for (const [key, text] of Object.entries(WIDGET_TEXT)) {
    // Tile labels: 24 characters; the chart title is longer.
    checkText(text, `WIDGET_TEXT.${key}`, key === 'chartTitle' ? 60 : 24);
  }
  for (const [key, text] of Object.entries(WIDGET_MESSAGES)) {
    checkText(text, `WIDGET_MESSAGES.${key}`, 300);
  }
});

test('connection status and action messages, built with values as long as real ones', () => {
  for (const key of ['notConfigured', 'invalidKey', 'forbidden', 'noSystem']) {
    checkText(MESSAGES[key], `MESSAGES.${key}`, 300);
  }
  checkText(MESSAGES.rateLimited(120), 'MESSAGES.rateLimited', 300);
  checkText(MESSAGES.unreachable('connection failed (ENOTFOUND)'), 'MESSAGES.unreachable', 300);
  checkText(MESSAGES.invalidIds('x'.repeat(120)), 'MESSAGES.invalidIds', 300);
  checkText(
    MESSAGES.publishFailed('Request failed with status code 422'),
    'MESSAGES.publishFailed',
    300,
  );
  // Names are cut at 120 characters by the action.
  for (const missing of [0, 3]) {
    checkText(
      MESSAGES.found({ count: 12, names: 'n'.repeat(120), missing }),
      'MESSAGES.found',
      300,
    );
  }
});

test('no multi-language text is written outside src/i18n.js', async () => {
  const sources = ['../index.js'];
  for (const dir of ['../src/', '../src/solarweb/']) {
    for (const entry of await readdir(new URL(dir, import.meta.url), { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'i18n.js') {
        sources.push(`${dir}${entry.name}`);
      }
    }
  }
  assert.ok(sources.length >= 10, 'every source file is scanned');
  for (const path of sources) {
    const source = await read(path);
    assert.doesNotMatch(
      source,
      /\b(en|fr|de|es)\s*:\s*['"`]/,
      `${path} writes a text by hand: move it to src/i18n.js`,
    );
  }
});

/** The outline of a Markdown doc: the level of each heading, in order. */
function outline(markdown) {
  return markdown
    .split('\n')
    .filter((line) => /^#{1,3} /.test(line))
    .map((line) => line.match(/^#+/)[0].length);
}

test('the four user docs exist and have the same sections', async () => {
  const docs = {};
  for (const lang of LANGUAGES) {
    docs[lang] = await read(`../docs/${lang}.md`);
  }
  const reference = outline(docs.en);
  assert.ok(reference.filter((level) => level === 2).length >= 8, 'en: at least 8 sections');
  for (const lang of LANGUAGES) {
    assert.deepEqual(outline(docs[lang]), reference, `docs/${lang}.md: same sections as en`);
    assert.ok(docs[lang].length >= 3000, `docs/${lang}.md is complete`);
    assert.match(docs[lang], /Fronius/);
  }
  // Developed without a Query API access: said in every language.
  const untested = {
    en: /Developed without the hardware/,
    fr: /Développée sans le matériel/,
    de: /Ohne die Hardware entwickelt/,
    es: /Desarrollada sin el hardware/,
  };
  for (const lang of LANGUAGES) {
    assert.match(
      docs[lang],
      untested[lang],
      `docs/${lang}.md says it was developed without hardware`,
    );
  }
  assert.doesNotMatch(docs.de, FORMAL_GERMAN, 'docs/de.md must say "du"');
});

test('the checks catch a missing language and the formal German address', () => {
  assert.throws(() => checkText({ en: 'Play', fr: 'Lecture', de: 'Abspielen' }, 'x', 24));
  assert.throws(() => checkText({ en: 'a', fr: 'a', de: 'a', es: '' }, 'x', 24));
  assert.throws(() => checkText({ en: 'a', fr: 'a', de: 'a'.repeat(25), es: 'a' }, 'x', 24));
  assert.throws(() =>
    checkText({ en: 'a', fr: 'a', de: 'Geben Sie Ihre IP-Adresse ein', es: 'a' }, 'x', 60),
  );
  checkText({ en: 'a', fr: 'a', de: 'Gib deine IP-Adresse ein', es: 'a' }, 'x', 60);
  assert.notDeepEqual(outline('# A\n## B\n## C'), outline('# A\n## B\n### C'));
});
