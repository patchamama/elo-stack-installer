'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { acceptEula } = require('../eula');

const P = '/repository/plugin';
// A stand-in for ELO 25: the sign-in page keeps polling its status (the network never becomes idle).
function fakeElo({ broken = false } = {}) {
  let accepted = false;
  const srv = http.createServer((req, res) => {
    const html = body => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><body>${body}</body>`); };
    const to = url => { res.writeHead(302, { location: url }); res.end(); };
    if (req.url.startsWith(`${P}/de.elo.ix.plugin.proxy/ac/`)) {
      if (broken) { res.statusCode = 503; return html('Error'); }
      return to(`${P}/auth2/sign-in`);
    }
    if (req.url === `${P}/auth2/status`) return setTimeout(() => res.end('{}'), 100);
    if (req.url === `${P}/auth2/sign-in`) return html(`<form method="post" action="${P}/auth2/login"><input name="username"><input type="password" name="password"><button>Log in</button></form>
      <script>setInterval(() => fetch('${P}/auth2/status'), 200)</script>`);
    if (req.url === `${P}/auth2/login`) return to(`${P}/de.elo.ix.plugin.proxy/administration/ui/${accepted ? 'menu/index' : 'message/eula'}.xhtml`);
    if (req.url.endsWith('eula.xhtml')) return html(`<h1>END USER LICENSE AGREEMENT</h1><form method="post" action="${P}/accept"><input type="checkbox" required><button>OK</button></form>`);
    if (req.url === `${P}/accept`) { accepted = true; return to(`${P}/de.elo.ix.plugin.proxy/administration/ui/menu/index.xhtml`); }
    html('Administration Console');
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ base: `http://127.0.0.1:${srv.address().port}`, close: () => { srv.closeAllConnections(); srv.close(); }, accepted: () => accepted })));
}
const args = base => ({ base, repo: 'repository', user: 'Administrator', pass: 'elo' });

test('accepts the EULA behind a sign-in page whose network never becomes idle', { timeout: 150000 }, async () => {
  const elo = await fakeElo();
  try {
    assert.deepStrictEqual((await acceptEula(args(elo.base))).accepted, true);
    assert.ok(elo.accepted());
  } finally { elo.close(); }
});

test('an Admin Console that does not open is an error, not "already accepted"', { timeout: 150000 }, async () => {
  const elo = await fakeElo({ broken: true });
  try { await assert.rejects(() => acceptEula(args(elo.base)), /Admin Console/); } finally { elo.close(); }
});
