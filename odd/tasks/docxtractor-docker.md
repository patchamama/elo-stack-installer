# DocXtractor Lab in Docker, standalone Textreader, arm64 image converter
Branch: `feat/docxtractor-docker` (installer), `feat/elo-docker` (../docxtractor-lab). Delivery: ask-on-risk. Tests: `node --test`.
Publishing (new private repo `elo-textreader`, push to `patchamama/docxtractor-lab`) is confirmed with the user before doing it.

## Specs
- S1 "en la integracion de docxtrctor, revisa que la conexión ya tenga los parámetros establecidos en la instalación con la instalación en docker, también revisa el docXtractor folder que debe de tener la carpeta correspondiente y demás parámetros que debend e ir en la carpeta de connection, resalta en este caso la pestaña connection y la pestaña \"Simulator\""
- S2 "tambien actualiza la conexión con la base de datos (pestaña database), para ello, existe algún contenedor o imagen de docker para macos de MS SQL Server que se pueda usar y donde se puedan poner la base de datos y tabla de docxtractor de igual forma para simular el comportamiento de este."
- S3 "Me gustaría que las demás funcionalidades como \"Excchange folder\"  funcionen con el simulador, el textreader también"
- S4 "me gustaría que se pueda aislar el textreader para ser usado en un docker aparte o como una sola aplicacion para hacer pruebas con este y ponerlo en un repo de github privado de nombre elo-textreader con la sección de \"Textreader\" que permita hacer pruebas con este usando la api para testear su funcionamiento y además con el apartado de test invoices."
- S5 "Has también que funcionen las demas opciones como workflows y demás para extender su funcionamiento al uso de este con docker o con elo desde hyperV o directamente, así que hay que mejorar en connection el \"Refresh the list\""
- S6 "pon esos cambios después en el repo original del proyecto de DocXtractor Lab con las mejoras y también has este más bonito y moderno usando unos colores como elo con header naranja."
- S7 "me gustaría que se genere una carpeta nueva que contenga las imagenes nuevas copias de las anteriores con elo para arm64 compatible con mac silicon y prueba que funcione, así que se genere en un apartado de tools una opcion que permita convertir imagenes a esa extructura con binarios compatibles con arm64 pero que se brinde la opcion de usar rosetta o sin esta."

## Tasks
- T1 S1,S5,S6 lab: Docker mode (preset connection, refresh list, highlighted tabs, orange theme) — inline — pending
- T2 S2 SQL Server container with DocXtractor tables; Database and Learning tabs without PowerShell — inline — pending
- T3 S3,S5 exchange folder, services, logs, textreader, workflows in Docker mode, verified live — inline — pending
- T4 S4 standalone elo-textreader (app + Docker) — inline — pending
- T5 S7 arm64 image converter (with / without Rosetta), output folder, Tools section, live test — inline — pending
- T6 installer wiring, versions, docs, publish after confirmation — inline — pending

## Log
- L1 original request: see S1-S7 (quoted verbatim), plus: "Entonces, sobre la pregunta: - ¿Reconstruir con Java de tu arquitectura? Se puede, y en search ya lo hace solo. En las demás imágenes no lo haría [...], me gustaría que se genere una carpeta nueva..."
