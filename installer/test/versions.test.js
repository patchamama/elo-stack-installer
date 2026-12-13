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
  assert.strictEqual(javaClientApp(['ELOClient 25', 'Other.app', 'ELOClient 23'], '23'), 'ELOClient 23');
  assert.strictEqual(javaClientApp(['ELOClient 25', 'ELOClient 23'], '21'), 'ELOClient 25');
  assert.strictEqual(javaClientApp(['Other.app'], '23'), undefined);
});
