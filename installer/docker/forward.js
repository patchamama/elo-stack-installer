'use strict';
// Inside the installer container "localhost" is the container itself, while the installer and its browser tests reach the
// ELO stacks on localhost:<published port>. This listens on exactly the ports the ELO containers publish and passes the
// connections on to the Docker host.
const net = require('net');
const { execFile } = require('child_process');

function publishedPorts(psOutput) {
  const ports = new Set();
  for (const line of String(psOutput).split('\n')) {
    const [name, list = ''] = line.split('|');
    if (!/^elo/.test(name) || /^elo-installer/.test(name)) continue;
    for (const m of list.matchAll(/:(\d+)->\d+\/tcp/g)) ports.add(+m[1]);
  }
  return [...ports].sort((a, b) => a - b);
}

function run(host = process.env.ELO_ACCESS_HOST || 'host.docker.internal') {
  process.title = 'docker-forward'; // the port checks of the installer recognise Docker's listeners by name
  const open = new Map();
  const sync = () => execFile('docker', ['ps', '--format', '{{.Names}}|{{.Ports}}'], (err, out) => {
    if (err) return;
    const wanted = publishedPorts(out);
    for (const [port, server] of open) if (!wanted.includes(port)) { server.close(); open.delete(port); }
    for (const port of wanted) {
      if (open.has(port)) continue;
      const server = net.createServer(client => {
        const up = net.connect(port, host);
        client.on('error', () => up.destroy()); up.on('error', () => client.destroy());
        client.pipe(up).pipe(client);
      });
      server.on('error', e => { console.error(`forward ${port}: ${e.code}`); open.delete(port); });
      server.listen(port, '127.0.0.1');
      open.set(port, server);
    }
  });
  sync(); setInterval(sync, 4000);
}

module.exports = { publishedPorts };
if (require.main === module) run();
