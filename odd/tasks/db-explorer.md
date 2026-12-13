# Standalone tools and database explorer (0.9.0)
Branch feat/db-explorer (on feat/explorer-sources). Delivery: ask-on-risk. Tests: `cd installer && npm test`.

## Specs
- S1 «en tools la opción de montar independientemente en docker y ejecutar docxtractor lab, el instalador, textreader, elo search explorer»
- S2 «los paneles de ejemplos estén por defecto plegados» · «el history ... también que aparezca por defecto contraido»
- S3 «elegir hacer búsqueda en base de datos directamente (mssql server o postgresql, teniendo las credenciales ya guardadas después de la instalación pero que se puedan agregar más accesos)»
- S4 «que en la base de datos permita seleccionar base de datos y tablas para mostrar todos los elementos o resultados en forma de tabla, también que se puedan hacer consultas sql directamente»
- S5 «una búsqueda completa que determine que se busque en la base de datos un termino, valor o valor con wildcard (case sensitive o no) buscando si ese elemento se encuentra en algún nombre de tabla, campo de alguna tabla o valor en algún campo de todos los contenidos existentes en la base de datos, pudiendose seleccionar donde buscar»
- S6 «en los resultados de búsqueda de elo search explorer que se muestre el resultado que máscara contiene»
- S7 «los cards de los resultados más organizados pues aparece muy regado. Pon el resaltado para los .js pues no sale, igual para los json y css, agrega ejemplos de office documents (docx, xlsx o pptx)»

## Tasks
- T1 Standalone tools (S1), inline: done; explorer and textreader started and stopped from the installer API; docxtractor only config-checked (needs the user's SQL Server EULA acceptance); installer tool not started.
- T2 Database explorer (S3-S5), inline: done; checked on PostgreSQL and SQL Server of elo23a, read-only refuses writes on both.
- T3 Page changes (S2, S6, S7), inline: done; checked live (cards, mask, code colours, 3 office files indexed and previewed).

## Log
- L1 User requests (2026-12-13): the texts quoted in S1-S7.
- L2 Assumption: SQL is read-only unless "Allow changes" is ticked (the database is ELO's own). On SQL Server this is a rolled-back transaction plus a keyword guard: it protects against mistakes, not against intent.
