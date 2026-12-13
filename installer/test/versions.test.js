'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { serviceVersions, usersAndGroups } = require('../services');

test('every link shows the version of what answers it', () => {
  const containers = [['server', 'reg/server:v23-6.6'], ['pgadmin', 'docker.io/dpage/pgadmin4:9.20'], ['mssql', 'mcr.microsoft.com/mssql/server:2022-latest'], ['search', 'elo-local/search-arm64:v23-6.3']]
    .map(([service, image]) => ({ service, image }));
  const v = serviceVersions({ containers, installer: '0.6.0', probe: ['postgres 18.4', 'elasticsearch 8.16.1', 'lab 0.3.0', 'ix 23.06.000.005', 'broken'] });
  assert.strictEqual(v['pgAdmin'], 'pgAdmin 9.20 · PostgreSQL 18.4');
  assert.strictEqual(v['Web Client'], 'ELO v23-6.6');
  assert.strictEqual(v['IX URL (Java Client / API)'], 'IX 23.06.000.005 · ELO v23-6.6');
  assert.strictEqual(v['Elasticsearch (iSearch)'], 'Elasticsearch 8.16.1 · iSearch v23-6.3');
  assert.strictEqual(v['DocXtractor Lab'], 'Lab 0.3.0 · SQL Server 2022');
  assert.strictEqual(v['This installer'], 'v0.6.0');
  assert.strictEqual(v['Flows'], undefined);
});

test('users and groups are listed with what they belong to', () => {
  const r = usersAndGroups([{ id: 0, name: 'Administrator', type: 1, groupList: [9999, 7] }, { id: 9999, name: 'Everyone', type: 0, groupList: [] }]);
  assert.deepStrictEqual([r.users, r.groups], [1, 1]);
  assert.match(r.text, /^Administrator \(id 0\): Everyone, id 7$/m);
  assert.match(r.text, /^Everyone \(id 9999\): -$/m);
});

test('the tool logins appear only for the enabled tools', () => {
  const { toolCredentials } = require('../services');
  assert.deepStrictEqual(toolCredentials({ COMPOSE_PROFILES: 'as,flows' }), {});
  assert.deepStrictEqual(toolCredentials({ COMPOSE_PROFILES: 'docxtractor,cloudbeaver' }),
    { 'SQL Server (DocXtractor)': ['sa', 'Elo-DocX-2026'], 'CloudBeaver': ['cbadmin', 'Elo-DocX-2026'] });
  assert.deepStrictEqual(toolCredentials({ COMPOSE_PROFILES: 'docxtractor', MSSQL_SA_PASSWORD: 'Own-Pass-1' })['SQL Server (DocXtractor)'], ['sa', 'Own-Pass-1']);
});

test('the Java Client of the stack version is chosen, else the newest', () => {
  const { javaClientApp } = require('../services');
  const apps = ['/Applications/ELOClient 25/ELO.app', '/Applications/ELOClient 23/Uninstall ELO.app', '/Applications/ELOClient 23/ELO.app'];
  assert.strictEqual(javaClientApp(apps, '23'), '/Applications/ELOClient 23/ELO.app');
  assert.strictEqual(javaClientApp(apps, '21'), '/Applications/ELOClient 25/ELO.app');
  assert.strictEqual(javaClientApp([], '23'), undefined);
});

test('a cached version says whether it can run natively on arm64', () => {
  const { arm64Versions } = require('../services');
  const all = tag => Object.fromEntries(['server', 'ix-setup', 'ix-import', 'as', 'flows', 'flows-worker'].map(s => [s, tag]));
  const r = arm64Versions([{ tag: 'v23-6.6', services: all('v23-6.6') }, { tag: 'v25-1.0', services: { server: 'v25-1.0', as: 'v25-1.1' } }, { tag: 'v21-4.4', services: all('v21-4.4') }],
    new Set(Object.entries(all('v23-6.6')).map(([s, t]) => `${s}:${t}`).concat('server:v25-1.0')));
  assert.deepStrictEqual(r.map(v => [v.tag, v.state, v.missing]), [['v23-6.6', 'ready', []], ['v25-1.0', 'convertible', ['as']], ['v21-4.4', 'convertible', ['server', 'ix-setup', 'ix-import', 'as', 'flows', 'flows-worker']]]);
});

test('the ports of the optional tools move with the server port', () => {
  const { toolPorts } = require('../services');
  assert.deepStrictEqual(toolPorts('as,docxtractor,explorer,cloudbeaver', 9290), { DocXtractor: 5400, 'SQL Server': 1633, Explorer: 5300, CloudBeaver: 5360 });
  assert.deepStrictEqual(toolPorts('as,flows', 9090), {});
});

test('a failed browser check is tried once more after waiting', async () => {
  const { retryOnce } = require('../services');
  let calls = 0; const waits = [];
  const pause = async ms => { waits.push(ms); };
  assert.strictEqual(await retryOnce(async () => { if (!calls++) throw new Error('browser closed'); return 'ok'; }, 60000, pause), 'ok');
  assert.deepStrictEqual([calls, waits], [2, [60000]]);
  await assert.rejects(retryOnce(async () => { calls++; throw new Error('still down'); }, 1, pause), /still down/);
  assert.strictEqual(calls, 4);
  calls = 0;
  await retryOnce(async () => ++calls, 1, pause);
  assert.strictEqual(calls, 1);
});

test('choosing the folder of the converted images uses the originals next to it', () => {
  const { originalsOf } = require('../services');
  const there = d => d === '/disk/Images';
  assert.strictEqual(originalsOf('/disk/Images_arm64', there), '/disk/Images');
  assert.strictEqual(originalsOf('/disk/Images/arm64', there), '/disk/Images');
  assert.strictEqual(originalsOf('/disk/Images', there), '/disk/Images');
  assert.strictEqual(originalsOf('/disk/Other_arm64', there), '/disk/Other_arm64');   // no originals: kept as chosen
  assert.strictEqual(originalsOf(null, there), null);
});
