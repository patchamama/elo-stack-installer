'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// A throw-away copy of the stack folder with a fake docker that records its calls.
function stack(fakeDocker = 'exit 0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-ft-')), bin = path.join(dir, 'bin');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'installer'));
  fs.copyFileSync(path.join(ROOT, 'installer', 'macos.sh'), path.join(dir, 'installer', 'macos.sh'));
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$*" >> "${dir}/docker.log"\n${fakeDocker}\n`, { mode: 0o755 });
  const run = (args, env = {}) => execFileSync('bash', [path.join(ROOT, 'elo.sh'), ...args], {
    env: { ...process.env, ELO_DIR: dir, NO_LICENSE: '1', PATH: `${bin}:${process.env.PATH}`, ...env }, stdio: 'pipe' }).toString();
  return { dir, run, calls: () => fs.readFileSync(path.join(dir, 'docker.log'), 'utf8'), envFile: () => fs.readFileSync(path.join(dir, '.env'), 'utf8') };
}

test('every password of a new installation defaults to "elo"', () => {
  const s = stack(); s.run(['env']);
  const env = s.envFile();
  for (const k of ['AUTH_ADMIN_PASSWORD', 'AUTH_SERVICE_PASSWORD', 'DATABASE_PASSWORD', 'KEYSTORE_PASSWORD', 'AUTH_TOMCAT_PASSWORD', 'AUTH_KARAF_PASSWORD'])
    assert.match(env, new RegExp(`^${k}=elo$`, 'm'), k);
});
test('a password given by the user wins over the default', () => {
  const s = stack(); s.run(['env'], { AUTH_ADMIN_PASSWORD: 'other1' });
  assert.match(s.envFile(), /^AUTH_ADMIN_PASSWORD=other1$/m);
});
test('rerun runs a one-shot container again', () => {
  const s = stack(); s.run(['env']); s.run(['rerun', 'ix-import']);
  assert.match(s.calls(), /compose up -d --force-recreate --no-deps ix-import/);
});

// Service links of a stack, as the panel and the access step show them.
const { serviceUrls } = require('../services');
const PORTS = { server: 9290, as: 9260, flows: 9210, search: 9400, pgadmin: 5250 };
test('ELO 23 links go through the IX proxy plugin, never /ac/ on the root', () => {
  const u = serviceUrls({ tag: 'v23-6.6', repo: 'repository', ports: PORTS, base: 'http://localhost:9290', at: p => `http://localhost:${p}` });
  assert.strictEqual(u['Admin Console'], 'http://localhost:9290/repository/plugin/de.elo.ix.plugin.proxy/ac/');
  assert.strictEqual(u['Web Client'], 'http://localhost:9290/repository/plugin/de.elo.ix.plugin.proxy/web/');
});
test('Automation Services, Flows and Elasticsearch point to the path the service really serves', () => {
  const u = serviceUrls({ tag: 'v25-0.30.1', repo: 'repository', ports: PORTS, base: 'http://localhost:9290', at: p => `http://localhost:${p}` });
  assert.strictEqual(u['Automation Services'], 'http://localhost:9260/as/');
  assert.strictEqual(u['Flows'], 'http://localhost:9210/flows/');
  assert.strictEqual(u['Elasticsearch (iSearch)'], 'https://localhost:9400/_cluster/health');
  assert.ok(!('Tomcat manager (server)' in u), 'the server image has no manager webapp');
});
test('the access test tells apart working, login required, missing and unreachable', async () => {
  const http = require('http');
  const { testUrls } = require('../services');
  const s = http.createServer((req, res) => { res.statusCode = { '/ok': 200, '/login': 401, '/moved': 302, '/gone': 404 }[req.url] || 500; res.end(); });
  const port = await new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
  const at = p => `http://127.0.0.1:${port}${p}`;
  try {
    const r = await testUrls({ a: at('/ok'), b: at('/login'), c: at('/moved'), d: at('/gone'), e: at('/boom'), f: 'http://127.0.0.1:1/' });
    assert.deepStrictEqual(r.map(x => [x.name, x.code, x.ok]), [['a', 200, true], ['b', 401, true], ['c', 302, true], ['d', 404, false], ['e', 500, false], ['f', 0, false]]);
  } finally { s.close(); }
});

test('the DocXtractor Lab link is listed only when the service is enabled', () => {
  const args = { tag: 'v23-6.6', repo: 'repository', base: 'http://localhost:9290', at: p => `http://localhost:${p}` };
  const ports = { as: 9260, flows: 9210, search: 9400, pgadmin: 5250 };
  assert.strictEqual(serviceUrls({ ...args, ports })['DocXtractor Lab'], undefined);
  assert.strictEqual(serviceUrls({ ...args, ports: { ...ports, docxtractor: 5400 } })['DocXtractor Lab'], 'http://localhost:5400/');
});

test('DocXtractor Lab (with SQL Server) is only enabled after its EULA is accepted', () => {
  const s = stack(); s.run(['env']);
  assert.throws(() => s.run(['enable', 'docxtractor']));
  assert.match(s.envFile(), /^MSSQL_ACCEPT_EULA=N$/m);
  s.run(['enable', 'docxtractor'], { MSSQL_ACCEPT_EULA: 'Y' });
  assert.match(s.envFile(), /^MSSQL_ACCEPT_EULA=Y$/m);
  assert.match(s.envFile(), /^COMPOSE_PROFILES=.*\bdocxtractor\b/m);
  assert.strictEqual(s.envFile().match(/MSSQL_ACCEPT_EULA/g).length, 1);
});

test('the explorers are linked only when enabled', () => {
  const args = { tag: 'v23-6.6', repo: 'repository', base: 'http://localhost:9090', at: p => `http://localhost:${p}`, ports: { ...PORTS, explorer: 5100 } };
  assert.strictEqual(serviceUrls(args)['Search explorer'], 'http://localhost:5100/search/');
  assert.strictEqual(serviceUrls(args)['IX API (Swagger)'], 'http://localhost:5100/');
  assert.strictEqual(serviceUrls({ ...args, ports: { ...args.ports, explorer: 0 } })['Search explorer'], undefined);
});
