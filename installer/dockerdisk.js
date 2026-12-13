'use strict';
// Free disk space used by Docker (System requirements step). Data volumes are never touched: ELO's data lives there.
const ACTIONS = { 'build-cache': 'docker builder prune -a -f', images: 'docker image prune -a -f', containers: 'docker container prune -f' };

module.exports = ({ app, wrap, x }) => {
  app.get('/api/disk/usage', wrap(async () => { await x.detect(); return { ok: true, out: await x.sh('docker system df', 120) }; }));
  app.post('/api/disk/free', wrap(async req => {
    const cmd = ACTIONS[req.body?.what];
    if (!cmd) throw new Error('unknown cleanup');
    await x.detect();
    return { ok: true, out: await x.sh(`${cmd}\ndocker system df`, 900) };
  }));
};
