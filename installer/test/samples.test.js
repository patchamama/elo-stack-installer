'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../../explorer/samples.js');

test('the sample set has invoices in XML, contracts and unique names', () => {
  const names = S.SAMPLES.map(s => s.name);
  assert.strictEqual(new Set(names).size, names.length);
  assert.ok(names.filter(n => /^invoice.*\.xml$/.test(n)).length >= 3);
  assert.ok(names.filter(n => /^contract/.test(n)).length >= 2);
  for (const s of S.SAMPLES) assert.ok(s.content.length > 100, s.name);
});

// A fake Index Server: the folder and one sample exist.
function server(existing) {
  const calls = [];
  const answer = body => ({ ok: true, json: async () => body, text: async () => 'upload-ticket' });
  const fetcher = async (url, opt) => {
    assert.strictEqual(opt.headers['x-explorer'], '1');
    calls.push(url.split('?')[0]);
    if (url.startsWith('/samples/upload?')) return answer();
    const method = url.split('/').pop(), body = JSON.parse(opt.body);
    if (method === 'checkoutSord') return answer(existing.includes(body.objId) ? { result: { sord: { id: 7 } } } : { exception: 'Invalid filing path [ELOIX:5023]' });
    if (method === 'createSord') return answer({ result: { sord: { id: -1 } } });
    if (method === 'checkinSord') return answer({ result: 7 });
    if (method === 'createDoc') return answer({ result: { sord: { id: -1, path: 1 }, document: {} } });
    if (method === 'checkinDocBegin') return answer({ result: { docs: [{ ...body.document.docs[0], url: 'http://server:9090/repository/ix?cmd=writedoc&id=0' }] } });
    assert.strictEqual(body.document.docs[0].uploadResult, 'upload-ticket');
    return answer({ result: {} });
  };
  return { fetcher, calls };
}
const PATH = 'ARCPATH:¶ELO Explorer samples';

test('only the files that are not in the repository are reported as missing', async () => {
  const s = server([PATH, `${PATH}¶${S.SAMPLES[0].name}`]);
  assert.deepStrictEqual(await S.missing(s.fetcher), S.SAMPLES.slice(1).map(f => f.name));
});

test('a file is filed in the samples folder, which is created when needed', async () => {
  const s = server([]);
  await S.upload(s.fetcher, await S.folder(s.fetcher), 'a.txt', 'hello');
  assert.deepStrictEqual(s.calls, ['checkoutSord', 'createSord', 'checkinSord'].map(m => `/samples/ix/${m}`)
    .concat('/samples/ix/createDoc', '/samples/ix/checkinDocBegin', '/samples/upload', '/samples/ix/checkinDocEnd'));
});

test('every XML invoice has a text copy, because ELO indexes only the name of an XML file', () => {
  for (const xml of S.SAMPLES.filter(s => /^(invoice|credit-note).*\.xml$/.test(s.name))) {
    const copy = S.SAMPLES.find(s => s.name === xml.name.replace(/xml$/, 'txt'));
    assert.ok(copy, xml.name);
    for (const tag of ['InvoiceNumber', 'IBAN', 'VatId']) assert.ok(copy.content.includes(new RegExp(`<${tag}>([^<]+)<`).exec(xml.content)[1]), `${xml.name} ${tag}`);
  }
});

test('the upload sends the file itself: ELO stores the request body as it arrives', async () => {
  const s = server([]);
  let sent;
  await S.upload((url, opt) => { if (url.startsWith('/samples/upload?')) sent = opt.body; return s.fetcher(url, opt); }, 7, 'a.txt', 'hello');
  assert.ok(sent instanceof Blob);
  assert.strictEqual(await sent.text(), 'hello');
});
