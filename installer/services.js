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

module.exports = { serviceUrls, testUrls, parseArm64 };
