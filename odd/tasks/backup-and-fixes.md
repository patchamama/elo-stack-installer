# Backup/restore, service fixes, DocXtractor Lab, installer image
Branch feat/backup-and-fixes · delivery: ff-merge into main + tag v0.4.0, no push · tests: `npm test` in installer/ (node:test)

## Specs
- S1: "una opción o paso 10 de backup que permita lo que existe en docker hacerle un backup o restaurar un backup en disco sobreescribiendo una de las máquinas que existen en docker de elo instalada" ("con todos los datos también del repositorio de elo y base de datos con contenidos").
- S2: Question: "¿Es posible tener varios ELOs con versiones diferentes instalados en docker y quizás varias instalaciones del misma versión?" (answer in the reply).
- S3: "poner siempre como contraseña de sugerencia para administrator, elo service y base de datos por defecto: elo" + "las contraseña de admin (tomcat), karaf y Keystore por defecto como: elo".
- S4: "por qué no se puede ejecutar en la instalación de docker de elo actual \"ix-setup\" ni \"ix-import\"".
- S5: "en Services que se agregue opcion de testear estos accesos y revisa por qué no funcionan": Tomcat manager `/manager/html`, Automation Services, Flows, Elasticsearch `/_cluster/health`, pgAdmin.
- S6: ELO 23 Admin Console must open `http://localhost:9290/repository/plugin/de.elo.ix.plugin.proxy/ac/registry/index.xhtml`, never `http://server:9090/...`.
- S7: "crear un docker de [https://github.com/patchamama/docxtractor-lab] que se pueda instalar como parte de una instalación de elo en docker e integrarlo en una instalación existente".
- S8: "crear una imagen docker del instalador y que se pueda usar el mismo en docker una vez inicializado".

## Diagnosis
- S4: both are one-shot init containers, exit 0 = done; the panel gives them no run button.
- S5: AS lives at `/as/`, Flows at `/flows/` (401 = up); the server image has no Tomcat manager webapp; Elasticsearch 8.16 crash-loops under amd64 emulation ("seccomp unavailable"), no upstream fix (docker/for-mac#7410); pgAdmin answers 302.
- S6: ELO 23 direct `/ac/` answers 500; the IX proxy path works.

## Tasks
- T1 S3 default passwords — inline — pending
- T2 S4,S5,S6 service URLs, test button, init re-run — inline — pending
- T3 S5 arm64 search image for Apple Silicon — inline — pending
- T4 S1 backup/restore (elo.sh, API, step 10) — inline — pending
- T5 S7 DocXtractor Lab service — inline — pending
- T6 S8 installer Docker image — inline — pending
- T7 live verification on a throw-away instance `elotest`, version 0.4.0, docs — inline — pending

## Log
- L1 (2026-12-13): user request quoted in Specs; "puedes continuar con todo lo pendiente".
