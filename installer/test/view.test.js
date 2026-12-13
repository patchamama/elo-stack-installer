'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('../../explorer/view.js');

test('the words to highlight come from the query, without operators and field names', () => {
  assert.deepStrictEqual(V.terms('"notice period" AND contract* NOT elo_ext:pdf title_none:invoice* Computerblits~1'), ['notice period', 'contract', 'invoice', 'Computerblits']);
});

test('content is escaped before the words are marked', () => {
  assert.strictEqual(V.mark('<b>Contract</b> & amp', ['contract', 'amp']), '&lt;b&gt;<mark>Contract</mark>&lt;/b&gt; &amp; <mark>amp</mark>');
});

test('every file type gets an icon and a way to be shown', () => {
  assert.deepStrictEqual(['pdf', 'PNG', 'json', 'html', 'docx', ''].map(e => V.kind(e)), ['pdf', 'image', 'text', 'html', 'other', 'other']);
  for (const e of ['pdf', 'png', 'json', 'docx', 'zzz']) assert.ok(V.icon(e).length > 0);
});
