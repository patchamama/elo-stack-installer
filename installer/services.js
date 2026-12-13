'use strict';
// Web addresses of an installed stack and a reachability test for them.
const http = require('http');
const https = require('https');

// base = URL of the server container; at(port) = URL of another published port of the same host.
// ELO 23 and newer serve the web apps through the IX proxy plugin (their root contexts /ac/ … are broken or redirect to
// the internal host name "server"); ELO 21 and older only have the root contexts. The server image ships no Tomcat manager.
function serviceUrls({ tag, repo, ports, base, at }) {
  const web = /^v2[01]-/.test(tag || '') ? `${base}` : `${base}/${repo}/plugin/de.elo.ix.plugin.proxy`;
  return {
    'Web Client': `${web}/web/`,
    'Admin Console': `${web}/ac/`,
    'ELO WF (Web Forms)': `${web}/wf/`,
    'Index Server status': `${base}/${repo}/ix?cmd=status`,
    'IX URL (Java Client / API)': `${base}/${repo}/ix`,
    'Automation Services': `${at(ports.as)}/as/`,
    'Flows': `${at(ports.flows)}/flows/`,
    'Elasticsearch (iSearch)': `${at(ports.search).replace(/^http:/, 'https:')}/_cluster/health`,
    'pgAdmin': `${at(ports.pgadmin)}/`,
    ...(ports.docxtractor ? { 'DocXtractor Lab': `${at(ports.docxtractor)}/` } : {}),
    ...(ports.cloudbeaver ? { 'CloudBeaver': `${at(ports.cloudbeaver)}/` } : {}),
    ...(ports.explorer ? { 'IX API (Swagger)': `${at(ports.explorer)}/`, 'Search explorer': `${at(ports.explorer)}/search/` } : {}),
  };
}

// One GET without following redirects; code 0 = no answer. Self-signed certificates are expected (test stacks).
const probe = (url, timeoutMs) => new Promise(done => {
  const req = (url.startsWith('https:') ? https : http).get(url, { rejectUnauthorized: false, timeout: timeoutMs }, res => { res.destroy(); done({ code: res.statusCode }); });
  req.on('timeout', () => req.destroy(new Error('no answer in time')));
  req.on('error', e => done({ code: 0, error: e.code || e.message }));
});
// ok: the service answers, including "sign in first" (401/403).
async function testUrls(urls, { timeoutMs = 15000 } = {}) {
  return Promise.all(Object.entries(urls).map(async ([name, url]) => {
    const r = await probe(url, timeoutMs);
    return { name, url, code: r.code, error: r.error, ok: (r.code >= 200 && r.code < 400) || r.code === 401 || r.code === 403 };
  }));
}

// Output of "elo.sh arm64 status".
function parseArm64(out) {
  const mode = /__ARM64_MODE__ (\w+)/.exec(out)?.[1] || 'rosetta';
  const images = [...String(out).matchAll(/__ARM64__ (\S+) (\S+) (\S+)/g)].map(([, service, state, image]) => ({ service, state, image }));
  return { mode, images };
}

// IX checkoutUsers result (users and groups, CheckoutUsersC): who belongs to which group. type 0 = group.
function usersAndGroups(list) {
  const all = Array.isArray(list) ? list : [];
  const names = new Map(all.map(u => [u.id, u.name]));
  const users = all.filter(u => u.type !== 0), groups = all.filter(u => u.type === 0);
  const line = u => `${u.name} (id ${u.id}): ${(u.groupList || []).map(g => names.get(g) ?? `id ${g}`).join(', ') || '-'}`;
  return { users: users.length, groups: groups.length, text: ['USERS and their groups', ...users.map(line), '', 'GROUPS and the groups they belong to', ...groups.map(line)].join('\n') };
}

// Logins of the optional tools that are enabled (SQL Server requires a strong password, so it is not "elo").
function toolCredentials(env) {
  const on = p => new RegExp(`\\b${p}\\b`).test(env.COMPOSE_PROFILES || ''), sql = env.MSSQL_SA_PASSWORD || 'Elo-DocX-2026';
  return { ...(on('docxtractor') ? { 'SQL Server (DocXtractor)': ['sa', sql] } : {}), ...(on('cloudbeaver') ? { 'CloudBeaver': ['cbadmin', sql] } : {}) };
}

// The "ELOClient <major>" folder in /Applications that matches the stack, else the newest one.
function javaClientApp(folders, major) {
  const clients = folders.filter(f => /^ELOClient \d+$/.test(f)).sort();
  return clients.find(f => f === `ELOClient ${major}`) || clients.pop();
}

// Cached versions and their native arm64 state. available: "service:tag" already converted (in Docker or as a tar).
// ELO 21 images are built differently and cannot be converted.
const ARM_SERVICES = ['server', 'ix-setup', 'ix-import', 'as', 'flows', 'flows-worker'];
function arm64Versions(versions, available) {
  return versions.map(({ tag, services }) => {
    if (Number(/^v(\d+)-/.exec(tag)?.[1]) < 23) return { tag, services, state: 'unsupported', missing: [] };
    const missing = ARM_SERVICES.filter(s => services[s] && !available.has(`${s}:${services[s]}`));
    return { tag, services, state: missing.length ? 'convertible' : 'ready', missing };
  });
}

// Host ports of the enabled optional tools (same offsets as elo.sh).
function toolPorts(profiles, server) {
  const on = p => String(profiles || '').split(',').includes(p), off = (server || 9090) - 9090;
  return { ...(on('docxtractor') ? { DocXtractor: 5200 + off, 'SQL Server': 1433 + off } : {}),
    ...(on('explorer') ? { Explorer: 5100 + off } : {}), ...(on('cloudbeaver') ? { CloudBeaver: 5160 + off } : {}) };
}

// A check against a stack that is still starting (or a browser that died) often passes a minute later.
async function retryOnce(run, waitMs = 60000, pause = ms => new Promise(r => setTimeout(r, ms))) {
  try { return await run(); } catch { await pause(waitMs); return run(); }
}

// What runs behind each link: {link name: version text}. containers: [{service, image}], probe: "name value" lines.
function serviceVersions({ containers, probe = [], installer }) {
  const tag = service => { const i = containers.find(c => c.service === service)?.image || ''; return /:([^/:]+)$/.exec(i)?.[1] || ''; };
  const found = Object.fromEntries(probe.map(l => l.trim().split(/\s+/)).filter(p => p.length > 1).map(([k, v]) => [k, v]));
  const join = (...parts) => parts.filter(p => p[1]).map(([name, v]) => `${name} ${v}`).join(' · ');
  const elo = join(['ELO', tag('server')]), ix = join(['IX', found.ix], ['ELO', tag('server')]);
  const es = join(['Elasticsearch', found.elasticsearch], ['iSearch', tag('search')]);
  const all = {
    'Web Client': elo, 'Admin Console': elo, 'ELO WF (Web Forms)': elo, 'Index Server status': ix, 'IX URL (Java Client / API)': ix,
    'Automation Services': join(['AS', tag('as')]), 'Flows': join(['Flows', tag('flows')]), 'Elasticsearch (iSearch)': es,
    'pgAdmin': join(['pgAdmin', tag('pgadmin')], ['PostgreSQL', found.postgres]),
    'DocXtractor Lab': join(['Lab', found.lab], ['SQL Server', tag('mssql').replace(/-latest$/, '')]),
    'IX API (Swagger)': join(['Swagger UI', tag('explorer').replace(/^v/, '')], ['IX', found.ix]), 'Search explorer': es,
    'CloudBeaver': join(['CloudBeaver', tag('cloudbeaver')]),
    'This installer': installer ? `v${installer}` : '',
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
}

module.exports = { serviceUrls, testUrls, parseArm64, usersAndGroups, serviceVersions, toolCredentials, javaClientApp, arm64Versions, toolPorts, retryOnce };
