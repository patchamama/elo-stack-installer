# Search explorer preview, clients and sources (0.8.0)
Branch feat/explorer-sources. Delivery: ask-on-risk. Tests: `cd installer && npm test`.

## Specs
- S1 «en "DocXtractor Lab" al ejecutar [Direct conversion with ABBYY FineReader] ... "Error: PowerShell is not available on this system, so Hyper-V and Windows machines cannot be reached from here" hay un error, revisa»
- S2 «en los resultados que se puedan mostrar el contenido en un modal con resaltado o renderizado, así si es un pdf, que se muestre el mismo o un html o css, json o xml, que se muestren los mismos con resaltados»
- S3 «una opción en los resultados para abrirlo con webclient o javaclient (en mac, debe de buscar en applications alguna carpeta con nombre elo* y dentro buscar el programa y pasarle el elodms: para abrir el documento, también debe de mostrar en la respuesta la ruta donde está el documento en el repo»
- S4 «en settings conectarse a otros elo api para hacer consultas a esearch brindado url, puerto, usuario y contraseña para agregar otras fuentes y que se pueda cambiar entre estas, más la opción de agregar los ejemplos a las nuevas fuentes también, seguramente hace falta la url de elo api ix, también agregar si es posible acceso al esearch de elo.community.com si hay acceso a este»
- S5 «En los resultados si se obteine alguna imagen o icono, que se muestre minimizada la imagen y que aparezca también siempre un icono del tipo de archivo obtenido»
- S6 «ejemplo de búsqueda por tipo de documento, por ejemplo, en pdf, en js, ... y que se puedan guardar en el localstorage búsquedas para repetir en el futuro (historial)»
- S7 «dos llamadas al installer en dos .bat y .sh, para que se pueda llamar en local y también en docker, instalandolo en docker si falta o actualizandolo si es más antiguo y levantando en docker la app»

## Tasks
- T1 ABBYY message in docxtractor-lab (S1), inline: done, lab 2d5e9a4, tag v0.3.1, 147 tests; unpushed.
- T2 start-docker.sh/.bat (S7), inline: done, d3c140c; .sh tried on this Mac, .bat not run (no Windows).
- T3 Explorer backend, preview, clients, sources, icons, history (S2-S6), inline: 59 tests; checked live on elo23a (search by type, PDF/HTML/JSON preview, path, second source, history, 22 samples). Web/Java Client buttons not clicked.

## Log
- L1 User request (2026-12-13): the text quoted in S1-S7.
- L2 The task document was written after T1-T3 started.
- L3 Bug found: samples filed by 0.7.0 kept the multipart wrapper inside each file (IX stores the upload body as it arrives). Fixed with a test; the 22 files in elo23a got a new clean version.
