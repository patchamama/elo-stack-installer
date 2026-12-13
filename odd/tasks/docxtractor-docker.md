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
- S8 "en la app de DocXtractor Lab, en el modelo, poner opción de cargar los modelos para seleccionar uno, y si se selecciona ollama, que por defecto se ponga la url local que permita cargar modelos locales que permitan el ocr, en caso de openai, anthropic si se pone la url y api key, que se puedan cargar los modelos definidos para seleccionar uno."
- S9 "También mira a ver si se puede encontrar alguna versión de docker que contenga pgadmin más moderno que el actual que es bastante antiguo."
- S10 "Existe alguna forma de usar Elasticsearch con un frontend que se pueda instalar en el docker y que permita probar hacer búsquedas dentro de elo en archivos, códigos, contenidos, con ejemplos de búsquedas y que se pueda integrar este en la instalación?."
- S11 "En el caso del IX URL, me gustaría que se pueda integrar una instalacion de docker con swager en que se pueda ver toda la api de elo api ix y hacer pruebas directamente ahí."
- S12 "La instalación de SQl server en docker debe de incluirse en la imagen de docker si se elije la instalación del simulador de docxtractor."
- S13 "en el caso de DocXtractor Lab, poner un panelito de estado que muestre si se detecta docxtractor nativo ejecutándose y el simulator estado también."

## Tasks
- T1 S1,S5,S6 lab: Docker mode — inline — done (lab feat/elo-docker; 139 tests)
- T2 S2 SQL Server with DocXtractor tables — inline — done (verified live)
- T3 S3,S5 exchange folder, services, textreader in Docker mode — inline — done (verified live; real workflow templates not verified)
- T4 S4 standalone elo-textreader — inline — done locally (v0.1.0); GitHub repo pending confirmation
- T5 S7 arm64 converter and Tools tab — inline — done (native ELO 23 verified; on/off clicked in the UI)
- T6 S12 installer wiring, SQL Server inside the Lab option, 0.5.0 — inline — done (verified on elotest)
- T7 S8 model loader in the lab, OCR by vision models — inline — done (Ollama list and OCR verified; OpenAI/Anthropic only with fake answers; lab 0.3.0)
- T8 S9 pgAdmin 9.20 — inline — done (login page 200 on elotest)
- T9 S10 search page with examples (explorer service) — inline — done (verified in browser)
- T10 S11 Swagger UI for the IX API (explorer service) — inline — done (spec loads, authorized call 200)
- T11 S13 lab status panel — inline — done (146 tests; browser)
- T12 S14 publish lab main + private elo-textreader — inline — done
- T13 S15,S19 versions column and tool credentials — inline — done
- T14 S16 CloudBeaver — inline — done (both connections verified)
- T15 S17 users and groups API test — inline — done (live on elo23, read-only)
- T16 S18 Java Client button — inline — done; opening from the containerised installer shows the command
- S14 "publica ahora y sube con commmit + push origin main de docxtractor-lab, también crea, documenta y sube el repo privado elo-textreader."
- S15 "corrije que al mostrarse esto en el tab de \"Administration\" de ser posible que se muestre la version de cada servicio/app [...] en una columna nueva así para pgAdmin que se ponga de pgAdmin y de postgresql."
- S16 "¿Existe algo parecido a esto de pgAdmin para MsSQL server en docker que se pueda instalar y usar para acceder a msSQL?"
- S17 "Agrega al apartado de \"Run API test\" llamada a la api ix de elo para obtener el listado de los usuarios y grupos a que pertenecen como ejemplo."
- S18 "Tengo en mi mac a \"Java Client\" instalado pero al darle a \"Open local Java Client\" no se abre, revisa por qué."
- S19 "en la parte de las credenciales debe de ponerse el usuario y contraseña en la sección correspondiente de administracion"

## Log
- L1 original request: see S1-S7 (quoted verbatim), plus: "Entonces, sobre la pregunta: - ¿Reconstruir con Java de tu arquitectura? Se puede, y en search ya lo hace solo. En las demás imágenes no lo haría [...], me gustaría que se genere una carpeta nueva..."
- L2 2026-12-13 new requests: S8-S13, plus "continua con lo pendiente".
- L3 arm64 native mode still emulates tr2 and two ELO helpers: the "without Rosetta" option means native images, not disabling Rosetta.
- L4 elo23-search and elotest-search were restarting from VM out-of-memory with two stacks up; not a build bug. elotest extras stopped.
