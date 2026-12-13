'use strict';
// ELO on Docker — installer & admin backend. Open http://localhost:3200
// Linux: run as root (or with passwordless sudo). Windows: runs the Linux side in WSL2 (see exec.js);
// "Expose to the network" needs an elevated PowerShell (portproxy + firewall).
const express = require('express');
const fs = require('fs');
const path = require('path');
const net = require('net');
const x = require('./exec');
const { inventory, fetchCliSecret } = require('../tools/registry-inventory');
const { acceptEula, webClientCheck } = require('./eula');
const { serviceUrls, testUrls, parseArm64, usersAndGroups, serviceVersions, toolCredentials, javaClientApp, arm64Versions, toolPorts, retryOnce, TOOLS, toolScript, originalsOf } = require('./services');

const WANTED_PORT = Number(process.env.ELO_INSTALLER_PORT) || 3200;
let PORT = WANTED_PORT;
const ELO = x.ELO_DIR;
const DOCS_DIR = path.join(ELO, '..', '..', 'docs');      // ELO partner documentation copied by the user (git-ignored)
const PORTS = { server: 9090, as: 9060, flows: 9010, search: 9200, 'search-transport': 9204 };
const session = { registry: null };          // { username, secret } kept in memory only

// Installer settings (local file, not committed): cache sources for container images.
const CONFIG_FILE = path.join(x.RUN_DIR, 'elo-installer-config.json');
const readConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return { cacheSources: [] }; } };
const setInstance = name => fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...readConfig(), instance: name }, null, 2));
// Cache source entries → CACHE_SOURCES for elo.sh: URLs as they are, \\server\share → unc:…, C:\… → /mnt/c/… (WSL).
function cacheSourcesEnv() {
  const mode = x.getMode();
  return (readConfig().cacheSources || []).map(s => String(s).trim()).filter(Boolean).map(s => {
    if (/^(ftp|https?):\/\//i.test(s)) return s;
    if (/^\\\\/.test(s)) return mode === 'ssh' ? null : 'unc:' + s;
    if (/^[A-Za-z]:[\\/]/.test(s)) return mode === 'ssh' ? null : x.toLinux(s.replace(/\//g, '\\'));
    return s;
  }).filter(Boolean).join(';');
}

// ELO tags: v<release>-<major>.<minor>[.<patch>][-suffix]. Newest first: release, major, minor, patch;
// on equal numbers the plain version before its variants (-beta, -debian…). Non-matching tags go last.
function tagKey(tag) {
  const m = String(tag).match(/^v(\d+)-(\d+)(?:\.(\d+))?(?:\.(\d+))?(.*)$/);
  return m ? [1, +m[1], +m[2], +(m[3] || 0), +(m[4] || 0), m[5] ? 0 : 1, m[5]] : [0, 0, 0, 0, 0, 0, tag];
}
function compareTags(a, b) {
  const x = tagKey(a), y = tagKey(b);
  for (let i = 0; i < 6; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return String(x[6]).localeCompare(String(y[6]));
}
// Local cache file name for an image ref (reversible): "/" → "~", ":" → "@".
const cacheName = ref => ref.replace(/\//g, '~').replace(/:/g, '@') + '.tar';
const cacheRef = file => file.replace(/\.tar$/, '').replace(/~/g, '/').replace(/@/g, ':');

// "size|date|file" of every image archive in a folder (BSD ls on macOS has no --time-style).
const tarList = dir => x.IS_MAC && !x.getTarget()
  ? `stat -f '%z|%Sm|%N' -t %F ${x.shq(dir)}/*.tar 2>/dev/null`
  : `ls -l --time-style=+%F ${x.shq(dir)}/*.tar 2>/dev/null | awk '{print $5"|"$6"|"$7}'`;

// Images present in Docker and in the local cache (backup/*.tar) of the Linux environment.
async function localImages() {
  await x.detect();
  // timeout: a slow or stopped Docker engine must not hide what the cache folder holds (offline use).
  const out = await x.sh(`timeout 20 docker images --format '{{.Repository}}:{{.Tag}}|{{.Size}}' 2>/dev/null; echo "__TAR__"; ` +
    tarList(cacheDir()), 120);
  const [d, t] = out.split('__TAR__');
  const docker = Object.fromEntries(d.split('\n').map(s => s.trim()).filter(s => s.includes('|')).map(s => s.split('|')));
  const tars = (t || '').split('\n').map(s => s.trim()).filter(Boolean).map(l => { const [size, date, f] = l.split('|'); const file = path.posix.basename(f); return { file, ref: cacheRef(file), size: Number(size), date }; });
  return { docker, tars, cached: new Set(tars.map(x => x.ref)) };
}
const app = express();
app.use(express.json({ limit: '5mb' }));
// Image cache folder chosen in the browser (localStorage "eloCacheDir" -> X-Cache-Dir header); default: backup/ next to elo.sh.
const { AsyncLocalStorage } = require('async_hooks');
const reqCtx = new AsyncLocalStorage();
function cacheDirFrom(raw) {
  let p; try { p = decodeURIComponent(String(raw || '')).trim(); } catch { return null; }
  if (!p || p.length > 500 || /[\u0000-\u001f]/.test(p)) return null;
  if (/^[A-Za-z]:[\\/]/.test(p)) { if (!x.IS_WIN) return null; p = x.toLinux(p); }   // Windows path -> path inside WSL
  if (!p.startsWith('/')) return null;
  p = p.replace(/\/+/g, '/').replace(/\/$/, '');
  return p || null;
}
app.use('/api', (req, res, next) => reqCtx.run({ cacheDir: cacheDirFrom(req.get('x-cache-dir')) }, next));
const cacheOverride = () => reqCtx.getStore()?.cacheDir || null;
const cacheDir = () => originalsOf(cacheOverride(), fs.existsSync) || x.eloDir() + '/backup';
const cacheEnv = () => cacheOverride() ? `export ELO_CACHE_DIR=${x.shq(cacheDir())}; ` : '';
app.use(express.static(path.join(__dirname, 'public')));
const wrap = fn => async (req, res) => { try { res.json(await fn(req, res)); } catch (e) { res.json({ ok: false, error: e.message }); } };

// ELO instances (several versions side by side): name = compose project, container prefix; "elo" is the default one.
// The instance the Administration works on is stored in the installer config (current instance).
const INST_RE = /^elo[a-z0-9]{0,20}$/;
const curInstance = () => INST_RE.test(readConfig().instance || '') ? readConfig().instance : 'elo';
const instOf = n => INST_RE.test(n || '') ? n : curInstance();
const envRel = n => n === 'elo' ? '.env' : `instances/${n}/.env`;
const parseEnv = txt => Object.fromEntries(String(txt).replace(/\r/g, '').split('\n').filter(l => /^[A-Z_0-9]+=/.test(l))
  .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
// Host ports of an instance from its env (defaults = the standard ELO ports).
const portsOf = e => ({ server: +e?.PORT_SERVER || 9090, as: +e?.PORT_AS || 9060, flows: +e?.PORT_FLOWS || 9010,
  search: +e?.PORT_SEARCH || 9200, searchT: +e?.PORT_SEARCH_T || 9204, pgadmin: +e?.PORT_PGADMIN || 5050, docxtractor: +e?.PORT_DOCXTRACTOR || 5200 + (+e?.PORT_SERVER || 9090) - 9090,
  explorer: +e?.PORT_EXPLORER || 5100 + (+e?.PORT_SERVER || 9090) - 9090,
  cloudbeaver: +e?.PORT_CLOUDBEAVER || 5160 + (+e?.PORT_SERVER || 9090) - 9090 });
// Ports of the listed links: the lab only when it is enabled.
const linkPorts = e => ({ ...portsOf(e), docxtractor: /\bdocxtractor\b/.test(e?.COMPOSE_PROFILES || '') ? portsOf(e).docxtractor : 0,
  explorer: /\bexplorer\b/.test(e?.COMPOSE_PROFILES || '') ? portsOf(e).explorer : 0,
  cloudbeaver: /\bcloudbeaver\b/.test(e?.COMPOSE_PROFILES || '') ? portsOf(e).cloudbeaver : 0 });

// Run elo.sh (CRLF-safe copy) with optional environment, for the current (or given) instance.
const elo = async (args, env = {}, t = 600) => { await x.detect(); return x.sh(
  `export ELO_DIR=${x.shq(x.eloDir())}; export ELO_INSTANCE=${instOf(env.ELO_INSTANCE)}; ${cacheEnv()}${Object.entries(env).filter(([k, v]) => k !== 'ELO_INSTANCE' && v !== undefined && v !== '').map(([k, v]) => `export ${k}=${x.shq(v)}; `).join('')}` +
  `E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < "$ELO_DIR/elo.sh" > $E; bash $E ${args}`, t); };

// Env file of an instance (local file; on an SSH target read remotely).
async function readEnv(name = curInstance()) {
  await x.detect();
  let txt = null;
  if (x.getMode() === 'ssh') txt = await x.sh(`cat ${x.REMOTE_DIR}/${envRel(name)} 2>/dev/null`, 30);
  else { try { txt = fs.readFileSync(path.join(ELO, envRel(name)), 'utf8'); } catch {} }
  if (!txt || !/=/.test(txt)) return savedCreds(name);
  return parseEnv(txt);
}
// No .env (stack created elsewhere): credentials typed in the Administration, kept outside the repo (RUN_DIR).
const CREDS_FILE = path.join(x.RUN_DIR, 'elo-installer-creds.json');
const readCreds = () => { try { return JSON.parse(fs.readFileSync(CREDS_FILE, 'utf8')); } catch { return {}; } };
const savedCreds = name => { const c = readCreds()[name]; return c?.AUTH_ADMIN_PASSWORD ? c : null; };
// Credentials of an installation, from its env: [user, password] per component.
const credsOf = e => ({
  'ELO administrator': [e.AUTH_ADMIN_USERNAME || 'Administrator', e.AUTH_ADMIN_PASSWORD],
  'ELO service user': [e.AUTH_SERVICE_USERNAME || 'ELO Service', e.AUTH_SERVICE_PASSWORD],
  'Database (PostgreSQL)': [e.DATABASE_USERNAME || 'elodb', e.DATABASE_PASSWORD],
  'Tomcat manager': ['admin', e.AUTH_TOMCAT_PASSWORD],
  'Karaf (flows worker)': ['karaf', e.AUTH_KARAF_PASSWORD],
  'Keystore': ['', e.KEYSTORE_PASSWORD],
  ...toolCredentials(e),
});
app.get('/api/stack/credentials', wrap(async req => {
  const inst = instOf(req.query.instance), e = await readEnv(inst);
  if (!e) return { ok: true, instance: inst, noenv: true, credentials: {} };
  const pt = portsOf(e);
  return { ok: true, instance: inst, repo: e.REPO, tag: e.ELO_TAG, ports: pt, credentials: credsOf(e) };
}));
app.post('/api/credentials', wrap(async req => {
  const { user, password, repo } = req.body || {};
  if (!password) throw new Error('password required');
  fs.mkdirSync(x.RUN_DIR, { recursive: true });
  const all = readCreds();
  all[curInstance()] = { AUTH_ADMIN_USERNAME: String(user || 'Administrator'), AUTH_ADMIN_PASSWORD: String(password), REPO: String(repo || 'repository') };
  fs.writeFileSync(CREDS_FILE, JSON.stringify(all, null, 2));
  return { ok: true };
}));

// Base URL to reach the published server port from where this backend runs (WSL IP on Windows, target host over SSH).
async function baseUrl(e) {
  const { mode } = await x.detect();
  const gp = portsOf(e === undefined ? await readEnv().catch(() => null) : e).server;
  if (mode === 'linux') return `http://localhost:${gp}`;
  if (mode === 'ssh') { const t = x.getTarget(); return `http://${t.host}:${t.portMap?.[gp] || gp + (t.portOffset || 0)}`; }
  const ip = (await x.sh('hostname -I | awk \'{print $1}\'', 60)).trim().split(/\s+/)[0];
  return `http://${ip}:${gp}`;
}

// ── Environment & requirements ──────────────────────────────────────────────
const VERSION = require('./package.json').version;
app.get('/api/version', (_req, res) => res.json({ ok: true, version: VERSION }));
// Native macOS folder dialog for the image cache folder (null = cancelled).
app.post('/api/cache/pick', (req, res, next) => terminals.localOnly(req, res, next), wrap(async req => {
  if (!x.IS_MAC) throw new Error('the folder dialog is only available on macOS: type the path instead');
  const r = await x.run('osascript', ['-e', 'activate', '-e', `POSIX path of (choose folder with prompt "${req.body?.purpose === 'backup' ? 'ELO backup folder' : 'ELO image cache folder'}")`], { timeoutMs: 600000 });
  if (r.code !== 0) { if (/-128/.test(r.err)) return { ok: true, dir: null }; throw new Error(r.err.trim() || 'the folder dialog failed'); }
  return { ok: true, dir: r.out.trim().replace(/(.)\/$/, '$1') };
}));
// Docker Desktop on this Mac, for the welcome page (quick: no network checks).
app.get('/api/mac/status', wrap(async () => {
  if (!x.IS_MAC) return { ok: true, available: false };
  const docker = async args => (await x.run('docker', args, { timeoutMs: 15000 })).out.trim();
  const [version, mem, compose] = await Promise.all([docker(['version', '--format', '{{.Server.Version}}']), docker(['info', '--format', '{{.MemTotal}}']), docker(['compose', 'version', '--short'])]);
  return { ok: true, available: true, docker: version, compose, memoryGB: Math.round(Number(mem || 0) / 2 ** 30 * 10) / 10,
    hostGB: Math.round(require('os').totalmem() / 2 ** 30), arm: process.arch === 'arm64', rosetta: dockerDesktopSettings()?.usevirtualizationframeworkrosetta === true };
}));
app.get('/api/env', wrap(async () => ({ ok: true, platform: process.platform, ...(await x.detect()) })));

// Docker Desktop settings that matter for the amd64 ELO images (settings-store.json in newer versions).
function dockerDesktopSettings() {
  const dir = path.join(require('os').homedir(), 'Library', 'Group Containers', 'group.com.docker');
  for (const f of ['settings-store.json', 'settings.json']) {
    try { return Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).map(([k, v]) => [k.toLowerCase(), v])); } catch {}
  }
  return null;
}
// Same keys as the Linux probe below. vm.max_map_count belongs to Docker Desktop's VM and is not listed.
const MAC_CHECKS = `
echo "os=macOS $(sw_vers -productVersion) ($(uname -m))"
echo "docker=$(docker version --format '{{.Server.Version}}' 2>/dev/null)"
echo "compose=$(docker compose version --short 2>/dev/null)"
echo "docker_cli=$(docker --version 2>/dev/null)"
echo "mem_total=$(docker info --format '{{.MemTotal}}' 2>/dev/null | awk '{printf "%.0f", $1/1024}')"
echo "mem_avail=$(free -b 2>/dev/null | awk '/Mem:/{printf "%.0f", $7/1024}')"
echo "disk_free=$(df -k "$HOME" | awk 'NR==2{print $4}')"
for p in 9090 9060 9010 9200 9204; do o=$(lsof -nP -iTCP:$p -sTCP:LISTEN 2>/dev/null); if [ -z "$o" ]; then echo "port_$p=free"; elif echo "$o" | grep -qi docke; then echo "port_$p=elo"; else echo "port_$p=used"; fi; done
echo "registry=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://registry.elo.com/v2/)"
echo "license_server=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://license.services.elo.cloud)"
echo "logged_in=$(grep -qs registry.elo.com "$HOME/.docker/config.json" && echo yes || echo no)"
echo "images=$(docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -c registry.elo.com)"
echo "installed=$(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Eq '^elo[a-z0-9]*-server$' && echo yes || echo no)"
echo "running=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Eq '^elo[a-z0-9]*-server$' && echo yes || echo no)"
`;

app.get('/api/checks', wrap(async () => {
  const env = await x.detect();
  const mac = x.IS_MAC && env.mode === 'linux';
  const out = await x.sh(mac ? MAC_CHECKS : `
echo "os=$(. /etc/os-release; echo "$PRETTY_NAME")"
echo "docker=$(docker version --format '{{.Server.Version}}' 2>/dev/null)"
echo "compose=$(docker compose version --short 2>/dev/null)"
echo "docker_cli=$(docker --version 2>/dev/null)"
echo "docker_active=$(systemctl is-active docker 2>/dev/null || (pgrep dockerd >/dev/null && echo active) || echo inactive)"
echo "mem_total=$(awk '/MemTotal/{print $2}' /proc/meminfo)"
echo "mem_avail=$(awk '/MemAvailable/{print $2}' /proc/meminfo)"
root=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /); [ -d "$root" ] || root=/; echo "disk_free=$(df -k --output=avail "$root" 2>/dev/null | tail -1)"
echo "max_map_count=$(sysctl -n vm.max_map_count)"
for p in 9090 9060 9010 9200 9204; do o=$(ss -ltnp 2>/dev/null | grep ":$p "); if [ -z "$o" ]; then echo "port_$p=free"; elif echo "$o" | grep -q docker; then echo "port_$p=elo"; else echo "port_$p=used"; fi; done
echo "registry=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://registry.elo.com/v2/)"
echo "license_server=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://license.services.elo.cloud)"
echo "logged_in=$(grep -qs registry.elo.com /root/.docker/config.json && echo yes || echo no)"
echo "images=$(docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -c registry.elo.com)"
echo "installed=$(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Eq '^elo[a-z0-9]*-server$' && echo yes || echo no)"
echo "running=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Eq '^elo[a-z0-9]*-server$' && echo yes || echo no)"
`, 120);
  const v = Object.fromEntries(out.split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  let host = null;
  if (x.IS_WIN) {
    const r = await x.ps(`$os=Get-CimInstance Win32_OperatingSystem; $vms=@(); try { $vms=@(Get-VM -EA Stop | ?{$_.State -eq 'Running'} | %{ "$($_.Name)=$([math]::Round($_.MemoryAssigned/1GB,1))" }) } catch {}; ` +
      `ConvertTo-Json -Compress @{ totalGB=[math]::Round($os.TotalVisibleMemorySize/1MB,1); freeGB=[math]::Round($os.FreePhysicalMemory/1MB,1); vms=$vms }`);
    try { host = JSON.parse(r.out.trim().split('\n').pop()); } catch {}
  }
  const gb = kb => Math.round(Number(kb || 0) / 1048576 * 10) / 10;
  let items = [
    // No answer from the probe at all = the Linux side is off/not reachable (WSL shut down), not "everything missing".
    { id: 'linux', label: 'Linux environment', ok: env.mode !== 'none' && !!v.os, fix: !v.os && ['wsl', 'wsl-user'].includes(env.mode) ? 'start-wsl' : 'Install WSL2 + Ubuntu (Windows)',
      value: env.mode === 'linux' ? v.os : env.mode === 'ssh' ? `SSH ${env.target.user}@${env.target.host} — ${v.os || '?'}` : `WSL2 ${env.distro || ''} — ${v.os || 'no answer (WSL off?)'}` },
    // Installed but stopped is not "missing": offer to start it instead of installing it again.
    { id: 'docker', label: 'Docker Engine', ok: !!v.docker, fix: v.docker ? undefined : v.docker_cli ? 'start' : 'install',
      value: v.docker || (v.docker_cli ? `installed (${v.docker_cli.replace(/,.*/, '')}) — stopped` : v.os ? 'missing' : '?') },
    { id: 'compose', label: 'Docker Compose', ok: !!v.compose, value: v.compose || (v.os ? 'missing' : '?'), fix: v.compose || !v.os ? undefined : 'install' },
    { id: 'memory', label: 'Memory (Linux side)', ok: gb(v.mem_total) >= 12, warn: gb(v.mem_avail) < 10, value: `${gb(v.mem_avail)} GB free of ${gb(v.mem_total)} GB (full stack ~10-16 GB)` },
    { id: 'disk', label: 'Disk space (Docker)', ok: !!v.docker && gb(v.disk_free) >= 25,
      value: v.docker ? `${gb(v.disk_free)} GB free (images ~16 GB + data)` : v.os ? 'unknown — Docker is stopped (its disk is measured once it runs)' : '?' },
    { id: 'mmap', label: 'vm.max_map_count (Elasticsearch)', ok: Number(v.max_map_count) >= 262144, value: v.max_map_count, fix: 'set at start' },
    { id: 'ports', label: 'Ports 9090/9060/9010/9200/9204', ok: !Object.entries(v).some(([k, s]) => k.startsWith('port_') && s === 'used'),
      value: Object.entries(v).filter(([k]) => k.startsWith('port_')).map(([k, s]) => `${k.slice(5)}:${s}`).join(' ') },
    { id: 'registry', label: 'registry.elo.com reachable', ok: ['200', '401'].includes(v.registry), value: v.registry ? `HTTP ${v.registry}` : '?' },
    { id: 'license', label: 'ELO license server reachable', ok: v.license_server === '200', value: v.license_server ? `HTTP ${v.license_server}` : '?' },
  ];
  if (mac) {
    const hostGB = Math.round(require('os').totalmem() / 2 ** 30), dd = dockerDesktopSettings();
    const small = hostGB >= 32 && gb(v.mem_total) < 23;
    items = items.filter(i => i.id !== 'mmap').map(i => {
      if (i.id === 'linux') return { ...i, label: 'macOS', fix: undefined };
      if (i.id === 'docker') return { ...i, fix: v.docker ? undefined : v.docker_cli ? 'start' : undefined, value: v.docker || (v.docker_cli ? 'Docker Desktop is stopped' : 'install Docker Desktop') };
      if (i.id === 'memory') return { ...i, label: 'Memory (Docker Desktop VM)', warn: i.warn || small,
        value: `${i.value} · this Mac: ${hostGB} GB${small ? ' — run ./start.sh to raise Docker to 24 GB' : ''}` };
      if (i.id === 'disk') return { ...i, label: 'Disk space (Mac)' };
      return i;
    });
    if (process.arch === 'arm64') {
      const rosetta = dd?.usevirtualizationframeworkrosetta === true;
      items.push({ id: 'rosetta', label: 'Rosetta (amd64 ELO images)', ok: rosetta, value: rosetta ? 'enabled' : 'off — run ./start.sh to enable it' });
    }
  }
  if (host) items.push({ id: 'host', label: 'Windows host memory', ok: host.freeGB >= 12, warn: host.freeGB < 16,
    value: `${host.freeGB} GB free of ${host.totalGB} GB${host.vms?.length ? ` · running VMs: ${host.vms.join(', ')} GB` : ''}` });
  return { ok: true, env, items, loggedIn: v.logged_in === 'yes', images: Number(v.images || 0), installed: v.installed === 'yes', running: v.running === 'yes' };
}));

// Install Docker Engine + compose plugin (Docker's apt repository) in Ubuntu/Debian.
app.post('/api/install-docker', wrap(async () => {
  if (x.IS_MAC && !x.getTarget()) throw new Error('On macOS install Docker Desktop: https://www.docker.com/products/docker-desktop');
  return x.startJob('docker', `
set -e; export DEBIAN_FRONTEND=noninteractive; . /etc/os-release
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/$ID/gpg -o /etc/apt/keyrings/docker.asc; chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID \${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
apt-get update -qq; apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin apache2-utils
systemctl enable --now docker 2>/dev/null || service docker start
docker version --format 'Docker {{.Server.Version}} installed'`);
}));

// ── Registry ────────────────────────────────────────────────────────────────
app.post('/api/registry/secret', wrap(async req => {
  const { username, password } = req.body || {};
  const r = await fetchCliSecret(username, password);
  session.registry = { username: r.username, secret: r.secret };
  return { ok: true, username: r.username, secret: r.secret };
}));

app.post('/api/registry/login', wrap(async req => {
  const { username, secret } = req.body || {};
  if (secret) session.registry = { username, secret };
  if (!session.registry) throw new Error('registry user and CLI secret required');
  const tmp = path.join(x.RUN_DIR, `elo-cred-${Date.now()}.tmp`);
  fs.writeFileSync(tmp, session.registry.secret);
  try {
    const out = await x.sh(`tr -d '\\r\\n' < ${x.shq(x.toLinux(tmp))} | docker login registry.elo.com -u ${x.shq(session.registry.username)} --password-stdin 2>&1`, 120);
    if (!/Login Succeeded/.test(out)) throw new Error(out.trim().split('\n').pop());
    return { ok: true };
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}));

app.post('/api/registry/inventory', wrap(async () => {
  if (!session.registry) throw new Error('enter the registry user and CLI secret first');
  const inv = await inventory(session.registry.username, session.registry.secret);
  fs.writeFileSync(path.join(x.RUN_DIR, 'elo-inventory.json'), JSON.stringify(inv));
  const loc = await localImages();
  const repos = inv.projects.flatMap(p => p.repos.map(r => ({
    name: r.name, pulls: r.pulls, description: r.description,
    tags: r.tags.flatMap(t => t.tags.map(tag => {
      const ref = `registry.elo.com/${p.name}/${r.name}:${tag}`;
      return { tag, size: t.size, pushed: t.pushed, os: `${t.os}/${t.arch}`, base: (t.labels.distro || '').replace(/:$/, ''),
        ix: t.labels['com.elo.cloud.version.ix'] || '', local: ref in loc.docker, cached: loc.cached.has(ref) };
    })).sort((a, b) => compareTags(a.tag, b.tag)),
  })));
  return { ok: true, generated: inv.generated, repos, source: 'registry' };
}));

// Configuration: cache sources (folders, network shares, FTP/HTTP URLs with image .tar files).
app.get('/api/config', (_req, res) => {
  const c = readConfig();
  res.json({ ok: true, cacheSources: (c.cacheSources || []).map(s => s.replace(/(\/\/[^:\/@]+:)[^@]+@/, '$1********@')), raw: c.cacheSources || [] });
});
app.post('/api/config', wrap(async req => {
  const list = (req.body?.cacheSources || []).map(s => String(s).trim()).filter(Boolean);
  for (const s of list) if (!/^((ftp|https?):\/\/\S+|\\\\[^\\]+\\\S+|[A-Za-z]:[\\/].*|\/\S*)$/i.test(s)) throw new Error(`not a folder, share or ftp/http URL: ${s}`);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...readConfig(), cacheSources: list }, null, 2));
  return { ok: true, count: list.length };
}));
// Which images of the stack (installation versions) the cache sources contain.
app.post('/api/cache/sources', wrap(async () => {
  await x.detect();
  const out = await elo('sources', { CACHE_SOURCES: cacheSourcesEnv() }, 900);
  const lines = out.split('\n').filter(l => /^(found|missing)/.test(l));
  return { ok: true, lines, found: lines.filter(l => l.startsWith('found')).length, total: lines.length };
}));

// Same shape as the registry inventory, built only from local images + cache (install without registry access).
app.get('/api/local-inventory', wrap(async () => {
  const loc = await localImages();
  const byRepo = {};
  const add = (ref, local, cached, size) => {
    const m = ref.match(/^registry\.elo\.com\/eck-services\/([^:]+):(.+)$/); if (!m) return;
    const e = ((byRepo[m[1]] ||= {}))[m[2]] ||= { tag: m[2], local: false, cached: false, size: null, pushed: '', os: 'linux/amd64', base: '', ix: '' };
    e.local ||= local; e.cached ||= cached; e.size ??= size;
  };
  for (const ref of Object.keys(loc.docker)) add(ref, true, loc.cached.has(ref), null);
  for (const t of loc.tars) add(t.ref, t.ref in loc.docker, true, t.size);
  const repos = Object.entries(byRepo).map(([name, tags]) => ({ name, pulls: null, description: '', tags: Object.values(tags).sort((a, b) => compareTags(a.tag, b.tag)) }));
  // Manifests written next to the images by "Save in the local cache": stack configuration available offline.
  const manifests = {};
  try {
    const out = await x.sh(`for f in ${x.shq(cacheDir())}/manifest-*.json; do [ -f "$f" ] && { echo __M__; cat "$f"; }; done 2>/dev/null`, 60);
    for (const part of out.split('__M__').map(s => s.trim()).filter(Boolean)) { try { const m = JSON.parse(part); if (m.eloTag) manifests[m.eloTag] = m; } catch {} }
  } catch {}
  return { ok: true, generated: new Date().toISOString(), repos, source: 'local', manifests };
}));

// Save the images of a version (all stack services incl. optional ones) into the local cache.
app.post('/api/cache/save', wrap(async req => {
  const { ELO_TAG, ELO_SEARCH_TAG } = req.body || {};
  if (!/^[\w.-]+$/.test(ELO_TAG || '') || !/^[\w.-]+$/.test(ELO_SEARCH_TAG || '')) throw new Error('bad version');
  await x.detect(); await x.deployRemote();
  // A throw-away instance ("elocache") carries the versions, so no installation's configuration is touched.
  return x.startJob('cache', `export ELO_DIR=${x.shq(x.eloDir())} ELO_INSTANCE=elocache ELO_TAG=${x.shq(ELO_TAG)} ELO_SEARCH_TAG=${x.shq(ELO_SEARCH_TAG)}
${cacheEnv()}export CACHE_SOURCES=${x.shq(cacheSourcesEnv())}
cd "$ELO_DIR"; E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < elo.sh > $E
echo "__STEP__ Saving ELO ${ELO_TAG} (+ iSearch ${ELO_SEARCH_TAG}) into the local cache"
bash $E cache; rc=$?
rm -rf instances/elocache
echo "__STEP__ Done"; exit $rc`);
}));

// ── License ─────────────────────────────────────────────────────────────────
app.post('/api/license', wrap(async req => {
  const { name, content } = req.body || {};
  const buf = Buffer.from(content || '', 'base64');
  if (!buf.length) throw new Error('empty license file');
  const text = buf.toString('utf8').replace(/\r/g, '');
  const isKey = /^2\+MII|BEGIN (RSA )?PRIVATE KEY/.test(text.trim()) && !/customer1=/.test(text);
  const file = path.join(ELO, isKey ? 'uploaded-license.pk' : 'elo-license.lic');
  fs.writeFileSync(file, text);
  const fields = isKey ? {} : Object.fromEntries(text.split('\n').filter(l => /^(customer1|product|validThru|usercount\d*|ELO_[A-Z_]+)=/.test(l)).map(l => l.split(/=(.*)/s).slice(0, 2)));
  return { ok: true, name, type: isKey ? 'private-key' : 'license-text', file: path.basename(file), fields,
    note: isKey ? 'Private key: ELO downloads the license from license.services.elo.cloud during setup.' : '' };
}));

// ── Install (background job) ────────────────────────────────────────────────
const SETTINGS = ['ELO_TAG', 'ELO_SEARCH_TAG', 'REPO', 'REPO_LANGUAGE', 'ELO_DISPLAY_NAME', 'ELO_LICENSE_TYPE', 'COMPOSE_PROFILES',
  'AUTH_ADMIN_USERNAME', 'AUTH_ADMIN_PASSWORD', 'AUTH_SERVICE_USERNAME', 'AUTH_SERVICE_PASSWORD', 'DATABASE_USERNAME', 'DATABASE_PASSWORD', 'IX_URL_PUBLIC',
  'PORT_SERVER', 'PORT_AS', 'PORT_FLOWS', 'PORT_SEARCH', 'PORT_SEARCH_T', 'PORT_PGADMIN', 'MSSQL_ACCEPT_EULA'];
const PORT_KEYS = ['PORT_SERVER', 'PORT_AS', 'PORT_FLOWS', 'PORT_SEARCH', 'PORT_SEARCH_T', 'PORT_PGADMIN'];
const STD_PORTS = { PORT_SERVER: 9090, PORT_AS: 9060, PORT_FLOWS: 9010, PORT_SEARCH: 9200, PORT_SEARCH_T: 9204, PORT_PGADMIN: 5050 };

// Does the stack's script have to be told the instance's ports? Checks the requested host ports in the Linux
// environment of the target (listening sockets + published Docker ports) and suggests a free set (+100, +200 …).
// Ports published by the instance's own containers are no conflict (it is reinstalled over them).
// Conflicts come from programs/containers using a port now and from the ports configured for the OTHER instances
// (also while they are stopped: starting both later would clash).
async function portCheck(inst, ports, profiles) {
  await x.detect();
  const out = await x.sh(`echo "__L__"; ss -ltnH 2>/dev/null | awk '{n=split($4,a,":"); print a[n]}' | sort -un; echo "__D__"; docker ps --format '{{.Names}}|{{.Ports}}' 2>/dev/null`, 60);
  const used = new Map();    // port → owner
  const sect = (n) => (out.split(`__${n}__`)[1] || '').split(/__[A-Z]__/)[0].split('\n').map(s => s.trim()).filter(Boolean);
  for (const p of sect('L')) used.set(+p, 'a program on the Linux side');
  for (const l of sect('D')) { const [name, pp] = l.split('|'); for (const m of (pp || '').matchAll(/:(\d+)->/g)) used.set(+m[1], name); }
  for (const o of parseInstances(await x.sh(instProbe(x.eloDir()), 120)).filter(i => i.name !== inst))
    for (const p of Object.values(o.ports)) if (!used.has(p)) used.set(p, `${o.name}-… (instance ${o.name}, ports configured)`);
  const own = owner => typeof owner === 'string' && owner.startsWith(inst + '-');
  const conflict = p => used.has(p) && !own(used.get(p));
  const conflicts = PORT_KEYS.filter(k => conflict(ports[k])).map(k => ({ key: k, port: ports[k], by: used.get(ports[k]) }));
  for (const [key, port] of Object.entries(toolPorts(profiles, ports.PORT_SERVER))) if (conflict(port)) conflicts.push({ key, port, by: used.get(port) });
  const duplicates = PORT_KEYS.filter((k, i) => PORT_KEYS.findIndex(j => ports[j] === ports[k]) !== i);
  let suggestion = null;
  if (conflicts.length || duplicates.length) for (let off = 100; off < 5000 && !suggestion; off += 100) {
    const s = Object.fromEntries(PORT_KEYS.map(k => [k, ports[k] + off]));
    if (PORT_KEYS.every(k => s[k] < 65535 && !conflict(s[k])) && !Object.values(toolPorts(profiles, s.PORT_SERVER)).some(conflict)) suggestion = s;
  }
  return { instance: inst, conflicts, duplicates, suggestion };
}
const portsOfBody = b => Object.fromEntries(PORT_KEYS.map(k => [k, Number(b?.[k]) || STD_PORTS[k]]));
app.post('/api/ports/check', wrap(async req => ({ ok: true, ...(await portCheck(instOf(req.body?.instance), portsOfBody(req.body?.ports), req.body?.profiles)) })));
// Change the host ports of an existing instance (env file); it takes effect at the next start.
app.post('/api/instances/ports', wrap(async req => {
  const inst = instOf(req.body?.name), p = portsOfBody(req.body?.ports);
  if (!PORT_KEYS.every(k => p[k] > 0 && p[k] < 65536)) throw new Error('bad port');
  const f = envRel(inst);
  await x.detect();
  const sed = PORT_KEYS.map(k => `grep -q '^${k}=' "$F" && sed -i 's/^${k}=.*/${k}=${p[k]}/' "$F" || echo '${k}=${p[k]}' >> "$F"`).join('; ');
  await x.sh(`cd ${x.shq(x.eloDir())}; F=${x.shq(f)}; [ -f "$F" ] || { echo "no such instance"; exit 1; }; ${sed}; sed -i 's#^\\(IX_URL_PUBLIC=http://[^:/]*\\):[0-9]*#\\1:${p.PORT_SERVER}#' "$F"; echo done`, 30);
  return { ok: true, instance: inst, ports: p };
}));

// Free memory of the Linux side (what the new stack gets) — the full stack needs about 10 GB.
const freeMem = async () => { const m = (await x.sh(`awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{print t, a}' /proc/meminfo`, 30)).trim().split(/\s+/).map(Number); return { totalGB: m[0] / 1048576, availGB: m[1] / 1048576 }; };

// WSL memory limit (.wslconfig) of the signed-in user; applied at the next WSL start, or by restarting WSL now.
async function applyWslLimit(gb, restart) {
  const hostGB = require('os').totalmem() / 2 ** 30;
  if (!(gb >= 2 && gb <= Math.floor(hostGB))) throw new Error(`memory: 2–${Math.floor(hostGB)} GB`);
  const cfg = await wslConfigPath();
  const old = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
  if (wslMemLimit(old) === gb && !restart) return { configPath: cfg, limitGB: gb, restarted: false, unchanged: true };
  if (old) fs.writeFileSync(cfg + '.bak-elo-installer', old);
  fs.writeFileSync(cfg, setWslMem(old, gb));
  let restarted = false;
  if (restart) {
    const cmd = `wsl.exe --shutdown; 'shut down'`;
    if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 120); else await x.ps(cmd, 120000);
    await x.shLocal('true', 120); restarted = true;
  }
  return { configPath: cfg, limitGB: gb, restarted };
}

app.post('/api/install', wrap(async req => {
  const c = req.body || {};
  const inst = INST_RE.test(c.instance || '') ? c.instance : 'elo';
  const v23 = /^v(2[0-3])-/.test(c.ELO_TAG || '');
  // ELO 23 and older: elo.sh takes the ELO_23*.txt license; ELO 25: the uploaded license or the private key.
  const lic = v23 ? (fs.readdirSync(ELO).some(f => /^ELO_23.*\.txt$/.test(f)) ? '' : fs.existsSync(path.join(ELO, 'elo-license.lic')) ? 'elo-license.lic' : '') : fs.existsSync(path.join(ELO, 'elo-license.lic')) ? 'elo-license.lic'
    : fs.existsSync(path.join(ELO, 'uploaded-license.pk')) ? 'uploaded-license.pk' : '';
  const env = Object.fromEntries(SETTINGS.map(k => [k, c[k]]));
  if (lic) env.LICENSE_FILE = lic;
  await x.detect();
  // WSL memory for this stack (the limit is per WSL VM, shared by all instances in it).
  let memNote = '';
  if (x.IS_WIN && ['wsl', 'wsl-user'].includes(x.getMode()) && Number(c.wslMemGB) >= 2) {
    const r = await applyWslLimit(Number(c.wslMemGB), !!c.wslRestart);
    memNote = `WSL memory limit ${r.limitGB} GB${r.unchanged ? ' (unchanged)' : r.restarted ? ' (WSL restarted)' : ' (applies at the next WSL start)'}`;
  }
  env.CACHE_SOURCES = cacheSourcesEnv();
  env.ELO_INSTANCE = inst;
  const exports = Object.entries(env).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `export ${k}=${x.shq(v)}`).join('\n');
  await x.deployRemote();
  const mem = await freeMem().catch(() => null);
  await setInstance(inst);
  // The run is kept in last-run-<instance>.log (also read after a failure or a restart): steps, every check and, at the end,
  // the diagnosis of every container (out of memory, port conflict, exit codes) with a final __SUMMARY__ line.
  return x.startJob('install', `
export ELO_DIR=${x.shq(x.eloDir())}; ${cacheEnv()}cd "$ELO_DIR"; E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < elo.sh > $E
${exports}
LAST="$ELO_DIR/last-run-$ELO_INSTANCE.log"; : > "$LAST"
step() { echo "__STEP__ $*"; }
main() {
set -e
echo "Instance $ELO_INSTANCE · ELO $ELO_TAG · started $(date '+%F %T') · ports $PORT_SERVER/$PORT_AS/$PORT_FLOWS/$PORT_SEARCH/$PORT_PGADMIN"
echo "Linux memory: $(free -m | awk '/Mem:/{print "total " $2 " MB, available " $7 " MB"}')${memNote ? ' · ' + memNote.replace(/'/g, '') : ''}"
${c.fresh ? 'step "Removing the previous installation of this instance (containers and data volumes)"; bash $E down --volumes || true' : ''}
step "Writing configuration (${inst}: $([ "$ELO_INSTANCE" = elo ] && echo .env || echo instances/$ELO_INSTANCE/.env))"; bash $E env ${c.fresh ? '--force' : ''}
step "Getting images (local Docker → local cache → registry)"; bash $E pull
step "Starting the stack"; bash $E up
if [ "$ELO_INSTANCE" = elo ]; then EF=.env; else EF=instances/$ELO_INSTANCE/.env; fi
ev() { grep -h "^$1=" "./$EF" | head -1 | cut -d= -f2-; }   # the env file is read, not sourced: values may hold spaces
REPO=$(ev REPO); AUTH_SERVICE_USERNAME=$(ev AUTH_SERVICE_USERNAME); AUTH_SERVICE_PASSWORD=$(ev AUTH_SERVICE_PASSWORD); PORT_SERVER=$(ev PORT_SERVER); PORT_SEARCH=$(ev PORT_SEARCH)
step "Waiting for the repository setup and the services"
for i in $(seq 1 80); do
  sleep 15
  ix=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://localhost:\${PORT_SERVER:-9090}/$REPO/ix?cmd=status") || true
  web=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://localhost:\${PORT_SERVER:-9090}/$REPO/plugin/de.elo.ix.plugin.proxy/web/") || true
  setup=$(docker inspect -f '{{.State.Status}}/{{.State.ExitCode}}' $ELO_INSTANCE-ix-setup 2>/dev/null) || true
  echo "__CHECK__ {\\"ix\\":\\"$ix\\",\\"web\\":\\"$web\\",\\"setup\\":\\"$setup\\",\\"t\\":$((i*15))}"
  case "$setup" in exited/0) [ "$ix" = 200 ] && break ;; exited/*) echo "ix-setup failed:"; docker logs --tail 30 $ELO_INSTANCE-ix-setup; exit 1 ;; esac
done
# The wait ended: either the setup finished and the IX answers, or the time (20 min) ran out.
if [ "$ix" != 200 ] || [ "$setup" != exited/0 ]; then
  echo "ERROR: the repository setup did not finish in 20 minutes (ix=$ix, ix-setup=$setup). Last lines of ix-setup:"; docker logs --tail 30 $ELO_INSTANCE-ix-setup 2>&1; exit 1
fi
for i in $(seq 1 30); do
  search=$(curl -sk --max-time 8 -u "$AUTH_SERVICE_USERNAME:$AUTH_SERVICE_PASSWORD" https://localhost:\${PORT_SEARCH:-9200}/_cluster/health | sed -n 's/.*"status":"\\([a-z]*\\)".*/\\1/p') || true
  [ -n "$search" ] && break; sleep 10
done
echo "__CHECK__ {\\"search\\":\\"\${search:-down}\\"}"
# Automation Services and Flows (when enabled) are awaited too: up to 5 min, ready when they answer with anything below 500.
PROF=$(ev COMPOSE_PROFILES); PORT_AS=$(ev PORT_AS); PORT_FLOWS=$(ev PORT_FLOWS)
for svc in as flows; do
  case ",$PROF," in *",$svc,"*) ;; *) continue ;; esac
  if [ "$svc" = as ]; then port=\${PORT_AS:-9060}; else port=\${PORT_FLOWS:-9010}; fi
  code=000
  for i in $(seq 1 30); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://localhost:$port/") || true
    [ "$code" != 000 ] && [ "$code" -lt 500 ] 2>/dev/null && break; sleep 10
  done
  echo "__CHECK__ {\\"$svc\\":\\"$code\\"}"
  [ "$code" != 000 ] && [ "$code" -lt 500 ] 2>/dev/null || echo "WARNING: $svc did not answer on port $port"
done
}
set +e; (main) 2>&1 | tee -a "$LAST"; rc=\${PIPESTATUS[0]}
{ step "Checking the result of every service"; bash $E diagnose; } 2>&1 | tee -a "$LAST" > /tmp/elo-diag.$$
cat /tmp/elo-diag.$$; probs=$(grep -c '^PROBLEM' /tmp/elo-diag.$$); rm -f /tmp/elo-diag.$$
res=ok; [ "$rc" != 0 ] && res=failed; [ "$probs" != 0 ] && res=problems
echo "__SUMMARY__ {\\"instance\\":\\"$ELO_INSTANCE\\",\\"tag\\":\\"$ELO_TAG\\",\\"result\\":\\"$res\\",\\"problems\\":$probs,\\"rc\\":$rc,\\"finished\\":\\"$(date '+%F %T')\\"}" | tee -a "$LAST"
step "Done"; [ "$res" = ok ]`);
}));

// Last run (install or start) of an instance: log kept next to the installation + its summary.
app.get('/api/lastrun', wrap(async req => {
  const inst = instOf(req.query.instance);
  await x.detect();
  const log = (await x.sh(`tail -c 80000 ${x.shq(x.eloDir() + '/last-run-' + inst + '.log')} 2>/dev/null; true`, 30)).replace(/\r/g, '');
  if (!log.trim()) return { ok: true, instance: inst, found: false };
  const m = log.match(/__SUMMARY__ (\{.*\})/g), summary = m ? JSON.parse(m[m.length - 1].slice(12)) : null;
  return { ok: true, instance: inst, found: true, summary, log: log.split('\n').filter(l => !/^__(STEP|CHECK|SUMMARY)__/.test(l) || /^__STEP__/.test(l)).map(l => l.replace(/^__STEP__ /, '▸ ')).join('\n') };
}));

// Executed commands since id (secrets masked) — "terminal commands" panel of each wizard step.
app.get('/api/commands', (req, res) => {
  const all = x.history(0), since = Number(req.query.since) || 0;
  res.json({ ok: true, commands: all.filter(h => h.id > since), last: all.length ? all[all.length - 1].id : 0 });
});

// Read a job log incrementally (scripts/CLI): returns new text from byte position pos.
app.get('/api/jobs/:id/log', wrap(async req => {
  const r = await x.readLog(path.basename(req.params.id), Number(req.query.pos) || 0);
  return { ok: true, chunk: r.chunk, pos: r.pos, done: /__EXIT__:\d/.test(r.chunk) };
}));

// Stream a job log (Server-Sent Events) until "__EXIT__".
app.get('/api/jobs/:id/stream', (req, res) => {
  const job = path.basename(req.params.id);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }); res.flushHeaders();
  let pos = 0, done = false, rest = '';
  const tick = async () => {
    if (done) return;
    const r = await x.readLog(job, pos).catch(() => ({ chunk: '', pos }));
    pos = r.pos;
    const lines = (rest + r.chunk).split('\n'); rest = lines.pop();   // keep a partial last line for the next read
    for (const line of lines.filter(Boolean)) {
      res.write(`data: ${JSON.stringify(line)}\n\n`);
      if (line.startsWith('__EXIT__:')) { done = true; res.end(); return; }
    }
    setTimeout(tick, x.getMode() === 'ssh' ? 2500 : 1000);
  };
  req.on('close', () => { done = true; });
  tick();
});

// ── Post-install: EULA and Web Client ───────────────────────────────────────
// On failure the answer carries what is needed to do the step by hand in a browser: URL and administrator credentials.
const manualAccess = (e, tail) => ({ url: `http://localhost:${portsOf(e).server}/${e.REPO}/plugin/de.elo.ix.plugin.proxy/${tail}`,
  user: e.AUTH_ADMIN_USERNAME || 'Administrator', password: e.AUTH_ADMIN_PASSWORD });
app.post('/api/eula', async (_req, res) => {
  let e; try { e = await readEnv(); if (!e) throw new Error('not installed'); res.json(await retryOnce(async () => acceptEula({ base: await baseUrl(e), repo: e.REPO, user: e.AUTH_ADMIN_USERNAME || 'Administrator', pass: e.AUTH_ADMIN_PASSWORD }))); }
  catch (err) { res.json({ ok: false, error: err.message, manual: e ? manualAccess(e, 'ac/') : undefined }); }
});
app.post('/api/webcheck', async (_req, res) => {
  let e; try { e = await readEnv(); if (!e) throw new Error('not installed'); const r = await retryOnce(async () => webClientCheck({ base: await baseUrl(e), repo: e.REPO, user: e.AUTH_ADMIN_USERNAME || 'Administrator', pass: e.AUTH_ADMIN_PASSWORD }));
    res.json(r.ok ? r : { ...r, manual: manualAccess(e, 'web/') }); }
  catch (err) { res.json({ ok: false, error: err.message, manual: e ? manualAccess(e, 'web/') : undefined }); }
});

// ── ELO IX API test with curl (JSON API: /<repo>/rest/IXServicePortIF/<method>, session via cookie) ──
app.post('/api/ixtest', wrap(async () => {
  const e = await readEnv(); if (!e) throw new Error('not installed');
  const user = e.AUTH_ADMIN_USERNAME || 'Administrator', repo = e.REPO || 'repository';
  const B = `http://localhost:${portsOf(e).server}/${repo}`, J = `${B}/rest/IXServicePortIF`;
  // In the ECK images the /rest interface allows login for any user; other IXServicePortIF methods answer 401/403
  // there (reserved for internal services), so the test covers the status page and an authenticated login.
  const steps = [
    ['Index Server status page', `curl -s -w '\\nHTTP:%{http_code}' '${B}/ix?cmd=status'`],
    ['IX JSON API: users, groups and memberships (POST /rest/IXServicePortIF/checkoutUsers)', `curl -s -X POST -u '${user}:$P' -H 'Content-Type: application/json' -d '{"ids":null,"checkoutUsersZ":{"bset":"4"},"lockZ":{"bset":"0"}}' '${J}/checkoutUsers'`],
    ['IX JSON API: login (POST /rest/IXServicePortIF/login)', `curl -s -X POST -H 'Content-Type: application/json' -d '{"userName":"${user}","userPwd":"$P","clientComputer":"elo-installer","runAsUser":""}' '${J}/login'`],
  ];
  // Password passed via the environment of the script (never in the returned commands).
  const script = `P=${x.shq(e.AUTH_ADMIN_PASSWORD)}\n` + steps.map(([, c], i) =>
    `echo "__S${i}__"; t0=$(date +%s%N); out=$(${c.replace('"userPwd":"$P"', `"userPwd":"'"$P"'"`).replace(`-u '${user}:$P'`, `-u '${user}:'"$P"`)} 2>&1); echo "$out" | head -c 60000; echo; echo "__T${i}__ $(( ($(date +%s%N)-t0)/1000000 ))"`).join('\n');
  const out = await x.sh(script, 120);
  const text = h => h.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return { ok: true, steps: steps.map(([name, cmd], i) => {
    const part = (out.split(`__S${i}__`)[1] || '').split(/__T\d+__/)[0].trim();
    const ms = Number(((out.split(`__T${i}__`)[1] || '').trim().split(/\s/)[0]) || 0);
    let ok = false, summary = part.slice(0, 300), raw = part.slice(0, 1200);
    if (i === 0) {
      const code = (part.match(/HTTP:(\d+)/) || [])[1], t = text(part.replace(/HTTP:\d+$/, ''));
      const ver = (t.match(/(?:Version|version)\s*:?\s*([\d.]{8,})/) || [])[1];
      ok = code === '200'; summary = `HTTP ${code}${/Running/.test(t) ? ' · Running' : ''}${ver ? ' · IX ' + ver : ''}`; raw = t.slice(0, 600);
    } else if (cmd.includes('/checkoutUsers')) {
      try {
        const j = JSON.parse(part), list = usersAndGroups(j.result);
        ok = !j.exception && Array.isArray(j.result);
        summary = ok ? `${list.users} users · ${list.groups} groups` : JSON.stringify(j.exception || j).slice(0, 300);
        raw = ok ? list.text : raw;
      } catch { ok = false; }
    } else {
      try {
        const j = JSON.parse(part); const r = j.result || {};
        ok = !j.exception;
        summary = j.exception ? j.exception : `user ${r.user?.name} (id ${r.user?.id}) · ${(r.user?.groupList || []).length} groups · client types ${(r.clientInfo?.userProductClientTypes || []).join(',')} · ticket lifetime ${r.ticketLifetime}s`;
        raw = JSON.stringify({ ...j, result: j.result ? { clientInfo: r.clientInfo, ticketLifetime: r.ticketLifetime, user: { id: r.user?.id, name: r.user?.name, groupList: r.user?.groupList } } : undefined }, null, 1);
      } catch { ok = false; }
    }
    return { name, ok, ms, curl: cmd.replace('$P', '********'), summary, raw, long: cmd.includes('/checkoutUsers') };
  }) };
}));

// ── Administration ──────────────────────────────────────────────────────────
// Versions that the image tags do not tell, read from the running containers and the Index Server.
function versionProbe(inst) {
  const c = s => x.shq(`${inst}-${s}`);
  return [
    `echo "postgres $(docker exec ${c('postgres')} postgres --version 2>/dev/null | awk '{print $3}')"`,
    `echo "elasticsearch $(docker exec ${c('search')} sh -c 'ls -d /opt/elo/prog/elasticsearch-*' 2>/dev/null | sed 's/.*-//')"`,
    `echo "lab $(docker exec ${c('docxtractor')} node -p 'require("/app/package.json").version' 2>/dev/null)"`,
    `echo "ix $(docker exec ${c('server')} sh -c 'grep -h Implementation-Version /opt/elo/prog/webapps/ix/META-INF/MANIFEST.MF' 2>/dev/null | awk '{print $2}' | tr -d '\\r')"`,
  ].join('; ');
}

app.get('/api/status', wrap(async () => {
  const e = await readEnv();
  const inst = curInstance();
  const out = await x.sh(`cd ${x.shq(x.eloDir())} 2>/dev/null; echo "__PS__"; docker ps -a --filter network=${inst}-network --format '{{json .}}' 2>/dev/null
echo "__STATS__"; docker stats --no-stream --format '{{json .}}' $(docker ps -q --filter network=${inst}-network) 2>/dev/null
echo "__VER__"; ${versionProbe(inst)}
echo "__MEM__"; free -b | awk '/Mem/ {print $2, $3, $7}'; echo "__DOCKER__"; systemctl is-active docker 2>/dev/null || (pgrep dockerd >/dev/null && echo active)`, 120);
  const sect = n => (out.split(`__${n}__`)[1] || '').split(/__[A-Z]+__/)[0].split('\n').map(s => s.trim()).filter(Boolean);
  const json = l => { try { return JSON.parse(l); } catch { return null; } };
  const stats = Object.fromEntries(sect('STATS').map(json).filter(Boolean).map(s => [s.Name, s]));
  const containers = sect('PS').map(json).filter(Boolean).map(c => ({
    name: c.Names, service: c.Names.replace(new RegExp('^' + inst + '-'), ''), state: c.State, status: c.Status, image: c.Image,
    mem: stats[c.Names]?.MemUsage || '', memPerc: stats[c.Names]?.MemPerc || '', cpu: stats[c.Names]?.CPUPerc || '',
  }));
  const [total, used, avail] = (sect('MEM')[0] || '').split(' ').map(Number);
  const base = await baseUrl(e);
  const repo = e?.REPO || 'repository', pt = portsOf(e);
  const tg = x.getMode() === 'ssh' ? x.getTarget() : null;
  // Same host, another ELO port (VirtualBox NAT forwards to other host ports: portMap).
  const at = p => base.replace(/:\d+$/, ':' + (tg?.portMap?.[p] || p + (tg?.portOffset || 0)));
  return {
    ok: true, installed: !!e, envMissing: !e && containers.length > 0, instance: inst, docker: sect('DOCKER')[0] || 'inactive', memory: { total, used, avail }, containers,
    versions: serviceVersions({ containers, probe: sect('VER'), installer: VERSION }),
    urls: e ? {
      ...serviceUrls({ tag: e.ELO_TAG, repo, ports: linkPorts(e), base, at }),
      'This installer': `http://localhost:${PORT}/`,
    } : {},
    javaClient: e ? { ixUrl: `${base}/${repo}/ix`, user: e.AUTH_ADMIN_USERNAME || 'Administrator',
      note: 'ELO Java Client: add a profile with this IX URL (download the client from the ELO partner portal; on Linux see the OpS letter "Installing ELO on Ubuntu").' } : null,
    // Shown in the local admin panel only.
    instance: curInstance(),
    credentials: e ? credsOf(e) : {},
    settings: e ? Object.fromEntries(['ELO_TAG', 'ELO_SEARCH_TAG', 'REPO', 'REPO_LANGUAGE', 'ELO_DISPLAY_NAME', 'ELO_LICENSE_TYPE', 'COMPOSE_PROFILES', 'IX_URL_PUBLIC'].map(k => [k, e[k]])) : {},
  };
}));

// Which links of the current instance answer (the addresses are built here, never taken from the request).
app.post('/api/urls/test', wrap(async () => {
  const e = await readEnv();
  if (!e) throw new Error('no installed stack');
  const base = await baseUrl(e), pt = portsOf(e), tg = x.getMode() === 'ssh' ? x.getTarget() : null;
  const at = p => base.replace(/:\d+$/, ':' + (tg?.portMap?.[p] || p + (tg?.portOffset || 0)));
  return { ok: true, results: await testUrls(serviceUrls({ tag: e.ELO_TAG, repo: e.REPO || 'repository', ports: linkPorts(e), base, at })) };
}));
app.post('/api/service', wrap(async req => {
  const { action, services } = req.body || {};
  if (!['stop', 'start', 'restart', 'rerun'].includes(action)) throw new Error('bad action');
  if (action === 'rerun' && !(services || []).every(s => /^ix-(setup|import)$/.test(s))) throw new Error('only one-shot containers can be run again');
  const list = (services || []).map(s => String(s).replace(/[^a-z0-9-]/g, '')).filter(Boolean);
  if (!list.length) throw new Error('no services');
  return { ok: true, out: await elo(`${action} ${list.join(' ')}`, {}, 300) };
}));

app.get('/api/logs/:svc', async (req, res) => {
  try {
    const out = await elo(`logs ${req.params.svc.replace(/[^a-z0-9-]/g, '')} ${req.query.text ? 2000 : 300}`, {}, 120);
    if (req.query.text) res.type('text/plain').send(out); else res.json({ ok: true, out });   // text: opened in a browser tab
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

// Free memory of the Linux side: stop Docker containers, release the page cache.
app.post('/api/memory/free', wrap(async req => {
  const a = req.body?.action;
  if (a === 'stop-containers') return { ok: true, out: await x.sh('n=$(docker ps -q | wc -l); [ "$n" = 0 ] || docker stop $(docker ps -q) >/dev/null; echo "stopped $n container(s)"', 300) };
  if (a === 'drop-cache' && x.IS_MAC && !x.getTarget()) return { ok: true, out: 'Not needed on macOS: Docker Desktop manages the memory of its VM.' };
  if (a === 'drop-cache') return { ok: true, out: await x.sh('sync; (echo 3 > /proc/sys/vm/drop_caches) 2>/dev/null || sudo -n sh -c "echo 3 > /proc/sys/vm/drop_caches" 2>/dev/null; echo "page cache released"; free -m | sed -n 2p', 60) };
  throw new Error('bad action');
}));
app.post('/api/engine', wrap(async req => {
  const { action } = req.body || {};
  if (action === 'stop-stack') return { ok: true, out: await elo('down', {}, 300) };
  if (action === 'restart-stack') return { ok: true, out: await elo('restart', {}, 600) };
  if (action === 'start-stack') return { ok: true, out: await elo('up', {}, 600) };
  if (action === 'stop-docker') return { ok: true, out: await x.sh('systemctl stop docker docker.socket 2>&1 || service docker stop 2>&1; echo stopped', 120) };
  if (action === 'start-docker') return { ok: true, out: await x.sh('systemctl start docker 2>&1 || service docker start 2>&1; docker version --format "Docker {{.Server.Version}} running"', 120) };
  throw new Error('bad action');
}));

// Save selected images to tar files (offline copy / backup if they disappear from the registry).
app.post('/api/backup', wrap(async req => {
  const images = (req.body?.images || []).filter(i => /^[\w./:-]+$/.test(i));
  if (!images.length) throw new Error('no images');
  await x.detect();
  return x.startJob('backup', `set -e; d=${x.shq(cacheDir())}; mkdir -p "$d"
for i in ${images.map(x.shq).join(' ')}; do f="$d/$(echo "$i" | tr '/:' '~@').tar"; echo "__STEP__ saving $i"; docker save -o "$f" "$i"; ls -lh "$f" | awk '{print "saved", $5, $9}'; done
echo "__STEP__ Done"`);
}));

// Windows: forward the ELO ports from the host network to the WSL IP (portproxy + firewall; elevated).
app.post('/api/expose', wrap(async req => {
  if (!x.IS_WIN) return { ok: true, note: 'On Linux the published Docker ports are already reachable on the host IP.' };
  const pt = portsOf(await readEnv().catch(() => null));
  const ports = (req.body?.ports || [pt.server, pt.as, pt.flows, pt.search, pt.searchT, pt.pgadmin]).map(Number).filter(p => p > 0 && p < 65536);
  const ip = (await x.sh('hostname -I | awk \'{print $1}\'', 60)).trim().split(/\s+/)[0];
  const r = await x.ps(ports.map(p => `netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=${p} | Out-Null; ` +
    `netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=${p} connectaddress=${ip} connectport=${p} | Out-Null; ` +
    `Remove-NetFirewallRule -DisplayName 'ELO-Docker-${p}' -EA SilentlyContinue; New-NetFirewallRule -DisplayName 'ELO-Docker-${p}' -Direction Inbound -Protocol TCP -LocalPort ${p} -Action Allow -Profile Any | Out-Null`).join('; ') + "; 'EXPOSED'");
  if (!/EXPOSED/.test(r.out)) throw new Error(r.err || 'portproxy failed (run the installer elevated)');
  return { ok: true, ip, ports, note: 'Ports now forward to ELO in WSL (any previous forwarding of these ports, e.g. to a Hyper-V VM, was replaced).' };
}));

// ── Installation target ─────────────────────────────────────────────────────
// wsl (WSL2 + Docker Engine in the distro; Docker Desktop with WSL integration uses the same path), linux (native),
// ssh (Hyper-V VM, Oracle VirtualBox VM or any Ubuntu/Debian server reachable over SSH with a key).
const SSH_KEY = path.join(x.RUN_DIR, 'elo-installer-key');
app.get('/api/target', wrap(async () => {
  const env = await x.detect();
  const pub = fs.existsSync(SSH_KEY + '.pub') ? fs.readFileSync(SSH_KEY + '.pub', 'utf8').trim() : null;
  let desktop = false;
  if (x.IS_WIN) desktop = fs.existsSync('C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe');
  return { ok: true, ...env, isWindows: x.IS_WIN, isMac: x.IS_MAC, publicKey: pub, keyPath: SSH_KEY, dockerDesktopInstalled: desktop };
}));
app.post('/api/target', wrap(async req => {
  const { kind, host, port, user, key, targetKind } = req.body || {};
  if (kind !== 'ssh') { x.setTarget(null); return { ok: true, ...(await x.detect()) }; }
  if (!host || !user) throw new Error('host and user required');
  x.setTarget({ host, port, user, key: key || SSH_KEY, kind: targetKind || 'server' });
  const env = await x.detect();
  const info = await x.sh(`. /etc/os-release; echo "$PRETTY_NAME | $(nproc) CPU | $(awk '/MemTotal/{printf "%.1f GB", $2/1048576}' /proc/meminfo) | docker $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo missing)"`, 60);
  return { ok: true, ...env, info: info.trim() };
}));
// SSH key for the remote target (ed25519, no passphrase); its public part goes to ~/.ssh/authorized_keys on the VM.
app.post('/api/target/key', wrap(async () => {
  if (!fs.existsSync(SSH_KEY)) {
    const r = await x.run('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'elo-installer', '-f', SSH_KEY], { timeoutMs: 30000 });
    if (r.code !== 0) throw new Error('ssh-keygen failed: ' + r.err);
  }
  return { ok: true, publicKey: fs.readFileSync(SSH_KEY + '.pub', 'utf8').trim(), keyPath: SSH_KEY };
}));
// Docker Desktop (Windows): signed installer; afterwards enable "WSL integration" for the distro in its settings.
app.post('/api/install-docker-desktop', wrap(async () => {
  if (!x.IS_WIN) throw new Error('Windows only');
  const r = await x.ps(`$f=Join-Path $env:TEMP 'DockerDesktopInstaller.exe'; Invoke-WebRequest 'https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe' -OutFile $f -UseBasicParsing; ` +
    `if((Get-AuthenticodeSignature $f).Status -ne 'Valid'){ 'BADSIG'; exit }; Start-Process $f -ArgumentList 'install','--quiet','--accept-license' -Wait; 'DONE'`, 1800000);
  if (/BADSIG/.test(r.out)) throw new Error('installer signature is not valid');
  if (!/DONE/.test(r.out)) throw new Error(r.err || 'installation failed');
  return { ok: true, note: 'Docker Desktop installed. Open it → Settings → Resources → WSL integration → enable your distro; then use the WSL target.' };
}));

// ── Help: documentation files and links ─────────────────────────────────────
app.get('/api/docs', wrap(async () => {
  const list = d => { try { return fs.readdirSync(d).filter(f => /\.(pdf|md|txt|html)$/i.test(f)); } catch { return []; } };
  return { ok: true,
    local: [
      ...['README.md', 'elo-docker-list.md'].filter(f => fs.existsSync(path.join(ELO, f))).map(f => ({ name: f, url: `/help/elo/${encodeURIComponent(f)}`, where: 'project' })),
      ...list(DOCS_DIR).map(f => ({ name: f, url: `/help/docs/${encodeURIComponent(f)}`, where: 'docs/' })),
    ],
    online: [
      ['ELO registry (images)', 'https://registry.elo.com'],
      ['ELO images for Docker (25 LTS)', 'https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/'],
      ['Deploy a repository with docker-compose', 'https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/getting-started/docker-compose.html'],
      ['ELO Cloud on Kubernetes', 'https://docs.elo.com/ops/eck/en-us/getting-started/'],
      ['ELO system requirements', 'https://docs.elo.com/ops/requirements/pdf/en-us_ops-requirements_overview.pdf'],
      ['pgAdmin documentation', 'https://www.pgadmin.org/docs/pgadmin4/latest/'],
    ].map(([name, url]) => ({ name, url })) };
}));
app.use('/help/elo', express.static(ELO, { index: false, setHeaders: r => r.set('Content-Type', 'text/plain; charset=utf-8') }));
app.use('/help/docs', express.static(DOCS_DIR, { index: false }));

// ── Installed images ────────────────────────────────────────────────────────
app.get('/api/images', wrap(async () => {
  const out = await x.sh(`echo "__IMG__"; docker images --format '{{json .}}' 2>/dev/null
echo "__USED__"; docker ps -a --format '{{.Image}}|{{.Names}}|{{.State}}' 2>/dev/null
echo "__TAR__"; ${tarList(cacheDir())}`, 120);
  const sect = n => (out.split(`__${n}__`)[1] || '').split(/__[A-Z]+__/)[0].split('\n').map(s => s.trim()).filter(Boolean);
  const used = {};
  for (const l of sect('USED')) { const [img, name, st] = l.split('|'); (used[img] ||= []).push(`${name} (${st})`); }
  const images = sect('IMG').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    .filter(i => /registry\.elo\.com|postgres|pgadmin|hvc-seat|guacamole/.test(i.Repository))
    .map(i => ({ ref: `${i.Repository}:${i.Tag}`, id: i.ID, size: i.Size, created: i.CreatedSince, usedBy: used[`${i.Repository}:${i.Tag}`] || [] }));
  const backups = sect('TAR').map(l => { const [size, date, file] = l.split('|'); const f = path.posix.basename(file); return { file: f, ref: cacheRef(f), size: Number(size), date }; });
  // Cloud images cached for VM creation (Windows side).
  let vmImages = [];
  try { const d = path.join(require('./provision').VM_DIR, 'cache'); vmImages = fs.readdirSync(d).map(f => ({ file: f, size: fs.statSync(path.join(d, f)).size, date: fs.statSync(path.join(d, f)).mtime.toISOString().slice(0, 10) })); } catch {}
  return { ok: true, images, backups, vmImages };
}));
// Effective cache folder, whether the browser's choice was accepted, and how many image archives it holds.
app.get('/api/cache/dir', wrap(async req => {
  await x.detect();
  const raw = String(req.get('x-cache-dir') || '').trim(), dir = cacheDir();
  const out = await x.sh(`d=${x.shq(dir)}; [ -d "$d" ] && echo yes || echo no; ls "$d"/*.tar 2>/dev/null | wc -l`, 180);
  const [ex, n] = out.trim().split('\n');
  if (ex !== 'yes' && ex !== 'no') throw new Error('could not read the cache folder (no answer from the Linux environment)');
  return { ok: true, dir, custom: !!cacheOverride(), invalid: !!raw && !cacheOverride(), exists: ex === 'yes', images: Number(n) || 0 };
}));
// Delete image archives (.tar) of the local cache (backup/).
app.post('/api/cache/delete', wrap(async req => {
  const files = (req.body?.files || []).map(f => path.posix.basename(String(f))).filter(f => /^[\w.~@+-]+\.tar$/.test(f));
  if (!files.length) throw new Error('no files');
  await x.detect();
  const out = await x.sh(`cd ${x.shq(cacheDir())} && for f in ${files.map(x.shq).join(' ')}; do rm -f -- "$f" && echo "deleted $f"; done`, 120);
  return { ok: true, out: out.trim() };
}));

// Add-ons found in a stack: docXtractor and the ELO Business Solutions (Invoice, Contract, Common, Contact, DATEV,
// Development). Heuristic: names of the stack's images/containers and of the files in its plugin/data volumes.
const ADDONS = { docXtractor: /docx?tractor/i, 'BS Invoice': /invoice|rechnung/i, 'BS Contract': /contract|vertrag/i, 'BS Common': /bs[-_.]?common|business[-_.]?solutions?[-_.]?common/i,
  'BS Contact': /bs[-_.]?contact|business[-_.]?solutions?[-_.]?contact/i, 'BS DATEV': /datev/i, 'BS Development': /bs[-_.]?development|business[-_.]?solutions?[-_.]?dev/i };
// Packages installed in the repository: PackageService.checkoutPackages (ELO 25: empty name list = all; ELO 23: ["*"]).
// Several endpoint names are tried because the REST interface of the ECK images is not documented here.
const PKG_KEYS = { docXtractor: ['docx', 'docxtractor', 'aiml', 'intelligent'], 'BS Common': ['common'], 'BS Invoice': ['invoice'], 'BS Contract': ['contract'],
  'BS Contact': ['contact'], 'BS DATEV': ['datev'], 'BS Development': ['development'] };
async function ixPackages(e) {
  const u = e.AUTH_ADMIN_USERNAME || 'Administrator', repo = e.REPO || 'repository', base = `http://localhost:${portsOf(e).server}/${repo}/rest`;
  const v23 = /^v2[0-3]-/.test(e.ELO_TAG || '');
  const bodies = (v23 ? [['*'], []] : [[], ['*']]).map(n => JSON.stringify({ packageZ: { bset: '2097151' }, checkoutInfo: { nameOrGuids: n } }));
  const eps = ['PackageService/checkoutPackages', 'IXServicePortIF/checkoutPackages', 'PackageServicePortIF/checkoutPackages'];
  const tries = [];
  for (const ep of eps) for (const b of bodies) tries.push(`o=$(curl -s -m 30 -u "$U:$P" -X POST -H 'Content-Type: application/json' -d '${b}' '${base}/${ep}'); case "$o" in '{"result"'*) echo "__OK__ ${ep}"; echo "$o"; exit 0;; esac`);
  const out = await x.sh(`U=${x.shq(u)}; P=${x.shq(e.AUTH_ADMIN_PASSWORD)}\n` + tries.join('\n') + '\necho __NONE__', 240);
  const m = /__OK__ (\S+)\n([\s\S]*)$/.exec(out);
  if (!m) return null;
  let j; try { j = JSON.parse(m[2].trim()).result; } catch { return null; }
  const list = j?.packageDataList || j?.packages || [];
  return { endpoint: m[1], packages: list.map(p => ({ name: p.name || '', namespace: p.namespace || '', version: p.pkgVersion || p.version || '' })) };
}
app.get('/api/stack/addons', wrap(async req => {
  const inst = instOf(req.query.instance);
  await x.detect();
  const out = await x.sh(`V=/var/lib/docker/volumes
echo "__IMG__"; docker ps -a --filter "label=com.docker.compose.project=${inst}" --format '{{.Image}} {{.Names}}' 2>/dev/null
echo "__FILES__"; for v in plugins data-ix data-eloam repository-basis; do find "$V/${inst}_$v/_data" -maxdepth 6 \\( -iname '*docxtractor*' -o -iname '*docxtract*' -o -iname '*invoice*' -o -iname '*contract*' -o -iname '*datev*' -o -iname '*bs-common*' -o -iname '*bs_common*' -o -iname '*bs-contact*' -o -iname '*bs_contact*' -o -iname '*bs-development*' -o -iname '*bs_development*' -o -iname '*business*solution*' \\) 2>/dev/null | head -40; done`, 120);
  const evid = {};
  for (const l of out.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('__')))
    for (const [k, re] of Object.entries(ADDONS)) if (re.test(l)) (evid[k] ||= []).push(l.replace(/^.*_data\//, ''));
  // Version of the Index Server through its JSON API (HTTP Basic with the ELO administrator): getServerInfo.
  let ix = null;
  try {
    const e = await readEnv(inst);
    if (e?.AUTH_ADMIN_PASSWORD) {
      const u = e.AUTH_ADMIN_USERNAME || 'Administrator', o = await x.sh(`P=${x.shq(e.AUTH_ADMIN_PASSWORD)}; curl -s -m 20 -u ${x.shq(u)}:"$P" -X POST -H 'Content-Type: application/json' -d '{}' 'http://localhost:${portsOf(e).server}/${e.REPO || 'repository'}/rest/IXServicePortIF/getServerInfo'`, 60);
      const j = JSON.parse(o.trim().split('\n').pop()).result; ix = { version: j.version, instance: j.instanceName, database: j.databaseEngine, license: String(j.license?.serno || '').trim().split(String.fromCharCode(10)).pop().trim() };
    }
  } catch {}

  // Authoritative source: the installed packages (name, namespace, version); the file/image names above are only a hint.
  let pk = null;
  try { const e = await readEnv(inst); if (e?.AUTH_ADMIN_PASSWORD) pk = await ixPackages(e); } catch {}
  const addons = require('./addons').classify(pk?.packages, evid);
  return { ok: true, instance: inst, heuristic: !pk, packagesApi: pk ? pk.endpoint : null, ix, addons };
}));
app.post('/api/images/remove', wrap(async req => {
  const refs = (req.body?.refs || []).filter(r => /^[\w./:-]+$/.test(r));
  return { ok: true, out: await x.sh(refs.map(r => `docker rmi ${x.shq(r)} 2>&1`).join('\n'), 300) };
}));
app.post('/api/images/load', wrap(async req => {
  const file = path.posix.basename(String(req.body?.file || ''));
  if (!/\.tar$/.test(file)) throw new Error('bad file');
  await x.detect();
  return x.startJob('load', `docker load -i ${x.shq(cacheDir() + '/' + file)}`);
}));

// ── All containers (ELO and others) with details; single-container actions ──
app.get('/api/containers', wrap(async () => {
  const out = await x.sh(`docker ps -a --size --format '{{json .}}' 2>/dev/null; echo "__STATS__"; docker stats --no-stream --format '{{json .}}' 2>/dev/null`, 180);
  const [ps, st] = out.split('__STATS__');
  const json = s => s.split('\n').map(l => { try { return JSON.parse(l.trim()); } catch { return null; } }).filter(Boolean);
  const stats = Object.fromEntries(json(st || '').map(s => [s.Name, s]));
  return { ok: true, containers: json(ps).map(c => ({
    name: c.Names, image: c.Image, state: c.State, status: c.Status, ports: c.Ports, created: c.RunningFor, size: c.Size,
    networks: c.Networks, mem: stats[c.Names]?.MemUsage || '', cpu: stats[c.Names]?.CPUPerc || '', elo: /^elo[a-z0-9]*-/.test(c.Names),
  })) };
}));
// Docker engine of the Linux side: operating system, kernel, version, resources, image count.
app.get('/api/docker/info', wrap(async () => {
  const out = await x.sh(`[ -f /etc/os-release ] && . /etc/os-release; [ "$(uname -s)" = Darwin ] && PRETTY_NAME="macOS $(sw_vers -productVersion)"; echo "__OS__ $PRETTY_NAME"; echo "__KERNEL__ $(uname -r) $(uname -m)"; echo "__HOST__ $(hostname)"
echo "__DOCKER__ $(docker info --format '{{.ServerVersion}}|{{.OperatingSystem}}|{{.NCPU}}|{{.MemTotal}}|{{.Containers}}|{{.ContainersRunning}}|{{.Images}}|{{.Driver}}' 2>/dev/null)"
echo "__VIRT__ $(systemd-detect-virt 2>/dev/null)"`, 60);
  const g = k => (new RegExp('__' + k + '__ (.*)').exec(out) || [])[1]?.trim() || '';
  const [ver, dos, ncpu, mem, ctr, run, img, drv] = g('DOCKER').split('|');
  return { ok: true, os: g('OS'), kernel: g('KERNEL'), host: g('HOST'), virt: g('VIRT') === 'none' ? '' : g('VIRT'), docker: ver ? { version: ver, os: dos, cpus: +ncpu, memBytes: +mem, containers: +ctr, running: +run, images: +img, driver: drv } : null };
}));
app.post('/api/container', wrap(async req => {
  const { action, name } = req.body || {};
  if (!['start', 'stop', 'restart', 'rm'].includes(action) || !/^[\w.-]+$/.test(name || '')) throw new Error('bad request');
  return { ok: true, out: await x.sh(`docker ${action === 'rm' ? 'rm -f' : action} ${x.shq(name)} 2>&1`, 300) };
}));

// ── License update on an existing installation ──────────────────────────────
app.post('/api/license/apply', wrap(async () => {
  const lic = ['elo-license.lic', 'uploaded-license.pk'].find(f => fs.existsSync(path.join(ELO, f)));
  if (!lic) throw new Error('upload a license first');
  await x.detect(); await x.deployRemote();
  return x.startJob('license', `export ELO_DIR=${x.shq(x.eloDir())} ELO_INSTANCE=${curInstance()}; E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < "$ELO_DIR/elo.sh" > $E
echo "__STEP__ Applying ${lic} (re-running ix-setup)"; bash $E license ${x.shq(lic)}
echo "__STEP__ Done"`);
}));

// Converted images: "<cache folder>_arm64" when it exists, else <cache folder>/arm64 (same rule as elo.sh).
const armDir = () => { const c = cacheDir().replace(/\/+$/, ''); return fs.existsSync(`${c}_arm64`) ? `${c}_arm64` : `${c}/arm64`; };
// ── Tools: native arm64 copies of the images (Apple Silicon), or the originals under Rosetta ─────────────────
app.get('/api/arm64', wrap(async () => {
  if (process.arch !== 'arm64') return { ok: true, supported: false };
  const instance = curInstance(), st = parseArm64(await elo('arm64 status', {}, 120));
  return { ok: true, supported: true, instance, folder: armDir(), rosetta: dockerDesktopSettings()?.usevirtualizationframeworkrosetta === true, ...st };
}));
app.post('/api/arm64', wrap(async req => {
  const action = req.body?.action;
  if (!['on', 'off', 'convert'].includes(action)) throw new Error('unknown action');
  const folder = req.body?.folder ? cacheDirFrom(encodeURIComponent(req.body.folder)) : armDir();
  if (!folder) throw new Error('the folder must be an absolute path');
  await x.detect();
  const run = action === 'convert' ? `bash $E arm64 convert ${x.shq(folder)}`
    : `bash $E arm64 ${action}\necho "__STEP__ Recreating the services"; bash $E up`;
  return x.startJob('arm64', `set -e; export ELO_DIR=${x.shq(x.eloDir())} ELO_INSTANCE=${curInstance()}; ${cacheEnv()}E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < "$ELO_DIR/elo.sh" > $E
echo "__STEP__ ${action === 'off' ? 'Back to the original images' : 'Converting the images to arm64'}"
${run}
echo "__STEP__ Done"`);
}));

// Which cached versions already have native arm64 images, and converting one before installing it.
async function cachedArm64() {
  const loc = await localImages(), byTag = {}, refs = new Set([...Object.keys(loc.docker), ...loc.tars.map(t => t.ref)]);
  for (const ref of refs) { const m = /^registry\.elo\.com\/eck-services\/([^:]+):(v\d+-[\w.-]+)$/.exec(ref); if (m) (byTag[m[2]] ||= {})[m[1]] = m[2]; }
  const out = await x.sh(`docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep '^elo-local/.*-arm64:'; ls ${x.shq(armDir())} 2>/dev/null; true`, 60);
  const available = new Set();
  for (const l of out.split('\n').map(s => s.trim())) { const m = /^(?:elo-local\/)?([a-z0-9-]+)-arm64[:_](.+?)(?:\.tar)?$/.exec(l); if (m) available.add(`${m[1]}:${m[2]}`); }
  // Versions are named after their server image; a manifest tells the tags of the other services.
  const versions = Object.keys(byTag).filter(tag => byTag[tag].server).sort().map(tag => {
    let services = byTag[tag];
    try { const m = JSON.parse(fs.readFileSync(`${cacheDir()}/manifest-${tag}.json`, 'utf8')); services = Object.fromEntries(m.images.map(i => /eck-services\/([^:]+):(.+)$/.exec(i.ref)).filter(Boolean).map(r => [r[1], r[2]])); } catch {}
    return { tag, services };
  });
  return arm64Versions(versions, available);
}
app.get('/api/arm64/versions', wrap(async () => (process.arch !== 'arm64' ? { ok: true, supported: false, versions: [] }
  : { ok: true, supported: true, folder: armDir(), versions: await cachedArm64() })));
app.post('/api/arm64/version', wrap(async req => {
  if (process.arch !== 'arm64') throw new Error('arm64 computers only');
  const v = (await cachedArm64()).find(e => e.tag === req.body?.tag);
  if (!v) throw new Error('this version is not in the cache');
  const env = Object.entries(v.services).map(([s, t]) => `ELO_TAG_${s.toUpperCase().replace(/-/g, '_')}=${x.shq(t)}`).join(' ');
  // A name without installation: only the versions given here are used, no stack is touched.
  return x.startJob('arm64', `set -e; export ELO_DIR=${x.shq(x.eloDir())} ELO_INSTANCE=armconvert ELO_TAG=${x.shq(v.tag)} ${env}; ${cacheEnv()}E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < "$ELO_DIR/elo.sh" > $E
echo "__STEP__ Converting ELO ${v.tag} to arm64"; bash $E arm64 convert ${x.shq(armDir())}
echo "__DONE__"`);
}));

// ── Tools that run on their own in Docker ────────────────────────────────────
const inContainer = () => fs.existsSync('/.dockerenv');
app.get('/api/tool', wrap(async () => {
  await x.detect();
  const running = new Set(String(await x.sh(`docker ps --format '{{.Label "com.docker.compose.project"}}'`, 60).catch(() => '')).split(/\s+/));
  // The containerized installer cannot offer to run itself again.
  return { ok: true, tools: Object.entries(TOOLS).filter(([name]) => !(name === 'installer' && inContainer())).map(([name, t]) => ({ name, port: t.port, elo: !!t.elo, eula: !!t.eula, running: running.has(t.project) })) };
}));
app.post('/api/tool', (req, res, next) => (inContainer() ? next() : terminals.localOnly(req, res, next)), wrap(async req => {
  const { name, action } = req.body || {};
  const script = toolScript(name, action, req.body, VERSION);
  await x.detect();
  return x.startJob(`tool-${name}`, `set -e; export ELO_DIR=${x.shq(x.eloDir())}
echo "__STEP__ ${action === 'up' ? 'Building and starting' : 'Stopping'} ${name}"
${script}
echo "__STEP__ Done"`);
}));

// ── ELO Java Client of this computer ─────────────────────────────────────────
// Opening a program is only for this computer; in a container nothing is opened, only the command is answered.
// The search page (another port of this computer) asks too, to open one document: {guid} becomes an elodms: link.
const localPage = req => /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(req.get('origin') || '');
const sharedWithLocalPages = (req, res, next) => {
  if (localPage(req)) res.set({ 'Access-Control-Allow-Origin': req.get('origin'), 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Private-Network': 'true' });
  if (req.method === 'OPTIONS') return res.sendStatus(localPage(req) ? 204 : 403);
  next();
};
app.options('/api/javaclient/open', sharedWithLocalPages);
app.post('/api/javaclient/open', sharedWithLocalPages, (req, res, next) => (fs.existsSync('/.dockerenv') || (localPage(req) && /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '')) ? next() : terminals.localOnly(req, res, next)), wrap(async req => {
  const e = await readEnv().catch(() => null), major = /^v(\d+)/.exec(e?.ELO_TAG || '')?.[1] || '23';
  const guid = /^\(?[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\)?$/.test(req.body?.guid || '') ? `(${req.body.guid.replace(/[()]/g, '')})` : null;
  const link = guid ? `elodms://${guid}` : null;
  // In a container the client is on the host: on Apple Silicon (arm64 container) the command to run there is shown.
  if (fs.existsSync('/.dockerenv')) return process.arch === 'arm64' ? { ok: true, command: `open -a "/Applications/ELOClient ${major}/ELO.app"${link ? ` "${link}"` : ''}` } : { ok: true };
  if (process.platform !== 'darwin') return { ok: true };
  const apps = fs.readdirSync('/Applications').filter(n => /^elo/i.test(n)).flatMap(n => {
    const full = `/Applications/${n}`;
    if (n.endsWith('.app')) return [full];
    try { return fs.readdirSync(full).filter(f => f.endsWith('.app')).map(f => `${full}/${f}`); } catch { return []; }
  });
  const found = javaClientApp(apps, major);
  if (!found) return { ok: true };
  await new Promise((done, failed) => require('child_process').execFile('open', link ? ['-a', found, link] : [found], err => (err ? failed(err) : done())));
  return { ok: true, opened: found };
}));

// ── Optional services (as | flows | pgadmin) ────────────────────────────────
app.post('/api/optional', wrap(async req => {
  const { name, enable } = req.body || {};
  if (!['as', 'flows', 'pgadmin', 'docxtractor', 'explorer', 'cloudbeaver'].includes(name)) throw new Error('unknown optional service');
  const env = name === 'docxtractor' && enable && req.body.acceptEula === true ? { MSSQL_ACCEPT_EULA: 'Y' } : {};
  return { ok: true, out: await elo(`${enable ? 'enable' : 'disable'} ${name}`, env, 900) };
}));

// ── Open folders: logs, archive files, data (Docker volumes) ────────────────
app.post('/api/open', wrap(async req => {
  if (req.body?.what === 'cache' && cacheOverride()) {
    const lp = cacheOverride(); await x.detect();
    if (!x.IS_WIN || x.getMode() === 'ssh') return { ok: true, linuxPath: lp, note: x.getMode() === 'ssh' ? 'on the SSH target' : undefined };
    await x.sh(`mkdir -p ${x.shq(lp)}`, 120);
    const m = /^\/mnt\/([a-z])(\/.*)?$/.exec(lp);
    const win = m ? `${m[1].toUpperCase()}:${(m[2] || '\\').replace(/\//g, '\\')}` : `\\\\wsl.localhost\\${x.getDistro()}${lp.replace(/\//g, '\\')}`;
    const cmd = `Start-Process explorer.exe -ArgumentList '${win.replace(/'/g, "''")}'`;
    if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 60); else await x.ps(cmd);
    return { ok: true, path: win, linuxPath: lp };
  }
  // Local package caches are plain folders: the ELO image cache (backup/) and the VM cloud-image cache.
  const folder = { cache: path.join(ELO, 'backup'), vmcache: path.join(require('./provision').VM_DIR, 'cache') }[req.body?.what];
  if (folder) {
    await x.detect();
    if (x.getMode() === 'ssh' && req.body.what === 'cache') return { ok: true, linuxPath: x.REMOTE_DIR + '/backup', note: 'on the SSH target' };
    fs.mkdirSync(folder, { recursive: true });
    if (!x.IS_WIN) return { ok: true, linuxPath: folder };
    const cmd = `Start-Process explorer.exe -ArgumentList '${folder.replace(/'/g, "''")}'`;
    if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 60); else await x.ps(cmd);
    return { ok: true, path: folder };
  }
  const vol = { logs: 'logs', archive: 'repository-basis', system: 'repository-system', data: 'data-ix' }[req.body?.what];
  if (!vol) throw new Error('unknown folder');
  if (x.IS_MAC && !x.getTarget()) throw new Error('On macOS the data volumes live inside the Docker Desktop VM: browse them in Docker Desktop > Volumes');
  // Docker volume of the compose project; make it readable for the file manager (test environment).
  const mp = (await x.sh(`v=$(docker volume ls -q | grep -E '^${curInstance()}_${vol}$' | head -1); m=$(docker volume inspect -f '{{.Mountpoint}}' "$v" 2>/dev/null); ` +
    `[ -n "$m" ] && chmod o+x /var/lib/docker /var/lib/docker/volumes "$(dirname "$m")" 2>/dev/null; [ -n "$m" ] && chmod -R o+rX "$m" 2>/dev/null; echo "$m"`, 120)).trim().split('\n').pop();
  if (!mp) throw new Error(`volume ${vol} not found`);
  const mode = x.getMode();
  if (mode === 'wsl' || mode === 'wsl-user') {
    const win = `\\\\wsl.localhost\\${x.getDistro()}${mp.replace(/\//g, '\\')}`;
    const cmd = `Start-Process explorer.exe -ArgumentList '${win.replace(/'/g, "''")}'`;
    if (mode === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 60); else await x.ps(cmd);
    return { ok: true, path: win, linuxPath: mp };
  }
  if (mode === 'linux') { await x.sh(`(command -v xdg-open && sudo -u "\${SUDO_USER:-root}" xdg-open ${x.shq(mp)}) >/dev/null 2>&1 &`, 20); return { ok: true, linuxPath: mp }; }
  return { ok: true, linuxPath: mp, note: `On the SSH target: ${mp}` };
}));

// ── ELO installations found on this computer (all runtimes) ─────────────────
// local Docker (WSL/Linux), Docker Desktop, Hyper-V VMs, VirtualBox VMs, the configured SSH server.
const VBOXM = 'C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe';
// Probe of a Docker host (run in its Linux environment): every instance of ELO (env files), its volume size and the
// containers by compose project.
const instProbe = dir => `cd ${x.shq(dir)} 2>/dev/null
seen=' '
for f in .env instances/*/.env; do [ -f "$f" ] || continue; n=elo; case "$f" in instances/*) n=$(basename "$(dirname "$f")");; esac; seen="$seen$n "
  g() { grep -h "^$1=" "$f" | head -1 | cut -d= -f2-; }
  echo "__INST__ $n|$(g ELO_TAG)|$(g REPO)|$(g PORT_SERVER)|$(g PORT_AS)|$(g PORT_FLOWS)|$(g PORT_SEARCH)|$(g PORT_SEARCH_T)|$(g PORT_PGADMIN)|$(g COMPOSE_PROFILES)|$(dirname "$(readlink -f "$f")")"
  echo "__DISK__ $n|$(du -sbc /var/lib/docker/volumes/\${n}_* 2>/dev/null | tail -1 | cut -f1)"
done
for n in $(docker ps -a --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null | grep -E '^elo[a-z0-9]*$' | sort -u); do
  case "$seen" in *" $n "*) continue;; esac
  echo "__INST__ $n|$(docker inspect -f '{{.Config.Image}}' $n-server 2>/dev/null | sed 's/.*://')||||||||||noenv"
  echo "__DISK__ $n|$(du -sbc /var/lib/docker/volumes/\${n}_* 2>/dev/null | tail -1 | cut -f1)"
done
docker ps -a --format '__SVC__ {{.Names}}|{{.Status}}|{{.Ports}}|{{.Label "com.docker.compose.project"}}' 2>/dev/null`;
// "0.0.0.0:9090->9090/tcp, [::]:9090->9090/tcp" → "9090→9090/tcp" (IPv4/IPv6 duplicates merged).
const svcList = out => [...out.matchAll(/^__SVC__ ([^|]*)\|([^|]*)\|([^|]*)(?:\|(.*))?$/gm)].map(m => ({ name: m[1], status: m[2].trim(), project: m[4] || '',
  ports: [...new Set(m[3].split(',').map(p => p.trim().replace(/^(0\.0\.0\.0|\[::\]|::):/, '')).filter(Boolean))].join(', ') }));
// Instances found in a probe output: env summary, containers of its project, size of its volumes.
function parseInstances(out) {
  const svcs = svcList(out), disks = Object.fromEntries([...out.matchAll(/^__DISK__ ([^|]*)\|(\d*)\s*$/gm)].map(m => [m[1], +m[2] || null]));
  return [...out.matchAll(/^__INST__ (.*)$/gm)].map(m => {
    const [name, tag, repo, ps, pa, pf, pse, pst, ppg, profiles, dir, noenv] = m[1].split('|');
    const services = svcs.filter(s => s.project === name);
    // init containers (ix-setup, ix-import) exit by design: they do not count as stopped services
    const main = services.filter(s => !/-ix-(setup|import)$/.test(s.name));
    return { name, tag, repo, dir, profiles, noenv: noenv === 'noenv', disk: disks[name] || null, services, running: main.filter(s => /^Up/.test(s.status)).length, total: main.length,
      ports: portsOf({ PORT_SERVER: ps, PORT_AS: pa, PORT_FLOWS: pf, PORT_SEARCH: pse, PORT_SEARCH_T: pst, PORT_PGADMIN: ppg }) };
  });
}
// Physical locations of every listed installation (for the "open folder" links); only these paths can be opened.
const LOCS = {};
// Folder opened in Explorer as the interactive user (Windows) / file manager (Linux).
async function openFolder(winPath) {
  const cmd = `Start-Process explorer.exe -ArgumentList '${winPath.replace(/'/g, "''")}'`;
  if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 60); else await x.ps(cmd);
}
// TCP ports checked on running VMs (connect test, 800 ms).
const KNOWN_PORTS = { 22: 'SSH', 80: 'HTTP', 443: 'HTTPS', 3389: 'RDP', 5985: 'WinRM', 8080: 'HTTP alt / Tomcat', 9090: 'ELO server (Web Client, IX)',
  9060: 'ELO Automation Services', 9010: 'ELO Flows', 9200: 'iSearch (Elasticsearch)', 5050: 'pgAdmin', 5432: 'PostgreSQL', 1433: 'SQL Server' };
const tcpOpen = (host, port) => new Promise(res => { const s = net.connect({ host, port, timeout: 800 });
  const done = ok => { s.destroy(); res(ok); }; s.on('connect', () => done(true)); s.on('timeout', () => done(false)); s.on('error', () => done(false)); });
async function openPorts(host, ports) {   // ports: [{port, label, hostPort?}]
  const r = await Promise.all(ports.map(async p => ({ ...p, open: await tcpOpen(host, p.hostPort || p.port) })));
  return r.filter(p => p.open);
}
const fileSize = f => { try { return fs.statSync(f).size; } catch { return null; } };

// WSL utility VM (Windows): running = its vmmemWSL process exists (checked without starting WSL).
async function wslInfo() {
  const r = await x.ps(`$p=@(Get-Process vmmemWSL -EA SilentlyContinue); if($p){ "$(($p | Measure-Object WorkingSet64 -Sum).Sum)" } else { 'off' }`, 30000);
  const v = r.out.trim();
  return { running: v !== 'off' && v !== '', memBytes: +v || 0 };
}
// .wslconfig of the user whose WSL the installer uses (the signed-in user in wsl-user mode): [wsl2] memory=<n>GB.
let wslCfgPath = null;
async function wslConfigPath() {
  if (wslCfgPath) return wslCfgPath;
  await x.detect();   // the mode decides whose WSL (and .wslconfig) it is
  if (x.getMode() !== 'wsl-user') return (wslCfgPath = path.join(require('os').homedir(), '.wslconfig'));
  const r = await x.ps(`$u=(Get-CimInstance Win32_ComputerSystem).UserName; $sid=(New-Object Security.Principal.NTAccount($u)).Translate([Security.Principal.SecurityIdentifier]).Value
(Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\$sid").ProfileImagePath`, 30000);
  const home = r.out.trim().split('\n').pop().trim();
  if (!home) throw new Error('profile of the signed-in user not found');
  return (wslCfgPath = path.join(home, '.wslconfig'));
}
function wslMemLimit(text) { const m = /^\s*memory\s*=\s*([\d.]+)\s*(GB|MB)?\s*$/im.exec(text || ''); return m ? (m[2]?.toUpperCase() === 'MB' ? +m[1] / 1024 : +m[1]) : null; }
// Sets memory= in the [wsl2] section (added if missing), keeping the other settings.
function setWslMem(text, gb) {
  const lines = (text || '').split(/\r?\n/); let sec = -1;
  for (let i = 0; i < lines.length; i++) if (/^\s*\[wsl2\]\s*$/i.test(lines[i])) { sec = i; break; }
  if (sec < 0) { lines.push('[wsl2]'); sec = lines.length - 1; }
  let end = lines.length; for (let i = sec + 1; i < lines.length; i++) if (/^\s*\[/.test(lines[i])) { end = i; break; }
  const k = lines.slice(sec + 1, end).findIndex(l => /^\s*memory\s*=/i.test(l));
  if (k >= 0) lines[sec + 1 + k] = `memory=${gb}GB`; else lines.splice(sec + 1, 0, `memory=${gb}GB`);
  return lines.join('\r\n').replace(/(\r\n)+$/, '') + '\r\n';
}

app.get('/api/wsl', wrap(async () => {
  if (!x.IS_WIN) return { ok: true, available: false };
  const w = await wslInfo();
  if (w.running) try { const m = (await x.shLocal(`free -b | awk '/Mem:/{print $2, $3}'`, 60)).trim().split(/\s+/).map(Number); w.totalBytes = m[0]; w.usedBytes = m[1]; } catch {}
  const cfg = await wslConfigPath().catch(() => null);
  const text = cfg && fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
  const hostGB = require('os').totalmem() / 2 ** 30;
  // Without memory= WSL uses 50 % of the host memory.
  return { ok: true, available: true, ...w, distro: x.getDistro(), configPath: cfg, limitGB: wslMemLimit(text), defaultGB: Math.round(hostGB / 2), hostGB: Math.round(hostGB) };
}));
// Shut down WSL (frees its memory; stops Docker and the local ELO stack) or start it again.
app.post('/api/wsl', wrap(async req => {
  if (!x.IS_WIN) throw new Error('Windows only');
  const action = req.body?.action;
  if (action === 'shutdown') {
    // WSL runs one VM per Windows user: shut down the signed-in user's one (and the installer user's, if any).
    const cmd = `wsl.exe --shutdown; 'shut down'`;
    if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 120); else await x.ps(cmd, 120000);
    await x.ps(cmd, 120000).catch(() => {});
    return { ok: true, ...(await wslInfo()) };
  }
  if (action === 'start') { await x.shLocal('true', 120); return { ok: true, ...(await wslInfo()) }; }
  if (action === 'memory') {
    // New limit in .wslconfig (backup kept); it applies when WSL starts again (optionally restarted right away).
    const gb = Number(req.body.gb), hostGB = require('os').totalmem() / 2 ** 30;
    if (!(gb >= 2 && gb <= Math.floor(hostGB))) throw new Error(`memory: 2–${Math.floor(hostGB)} GB`);
    const cfg = await wslConfigPath();
    const old = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
    if (old) fs.writeFileSync(cfg + '.bak-elo-installer', old);
    fs.writeFileSync(cfg, setWslMem(old, gb));
    let restarted = false;
    if (req.body.apply) {
      const cmd = `wsl.exe --shutdown; 'shut down'`;
      if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 120); else await x.ps(cmd, 120000);
      await x.shLocal('true', 120); restarted = true;
    }
    return { ok: true, configPath: cfg, limitGB: gb, restarted, ...(await wslInfo()) };
  }
  throw new Error('bad action');
}));

// Host memory split by consumer (Windows): WSL utility VM (vmmemWSL; Docker Desktop's Linux side also lives there),
// running Hyper-V VMs (assigned memory), VirtualBox VM processes, Docker Desktop's Windows processes, rest of the system, free.
app.get('/api/hostmem', wrap(async () => {
  if (!x.IS_WIN) {
    const m = (await x.shLocal(`free -b | awk '/Mem:/{print $2, $7}'`, 30)).trim().split(/\s+/).map(Number);
    return { ok: true, total: m[0], free: m[1], parts: [] };
  }
  const r = await x.ps(`$os=Get-CimInstance Win32_OperatingSystem; $o=[ordered]@{ total=[int64]$os.TotalVisibleMemorySize*1KB; free=[int64]$os.FreePhysicalMemory*1KB }
$ws={ param($n) [int64](Get-Process $n -EA SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum }
$o.wsl=& $ws @('vmmemWSL'); $o.vbox=& $ws @('VBoxHeadless','VirtualBoxVM'); $o.desktop=& $ws @('Docker Desktop','com.docker.backend','com.docker.build')
$o.hyperv=@(try { Get-VM -EA Stop | ?{ $_.State -eq 'Running' } | %{ @{ name=$_.Name; bytes=[int64]$_.MemoryAssigned } } } catch {})
ConvertTo-Json -Compress -Depth 3 $o`, 60000);
  const m = JSON.parse(r.out.trim().split('\n').pop());
  const parts = [{ key: 'wsl', bytes: m.wsl }, ...(m.hyperv || []).map(v => ({ key: 'hyperv', name: v.name, bytes: v.bytes })),
    { key: 'vbox', bytes: m.vbox }, { key: 'desktop', bytes: m.desktop }].filter(p => p.bytes > 0);
  const used = m.total - m.free, other = Math.max(0, used - parts.reduce((a, p) => a + p.bytes, 0));
  return { ok: true, total: m.total, free: m.free, parts: [...parts, { key: 'system', bytes: other }] };
}));

// Viewer of an installation: Hyper-V → vmconnect, VirtualBox → its window (VM started with a GUI) or the
// VirtualBox Manager, Docker Desktop → its dashboard, Docker (WSL/SSH) → ELO Web Client in the browser.
async function openViewer(id) {
  const launch = (exe, args) => { require('child_process').spawn(exe, args, { detached: true, stdio: 'ignore' }).unref(); };
  const [kind, name] = String(id).split(/:(.+)/);
  // The window has to appear on the desktop of the interactive user, not in the backend's own session.
  const inSession = async cmd => { await x.detect(); if (x.getMode() === 'wsl-user') await x.getSeatLib().runAsUser(cmd, 60); else await x.ps(cmd); };
  if (kind === 'hyperv') { await inSession(`Start-Process vmconnect.exe -ArgumentList 'localhost','${String(name).replace(/'/g, "''")}'`); return { opened: 'vmconnect ' + name }; }
  if (kind === 'vbox') { await inSession(`Start-Process 'C:\\Program Files\\Oracle\\VirtualBox\\VirtualBox.exe'`); return { opened: 'VirtualBox Manager' }; }
  if (id === 'desktop') { launch('C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe', []); return { opened: 'Docker Desktop' }; }
  const inst = kind === 'local' || kind === 'ssh' ? instOf(name) : curInstance();
  const e = await readEnv(inst).catch(() => null);
  return { url: /^v2[01]-/.test(e?.ELO_TAG || '') ? `${await baseUrl(e)}/web/` : `${await baseUrl(e)}/${e?.REPO || 'repository'}/plugin/de.elo.ix.plugin.proxy/web/` };
}
app.post('/api/installations/viewer', wrap(async req => ({ ok: true, ...(await openViewer(req.body?.id)) })));

app.get('/api/installations', wrap(async () => {
  const list = [];
  const tgt = x.getTarget();
  const known = Object.entries(KNOWN_PORTS).map(([p, label]) => ({ port: +p, label }));
  const tasks = [];
  // Local Linux side (WSL / native): Docker stack of this installer. A shut-down WSL is not started just to look.
  const wslOff = x.IS_WIN && !(await wslInfo()).running;
  const cur = curInstance();
  // One row per ELO instance of a Docker host (local Linux / WSL, or the SSH target), with services, size and locations.
  const instRows = (insts, scope, hostLabel, active) => insts.map(i => {
    const id = `${scope}:${i.name}`, dockerDir = '/var/lib/docker/volumes';
    const locs = [];
    if (scope === 'local' && x.IS_WIN) {
      locs.push({ label: 'Docker volumes (data)', path: `\\\\wsl.localhost\\${x.getDistro()}${dockerDir.replace(/\//g, '\\')}`, openable: true, kind: 'volumes' });
      locs.push({ label: 'Configuration (.env)', path: i.name === 'elo' ? ELO : path.join(ELO, 'instances', i.name), openable: true });
    } else if (scope === 'local') locs.push({ label: 'Docker volumes (data)', path: dockerDir }, { label: 'Configuration (.env)', path: i.dir });
    else locs.push({ label: 'Docker volumes (data) on the target', path: dockerDir }, { label: 'Configuration (.env) on the target', path: i.dir });
    LOCS[id] = locs;
    return { id, order: scope === 'local' ? 0 : 4, name: `ELO ${i.tag || '?'} · ${i.name}`, type: 'docker', instance: i.name, deletable: true,
      typeLabel: scope === 'local' ? (x.IS_WIN ? 'Docker Engine (WSL2)' : 'Docker Engine') : hostLabel,
      state: i.running ? 'running' : 'stopped', detail: `${i.running}/${i.total} containers · ports ${i.ports.server}/${i.ports.as}/${i.ports.flows}/${i.ports.search}/${i.ports.pgadmin}`,
      disk: i.disk, diskNote: 'volumes', services: i.services, locations: locs, active: active && i.name === cur, current: active && i.name === cur };
  });
  if (wslOff) list.push({ id: 'local', order: 0, name: `WSL ${x.getDistro() || ''}`.trim(), type: 'docker', typeLabel: 'Docker Engine (WSL2)',
    state: 'stopped', detail: 'WSL is shut down', active: !tgt });
  else tasks.push((async () => {
    list.push(...instRows(parseInstances(await x.shLocal(instProbe(x.toLinux(ELO)), 180)), 'local', '', !tgt));
  })().catch(() => {}));
  if (x.IS_WIN) {
    // Docker Desktop: shown whenever it is installed; state = engine reachable; disk = its data VHDX.
    if (fs.existsSync('C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe')) tasks.push((async () => {
      const dd = await x.run('docker', ['--context', 'desktop-linux', 'ps', '-a', '--filter', 'name=^elo', '--format', '__SVC__ {{.Names}}|{{.Status}}|{{.Ports}}'], { timeoutMs: 20000 });
      const svcs = dd.code === 0 ? svcList(dd.out) : [], r = svcs.filter(s => /^Up/.test(s.status)).length;
      const vhd = (await x.ps(`$f=@(Get-ChildItem C:\\Users\\*\\AppData\\Local\\Docker\\wsl -Recurse -Filter *.vhdx -EA SilentlyContinue); "$(($f | Measure-Object Length -Sum).Sum)|$($f[0].DirectoryName)"`)).out.trim().split('|');
      const locs = vhd[1] ? [{ label: 'Docker Desktop data (VHDX)', path: vhd[1], openable: true }] : [];
      LOCS.desktop = locs;
      list.push({ id: 'desktop', order: 1, name: 'Docker Desktop', type: 'desktop', typeLabel: 'Docker Desktop', state: dd.code === 0 ? 'running' : 'stopped', deletable: svcs.length > 0, deleteWhat: 'ELO containers and volumes',
        detail: dd.code !== 0 ? 'engine not running' : svcs.length ? `${r}/${svcs.length} ELO containers` : 'engine running · no ELO containers',
        disk: +vhd[0] || null, diskNote: 'Docker Desktop data', services: svcs, locations: locs });
    })().catch(() => {}));
    // Hyper-V VMs (all; the installer's ones are marked): RAM, size of the virtual disks, IP and open ports.
    tasks.push((async () => {
      const hv = await x.ps(`try { Get-VM -EA Stop | % { $h=@(Get-VMHardDiskDrive -VM $_ | ?{ $_.Path }); $d=($h | % { if(Test-Path $_.Path){ (Get-Item $_.Path).Length } } | Measure-Object -Sum).Sum
$ip=@($_.NetworkAdapters.IPAddresses | ?{ $_ -match '^\\d+\\.\\d+\\.\\d+\\.\\d+$' })[0]; $dir=if($h){ Split-Path $h[0].Path } else { '' }
"$($_.Name)|$($_.State)|$([math]::Round($_.MemoryStartup/1GB,1))|$($_.Path)|$d|$ip|$($_.DynamicMemoryEnabled)|$dir" } } catch {}`, 60000);
      await Promise.all(hv.out.trim().split('\n').filter(s => s.includes('|')).map(async l => {
        const [name, state, ram, vpath, disk, ip, dyn, vdir] = l.trim().split('|');
        const ours = /hvc-vms/i.test(vpath) || (tgt?.vm === name), running = state === 'Running';
        const locs = vdir ? [{ label: 'Virtual disks', path: vdir, openable: true }, ...(vpath && vpath !== vdir ? [{ label: 'VM configuration', path: vpath, openable: true }] : [])] : [];
        LOCS[`hyperv:${name}`] = locs;
        const item = { id: `hyperv:${name}`, order: 2, name, type: 'hyperv', typeLabel: ours ? `Hyper-V VM · ELO Docker (installer)${tgt?.vm === name && tgt.os ? ' · ' + tgt.os : ''}` : 'Hyper-V VM',
          state: running ? 'running' : state === 'Off' ? 'stopped' : state.toLowerCase(), detail: `${ram} GB RAM${dyn === 'True' ? ' (dynamic)' : ''}${ip ? ' · ' + ip : ''}`, ramGB: +ram,
          disk: +disk || null, diskNote: 'virtual disks', active: tgt?.vm === name, locations: locs,
          deletable: /hvc-vms/i.test(vpath) && !!vdir, deleteWhat: 'the VM and its disk files',
          access: true };   // only VMs the installer created
        if (running && ip) item.ports = await openPorts(ip, known);
        list.push(item);
      }));
    })().catch(() => {}));
    // VirtualBox VMs: disk files, NAT port forwards (open ones listed when running).
    if (fs.existsSync(VBOXM)) tasks.push((async () => {
      const all = await x.run(VBOXM, ['list', 'vms'], { timeoutMs: 30000 }), run = await x.run(VBOXM, ['list', 'runningvms'], { timeoutMs: 30000 });
      const running = new Set([...run.out.matchAll(/"([^"]+)"/g)].map(m => m[1]));
      await Promise.all([...all.out.matchAll(/"([^"]+)"/g)].map(async m => {
        const name = m[1];
        // "<inaccessible>": registered VM whose files are missing — listed without actions.
        if (name === '<inaccessible>') { list.push({ id: `vbox:${name}`, order: 3, name, type: 'vbox', typeLabel: 'VirtualBox VM', state: 'unreachable', detail: '' }); return; }
        const info = (await x.run(VBOXM, ['showvminfo', name, '--machinereadable'], { timeoutMs: 30000 })).out;
        const disks = [...info.matchAll(/^"[^"]+-\d+-\d+"="([^"]+\.(?:vdi|vmdk|vhd|vhdx))"$/gim)].map(d => fileSize(d[1]) || 0);
        const ram = +(info.match(/^memory=(\d+)/m) || [])[1] || 0, vmState = (info.match(/^VMState="([^"]+)"/m) || [])[1] || '';
        const fwd = [...info.matchAll(/^Forwarding\(\d+\)="([^,]*),tcp,[^,]*,(\d+),[^,]*,(\d+)"$/gm)].map(f => ({ port: +f[3], hostPort: +f[2], label: KNOWN_PORTS[f[3]] || f[1] }));
        const cfg = (info.match(/^CfgFile="([^"]+)"/m) || [])[1] || '', vdir = cfg ? path.dirname(cfg.replace(/\\\\/g, '\\')) : '', ours = /hvc-vms/i.test(cfg);
        const locs = vdir ? [{ label: 'VM folder (disks + configuration)', path: vdir, openable: true }] : [];
        LOCS[`vbox:${name}`] = locs;
        const item = { id: `vbox:${name}`, order: 3, name, type: 'vbox', typeLabel: ours ? 'VirtualBox VM · ELO Docker (installer)' : 'VirtualBox VM',
          state: vmState === 'running' ? 'running' : vmState === 'saved' ? 'saved' : vmState === 'paused' ? 'paused' : 'stopped', ramGB: ram / 1024,
          detail: ram ? `${Math.round(ram / 102.4) / 10} GB RAM` : '',
          disk: disks.reduce((a, b) => a + b, 0) || null, diskNote: 'virtual disks', active: tgt?.vm === name, locations: locs,
          deletable: ours, deleteWhat: 'the VM and its disk files', access: true };
        if (item.state === 'running' && fwd.length) item.ports = await openPorts('127.0.0.1', fwd);
        list.push(item);
      }));
    })().catch(() => {}));
  }
  await Promise.all(tasks);
  // The SSH target (a VM or any Linux server): one row per ELO instance inside it; unreachable → one row saying so.
  if (tgt) {
    const label = tgt.vm ? `Docker in ${tgt.kind === 'vbox' ? 'VirtualBox' : 'Hyper-V'} VM ${tgt.vm}` : `Docker on ${tgt.user}@${tgt.host}`;
    try { list.push(...instRows(parseInstances(await x.sh(instProbe(x.REMOTE_DIR), 60)), 'ssh', label, true)); }
    catch { list.push({ id: 'ssh', order: 4, name: `${tgt.user}@${tgt.host}`, type: 'ssh', typeLabel: label, state: 'unreachable', detail: 'SSH target not reachable' }); }
  }
  list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return { ok: true, installations: list };
}));

// Memory of a VM (GB). Hyper-V: VM off; with static memory it is the RAM the VM gets, with dynamic memory its
// startup value. VirtualBox: VM powered off.
app.post('/api/installations/memory', wrap(async req => {
  const { id } = req.body || {}, gb = Number(req.body?.gb);
  const [kind, name] = String(id).split(/:(.+)/);
  if (!name || /['"]/.test(name)) throw new Error('bad id');
  const hostGB = require('os').totalmem() / 2 ** 30;
  if (!(gb >= 1 && gb <= Math.floor(hostGB))) throw new Error(`memory: 1–${Math.floor(hostGB)} GB`);
  if (kind === 'hyperv') {
    const r = await x.ps(`$v=Get-VM -Name '${name}' -EA Stop; if($v.State -ne 'Off'){ throw "the VM must be turned off (now: $($v.State)); a saved VM must be started and shut down first" }
$m=[int64]${gb}*1GB; if($v.DynamicMemoryEnabled){ if($v.MemoryMaximum -lt $m){ Set-VMMemory -VM $v -MaximumBytes $m }; if($v.MemoryMinimum -gt $m){ Set-VMMemory -VM $v -MinimumBytes $m } }
Set-VMMemory -VM $v -StartupBytes $m; $v=Get-VM -Name '${name}'; "memory: $([math]::Round($v.MemoryStartup/1GB,1)) GB$(if($v.DynamicMemoryEnabled){' (dynamic, startup value)'})"`, 120000);
    if (r.err.trim()) throw new Error(r.err.trim().split('\n')[0]);
    return { ok: true, out: r.out.trim() };
  }
  if (kind === 'vbox') {
    const r = await x.run(VBOXM, ['modifyvm', name, '--memory', String(Math.round(gb * 1024))], { timeoutMs: 60000 });
    if (r.code !== 0) throw new Error((r.err || r.out).trim().split('\n').pop() + ' (the VM must be powered off)');
    return { ok: true, out: `memory: ${gb} GB` };
  }
  throw new Error('memory can be changed for Hyper-V and VirtualBox VMs');
}));

app.post('/api/installations/action', wrap(async req => {
  const { id, action, viewer } = req.body || {};
  if (!['start', 'stop', 'save'].includes(action)) throw new Error('bad action');
  if (action === 'save' && !/^(hyperv|vbox):/.test(String(id))) throw new Error('save state: Hyper-V and VirtualBox VMs only');
  const r = await instAction(id, action, viewer);
  // After a start, open the matching viewer (vmconnect, VirtualBox window, Docker Desktop, ELO Web Client).
  if (action === 'start' && viewer && r.ok && !String(id).startsWith('vbox:')) Object.assign(r, await openViewer(id).catch(() => ({})));
  return r;
}));
// elo.sh of an instance on the local Linux side (scope "local") or on the SSH target (scope "ssh").
const eloScript = (dir, inst, body) => `export ELO_DIR=${x.shq(dir)} ELO_INSTANCE=${inst}; E=$(mktemp /tmp/elo-XXXXXX); tr -d '\\r' < "$ELO_DIR/elo.sh" > $E; cd "$ELO_DIR"\n${body}`;
const runInst = (scope, inst, body, t = 900) => scope === 'local' ? x.shLocal(eloScript(x.toLinux(ELO), inst, body), t) : x.sh(eloScript(x.REMOTE_DIR, inst, body), t);
// Start = "up" (starts the containers, or recreates them if they were removed) then, after the services had time to
// fail (memory, ports), the diagnosis; both are kept in last-run-<instance>.log. Stop keeps the containers.
const startBody = inst => `L="$ELO_DIR/last-run-${inst}.log"; { echo "Start of ${inst} · $(date '+%F %T') · Linux memory: $(free -m | awk '/Mem:/{print "total " $2 " MB, available " $7 " MB"}')"
bash $E up; sleep 40; echo "__STEP__ Checking the result of every service"; bash $E diagnose; } 2>&1 | tee "$L" | grep -v '^__'
r=$(grep -c '^PROBLEM' "$L"); echo "__SUMMARY__ {\\"instance\\":\\"${inst}\\",\\"result\\":\\"$([ "$r" = 0 ] && echo ok || echo problems)\\",\\"problems\\":$r,\\"finished\\":\\"$(date '+%F %T')\\"}" >> "$L"`;
async function instAction(id, action, viewer) {
  const m = /^(local|ssh):(.+)$/.exec(String(id));
  if (m) {
    const [, scope, inst] = m; if (!INST_RE.test(inst)) throw new Error('bad instance');
    if (action === 'start') {   // starting a second stack on the same ports would fail: say so and offer other ports
      const e = await readEnv(inst).catch(() => null);
      const chk = await portCheck(inst, Object.fromEntries(PORT_KEYS.map(k => [k, Number(e?.[k]) || STD_PORTS[k]])));
      const live = chk.conflicts.filter(c => !/ports configured/.test(c.by));   // configured-only clashes matter when both run
      if (live.length) return { ok: false, error: `Port conflict: ${live.map(c => `${c.port} is used by ${c.by}`).join('; ')}`, portConflict: { ...chk, conflicts: live } };
    }
    const out = await runInst(scope, inst, action === 'start' ? startBody(inst) : 'bash $E stop');
    if (action === 'start') setInstance(inst);   // the instance just started is the one the other panels show
    return { ok: true, out: out.trim(), instance: inst, lastRun: action === 'start' };
  }
  if (id === 'local') return { ok: true, out: await x.shLocal(eloScript(x.toLinux(ELO), curInstance(), 'bash $E up'), 900) };
  if (id === 'desktop') {   // Docker Desktop itself (its engine); ELO containers there follow their restart policy.
    if (action === 'start') {
      await x.ps(`Start-Process 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe'`);
      for (let i = 0; i < 36; i++) { await new Promise(r => setTimeout(r, 5000)); if ((await x.run('docker', ['--context', 'desktop-linux', 'version'], { timeoutMs: 15000 })).code === 0) return { ok: true, out: 'Docker Desktop engine running' }; }
      return { ok: false, out: 'Docker Desktop did not start within 3 minutes' };
    }
    const r = await x.run('docker', ['desktop', 'stop'], { timeoutMs: 180000 });
    if (r.code !== 0) await x.ps(`Get-Process 'Docker Desktop','com.docker.backend' -EA SilentlyContinue | Stop-Process -Force`);
    return { ok: true, out: (r.out + r.err).trim() || 'Docker Desktop stopped' };
  }
  const [kind, name] = String(id).split(/:(.+)/);
  if (!name || /['"]/.test(name)) throw new Error('bad id');
  // save = freeze the VM (memory to disk, RAM freed); start resumes it exactly there.
  if (kind === 'hyperv') {
    const cmd = { start: `$v=Get-VM -Name '${name}' -EA Stop; if($v.State -eq 'Paused'){ Resume-VM -VM $v } else { Start-VM -VM $v -EA Stop }; 'started'`,
      stop: `Stop-VM -Name '${name}' -Force -EA Stop; 'stopped'`, save: `Save-VM -Name '${name}' -EA Stop; 'state saved'` }[action];
    const r = await x.ps(cmd, 600000);
    return { ok: !r.err.trim(), out: (r.out + r.err).trim() };
  }
  if (kind === 'vbox') {
    // With viewer: "separate" = VM process + its own window (closing the window keeps the VM running).
    const args = { start: ['startvm', name, '--type', viewer ? 'separate' : 'headless'], stop: ['controlvm', name, 'acpipowerbutton'], save: ['controlvm', name, 'savestate'] }[action];
    const r = await x.run(VBOXM, args, { timeoutMs: 300000 });
    return { ok: r.code === 0, out: (r.out + r.err).trim() || (action === 'save' ? 'state saved' : 'OK') };
  }
  throw new Error('unknown installation');
}

// Instance the Administration shows (status, services, logs, credentials…).
app.post('/api/instances/current', wrap(async req => {
  if (!INST_RE.test(req.body?.name || '')) throw new Error('bad instance');
  setInstance(req.body.name); CURRENT_CHANGED = Date.now();
  return { ok: true, instance: req.body.name };
}));
let CURRENT_CHANGED = 0;
// Instances known on the current target (for the install wizard: name suggestions and used ports).
app.get('/api/instances', wrap(async () => {
  await x.detect();
  const insts = parseInstances(await x.sh(instProbe(x.eloDir()), 90));
  return { ok: true, scope: instScope(), current: curInstance(), instances: insts.map(i => ({ name: i.name, noenv: i.noenv, tag: i.tag, repo: i.repo, ports: i.ports, running: i.running, total: i.total })) };
}));

// ── ELO stack: health, switch the active stack, recover lost credentials ──────
const instScope = () => x.getMode() === 'ssh' ? 'ssh' : 'local';
// Are IX, Automation Services and Flows of an instance answering? (curl from the Linux side; AS/Flows only if enabled.)
async function stackHealth(inst) {
  const e = await readEnv(inst).catch(() => null), pt = portsOf(e), repo = e?.REPO || 'repository';
  const prof = String(e?.COMPOSE_PROFILES || 'as,flows').split(',');
  const out = await x.sh(`c() { curl -s -o /dev/null -m 8 -w '%{http_code}' "$1" 2>/dev/null || true; }
echo "ix=$(c 'http://localhost:${pt.server}/${repo}/ix?cmd=status')"; echo "as=$(c http://localhost:${pt.as}/)"; echo "flows=$(c http://localhost:${pt.flows}/)"`, 90);
  const code = k => +((out.match(new RegExp('^' + k + '=(\\d+)', 'm')) || [])[1]) || 0;
  const r = { ix: code('ix') === 200, as: code('as') > 0 && code('as') < 500, flows: code('flows') > 0 && code('flows') < 500 };
  const need = { ix: true, as: prof.includes('as'), flows: prof.includes('flows') };
  return { instance: inst, ...r, need, active: r.ix && (!need.as || r.as) && (!need.flows || r.flows) };
}
// ELO Business Solutions: latest published version of each, from the public support RSS feed (no login needed).
let BS_FEED = null;
app.get('/api/bs/feed', wrap(async () => {
  if (BS_FEED && Date.now() - BS_FEED.at < 3600e3) return BS_FEED.data;
  const r = await fetch('https://supportweb.elo.com/de-de/feed-downloads.rss', { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('supportweb answered HTTP ' + r.status);
  const xml = await r.text(), tag = (s, n) => (new RegExp('<' + n + '>([\\s\\S]*?)</' + n + '>').exec(s) || [])[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').trim() || '';
  const best = new Map();
  for (const it of xml.split('<item>').slice(1)) {
    const title = tag(it, 'title'), link = tag(it, 'link'), m = /^(\d{2})\.(\d{2})\.(\d{4}):\s*(.+?)\s*-\s*(\S+)\s*$/.exec(title);
    if (!m || !/\/business-solutions/.test(link)) continue;
    let version = m[5]; if (/^0+\.0+\.0+$/.test(version)) version = (/\b(\d+\.\d+(?:\.\d+)+[a-zA-Z]?)\b/.exec(m[4]) || [])[1] || version;
    const date = `${m[3]}-${m[2]}-${m[1]}`;
    if (!best.has(m[4]) || best.get(m[4]).date < date) best.set(m[4], { name: m[4], version, date, link });
  }
  const data = { ok: true, items: [...best.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  BS_FEED = { at: Date.now(), data }; return data;
}));
app.get('/api/stack/health', wrap(async req => ({ ok: true, ...(await stackHealth(instOf(req.query.instance))) })));

// Switch the active stack: stop the running ones, start the chosen one (background; the page polls GET /api/stack/switch).
let SWITCH = null;
app.post('/api/stack/switch', wrap(async req => {
  const name = req.body?.name; if (!INST_RE.test(name || '') || name === 'elocache') throw new Error('bad instance');
  if (SWITCH && ['stopping', 'starting'].includes(SWITCH.phase)) throw new Error('a switch is already in progress');
  await x.detect();
  const sc = instScope();
  const sw = SWITCH = { to: name, from: curInstance(), startedAt: Date.now(), phase: 'stopping', error: null };
  (async () => {
    try {
      const insts = parseInstances(await x.sh(instProbe(x.eloDir()), 90));
      for (const i of insts.filter(i => i.name !== name && i.running > 0)) await instAction(`${sc}:${i.name}`, 'stop');
      sw.phase = 'starting';
      const r = await instAction(`${sc}:${name}`, 'start');
      if (!r.ok) throw new Error(r.error);
      setInstance(name); CURRENT_CHANGED = Date.now(); sw.phase = 'waiting';
    } catch (err) { sw.phase = 'error'; sw.error = err.message; }
  })();
  return { ok: true, switch: sw };
}));
app.get('/api/stack/switch', wrap(async () => {
  if (!SWITCH) return { ok: true, switch: null };
  const health = ['waiting', 'done'].includes(SWITCH.phase) ? await stackHealth(SWITCH.to).catch(() => null) : null;
  if (health?.active) SWITCH.phase = 'done';
  return { ok: true, switch: SWITCH, health, now: Date.now() };
}));

// Recover lost credentials of the current instance: the containers (running or stopped) still carry them in their
// environment. Rebuilds the env file from them (the old one is kept as .bak-<time>); nothing changes in the stack, so
// the database and the ELO users keep working. Inventing new passwords would lock the stack out of its own data.
app.post('/api/stack/credentials/recover', wrap(async () => {
  await x.detect();
  const inst = curInstance();
  const out = await x.sh(`for s in server ix-setup ix-import search flows-worker as flows pgadmin postgres; do n=${inst}-$s
  docker inspect "$n" >/dev/null 2>&1 || continue; echo "__C__ $s"
  docker inspect -f '{{.Config.Image}}' "$n" | sed 's/^/__IMG__ /'
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$n" | sed 's/^/__ENV__ /'
  docker inspect -f '{{range $p,$b := .HostConfig.PortBindings}}{{$p}}={{(index $b 0).HostPort}} {{end}}' "$n" | sed 's/^/__PORTS__ /'
done`, 120);
  const cont = {}; let cur = null;
  for (const l of out.split('\n').map(l => l.replace(/\r$/, ''))) {
    let m;
    if ((m = /^__C__ (.+)/.exec(l))) cur = cont[m[1]] = { env: {}, ports: {}, image: '' };
    else if (cur && (m = /^__IMG__ (.+)/.exec(l))) cur.image = m[1];
    else if (cur && (m = /^__ENV__ ([A-Za-z_][\w.]*)=(.*)$/.exec(l))) cur.env[m[1]] = m[2];
    else if (cur && (m = /^__PORTS__ (.*)/.exec(l))) for (const pm of m[1].matchAll(/(\d+)\/tcp=(\d+)/g)) cur.ports[pm[1]] = pm[2];
  }
  if (!cont.server) throw new Error(`The containers of ${inst} do not exist (stopped and removed?): the passwords cannot be recovered. Reinstall the stack or enter them by hand.`);
  const get = k => { for (const c of Object.values(cont)) if (c.env[k] !== undefined) return c.env[k]; return undefined; };
  const tag = i => (i || '').split(':').pop();
  const v = {
    ELO_INSTANCE: inst, PORT_SERVER: cont.server.ports['9090'], PORT_AS: cont.as?.ports['9090'], PORT_FLOWS: cont.flows?.ports['9090'],
    PORT_SEARCH: cont.search?.ports['9200'], PORT_SEARCH_T: cont.search?.ports['9204'], PORT_PGADMIN: cont.pgadmin?.ports['80'],
    ELO_TAG: tag(cont.server.image), ELO_SEARCH_TAG: cont.search ? tag(cont.search.image) : undefined,
    REPO: get('IX_APP_PATH') || get('REPO_NAME'), REPO_LANGUAGE: get('REPO_LANGUAGE'), ELO_DISPLAY_NAME: get('ELO_DISPLAY_NAME'), ELO_LICENSE_TYPE: get('ELO_LICENSE_TYPE'),
    COMPOSE_PROFILES: ['as', 'flows', 'pgadmin', 'docxtractor', 'explorer', 'cloudbeaver'].filter(p => cont[p]).join(','), MSSQL_ACCEPT_EULA: cont.mssql ? 'Y' : undefined,
    AUTH_ADMIN_USERNAME: get('AUTH_ADMIN_USERNAME'), AUTH_ADMIN_PASSWORD: get('AUTH_ADMIN_PASSWORD'),
    AUTH_SERVICE_USERNAME: get('AUTH_SERVICE_USERNAME'), AUTH_SERVICE_PASSWORD: get('AUTH_SERVICE_PASSWORD'), AUTH_SERVICE_PASSWORD_BCRYPT: get('AUTH_SERVICE_PASSWORD_BCRYPT'),
    DATABASE_USERNAME: get('DATABASE_USERNAME'), DATABASE_PASSWORD: get('DATABASE_PASSWORD'), KEYSTORE_PASSWORD: get('KEYSTORE_PASSWORD'),
    AUTH_TOMCAT_PASSWORD: get('AUTH_TOMCAT_PASSWORD'), AUTH_KARAF_PASSWORD: get('AUTH_KARAF_PASSWORD'), IX_URL_PUBLIC: get('IX_URL_PUBLIC'),
  };
  const missing = ['AUTH_ADMIN_PASSWORD', 'AUTH_SERVICE_PASSWORD', 'DATABASE_PASSWORD', 'KEYSTORE_PASSWORD', 'AUTH_TOMCAT_PASSWORD'].filter(k => !v[k]);
  if (missing.length) throw new Error('Not found in the containers: ' + missing.join(', '));
  // compose interpolates "$" in env files: double it (the bcrypt hash has several)
  const body = Object.entries(v).filter(([, val]) => val !== undefined && val !== '').map(([k, val]) => `${k}=${String(val).replace(/\$/g, '$$$$')}`).join('\n') + '\n';
  const rel = envRel(inst), stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  if (x.getMode() === 'ssh') {
    await x.sh(`cd ${x.REMOTE_DIR}; mkdir -p ${path.posix.dirname(rel)}; [ -f ${rel} ] && cp ${rel} ${rel}.bak-${stamp}; echo ${Buffer.from(body).toString('base64')} | base64 -d > ${rel}; chmod 600 ${rel}`, 30);
  } else {
    const f = path.join(ELO, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.bak-${stamp}`);
    fs.writeFileSync(f, body, { mode: 0o600 });
  }
  const g = readCreds();
  if (g[inst]) { delete g[inst]; fs.writeFileSync(CREDS_FILE, JSON.stringify(g, null, 2)); }   // the saved fallback is obsolete now
  return { ok: true, instance: inst, file: rel, recovered: Object.keys(v).filter(k => v[k] !== undefined && v[k] !== '').length, services: Object.keys(cont) };
}));

// Delete an installation to free disk space: an ELO instance (containers, data volumes, configuration, optionally its
// images), a VM created by this installer (VM + its files), or the ELO containers of Docker Desktop.
app.post('/api/installations/delete', wrap(async req => {
  const { id, images } = req.body || {};
  const m = /^(local|ssh):(.+)$/.exec(String(id));
  if (m) {
    const [, scope, inst] = m; if (!INST_RE.test(inst) || inst === 'elocache') throw new Error('bad instance');
    const out = await runInst(scope, inst, `bash $E delete ${images ? '--images' : ''}\nrm -f "$ELO_DIR/last-run-${inst}.log"`, 1200);
    if (curInstance() === inst) setInstance('elo');
    return { ok: true, out: out.trim() };
  }
  if (id === 'desktop') {
    const ids = (await x.run('docker', ['--context', 'desktop-linux', 'ps', '-a', '--format', '{{.Names}}', '--filter', 'name=^elo'])).out.trim().split('\n').filter(n => n && !n.startsWith('elo-installer'));
    const out = [];
    if (ids.length) out.push((await x.run('docker', ['--context', 'desktop-linux', 'rm', '-f', '-v', ...ids], { timeoutMs: 300000 })).out);
    const vols = (await x.run('docker', ['--context', 'desktop-linux', 'volume', 'ls', '-q'])).out.split('\n').filter(v => /^elo[a-z0-9]*_/.test(v));
    if (vols.length) out.push((await x.run('docker', ['--context', 'desktop-linux', 'volume', 'rm', ...vols], { timeoutMs: 300000 })).out);
    return { ok: true, out: out.join('\n').trim() || 'nothing to remove' };
  }
  const [kind, name] = String(id).split(/:(.+)/);
  if (!name || /['"]/.test(name)) throw new Error('bad id');
  const item = (LOCS[id] || [])[0];
  if (kind === 'hyperv') {
    // Only VMs inside the installer's own VM folder; the files are deleted with the VM.
    const r = await x.ps(`$ErrorActionPreference='Stop'; $v=Get-VM -Name '${name}'; $root=(Resolve-Path '${require('./provision').VM_DIR}').Path
$paths=@(Get-VMHardDiskDrive -VM $v | % Path); if(-not ($v.Path -like "$root*")){ throw "not a VM of this installer: $($v.Path)" }
if($v.State -ne 'Off'){ Stop-VM -VM $v -TurnOff -Force }; Remove-VM -VM $v -Force
$dir=Join-Path $root '${name}'; if(Test-Path $dir){ Remove-Item $dir -Recurse -Force }; "VM ${name} and its files removed"`, 600000);
    if (r.err.trim()) throw new Error(r.err.trim().split('\n')[0]);
    if (x.getTarget()?.vm === name) x.setTarget(null);
    return { ok: true, out: r.out.trim() };
  }
  if (kind === 'vbox') {
    const info = (await x.run(VBOXM, ['showvminfo', name, '--machinereadable'], { timeoutMs: 30000 })).out;
    if (!/hvc-vms/i.test((info.match(/^CfgFile="([^"]+)"/m) || [])[1] || '')) throw new Error('not a VM of this installer');
    await x.run(VBOXM, ['controlvm', name, 'poweroff'], { timeoutMs: 60000 });
    await new Promise(r => setTimeout(r, 3000));
    const r = await x.run(VBOXM, ['unregistervm', name, '--delete'], { timeoutMs: 300000 });
    if (r.code !== 0) throw new Error((r.err || r.out).trim().split('\n').pop());
    if (x.getTarget()?.vm === name) x.setTarget(null);
    return { ok: true, out: `VM ${name} and its files removed` };
  }
  throw new Error('unknown installation');
}));

// Open a physical location listed for an installation (only paths the list itself offered).
app.post('/api/installations/open', wrap(async req => {
  const loc = (LOCS[req.body?.id] || [])[Number(req.body?.index)];
  if (!loc) throw new Error('unknown location (refresh the list)');
  if (!loc.openable) return { ok: true, path: loc.path, note: 'not openable from here' };
  if (loc.kind === 'volumes') await x.sh(`chmod o+x /var/lib/docker /var/lib/docker/volumes 2>/dev/null; chmod o+rx /var/lib/docker/volumes/* 2>/dev/null; true`, 60);
  await openFolder(loc.path);
  return { ok: true, path: loc.path };
}));

// ── Provisioning of targets (Windows): WSL2 + distro, Docker Desktop, Hyper-V, VirtualBox, Ubuntu/Debian VMs ──
const prov = require('./provision');
app.get('/api/provision/status', wrap(() => prov.status()));
app.post('/api/provision/wsl', wrap(async req => x.nodeJob('wsl', log => prov.installWsl(req.body || {}, log))));
app.post('/api/provision/hyperv', wrap(async () => x.nodeJob('hyperv', log => prov.enableHyperV(log))));
app.post('/api/provision/vbox', wrap(async () => x.nodeJob('vbox', log => prov.installVirtualBox(log))));
// Windows Server ISOs (cached evaluation ISOs and own ISOs in the VM cache folder): list, download, serve.
app.get('/api/isos', wrap(async () => ({ ok: true, ...prov.isoList() })));
app.post('/api/isos/download', wrap(async req => x.nodeJob('iso', log => prov.downloadIso(req.body?.id, log))));
app.get('/isos/:file', (req, res) => {
  const it = prov.isoList().isos.find(i => i.cached && i.file === req.params.file);
  if (!it) return res.status(404).send('not found');
  res.download(it.path, it.file);
});
app.post('/api/provision/vm', wrap(async req => {
  const b = req.body || {};
  if (prov.WIN_IMAGES[b.distro]) { if (b.platform !== 'hyperv') throw new Error('Windows Server VMs: Hyper-V only'); return x.nodeJob('winvm', log => prov.createWinVm(b, log, SSH_KEY)); }
  return x.nodeJob('vm', log => prov.createVm(b, log, SSH_KEY));
}));

// Browser terminal (xterm.js ⇄ pty), access data and X desktop through SSH tunnels.
app.use('/vendor/xterm', express.static(path.join(__dirname, 'node_modules/@xterm/xterm')));
app.use('/vendor/xterm-fit', express.static(path.join(__dirname, 'node_modules/@xterm/addon-fit')));
const terminals = require('./terminal')({ app, wrap, SSH_KEY, VM_DIR: prov.VM_DIR });

require('./elolinks')({ app, wrap, terminals, localOnly: terminals.localOnly });
require('./snapshots')({ app, wrap, x, instOf });
require('./dockerdisk')({ app, wrap, x });

// ELO / database credentials of a machine, typed by the user and kept (same protected store as the machine access data).
// Test systems usually have elo/elo for ELO and elodb/elodb for the databases: "defaults" tries those.
const mstore = require('./machines');
const ixLogin = async (base, user, password) => {
  const r = await x.run('curl', ['-sk', '-m', '30', '-X', 'POST', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ userName: user, userPwd: password, clientComputer: 'elo-installer', runAsUser: '' }), `${base}/IXServicePortIF/login`], { timeoutMs: 40000 });
  let j; try { j = JSON.parse(r.out); } catch { return { ok: false, msg: (r.out || r.err || 'no answer').trim().slice(0, 120) }; }
  const err = j.exception || j.error || (j.result ? null : 'no result');
  return err ? { ok: false, msg: String(err.message || err.name || err).slice(0, 160) } : { ok: true };
};
const pgTest = async (host, port, user, password) => {
  const psql = 'C:\\Program Files\\pgAdmin 4\\runtime\\psql.exe';
  if (!fs.existsSync(psql)) return null;
  const r = await x.run(psql, ['-h', host, '-p', String(port), '-U', user, '-d', 'postgres', '-tAc', 'select 1'], { env: { PGPASSWORD: password, PGCONNECT_TIMEOUT: '6' }, timeoutMs: 20000 });
  return r.code === 0 ? { ok: true } : { ok: false, msg: (r.err || r.out).trim().split('\n').pop().slice(0, 160) };
};
app.get('/api/machine/elocreds', terminals.localOnly, wrap(async req => {
  const r = mstore.get(String(req.query.id || '')) || {};
  return { ok: true, elo: r.eloCreds || null, db: r.dbCreds || null };
}));
app.post('/api/machine/elocreds', terminals.localOnly, wrap(async req => {
  const { id, url, defaults, pgPort = 5432 } = req.body || {};
  if (!/^(hyperv|vbox|ssh|wsl):/.test(String(id)) && id !== 'wsl') throw new Error('bad machine');
  let elo = req.body?.elo, db = req.body?.db;
  const m = await terminals.resolve(id), ip = m.ip || m.ssh?.host, out = { ok: true };
  let base = null;
  if (url) { const u = new URL(String(url)), ix = /^\/(ix-[^/]+|[^/]+)\//.exec(u.pathname + '/'); if (ix && ip) base = `${u.protocol}//${ip}:${u.port || (u.protocol === 'https:' ? 443 : 80)}/${ix[1]}/rest`; }
  if (base) {
    const cands = defaults ? [['Administrator', 'elo'], ['elo', 'elo'], ['Administrator', 'Administrator']] : elo?.user ? [[elo.user, elo.password || '']] : [];
    if (elo?.user && defaults) cands.unshift([elo.user, elo.password || '']);
    for (const [u, p] of cands) { const t = await ixLogin(base, u, p); out.eloTest = { ...t, user: u }; if (t.ok) { elo = { user: u, password: p }; break; } }
  }
  if (ip && (defaults || db?.user)) {
    const cands = defaults ? [['elodb', 'elodb']] : [[db.user, db.password || '']];
    if (defaults && db?.user) cands.unshift([db.user, db.password || '']);
    for (const [u, p] of cands) { const t = await pgTest(ip, pgPort, u, p); out.dbTest = t ? { ...t, user: u } : { skipped: true, user: u }; if (!t || t.ok) { db = { user: u, password: p }; break; } }
  }
  const rec = {};
  if (elo?.user && (!out.eloTest || out.eloTest.ok || !defaults)) rec.eloCreds = { user: elo.user, password: elo.password || '' };
  if (db?.user && (!out.dbTest || out.dbTest.ok || out.dbTest.skipped || !defaults)) rec.dbCreds = { user: db.user, password: db.password || '' };
  if (Object.keys(rec).length) mstore.save(id, rec);
  const cur = mstore.get(id) || {};
  return { ...out, elo: cur.eloCreds || null, db: cur.dbCreds || null };
}));
// HTTP status of URLs as seen from this computer (self-signed certificates accepted): tells "answers" from "404 / refused".
app.post('/api/probe', terminals.localOnly, wrap(async req => {
  const urls = (req.body?.urls || []).slice(0, 30), out = {};
  await Promise.all(urls.map(u => new Promise(done => {
    let U; try { U = new URL(u); } catch { out[u] = { error: 'bad url' }; return done(); }
    if (!/^https?:$/.test(U.protocol)) { out[u] = { error: 'bad url' }; return done(); }
    const r = require(U.protocol === 'https:' ? 'https' : 'http').request(U, { method: 'GET', timeout: 6000, rejectUnauthorized: false }, res => { out[u] = { status: res.statusCode }; res.destroy(); done(); });
    r.on('timeout', () => { out[u] = { error: 'timeout' }; r.destroy(); done(); }); r.on('error', e => { out[u] = { error: e.code || e.message }; done(); }); r.end();
  })));
  return { ok: true, results: out };
}));
// ELO inside another machine (VM, server): .env files found over SSH (stacks, credentials, ports) and which ELO ports answer.
const tcpUp = (host, port) => new Promise(r => { const c = require('net').connect({ host, port, timeout: 2000 }); c.on('connect', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); c.on('timeout', () => { c.destroy(); r(false); }); });
app.get('/api/machine/elo', terminals.localOnly, wrap(async req => {
  const id = String(req.query.id || ''), out = { ok: true, id, found: false, instances: [], reach: {} };
  let m = null; try { m = await terminals.resolve(id); } catch (e) { out.note = e.message; }
  const host = m?.ssh?.host || m?.ip || String(req.query.host || '');
  out.host = host;
  const findScript = `for f in $( (ls ${x.REMOTE_DIR}/.env ${x.REMOTE_DIR}/instances/*/.env; find /opt /root /home /srv -maxdepth 4 -name .env -path '*elo*') 2>/dev/null | sort -u); do grep -qE '^(ELO_TAG|AUTH_ADMIN_PASSWORD)=' "$f" && { echo "__ENV__ $f"; cat "$f"; echo; }; done`;
  const canWinSsh = m?.os === 'windows' && m.winSsh && !m.ssh && await tcpUp(m.winSsh.host, 22);
  if ((m?.ssh && !m.container) || canWinSsh) {
    try {
      const txt = canWinSsh ? await terminals.winWslSh(m, findScript) : await x.shOn(m.ssh, findScript, 40);
      for (const part of txt.split('__ENV__ ').slice(1)) {
        const nl = part.indexOf('\n'), file = part.slice(0, nl).trim(), e = parseEnv(part.slice(nl + 1));
        const inst = /\/instances\/([^/]+)\/\.env$/.exec(file)?.[1] || 'elo';
        out.instances.push({ instance: inst, file, repo: e.REPO, tag: e.ELO_TAG, ports: portsOf(e), credentials: credsOf(e) });
      }
    } catch (e) { out.note = e.message; }
  }
  const ports = [...new Set([9090, ...out.instances.map(i => i.ports.server)])];
  if (host) await Promise.all(ports.map(async p => { out.reach[p] = await tcpUp(host, p); }));
  out.found = out.instances.length > 0 || Object.values(out.reach).some(Boolean);
  return out;
}));

// If the port is taken (another installer, another program) the next free one is used; the page is served by this
// backend, so the frontend always talks to the port it was loaded from.
const server = require('http').createServer(app);
server.on('listening', () => {
  console.log(`ELO installer: http://localhost:${PORT}${PORT !== WANTED_PORT ? ` (port ${WANTED_PORT} was busy)` : ''}`);
  if (process.env.ELO_OPEN_BROWSER) { const u = `http://localhost:${PORT}`; try { require('child_process').exec(process.platform === 'win32' ? `start "" ${u}` : process.platform === 'darwin' ? `open ${u}` : `xdg-open ${u}`, { windowsHide: true }).on('error', () => {}); } catch {} }
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE' && PORT < WANTED_PORT + 100) { console.log(`port ${PORT} is busy, trying ${PORT + 1}`); server.listen(++PORT); } else throw e;
});
server.listen(PORT);
terminals.attach(server);
