# Ofertas de mi perfil y disponibles: diseño

Estado: aprobado el 26-12-2026.

## Intención

«Mis ofertas» debe enseñar solo trabajos del sector de quien busca, dentro de la experiencia que elija, y que sigan abiertos. Hoy enseña 3726 y solo 268 salieron en la última búsqueda de su portal.

## Decidido por el usuario

- Fuera solo las ofertas de **otro sector**, no las de otras profesiones del mismo. Las sénior no se quitan por serlo.
- En la web se eligen los años **mínimos y máximos** de experiencia que pueden pedir las ofertas.
- Las cerradas no aparecen en «Mis ofertas», pero siguen en el histórico y en las estadísticas.

## Cómo funciona

1. **Sector.** Gemini lo saca del CV confirmado en «Mi CV» (si no hay, del archivo subido) y revisa los títulos en grupos de 100. Las nuevas de otro sector no se guardan. Las guardadas pasan a «Archivadas» con el motivo «De otro sector». Ante la duda, o si Gemini falla, la oferta se queda.
2. **Cambio de CV.** Cada oferta recuerda con qué CV se revisó (`profile_key`); si el CV cambia, se revisa otra vez y puede volver.
3. **Experiencia.** Vacío significa sin límite. Una oferta que no dice cuántos años pide se enseña siempre. Las que quedan fuera se guardan, sin gastar análisis, para que reaparezcan si se cambia el rango.
4. **Disponible** significa: no está cerrada y se vio abierta en los últimos 7 días (`last_seen_at`), en una búsqueda o abriendo su enlace.
5. **Comprobación de enlaces** en LinkedIn, TecnoEmpleo, GetOnBoard y Remotive: en cada búsqueda y, para las primeras 30 de la lista, al abrir la web. Una respuesta dudosa o un bloqueo no cambia nada. Indeed e InfoJobs bloquean la comprobación y dependen de los 7 días.
6. **Candidaturas.** Nunca se ocultan; llevan la etiqueta «Cerrada».

## Alternativas descartadas

- Lista fija de palabras prohibidas: más simple, pero no sirve para otros sectores.
- Ocultar por nota baja: también quitaría ofertas del mismo sector.
- Comprobar todas al abrir: tardaría minutos y los portales bloquearían.

## Base de datos

Dos columnas nuevas en `jobs`: `last_seen_at` y `profile_key`. No se borra nada.
