'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function generate(debian) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-sa-'));
  // Fake docker: answers the inspections and keeps the Dockerfile of "build".
  fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
case "$1 $2" in
  "image inspect") case "$4" in *Env*) echo 'PATH=/usr/bin';; *Entrypoint*) echo '["/opt/entrypoint.sh"]';; *Cmd*) echo null;; *User*) echo 1001;; *) echo /opt;; esac ;;
  "run --rm") case "$*" in *debian_version*) echo '${debian}' ;; *) echo /opt/elo/prog/elasticsearch-8.16.1 ;; esac ;;
  "build --platform") eval "last=\\\${$#}"; cp "$last/Dockerfile" "${dir}/Dockerfile" ;;
esac
`, { mode: 0o755 });
  execFileSync('bash', [path.join(__dirname, '..', 'search-arm64.sh'), 'src:1', 'out:1'], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, stdio: 'pipe' });
  const file = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  return file;
}

test('generates the Dockerfile without expanding the build-time variables', () => {
  const file = generate('');
  assert.match(file, /^RUN for t in gonfig elo-cloud-tools; do .*"\$@".*> \/usr\/sbin\/\$t; chmod 755 \/usr\/sbin\/\$t; done$/m);
  assert.match(file, /^COPY --from=es \/usr\/share\/elasticsearch\/jdk\/ \/opt\/java-arm64\/$/m);
  assert.match(file, /^RUN for d in \/opt\/openjdk \/opt\/openjdk\/jdk \/opt\/openjdk\/jre; do if \[ -e \$d\/bin\/java \]; then rm -rf \$d; ln -s \/opt\/java-arm64 \$d; fi; done$/m);
  assert.match(file, /^COPY --from=es \/usr\/share\/elasticsearch\/lib\/platform\/linux-aarch64 \/opt\/elo\/prog\/elasticsearch-8\.16\.1\/lib\/platform\/linux-aarch64$/m);
  assert.match(file, /^COPY --from=es .*x-pack-ml\/platform\/linux-aarch64 /m);
  assert.match(file, /^ENV PATH="\/usr\/bin"$/m);
  assert.match(file, /^ENTRYPOINT \["\/opt\/entrypoint\.sh"\]$/m);
});

test('a Debian image (ELO 21) gets a Debian base and none of the amd64 tools', () => {
  const file = generate('11');
  assert.match(file, /^FROM --platform=linux\/arm64 debian:11-slim$/m);
  assert.doesNotMatch(file, /gonfig|amd64lib|wolfi/);
  assert.match(file, /^COPY --from=es \/usr\/share\/elasticsearch\/jdk\/ /m);
  assert.doesNotMatch(file, /linux-aarch64/);
});
