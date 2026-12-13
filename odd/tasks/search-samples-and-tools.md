# Search samples, test retries, CloudBeaver access, v21 arm64 (0.7.0)
Branch feat/search-samples-and-tools · delivery: ask before push · tests: `cd installer && npm test`

## Specs
- S1 "en la parte de test quizás si falla, probandolo 1 minuto después otra vez para evitar este error: Web Client page.waitForTimeout: Target page, context or browser has been closed"
- S2 "cloudbeaver pide un usuario y contraseña al abrirse y debería de acceder automáticamente."
- S3 "En los examples de elasticSearh me gustaría que se ponga una opción inicial que permita subir varios archivos al repo actual de prueba y así poder obtener resultados en las consultas, pero antes detectar si los archivos se encuentran y si no se encuentran que se puedan agregar los archivos de prueba"
- S4 "también agrega facturas xml, contratos y busca si es posible más ejemplos"
- S5 "pon el frontend más bonito y moderno con paneles de ejemplo más redondos, caracteres más bonitos, botones con colores."
- S6 "has la conversión de v21"
- S7 "Es posible en el backup que se suba a algun sitio en internet cloud de forma gratuita los contenedos/imagenes/recursos de docker para hacer copia de seguridad o restaurar alguna?" (question: answer only)

## Tasks
- T1 S1 retry after one minute — inline — pending
- T2 S2 CloudBeaver without sign-in — inline — pending
- T3 S3,S4,S5 search page: sample upload and new look — inline — pending
- T4 S6 v21 (Debian) arm64 conversion — inline — pending
- T5 S7 answer — inline — pending

## Log
- L1 (2026-12-13) "hazlo, y has la conversión de v21, por otro lado, mejora en la parte de test [...]" (quoted in S1-S7). "hazlo" approved stopping the failed elo23 containers: done, data kept.
