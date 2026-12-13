'use strict';
// Step "Backup" of the wizard: copies of a whole instance (data volumes + configuration) made by elo.sh backup/restore.
module.exports = ({ app, wrap, x, instOf }) => {
  // Default folder: inside the git-ignored backup/ directory of the project.
  const folder = d => String(d || '').trim().replace(/(.)\/+$/, '$1') || `${x.eloDir()}/backup/snapshots`;
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const script = (inst, lines) => `export ELO_DIR=${x.shq(x.eloDir())} ELO_INSTANCE=${inst}
cd "$ELO_DIR" || exit 1; E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < elo.sh > $E
${lines.join(' || exit 1\n')}`;

  app.get('/api/snapshots', wrap(async req => {
    await x.detect();
    const dir = folder(req.query.dir);
    const out = await x.sh(`for f in ${x.shq(dir)}/*/manifest.json; do [ -f "$f" ] && { echo "__DIR__ \${f%/manifest.json}"; cat "$f"; }; done; true`, 60);
    const items = out.split('__DIR__ ').slice(1).map(block => {
      const [path, ...json] = block.split('\n');
      try { return { ...JSON.parse(json.join('\n')), path: path.trim() }; } catch { return null; }
    }).filter(Boolean).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    return { ok: true, dir, items };
  }));

  app.post('/api/snapshots/backup', wrap(async req => {
    await x.detect();
    const inst = instOf(req.body?.instance);
    return x.startJob('snapshot', script(inst, [`bash $E backup ${x.shq(`${folder(req.body?.dir)}/${inst}-${stamp()}`)}`]));
  }));

  // Destructive: the instance name has to be typed again.
  app.post('/api/snapshots/restore', wrap(async req => {
    const { path: src, confirm, safety, dir } = req.body || {}, inst = instOf(req.body?.instance);
    if (confirm !== inst) throw new Error(`type the instance name "${inst}" to confirm`);
    if (!src) throw new Error('no backup selected');
    await x.detect();
    const lines = safety === false ? [] : [`bash $E backup ${x.shq(`${folder(dir)}/${inst}-before-restore-${stamp()}`)}`];
    return x.startJob('snapshot', script(inst, [...lines, `bash $E restore ${x.shq(src)}`]));
  }));
};
