<div align="center">

# elo-stack-installer

**Unofficial web wizard to install ELO on Docker (first), Hyper-V, VirtualBox and WSL, and to put ELO links on the machines.**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg?style=flat-square)](LICENSE) ![Status](https://img.shields.io/badge/status-active_development-orange?style=flat-square) ![Node.js 18+](https://img.shields.io/badge/Node.js_18+-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![Express](https://img.shields.io/badge/Express-000000?style=flat-square&logo=express&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white) ![Docker Compose](https://img.shields.io/badge/Docker_Compose-2496ED?style=flat-square&logo=docker&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white) ![Elasticsearch](https://img.shields.io/badge/Elasticsearch-005571?style=flat-square&logo=elasticsearch&logoColor=white) ![PowerShell](https://img.shields.io/badge/PowerShell-5391FE?style=flat-square&logo=powershell&logoColor=white) ![Hyper-V](https://img.shields.io/badge/Hyper--V-0078D6?style=flat-square&logo=windows&logoColor=white) ![VirtualBox](https://img.shields.io/badge/VirtualBox-21416B?style=flat-square&logo=virtualbox&logoColor=white) ![WSL2](https://img.shields.io/badge/WSL2-0078D6?style=flat-square&logo=windows&logoColor=white) ![Playwright](https://img.shields.io/badge/Playwright-2EAD33?style=flat-square&logo=playwright&logoColor=white) ![Python venv](https://img.shields.io/badge/Python_venv-3776AB?style=flat-square&logo=python&logoColor=white)

🇪🇸 [Español](README.es.md) · [Images](#where-the-images-are) · [What works](#what-works-tested) · [Roadmap](#roadmap) · [Tech stack](#tech-stack) · [License](#license)

</div>

> **Unofficial** tool, independent of ELO Digital Office GmbH. "ELO" is a trademark of its owner.

A web wizard that **installs ELO on Docker (the main target), Hyper-V, VirtualBox and WSL**. It creates and runs working
ELO environments from the official ELO container images: it checks the requirements, lists the available images, asks for
credentials and license, installs, tests and exposes the services. It can also put ELO's web apps on the desktop and in the
browsers of the machines it manages.

> ELO's images live in a private registry and need an ELO **partner/customer account**.
> This project contains no images, credentials or licenses (`.env`, `*.pk`, `*.txt`, `*.lic` are in `.gitignore`).

**Start:** `start.bat` (Windows, asks for administrator rights) or `./start.sh`
(macOS and Linux). The first run does `npm install`. UI at http://localhost:3200. Needs Node.js 18+.

**macOS:** needs Docker Desktop; no `sudo`. `./start.sh` checks the requirements and, after asking, restarts Docker
Desktop with 24 GB of memory (Macs with 32 GB or more) and Rosetta emulation (Apple Silicon: the ELO images are
`linux/amd64`). Set `ELO_YES=1` to apply without asking. On the registry step, **Choose folder…** picks the image cache folder. Hyper-V, WSL and the Linux desktop features are not available on macOS.

## Where the images are

| Resource | URL |
|---|---|
| Registry (Harbor) | https://registry.elo.com → **Login via OIDC provider** → project **`eck-services`** |
| Docker documentation (ELO 25 LTS) | https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/ |
| ELO Cloud on Kubernetes documentation | https://docs.elo.com/ops/eck/en-us/getting-started/ |
| Generated full list | [elo-docker-list.md](elo-docker-list.md) |

- **Login for `docker pull`:** registry user + **CLI secret** (user profile at https://registry.elo.com), not the password:
  `docker login registry.elo.com -u <user> --password-stdin`.
- **Platform:** all images are **`linux/amd64`**. There are **no Windows images**: on Windows they run with **WSL2 + Docker**
  (Docker Engine inside the distro, or Docker Desktop), which is what ELO recommends for tests. A native install on Windows
  Server is still the *ELO Server Setup*, not containers.
- **Base:** current ELO 25 images use **Wolfi OS** with OpenJDK 25 (OpenJ9) and Tomcat 11; older ones use Debian slim.

## Available images

<!-- images:start -->
_Updated 2026-10-29 from https://registry.elo.com — full details per image in [elo-docker-list.md](elo-docker-list.md)._

| Image | ELO lines | Latest stable ELO 25 | Latest tag | Size | Updated | Pulls | Base | Links |
|---|---|---|---|---|---|---|---|---|
| [`ix-import`](elo-docker-list.md#ix-import) | 25, 23, 21, 20 | `v25-0.30.1` | `v25-1.0.0-beta` | 241 MB | 2026-10-16 | 13237 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/ix-import/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-ix-import.html) |
| [`search`](elo-docker-list.md#search) | 25, 23, 21, 20 | `v25-1.0` | `v25-1.0` | 1.08 GB | 2026-10-16 | 12629 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/search/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-search.html) |
| [`server`](elo-docker-list.md#server) | 25, 23, 21 | `v25-0.30.1` | `v25-1.0.0-beta` | 1.15 GB | 2026-10-16 | 12294 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/server/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-server.html) |
| [`ix-setup`](elo-docker-list.md#ix-setup) | 25, 23, 21, 20 | `v25-0.30.1` | `v25-1.0.0-beta` | 1.05 GB | 2026-10-16 | 11895 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/ix-setup/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-ix-setup.html) |
| [`flows-worker`](elo-docker-list.md#flows-worker) | 25, 23, 21 | `v25-0.30.1` | `v25-1.0.0-beta` | 354 MB | 2026-10-16 | 10792 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/flows-worker/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-flows-worker.html) |
| [`flows`](elo-docker-list.md#flows) | 25, 23, 21 | `v25-0.30.1` | `v25-1.0.0-beta` | 341 MB | 2026-10-16 | 10728 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/flows/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-flows.html) |
| [`as`](elo-docker-list.md#as) | 25, 23, 21, 20 | `v25-0.30.1` | `v25-1.0.0-beta` | 528 MB | 2026-10-16 | 9909 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/as/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-as.html) |
| [`tr2`](elo-docker-list.md#tr2) | 25, 23, 21 | `v25-0.30.1` | `v25-1.0.0-beta` | 1.94 GB | 2026-10-16 | 6849 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/tr2/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-tr2.html) |
| [`ix`](elo-docker-list.md#ix) | 25, 23, 21, 20 | `v25-0.30.1` | `v25-1.0.0-beta` | 995 MB | 2026-10-16 | 3448 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/ix/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-ix.html) |
| [`postgresql`](elo-docker-list.md#postgresql) | — | — | `nightly` | 91 MB | 2021-10-14 | 3426 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/postgresql/artifacts-tab) |
| [`ui`](elo-docker-list.md#ui) | 25, 23, 21, 20 | `v25-0.30.1` | `v25-1.0.0-beta` | 375 MB | 2026-10-16 | 3393 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/ui/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-ui.html) |
| [`busybox`](elo-docker-list.md#busybox) | — | — | `1.32.0` | 1 MB | 2021-07-12 | 1572 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/busybox/artifacts-tab) |
| [`rest`](elo-docker-list.md#rest) | 23, 21, 20 | — | `v23-0.30` | 230 MB | 2026-09-22 | 1486 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/rest/artifacts-tab) |
| [`cv`](elo-docker-list.md#cv) | 21, 20 | — | `v20-0.3` | 381 MB | 2024-04-12 | 1311 | debian:12.5-slim | [registry](https://registry.elo.com/harbor/projects/2/repositories/cv/artifacts-tab) |
| [`sl`](elo-docker-list.md#sl) | 25, 23, 21 | `v25-0.30.1` | `v25-1.0.0-beta` | 256 MB | 2026-10-16 | 903 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/sl/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-sl.html) |
| [`traefik`](elo-docker-list.md#traefik) | 2 | — | `v2.10.0` | 41 MB | 2024-01-19 | 823 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/traefik/artifacts-tab) |
| [`ocr-setup`](elo-docker-list.md#ocr-setup) | 21, 20 | — | `v20-0.3` | 231 MB | 2024-04-12 | 643 | debian:12.5-slim | [registry](https://registry.elo.com/harbor/projects/2/repositories/ocr-setup/artifacts-tab) |
| [`ocr`](elo-docker-list.md#ocr) | 21, 20 | — | `v20-0.3` | 847 MB | 2024-04-12 | 619 | debian:12.5-slim | [registry](https://registry.elo.com/harbor/projects/2/repositories/ocr/artifacts-tab) |
| [`flows-registry`](elo-docker-list.md#flows-registry) | 25, 23 | `v25-0.30.1` | `v25-1.0.0-beta` | 253 MB | 2026-10-16 | 578 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/flows-registry/artifacts-tab) |
| [`flows-worker-base`](elo-docker-list.md#flows-worker-base) | 25, 23 | `v25-0.30.1` | `v25-1.0.0-beta` | 273 MB | 2026-10-16 | 457 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/flows-worker-base/artifacts-tab) |
| [`cmis`](elo-docker-list.md#cmis) | 25, 23 | `v25-0.30.1` | `v25-1.0.0-beta` | 252 MB | 2026-10-16 | 376 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/cmis/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-cmis.html) |
| [`elo-sync`](elo-docker-list.md#elo-sync) | 25, 23 | `v25-0.30.1` | `v25-1.0.0-beta` | 236 MB | 2026-10-16 | 155 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/elo-sync/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/25-lts/en-us/administration-docker/images/cloud-elo-sync.html) |
| [`model-processor`](elo-docker-list.md#model-processor) | 25 | — | `v25-1.0.0-beta` | 253 MB | 2026-10-16 | 52 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/model-processor/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/en-us/administration-docker/images/cloud-mp.html) |
| [`entity-extraction-service`](elo-docker-list.md#entity-extraction-service) | 25 | — | `v25-1.0.0-beta` | 371 MB | 2026-10-16 | 51 | wolfiOS | [registry](https://registry.elo.com/harbor/projects/2/repositories/entity-extraction-service/artifacts-tab) · [docs](https://docs.elo.com/ops/eck-images/en-us/administration-docker/images/cloud-ees.html) |
| [`aio`](elo-docker-list.md#aio) | 23 | — | `v23-3.2` | 2.07 GB | 2024-07-09 | 46 | debian:12.2-slim | [registry](https://registry.elo.com/harbor/projects/2/repositories/aio/artifacts-tab) |
| [`postgresql-exporter`](elo-docker-list.md#postgresql-exporter) | — | — | `12.5.0` | 43 MB | 2021-10-14 | 45 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/postgresql-exporter/artifacts-tab) |
| [`rp`](elo-docker-list.md#rp) | 21, 20 | — | `v21-3.0` | 163 MB | 2022-10-21 | 25 | debian:11.5-slim | [registry](https://registry.elo.com/harbor/projects/2/repositories/rp/artifacts-tab) |
| [`analytics`](elo-docker-list.md#analytics) | 21 | — | `v21-1.0` | 360 MB | 2021-12-16 | 20 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/analytics/artifacts-tab) |
| [`imo`](elo-docker-list.md#imo) | — | — | `20.00.002-0.1` | 149 MB | 2020-11-05 | 6 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/imo/artifacts-tab) |
| [`replication`](elo-docker-list.md#replication) | — | — | — |  |  | 1 |  | [registry](https://registry.elo.com/harbor/projects/2/repositories/replication/artifacts-tab) |
<!-- images:end -->

Regenerate with:

```
node tools/registry-inventory.js ../../.elo-credentials.json inventory.json
node tools/inventory-md.js inventory.json elo-docker-list.md --readme README.md
```

## What works (tested)

- `docker-compose.yml` + `elo.sh`: **ELO 25** stack (`v25-0.30.1`) following the official guide: `server` (Index Server +
  Web Client + Admin Console), `ix-setup`, `ix-import`, `as`, `search` (Elasticsearch 8), `flows`, `flows-worker`, `tr2`
  (Textreader 2 + OCR) and PostgreSQL.
  - `elo.sh env` generates a `.env` with random internal passwords (once) and uses the `elo-license.lic` license or the
    **`ELO_25*.pk` private key** (ELO downloads the license from its license servers).
  - `elo.sh pull | up | status | down | cache | sources | diagnose`.
- `tools/registry-inventory.js`: logs into the registry (ELO OIDC) and dumps all images, tags, sizes, dates, OS/arch and OCI
  labels (IX, Web Client, Admin Console, plugin, JDK and Tomcat versions).
- `tools/inventory-md.js`: generates `elo-docker-list.md` and the images block of this README.

**Real test (ELO 25 `v25-0.30.1`, WSL2 + Docker Engine 29):** 9 images pulled in 995 s (~16 GB uncompressed); repository
operational ~2 min after start; `.pk` license downloaded by `ix-setup`; Index Server, Admin Console, iSearch and Textreader OK;
administrator login OK (EULA on first login). The Web Client is blocked when the license has no Web Client server/user
licenses (`Missing Webclient Server License`). Memory in use ~10.8 GB.

### New in 0.9.5

- Fixed: the installer still forced the ELO 23 license file on ELO 25 installations; `elo.sh` now always chooses the license.

### New in 0.9.4

- ELO 25 no longer takes an ELO 23 license file (it stopped with "Invalid license"); the private key uploaded in the License step is now used.
- Access list: link to the ix-setup log. Search explorer: readable list of missing sample files.

### New in 0.9.3

- Choosing the `_arm64` folder as the cache folder now uses the originals next to it, so all cached versions are listed.

### New in 0.9.2

- Fixed (broken since 0.8.0): step 3 lists again which cached versions have arm64 images or can be converted.

### New in 0.9.1

- DocXtractor Lab 0.3.1: in Docker, the direct ABBYY conversion now says it needs a Windows machine with ELO instead of failing on PowerShell.

### New in 0.9.0

- **Tools tab:** run the installer, the search explorer, DocXtractor Lab or the ELO Textreader on their own in Docker (`tools/*.yml`), without an ELO stack.
- **Database explorer** (`/search/db.html`): PostgreSQL and SQL Server connections of the installation plus your own, tables as grids, SQL (read-only unless you allow changes) and a search over table names, column names and values, with wildcards and optional case sensitivity.
- **Search explorer:** example panels folded by default, each result shows its mask.

### New in 0.8.0

- **Search explorer:** preview with highlighted words (PDF, images, HTML, XML, JSON, code, text), path in the repository, open in the Web Client or Java Client, search by file type, history, and other ELO installations as sources (IX URL, user, password; optional Elasticsearch URL).
- **`start-docker.sh` / `start-docker.bat`:** install, update and start the installer as a container.

### New in 0.7.0

- **Search explorer:** files 16 sample documents (XML and text invoices, contracts, order, e-mail, CSV, minutes) or your own files into the folder `ELO Explorer samples`, and shows which are missing. New look and more example queries.
- **CloudBeaver** opens without signing in (this computer only).
- **Access tests** that fail are tried once more after one minute.
- **Apple Silicon:** ELO 21 images (Debian) can be converted to arm64 too.

### New in 0.6.1

- **Apple Silicon:** converted arm64 images kept in `<image cache folder>_arm64` (or `<cache>/arm64`, or `ELO_ARM64_DIR`) are loaded instead of built. The converter uses the same Java major version as ELO's image.
- Step 3 says which cached versions would run emulated and can convert them before installing.
- Installing stops on a taken port, including those of the optional tools.

### New in 0.6.0

- **Versions** column next to every service link in Administration.
- **CloudBeaver** (optional): web manager for SQL Server and PostgreSQL with both connections ready (`http://localhost:5160/`, `cbadmin` / `Elo-DocX-2026`).
- **API test**: users, groups and memberships through the IX API (`checkoutUsers`).
- **Java Client button**: uses `elodms://`; run natively on macOS, the installer opens the client of the stack's version.

### New in 0.5.0

- **Explorers** (optional, this computer only): Swagger UI with the whole IX API (`http://localhost:5100/`) and a search page with examples over ELO's index (`/search/`; it ignores ELO permissions). pgAdmin updated to 9.20.
- **Tools tab** (Apple Silicon): run ELO's Java services natively with arm64 copies of the images, or go back to the originals under Rosetta (`./elo.sh arm64 on|off`); save the copies as `.tar`. The originals are never modified. The Textreader cannot be converted; keep Rosetta enabled. Tests only: ELO does not support converted images.
- **DocXtractor Lab in Docker**: connection preset from the installation, simulated DocXtractor, and SQL Server 2022 with the DocXtractor databases (selecting the Lab accepts the Microsoft SQL Server EULA; Developer edition, not for production). The SQL password is `Elo-DocX-2026` (SQL Server rejects weak ones).

### New in 0.4.0

- **Backup and restore (step 10):** a cold copy of all data volumes (repository, database, search index) and the configuration of an instance, restorable over any installed instance (`./elo.sh backup <folder>` / `restore <folder>`). Restoring overwrites the target; its name and ports are kept.
- **Default passwords are `elo`** (test systems only: the ports are reachable from your network).
- **Services:** corrected links, a *Test access* button, and *Run again* for `ix-setup` / `ix-import` (`./elo.sh rerun <service>`).
- **Apple Silicon:** iSearch runs from a local native arm64 copy (`elo-local/search-arm64`), built from ELO's image and the official Elasticsearch release; the original images and the image cache are never modified.
- **DocXtractor Lab** as an optional service (`./elo.sh enable docxtractor`). Its Windows/VM functions are not available in a container.
- **The installer in Docker:** `docker compose -f installer/compose.yml up -d --build`, then http://localhost:3200. It gets the Docker socket, so it is published on this computer only. The terminals and the folder dialog are not available there.
- ELO 25 EULA acceptance, suggestion of previously used licenses (kept in the browser, unencrypted) and a *Free up Docker space* button when the disk is full.

## The web installer (`installer/`)

Node backend (`server.js`, `exec.js`, `provision.js`, …) + a single-page frontend (`public/index.html`), in English, German
and Spanish, with system/light/dark theme.

- **Install targets:** WSL2 + Docker Engine, Docker Desktop, a **Hyper-V VM**, an **Oracle VirtualBox VM**, a Linux server
  **over SSH** (ed25519 key generated by the installer, passwordless `sudo`) and native Linux. **On Linux (Ubuntu/Debian) it
  works directly with Docker Engine**, no VM, which is the most efficient option. On Windows the images always need a Linux
  VM (WSL2, Docker Desktop or a Hyper-V Ubuntu VM).
- **Wizard steps:** welcome and target → system requirements (software, free memory ~16 GB for the full ELO 25 stack, disk,
  `vm.max_map_count`, ports, registry access) → registry credentials (CLI secret) → live image list and version choice →
  license (`.pk` or text) → configuration (repository, language, license type, passwords, public URL, optional services,
  ports, instance name) → download with progress → installation as a background job → automatic tests (containers,
  **Admin Console login with automatic EULA acceptance via Playwright**, Web Client diagnosis) → access panel and credentials.
- **Automatic provisioning:** WSL + Ubuntu 24.04/Debian, Docker Desktop, Hyper-V, VirtualBox, and **Ubuntu 24.04 / Debian 13
  VMs** on Hyper-V (Gen2) or VirtualBox from the official cloud image (`qemu-img` + cloud-init, SSH key of the installer).
  **Windows Server 2016-2025 VMs** on Hyper-V (evaluation or own ISO, applied with DISM + `unattend.xml`); on 2022/2025 it also
  sets up WSL2 + Ubuntu inside so Docker and ELO install like on any Linux.
- **Several ELO instances side by side** (e.g. ELO 25 and ELO 23 in the same Docker): each is a Compose project with its own
  name, containers, network, volumes and `.env` (`instances/<name>/.env`), with port conflict detection.
- **Administration:** memory per service, start/stop/restart services or the whole stack, logs, container and image tables,
  image backup (`docker save`) and restore, license upload and re-apply, **delete installations** (Docker instances, VMs
  created by the installer), disk usage, WSL memory limit and shutdown, view in Hyper-V `vmconnect`/VirtualBox/Docker Desktop.
- **Last-run diagnosis:** every install/start writes `last-run-<instance>.log` and ends with a per-container diagnosis (memory,
  OOM events, exit code, ports).
- **Local cache and sources:** `elo.sh pull` uses Docker, then the `backup/*.tar` cache, then the network; extra cache sources
  (folders, network shares, FTP/HTTP) are searched before the registry. A stack can be installed **without registry access**.
  The cache folder can be changed in the installer (field "Cache folder", remembered in the browser's localStorage; `ELO_CACHE_DIR` for
  `elo.sh`). Without registry access, the ELO and iSearch versions are chosen from the images and manifests found in that folder.
- **pgAdmin** (optional): `dpage/pgadmin4` preconfigured with the ELO database, opens already connected.
- **Web terminal and machine access:** user, password, SSH/RDP/PowerShell Direct data of every machine the installer created,
  an in-browser terminal, and an X desktop (Xfce / LXQt / GNOME + Firefox, VNC + noVNC through an SSH tunnel).

### ELO links (desktop and browsers of the machines)

Panel **"ELO links"** inside each machine's "Access" (`installer/elolinks.js`, `/api/elolinks/{status,scan,apply,prepare}`).
When a machine is opened it is checked automatically, and the **"Add ELO links"** button only appears if something is missing.
It is idempotent (nothing is duplicated) and the dry run changes nothing.

| Machine | Reached by | Desktop | Browsers |
|---|---|---|---|
| **Windows** (Hyper-V via PowerShell Direct; VirtualBox via guest control) | the VM's user/password (asked for if not stored) | `.lnk` / `.url` in `C:\Users\Public\Desktop` for ELO Application Servers (`setup.bat --status`), Server Setup, Admin Console, Web Client, Workflow Client, Java Client, Dropzone, Desktop… only what is **detected** (`ELO` folder on any drive, ports from `conf\server.xml`) | one **ELO** folder on the bookmarks bar of Chrome and Edge (edits `Bookmarks`, backup `.bak-elo-installer`; skipped while the browser is open unless "close browsers" is ticked); Firefox through `distribution\policies.json` |
| **Linux** (SSH: Hyper-V/VirtualBox VM, WSL) | SSH + `sudo` | `.desktop` files in `~/Desktop` and the applications menu, URLs per instance (`elo.sh`, `instances/*/.env`, or running `eck-services/server` containers) | Firefox `/etc/firefox/policies/policies.json`; Chrome / Chromium managed policy `ManagedBookmarks` (folder "ELO") |

**All bookmarks go into a single "ELO" folder** of each browser's bookmarks bar.

**Linux requirements:** the panel shows what is there (`python3`, the `venv` module, `xdg-open`, `gio`) and, if something is
missing, offers **"Install requirements"**: it installs the packages with the machine's package manager (`apt-get`, `dnf`,
`zypper` or `pacman`) and creates a **private venv** in `/opt/elo-installer/venv`, from which the scripts run (standard library
only). The system python is untouched. On Windows nothing needs installing.

Tested on a Windows Server VM (native ELO 25, Chrome + Edge) and on WSL Ubuntu (ELO 23 in Docker, Firefox).

## Roadmap

- [ ] Pin the links to the Windows taskbar (no supported scripted way on Windows 10/11; consider `LayoutModification.xml`) and
      to the Xfce / LXQt / GNOME panels.
- [ ] Linux: verify the Firefox policy on Debian (`firefox-esr`) and Snap, and Chrome/Chromium with synced profiles; add
      Brave/Vivaldi.
- [ ] Offer the same links for the host itself (Windows/Linux with ELO in local Docker) and for containers with a desktop.
- [ ] Detect a missing desktop on Linux machines and offer to install it before creating launchers (today it only warns).
- [ ] Self-signed `https://` ELO certificates show a browser warning: consider importing the CA.
- [ ] Automated tests for the scan/apply scripts (`testDir` is already supported on Windows).
- [ ] Kubernetes variant (ELO Cloud on Kubernetes operator + Helm), including multitenancy.
- [ ] Full-stack run with the ELO 25 license documented with real times, memory and URLs.

## Tech stack

| Area | Technology |
|---|---|
| Installer | Node.js, Express, WebSocket (`ws`), single-page vanilla JS UI (EN / DE / ES) |
| Web terminal | xterm.js, node-pty, SSH, PowerShell Direct |
| ELO stack | Docker, Docker Compose, PostgreSQL, Elasticsearch 8, official `eck-services` images (Wolfi OS, OpenJDK, Tomcat) |
| Targets | WSL2, Docker Desktop, Hyper-V, Oracle VirtualBox, Linux over SSH, native Linux; Kubernetes (planned: ELO Cloud on Kubernetes operator + Helm) |
| VM provisioning | cloud-init, `qemu-img`, DISM + `unattend.xml`, Windows Server 2016-2025 |
| Desktop access | TigerVNC + noVNC through an SSH tunnel, Xfce / LXQt / GNOME |
| ELO links | PowerShell (Windows), Bash + Python venv (Linux), browser policies for Firefox / Chrome / Chromium |
| Tests | Playwright (Admin Console login and EULA), `curl` against the IX API |

## License

elo-stack-installer is free software under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`, see
[LICENSE](LICENSE)). You can use, study and modify it; if you distribute a modified version you must publish it under the same
license with its source code. It does not include or redistribute ELO software, images or licenses: "ELO" is a trademark of
ELO Digital Office GmbH and its images require a partner/customer account.
