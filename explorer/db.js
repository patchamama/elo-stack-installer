// Database side of the explorer: saved connections, databases, tables, rows, SQL and a search over everything.
// PostgreSQL and Microsoft SQL Server. Read-only unless the caller allows changes.
'use strict';
const fs = require('fs');

class Refused extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

const PAGE = 100, MAX_ROWS = 500, SEARCH_MS = 240000;
const BINARY = /^(bytea|image|varbinary|binary|timestamp|rowversion|geography|geometry|hierarchyid)$/i;
// Statements that would leave the rolled-back transaction of SQL Server. A guard against mistakes, not against intent.
const ESCAPES = /\b(commit|rollback|begin\s+tran\w*|save\s+tran\w*|exec(ute)?|shutdown|reconfigure|backup|restore|kill|alter\s+database|drop\s+database|(xp|sp)_\w+)\b/i;

const DIALECT = {
  postgres: {
    port: 5432, main: 'postgres', quote: n => `"${n.replace(/"/g, '""')}"`, placeholder: '$1',
    databases: 'SELECT datname AS name FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY 1',
    columns: `SELECT table_schema, table_name, column_name, data_type FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name, ordinal_position`,
    like: (column, sensitive) => `${column}::text ${sensitive ? 'LIKE' : 'ILIKE'} $1`,
    page: (from, where, offset) => `SELECT * FROM ${from}${where} LIMIT ${PAGE + 1} OFFSET ${offset}`,
  },
  mssql: {
    port: 1433, main: 'master', quote: n => `[${n.replace(/]/g, ']]')}]`, placeholder: '@p0',
    databases: "SELECT name FROM sys.databases WHERE name <> 'tempdb' AND state = 0 ORDER BY name",
    columns: 'SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION',
    like: (column, sensitive) => `CONVERT(nvarchar(max), ${column}) COLLATE Latin1_General_100_${sensitive ? 'CS' : 'CI'}_AS LIKE @p0 ESCAPE '\\'`,
    page: (from, where, offset) => `SELECT * FROM ${from}${where} ORDER BY (SELECT NULL) OFFSET ${offset} ROWS FETCH NEXT ${PAGE + 1} ROWS ONLY`,
  },
};

// Without wildcards the term may be anywhere in the value; with * or ? the pattern describes the whole value.
function likePattern(term) {
  const wild = /[*?]/.test(term);
  const escaped = String(term).replace(/[\\%_[]/g, '\\$&').replace(/\*/g, '%').replace(/\?/g, '_');
  return wild ? escaped : `%${escaped}%`;
}
const matcher = (term, sensitive) => {
  const source = String(term).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(/[*?]/.test(term) ? `^${source}$` : source, sensitive ? 's' : 'is');
};

const cell = v => {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) return `0x${v.subarray(0, 32).toString('hex')}${v.length > 32 ? `… (${v.length} bytes)` : ''}`;
  const text = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return text.length > 2000 ? `${text.slice(0, 2000)}…` : text;
};

function createDb({ file, builtin = [], drivers }) {
  const stored = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  const save = list => fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
  const all = () => [...builtin, ...stored()];
  const connection = id => { const c = all().find(e => e.id === id); if (!c) throw new Refused('unknown connection', 404); return c; };
  const run = (c, database, sql, opt = {}) => drivers[c.type](c, database || DIALECT[c.type].main, sql, { readOnly: true, ...opt });

  const list = () => all().map(({ password, ...c }) => c);
  const databases = async id => { const c = connection(id); return (await run(c, null, DIALECT[c.type].databases)).rows.map(r => r[0]); };

  async function tables(id, database) {
    const c = connection(id), found = new Map();
    for (const [schema, table, column, type] of (await run(c, database, DIALECT[c.type].columns)).rows) {
      const key = `${schema}\u0000${table}`;
      if (!found.has(key)) found.set(key, { schema, table, columns: [] });
      found.get(key).columns.push({ name: column, type });
    }
    return [...found.values()];
  }

  async function add(input) {
    const clean = k => String(input[k] || '').trim();
    const type = clean('type'), d = DIALECT[type];
    if (!d || !clean('name') || !clean('host') || !clean('user')) throw new Refused('name, type, host and user are required');
    // "localhost" typed in the page means this computer, not the container.
    const c = { id: `d${Date.now().toString(36)}`, name: clean('name'), type, host: clean('host').replace(/^(localhost|127\.0\.0\.1)$/i, 'host.docker.internal'),
      port: Number(input.port) || d.port, user: clean('user'), password: String(input.password || '') };
    await run(c, clean('database') || null, d.databases);   // wrong address or login fails here
    save([...stored(), c]);
    return { id: c.id };
  }
  const remove = id => save(stored().filter(c => c.id !== id));

  // The table as the catalog knows it: names from the page are never put into SQL unchecked.
  async function known(id, database, { schema, table }) {
    const t = (await tables(id, database)).find(e => e.schema === schema && e.table === table);
    if (!t) throw new Refused('unknown table', 404);
    return t;
  }

  async function rows(id, database, { schema, table, offset = 0, column, term, caseSensitive }) {
    const c = connection(id), d = DIALECT[c.type], t = await known(id, database, { schema, table });
    let where = '', params = [];
    if (column && term) {
      if (!t.columns.some(e => e.name === column)) throw new Refused('unknown column', 404);
      where = ` WHERE ${d.like(d.quote(column), caseSensitive)}`; params = [likePattern(term)];
    }
    const r = await run(c, database, d.page(`${d.quote(schema)}.${d.quote(table)}`, where, Math.max(0, Math.floor(Number(offset)) || 0)), { params });
    return { columns: r.columns, rows: r.rows.slice(0, PAGE).map(row => row.map(cell)), more: r.rows.length > PAGE };
  }

  async function query(id, database, { sql, write }) {
    const c = connection(id);
    if (!String(sql || '').trim()) throw new Refused('write a query first');
    if (!write && c.type === 'mssql' && ESCAPES.test(sql)) throw new Refused('not allowed in read-only mode: tick "allow changes" to run it');
    const r = await run(c, database, sql, { readOnly: !write, maxRows: MAX_ROWS });
    return { columns: r.columns, rows: r.rows.slice(0, MAX_ROWS).map(row => row.map(cell)), truncated: r.rows.length > MAX_ROWS, affected: r.affected };
  }

  // Table names, column names and values. database "*" = every database; only = ["schema.table"] limits the tables.
  async function search(id, database, { term, caseSensitive, in: where = ['tables', 'columns', 'values'], only }) {
    if (!String(term || '').trim()) throw new Refused('write a term first');
    const c = connection(id), d = DIALECT[c.type], matches = matcher(term, caseSensitive), pattern = likePattern(term);
    const out = { tables: [], columns: [], values: [], errors: [], searched: 0, partial: false };
    const deadline = Date.now() + SEARCH_MS;
    for (const name of database === '*' ? await databases(id) : [database]) {
      let found;
      try { found = await tables(id, name); } catch (error) { out.errors.push(`${name}: ${error.message}`); continue; }
      for (const t of found.filter(t => !only?.length || only.includes(`${t.schema}.${t.table}`))) {
        const at = { database: name, schema: t.schema, table: t.table };
        out.searched++;
        if (where.includes('tables') && matches.test(t.table)) out.tables.push(at);
        if (where.includes('columns')) for (const col of t.columns) if (matches.test(col.name)) out.columns.push({ ...at, column: col.name, type: col.type });
        const readable = t.columns.filter(col => !BINARY.test(col.type));
        if (!where.includes('values') || !readable.length) continue;
        if (Date.now() > deadline) { out.partial = true; continue; }
        const counts = readable.map((col, i) => `SUM(CASE WHEN ${d.like(d.quote(col.name), caseSensitive)} THEN 1 ELSE 0 END) AS c${i}`);
        try {
          const r = await run(c, name, `SELECT ${counts.join(', ')} FROM ${d.quote(t.schema)}.${d.quote(t.table)}`, { params: [pattern] });
          readable.forEach((col, i) => { const count = Number(r.rows[0]?.[i] || 0); if (count) out.values.push({ ...at, column: col.name, count }); });
        } catch (error) { out.errors.push(`${name}.${t.schema}.${t.table}: ${error.message}`); }
      }
    }
    return out;
  }

  return { list, add, remove, databases, tables, rows, query, search };
}

// The real drivers (installed in the explorer image).
const drivers = {
  async postgres(c, database, sql, { params = [], readOnly } = {}) {
    const { Client } = require('pg');
    const client = new Client({ host: c.host, port: c.port, user: c.user, password: c.password, database, connectionTimeoutMillis: 8000, statement_timeout: 60000 });
    await client.connect();
    try {
      if (readOnly) await client.query('BEGIN TRANSACTION READ ONLY');
      // Read-only uses the extended protocol: one statement only, so it cannot leave the transaction.
      const result = await client.query({ text: sql, rowMode: 'array', ...(readOnly ? { values: params, queryMode: 'extended' } : {}) });
      const r = Array.isArray(result) ? result[result.length - 1] : result;
      return { columns: (r.fields || []).map(f => f.name), rows: r.rows || [], affected: r.fields?.length ? undefined : r.rowCount };
    } finally { await client.end().catch(() => {}); }
  },
  async mssql(c, database, sql, { params = [], readOnly } = {}) {
    const mssql = require('mssql');
    const pool = await new mssql.ConnectionPool({ server: c.host, port: c.port, user: c.user, password: c.password, database, connectionTimeout: 8000, requestTimeout: 60000, pool: { max: 1 }, options: { encrypt: false, trustServerCertificate: true } }).connect();
    let tx;
    try {
      if (readOnly) { tx = new mssql.Transaction(pool); await tx.begin(); }
      const request = new mssql.Request(tx || pool);
      request.arrayRowMode = true;
      params.forEach((p, i) => request.input(`p${i}`, mssql.NVarChar, p));
      const r = await request.query(sql);
      const set = r.recordsets[r.recordsets.length - 1];
      const columns = (Array.isArray(r.columns?.[0]) ? r.columns[r.columns.length - 1] : []).map(col => col.name);
      return { columns, rows: set || [], affected: set ? undefined : r.rowsAffected.reduce((a, b) => a + b, 0) };
    } finally { if (tx) await tx.rollback().catch(() => {}); await pool.close().catch(() => {}); }
  },
};

module.exports = { createDb, likePattern, drivers, Refused };
