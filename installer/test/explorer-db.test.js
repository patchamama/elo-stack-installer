'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDb, likePattern } = require('../../explorer/db.js');

// A fake driver: two tables; records what is asked.
function setup() {
  const asked = [];
  const run = async (conn, database, sql, opt = {}) => {
    asked.push({ conn, database, sql, ...opt });
    if (/pg_database/.test(sql)) return { columns: ['name'], rows: [['repository'], ['other']] };
    if (/information_schema\.columns/i.test(sql)) return { columns: [], rows: [['public', 'masks', 'name', 'text'], ['public', 'masks', 'icon', 'bytea'], ['public', 'we"ird', 'id', 'integer']] };
    if (/SUM\(CASE/.test(sql)) return { columns: ['c0'], rows: [[sql.includes('"masks"') ? '3' : '0']] };
    return { columns: ['a'], rows: Array.from({ length: opt.maxRows ? opt.maxRows + 1 : 1 }, (_, i) => [i]) };
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'elo-db-')), 'db.json');
  const db = createDb({ file, drivers: { postgres: run, mssql: run }, builtin: [{ id: 'pg', name: 'ELO PostgreSQL', type: 'postgres', host: 'postgres', port: 5432, user: 'elodb', password: 'secret' }] });
  return { db, asked };
}

test('connections are listed without passwords; more can be added and removed', async () => {
  const { db } = setup();
  const { id } = await db.add({ name: 'Mine', type: 'mssql', host: 'localhost', user: 'sa', password: 'hidden' });
  assert.deepStrictEqual(db.list().map(c => [c.id, c.host, c.port]), [['pg', 'postgres', 5432], [id, 'host.docker.internal', 1433]]);
  assert.ok(!/secret|hidden/.test(JSON.stringify(db.list())));
  db.remove(id); db.remove('pg');
  assert.deepStrictEqual(db.list().map(c => c.id), ['pg']);
});

test('a term matches inside a value; wildcards match the whole value', () => {
  assert.strictEqual(likePattern('50%_a'), '%50\\%\\_a%');
  assert.strictEqual(likePattern('Comp*r?'), 'Comp%r_');
});

test('rows are read only from tables that exist, with quoted names', async () => {
  const { db, asked } = setup();
  await db.rows('pg', 'repository', { schema: 'public', table: 'we"ird' });
  assert.match(asked.at(-1).sql, /FROM "public"\."we""ird".*LIMIT 101 OFFSET 0/);
  await assert.rejects(db.rows('pg', 'repository', { schema: 'public', table: 'x"; DROP TABLE masks; --' }), /unknown table/);
});

test('the full search looks in table names, column names and values of the chosen database', async () => {
  const { db, asked } = setup();
  const r = await db.search('pg', 'repository', { term: 'mas', caseSensitive: true, in: ['tables', 'columns', 'values'] });
  assert.deepStrictEqual(r.tables.map(t => t.table), ['masks']);
  assert.deepStrictEqual(r.columns, []);
  assert.deepStrictEqual(r.values.map(v => [v.table, v.column, v.count]), [['masks', 'name', 3]]);
  const counted = asked.filter(a => /SUM\(CASE/.test(a.sql));
  assert.ok(counted.every(a => / LIKE \$1/.test(a.sql) && !/ILIKE|icon/.test(a.sql)) && counted[0].params[0] === '%mas%');
  const insensitive = await db.search('pg', '*', { term: 'NAME', in: ['columns'] });
  assert.deepStrictEqual(insensitive.columns.map(c => c.database), ['repository', 'other']);
});

test('SQL runs read-only unless changes are allowed, and results are cut', async () => {
  const { db, asked } = setup();
  const r = await db.query('pg', 'repository', { sql: 'select 1' });
  assert.deepStrictEqual([r.rows.length, r.truncated, asked.at(-1).readOnly], [500, true, true]);
  await db.query('pg', 'repository', { sql: 'update masks set name = 1', write: true });
  assert.strictEqual(asked.at(-1).readOnly, false);
  const { id } = await db.add({ name: 'M', type: 'mssql', host: 'h', user: 'sa', password: 'p' });
  await assert.rejects(db.query(id, 'master', { sql: 'delete from x; COMMIT' }), /read-only/);
});
