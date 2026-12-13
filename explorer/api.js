// Backend of the search page: the ELO sources it can query, document details and files, and the calls that file samples.
// Runs inside the explorer (no dependencies). Only this computer reaches it, through the explorer's nginx.
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { createDb, drivers } = require('./db.js');

const TYPES = { pdf: 'application/pdf', html: 'text/html', htm: 'text/html', xml: 'text/xml', json: 'application/json', css: 'text/css', js: 'text/plain',
  txt: 'text/plain', csv: 'text/plain', md: 'text/plain', eml: 'text/plain', log: 'text/plain', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' };
const GUID = /^\(?[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\)?$/;
const IX_METHODS = ['checkoutSord', 'createSord', 'checkinSord', 'createDoc', 'checkinDocBegin', 'checkinDocEnd'];
const ALL = { bset: '-1' };

// One request; self-signed certificates are accepted (test installations).
function request(url, { method = 'GET', headers = {}, body, cert, key } = {}) {
  return new Promise((done, failed) => {
    const req = (url.startsWith('https:') ? https : http).request(url, { method, headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) }, cert, key, rejectUnauthorized: false, timeout: 120000 }, res => {
      const parts = [];
      res.on('data', part => parts.push(part));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('timeout', () => req.destroy(new Error('no answer')));
    req.on('error', failed);
    req.end(body);
  });
}

class Refused extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

function createApi({ file, local, transport = request, db, web }) {
  const stored = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  const save = list => fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
  const sources = () => [...(local ? [{ id: 'local', name: 'This installation', ...local }] : []), ...stored()];
  const sourceOf = id => { const all = sources(); const s = id ? all.find(e => e.id === id) : all[0]; if (!s) throw new Refused('unknown source', 404); return s; };
  const auth = (user, password) => ({ authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` });
  // "localhost" typed in the page means this computer, not the container.
  const reachable = url => url.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/i, '$1host.docker.internal');

  async function ix(source, method, body) {
    const url = `${reachable(source.url).replace(/\/ix\/?$/, '')}/rest/IXServicePortIF/${method}`;
    const res = await transport(url, { method: 'POST', headers: { ...auth(source.user, source.password), 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let data;
    try { data = JSON.parse(res.body.toString('utf8')); } catch { throw new Refused(`${source.name}: the Index Server answered ${res.status}`, 502); }
    if (data.exception) throw new Refused(data.exception, 502);
    return data.result;
  }
  // Addresses that IX hands out name its own host: keep the query, use the address of the source.
  const ixAddress = (source, given) => `${reachable(source.url)}?${String(given).split('?').slice(1).join('?')}`;

  async function search(source, { q = '', body }) {
    if (source.esUrl) {
      const res = await transport(`${reachable(source.esUrl).replace(/\/+$/, '')}/repository/_search`, { method: 'POST', headers: { ...auth(source.esUser || source.user, source.esPassword || source.password), 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (res.status !== 200) throw new Refused(`Elasticsearch answered ${res.status}`, 502);
      return JSON.parse(res.body.toString('utf8'));
    }
    const started = Date.now(), types = [...q.matchAll(/elo_ext:\(?([\w ]+(?:OR [\w]+)*)\)?/g)].flatMap(m => m[1].split(/\s+OR\s+|\s+/)).map(e => e.toLowerCase());
    const words = q.replace(/elo_ext:(\([^)]*\)|\S+)/g, '').trim();
    const findInfo = words ? { findDirect: { query: words, searchInSordName: true, searchInFulltext: true, searchInMemo: true, searchInIndex: true } } : { findByType: { typeDocuments: true } };
    const found = await ix(source, 'findFirstSords', { findInfo, max: types.length ? 200 : 25, sordZ: ALL });
    const sords = (found.sords || []).filter(s => !types.length || types.includes(/\.(\w+)$/.exec(s.name)?.[1]?.toLowerCase())).slice(0, 25);
    if (found.searchId) await ix(source, 'findClose', { searchId: found.searchId }).catch(() => {});
    return { took: Date.now() - started, hits: { total: { value: sords.length }, hits: sords.map(s => ({ _id: s.guid, fields: { sord_guid: [s.guid], title_none: [s.name], sord_maskName: [s.maskName || ''] } })) } };
  }

  async function details(source, guid) {
    if (!GUID.test(guid || '')) throw new Refused('bad document id');
    const editInfoZ = { bset: '-1', sordZ: ALL };
    let info, doc;
    try { info = await ix(source, 'checkoutDoc', { objId: guid, lockZ: { bset: '0' }, editInfoZ }); doc = info.document?.docs?.[0]; }
    catch { info = await ix(source, 'checkoutSord', { objId: guid, lockZ: { bset: '0' }, editInfoZ }); }
    const web = (source.webUrl || source.url).replace(/\/ix\/?$/, '');
    const id = guid.startsWith('(') ? guid : `(${guid})`;
    return { guid: id, name: info.sord?.name || '', mask: info.sord?.maskName || '', ext: (doc?.ext || '').toLowerCase(), url: doc?.url,
      path: (info.sord?.refPaths?.[0]?.pathAsString || '').split('¶').filter(Boolean).join(' / '),
      webUrl: `${web}/plugin/de.elo.ix.plugin.proxy/web/pages/startup.jsp?guid=${id}`, elodms: `elodms://${id}` };
  }

  async function addSource(input) {
    const clean = k => String(input[k] || '').trim();
    const source = { id: `s${Date.now().toString(36)}`, name: clean('name'), url: clean('url').replace(/\/+$/, ''), user: clean('user'), password: String(input.password || '') };
    if (!source.name || !/^https?:\/\/\S+\/ix$/.test(source.url) || !source.user) throw new Refused('name, IX URL (…/ix) and user are required');
    if (clean('esUrl')) Object.assign(source, { esUrl: clean('esUrl'), esUser: clean('esUser'), esPassword: String(input.esPassword || '') });
    await ix(source, 'checkoutSord', { objId: '1', lockZ: { bset: '0' }, editInfoZ: { bset: '0', sordZ: ALL } });   // wrong address or login fails here
    save([...stored(), source]);
    return { id: source.id };
  }

  const read = req => new Promise((done, failed) => {
    const parts = []; let size = 0;
    req.on('data', part => { size += part.length; if (size > 64 * 1024 * 1024) failed(new Refused('too large', 413)); else parts.push(part); });
    req.on('end', () => done(Buffer.concat(parts)));
  });

  return http.createServer(async (req, res) => {
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    try {
      // Only the names this server is called by: a foreign name pointing here (DNS rebinding) gets nothing.
      if (!/^(localhost|127\.0\.0\.1|explorer-api)(:\d+)?$/.test(req.headers.host || '')) throw new Refused('unknown host', 403);
      const url = new URL(req.url, 'http://explorer'), p = url.pathname, source = url.searchParams.get('source');
      // On its own (no nginx in front) the pages are served from here.
      if (web && req.method === 'GET') {
        if (p === '/' || p === '/search') { res.writeHead(302, { location: '/search/' }); return res.end(); }
        const file = /^\/search\/(search\.html|db\.html|samples\.js|view\.js)?$/.exec(p);
        if (file) {
          const name = file[1] || 'search.html';
          res.writeHead(200, { 'content-type': `${name.endsWith('.js') ? 'text/javascript' : 'text/html'}; charset=utf-8` });
          return res.end(fs.readFileSync(path.join(web, name)));
        }
      }
      // Anything but reading needs the page's own header: another website cannot send it (no CORS is granted).
      if (req.method !== 'GET' && req.headers['x-explorer'] !== '1') throw new Refused('only from the search page', 403);
      const json = async () => JSON.parse((await read(req)).toString('utf8') || '{}');
      if (p === '/api/sources' && req.method === 'GET') return send(200, { sources: sources().map(s => ({ id: s.id, name: s.name, url: s.id === 'local' ? s.webUrl || s.url : s.url, es: Boolean(s.proxy || s.esUrl), proxy: Boolean(s.proxy) })), standalone: Boolean(web) });
      if (p === '/api/sources' && req.method === 'POST') return send(200, await addSource(await json()));
      if (p === '/api/sources' && req.method === 'DELETE') { save(stored().filter(s => s.id !== url.searchParams.get('id'))); return send(200, {}); }
      if (p === '/api/search' && req.method === 'POST') return send(200, await search(sourceOf(source), await json()));
      if (p === '/api/doc') { const { url: _, ...doc } = await details(sourceOf(source), url.searchParams.get('guid')); return send(200, doc); }
      if (p === '/api/file') {
        const s = sourceOf(source), doc = await details(s, url.searchParams.get('guid'));
        if (!doc.url) throw new Refused('this entry has no file', 404);
        const got = await transport(ixAddress(s, doc.url), { headers: auth(s.user, s.password) });
        if (got.status !== 200) throw new Refused(`the file could not be read (${got.status})`, 502);
        const name = encodeURIComponent(/\.\w+$/.test(doc.name) ? doc.name : `${doc.name}.${doc.ext}`);
        res.writeHead(200, { 'content-type': `${TYPES[doc.ext] || 'application/octet-stream'}; charset=utf-8`, 'x-content-type-options': 'nosniff',
          'content-disposition': `${url.searchParams.has('download') || !TYPES[doc.ext] ? 'attachment' : 'inline'}; filename*=UTF-8''${name}`,
          // A document is shown, never executed (the browser's PDF viewer does not work sandboxed; a PDF runs no page script).
          ...(doc.ext === 'pdf' ? {} : { 'content-security-policy': 'sandbox' }) });
        return res.end(got.body);
      }
      if (db && p.startsWith('/api/db/')) {
        const what = p.slice(8), q = Object.fromEntries(url.searchParams);
        if (what === 'connections' && req.method === 'GET') return send(200, { connections: db.list() });
        if (what === 'connections' && req.method === 'POST') return send(200, await db.add(await json()));
        if (what === 'connections' && req.method === 'DELETE') { db.remove(q.id); return send(200, {}); }
        try {
          if (what === 'databases') return send(200, { databases: await db.databases(q.conn) });
          if (what === 'tables') return send(200, { tables: await db.tables(q.conn, q.database) });
          if (what === 'rows') return send(200, await db.rows(q.conn, q.database, q));
          if (what === 'query' && req.method === 'POST') return send(200, await db.query(q.conn, q.database, await json()));
          if (what === 'search' && req.method === 'POST') return send(200, await db.search(q.conn, q.database, await json()));
        } catch (e) { throw e.status ? e : new Refused(e.message, 502); }
      }
      const method = /^\/samples\/ix\/(\w+)$/.exec(p)?.[1];
      if (method && IX_METHODS.includes(method) && req.method === 'POST') {
        const s = sourceOf(source);
        try { return send(200, { result: await ix(s, method, await json()) }); } catch (e) { return send(200, { exception: e.message }); }
      }
      if (p === '/samples/upload' && req.method === 'POST') {
        const s = sourceOf(source); url.searchParams.delete('source');
        const got = await transport(`${reachable(s.url)}?${url.searchParams}`, { method: 'POST', headers: { ...auth(s.user, s.password), 'content-type': req.headers['content-type'] }, body: await read(req) });
        res.writeHead(got.status, { 'content-type': 'text/plain' });
        return res.end(got.body);
      }
      send(404, { error: 'not found' });
    } catch (error) {
      send(error.status || 502, { error: error.message });
    }
  });
}

module.exports = { createApi };

if (require.main === module) {
  const env = process.env, repo = env.REPO || 'repository', standalone = env.STANDALONE === '1';
  // Inside a stack the ELO and its databases are known; on its own they come from the variables, or are added in the page.
  const ix = env.ELO_IX_URL || (standalone ? '' : `http://server:9090/${repo}/ix`);
  const builtin = [
    env.PG_PASSWORD && { id: 'pg', name: 'ELO PostgreSQL', type: 'postgres', host: env.PG_HOST || 'postgres', port: Number(env.PG_PORT) || 5432, user: env.PG_USER || 'elodb', password: env.PG_PASSWORD },
    env.MSSQL_PASSWORD && { id: 'mssql', name: 'DocXtractor SQL Server', type: 'mssql', host: env.MSSQL_HOST || 'mssql', port: Number(env.MSSQL_PORT) || 1433, user: env.MSSQL_USER || 'sa', password: env.MSSQL_PASSWORD },
  ].filter(Boolean);
  createApi({
    file: '/data/sources.json',
    local: ix ? { url: ix, webUrl: standalone ? ix : `http://localhost:${env.ELO_WEB_PORT || 9090}/${repo}/ix`, user: env.ELO_USER, password: env.ELO_PASSWORD, proxy: !standalone } : null,
    db: createDb({ file: '/data/databases.json', builtin, drivers }),
    web: standalone ? path.join(__dirname, 'web') : null,
  }).listen(8081);
}
