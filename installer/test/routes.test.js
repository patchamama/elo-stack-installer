'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('every address the page calls has a route in the server', () => {
  const server = fs.readdirSync(path.join(__dirname, '..')).filter(f => f.endsWith('.js')).map(read).join('\n');
  const routes = [...server.matchAll(/app\.(?:get|post)\('\/api(\/[^']+)'/g)].map(m => new RegExp(`^${m[1].replace(/:\w+/g, '[^/]+')}$`));
  // Literal addresses only: api('/x'), runJob('/x', ...) and api('/x?...').
  const called = [...new Set([...read('public/index.html').matchAll(/\b(?:api|runJob)\('(\/[\w/.-]+)(?=['?])/g)].map(m => m[1]))];
  assert.ok(called.length > 40, `only ${called.length} addresses found`);
  assert.deepStrictEqual(called.filter(c => !c.endsWith('/') && !routes.some(r => r.test(c))), []);
});
