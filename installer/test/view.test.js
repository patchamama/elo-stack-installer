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
  assert.deepStrictEqual(['pdf', 'PNG', 'json', 'html', 'docx', 'zip', ''].map(e => V.kind(e)), ['pdf', 'image', 'text', 'html', 'office', 'other', 'other']);
  for (const e of ['pdf', 'png', 'json', 'docx', 'zzz']) assert.ok(V.icon(e).length > 0);
});

test('code is coloured by token and the words stay marked and escaped', () => {
  const js = V.code('// note\nconst vat = "a<b" + 19;', 'js', ['vat']);
  assert.match(js, /<i class="t-com">\/\/ note<\/i>/);
  assert.match(js, /<i class="t-key">const<\/i> <mark>vat<\/mark>/);
  assert.match(js, /<i class="t-str">&quot;a&lt;b&quot;<\/i>/);
  assert.match(js, /<i class="t-num">19<\/i>/);
  assert.match(V.code('{ "limit": 1000, "ok": true }', 'json', []), /<i class="t-attr">&quot;limit&quot;<\/i>.*<i class="t-key">true<\/i>/);
  assert.match(V.code('table th { color: #fff; }', 'css', []), /<i class="t-attr">color<\/i>.*<i class="t-num">#fff<\/i>/);
  assert.match(V.code('<a href="x">t</a>', 'xml', []), /<i class="t-tag">&lt;a<\/i> <i class="t-attr">href<\/i>=<i class="t-str">&quot;x&quot;<\/i>/);
});

test('the text of office documents is read from their parts, stored or compressed', async () => {
  const zlib = require('zlib');
  const S = require('../../explorer/samples.js');
  for (const [name, expected] of [['minutes-workshop.docx', /Workshop/], ['budget-2027.xlsx', /Monitor.*219/s], ['project-kickoff.pptx', /Kickoff/]]) {
    const bytes = S.SAMPLES.find(f => f.name === name).content;
    assert.match(await V.officeText(bytes), expected, name);
  }
  // The same, deflated, as office programs write it.
  const data = Buffer.from('<w:document><w:p><w:t>Compressed &amp; read</w:t></w:p></w:document>'), packed = zlib.deflateRawSync(data), file = Buffer.from('word/document.xml');
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt16LE(file.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(packed.length, 20); central.writeUInt16LE(file.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + file.length + packed.length, 16);
  assert.strictEqual(await V.officeText(Buffer.concat([local, file, packed, central, file, end])), 'Compressed & read');
});
