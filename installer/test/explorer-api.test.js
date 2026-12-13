'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApi } = require('../../explorer/api.js');

const GUID = '(3F91D1CD-A24E-FB0E-129C-7076182B653E)';
// A fake Index Server behind the transport: records the calls, answers like IX.
async function start() {
  const calls = [];
  const transport = async (url, opt = {}) => {
    calls.push({ url, ...opt, body: opt.body && String(opt.body) });
    const json = data => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(data)) });
    if (url.includes('cmd=readdoc')) return { status: 200, headers: {}, body: Buffer.from('<b>hi</b>') };
    const method = url.split('/').pop();
    if (method === 'checkoutSord') return json({ result: { sord: { id: 1 } } });
    if (method === 'findFirstSords') return json({ result: { searchId: 's', sords: [{ guid: GUID, name: 'a.pdf', maskName: 'Freie Eingabe' }, { guid: GUID, name: 'b.txt' }] } });
    if (method === 'checkoutDoc') return json({ result: { sord: { name: 'page', maskName: 'M', refPaths: [{ pathAsString: '¶Folder¶Sub' }] }, document: { docs: [{ ext: 'html', url: 'http://server:9090/repository/ix?cmd=readdoc1&ticket=T' }] } } });
    return json({ result: {} });
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'elo-api-')), 'sources.json');
  const server = createApi({ file, transport, local: { url: 'http://server:9090/repository/ix', webUrl: 'http://localhost:9290/repository/ix', user: 'Administrator', password: 'elo' } });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, headers = { 'x-explorer': '1' }) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { calls, file, base, post, get: p => fetch(base + p), close: () => server.close() };
}

test('sources are added, listed without passwords and removed; writing needs the page header', async t => {
  const api = await start(); t.after(api.close);
  const body = { name: 'Other', url: 'http://localhost:9090/repository/ix', user: 'u', password: 'secret' };
  assert.strictEqual((await api.post('/api/sources', body, {})).status, 403);
  const added = await (await api.post('/api/sources', body)).json();
  assert.match(api.calls.at(-1).url, /^http:\/\/host\.docker\.internal:9090\/repository\/rest\/IXServicePortIF\/checkoutSord$/);
  const list = await (await api.get('/api/sources')).json();
  assert.deepStrictEqual(list.sources.map(s => [s.id, s.name]), [['local', 'This installation'], [added.id, 'Other']]);
  assert.ok(!JSON.stringify(list).includes('secret'));
  await fetch(`${api.base}/api/sources?id=${added.id}`, { method: 'DELETE', headers: { 'x-explorer': '1' } });
  assert.strictEqual((await (await api.get('/api/sources')).json()).sources.length, 1);
});

test('a source without Elasticsearch is searched through the Index Server, filtered by file type', async t => {
  const api = await start(); t.after(api.close);
  const r = await (await api.post('/api/search?source=local', { q: 'hello elo_ext:pdf' })).json();
  assert.deepStrictEqual(r.hits.hits.map(h => h.fields.title_none[0]), ['a.pdf']);
  const sent = JSON.parse(api.calls.find(c => c.url.endsWith('findFirstSords')).body);
  assert.strictEqual(sent.findInfo.findDirect.query, 'hello');
});

test('a hit tells its path and links, and its file is served without being able to run', async t => {
  const api = await start(); t.after(api.close);
  const doc = await (await api.get(`/api/doc?source=local&guid=${encodeURIComponent(GUID)}`)).json();
  assert.deepStrictEqual([doc.name, doc.ext, doc.path], ['page', 'html', 'Folder / Sub']);
  assert.strictEqual(doc.webUrl, `http://localhost:9290/repository/plugin/de.elo.ix.plugin.proxy/web/pages/startup.jsp?guid=${GUID}`);
  assert.strictEqual(doc.elodms, `elodms://${GUID}`);
  const file = await api.get(`/api/file?source=local&guid=${encodeURIComponent(GUID)}`);
  assert.strictEqual(file.headers.get('content-security-policy'), 'sandbox');
  assert.strictEqual(file.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(await file.text(), '<b>hi</b>');
  assert.strictEqual((await api.get('/api/doc?source=local&guid=../etc')).status, 400);
});
