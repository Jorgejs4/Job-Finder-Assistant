# Estudio de CV: diseño

Estado: pendiente de aprobación.
Marcas: **[Decidido]** lo eligió el usuario; **[Propuesta]** es criterio del diseño y se puede corregir.

## Intención

Volver a tener CVs y cartas adaptados a cada oferta, ahora en la web nueva, con respuesta inmediata, editables y sin datos inventados.

Situación actual:

- El flujo nuevo (`worker/tenant_worker.py`) no genera el documento del CV ni usa el feedback.
- La web no muestra ni la carta ni el CV.
- El prompt antiguo exige métricas en cada experiencia. De los 417 CVs en HTML del repositorio, 414 contienen porcentajes; el `cv.pdf` original no contiene ninguno.

## Objetivos

1. Crear, comparar, editar, regenerar y descargar un CV y una carta por oferta.
2. Impedir por construcción que cambien empresas, fechas, puestos y títulos, y señalar cifras o tecnologías sin respaldo.
3. Gastar cuota de documentos solo en las ofertas que el usuario elija.

## Fuera de alcance

- Privacidad del repositorio, historial de git, programador y resto de errores del análisis inicial, salvo los que se citan aquí.
- Envío automático de candidaturas, varias plantillas y retirada de Streamlit.
- Migrar los CVs antiguos: contienen cifras sin respaldo.

## Fracaso aunque funcione

- Que un CV salga con un dato falso sin aviso.
- Que se pierda una edición manual al regenerar.
- Que un documento personal termine en GitHub o en un registro público.

## Restricciones

- **[Decidido]** Los CVs y las cartas se generan con la API de Gemini.
- **[Decidido]** La web llama a Gemini directamente desde su servidor.
- La clave de Gemini nunca llega al navegador ni lleva el prefijo `NEXT_PUBLIC_`.
- Vercel limita el cuerpo de las peticiones a 4,5 MB. La subida del CV admite hoy 10 MB: bajará a 4 MB, con un mensaje claro.
- En Vercel Hobby una función dura como máximo 300 s.

## Formas consideradas

| Forma | A favor | En contra |
|---|---|---|
| **1. Directo en la web (elegida)** | Inmediata, sin otro servidor | Rehacer la plantilla del PDF en la web; clave de Gemini en Vercel |
| 2. GitHub Actions | Reutiliza el generador Python | Cada ajuste arranca un proceso completo |
| 3. Servicio Python aparte | Inmediata y reutiliza el generador | Otro servidor que alojar y proteger |

El usuario eligió la 1 porque permite probar, corregir y descargar sobre la marcha.

## Qué verá el usuario

### 1. Mi CV (nueva sección del menú)

- Subir el CV en PDF, DOCX o TXT, y una foto opcional por separado.
- Gemini lo convierte en datos: contacto, resumen, experiencias, formación, habilidades y proyectos.
- El usuario lo revisa, lo corrige y pulsa «Confirmar». Ese **CV base** es la única fuente de hechos.
- Sin CV base confirmado, «Crear CV» lleva a esta sección.
- Subir otro CV crea un borrador. El anterior sigue vigente hasta confirmar el nuevo.

### 2. Estudio de una oferta (página propia: `/ofertas/<id>/cv`)

Se abre con «Crear CV» desde el detalle de la oferta.

- Pestañas **CV** y **Carta**. A la izquierda el CV base; a la derecha la versión adaptada, editable campo a campo. En móvil, una debajo de otra.
- Idioma: español o inglés, propuesto según el idioma de la oferta.
- Cuadro «Pide un cambio», que genera una versión nueva.
- Avisos sobre cada dato sin respaldo: **Quitar** o **Es real**. «Es real» lo añade a los hechos confirmados del CV base.
- Lista de versiones con fecha y origen (Gemini, ajuste o edición). Restaurar crea una versión nueva; no se borra ninguna.
- **Descargar PDF** se activa cuando no quedan avisos.

### 3. Detalle de la oferta

Muestra también puntuación, tecnologías, consejos y salario estimado. Si la oferta ya tiene documentos, el botón dice «Abrir CV».

## Reglas contra datos inventados

1. **Gemini no devuelve los hechos fijos.** Recibe cada experiencia, formación y proyecto con un identificador, y devuelve identificadores, orden y textos. Empresa, puesto, fechas, títulos y contacto se copian del CV base. Un identificador desconocido invalida la respuesta.
2. **Las habilidades se eligen del CV base.** Cualquier otra se descarta y se muestra como «La oferta la pide y no está en tu CV».
3. **Prompt nuevo.** Desaparece la obligación de cuantificar. Se pide no añadir cifras, tecnologías, responsabilidades ni resultados ausentes.
4. **Comprobación en código, sin IA.** Se marca en resumen, viñetas, proyectos y carta:
   - toda cifra ausente del CV base y de los hechos confirmados; en la carta también valen las cifras de la oferta;
   - toda tecnología de la oferta mencionada como propia y ausente del CV base.
5. Las ediciones manuales pasan la misma comprobación.

Límite conocido: una exageración sin cifras ni tecnologías nuevas («lideré» en vez de «participé») no se detecta de forma fiable. Por eso la comparación con el original está siempre visible.

El texto de la oferta viene de terceros. Se envía a Gemini delimitado como datos, sin capacidad de dar instrucciones, y las reglas 1, 2 y 4 se aplican igualmente a la respuesta.

## Datos

Migración nueva `migrations/002_cv_studio.sql`, con acceso limitado al propietario como en las tablas actuales:

- `base_cvs`: usuario, contenido, hechos confirmados, ruta de la foto, ruta del archivo original, estado (`draft` o `confirmed`) y fechas. Como máximo uno confirmado por usuario.
- `job_documents`: usuario, oferta, tipo (`cv` o `cover_letter`), número de versión, idioma, contenido, avisos, origen, instrucción del usuario, versión de partida, CV base usado, texto de la oferta usado (incluido el que pegue el usuario, para que la búsqueda no lo sobrescriba) y fecha. Las filas no se modifican. Número único por oferta y tipo. Los avisos se recalculan contra el CV base vigente al abrir, restaurar y descargar.
- `ai_usage`: usuario, operación, resultado y fecha. Sirve para el límite diario y nunca guarda contenido.

El archivo original y la foto van al almacenamiento privado `cv-files`, bajo la carpeta del usuario. El PDF se crea al descargarlo y no se guarda.

Al confirmar el CV base se actualiza también `user_profiles.cv_path`, para que la búsqueda automática use el mismo CV.

## Servidor

| Operación | Qué hace |
|---|---|
| Convertir CV | Lee el archivo privado, llama a Gemini y guarda el borrador |
| Confirmar CV base | Valida y lo hace vigente |
| Generar | Oferta + CV base → CV o carta, comprobación y versión nueva |
| Ajustar | Versión actual + instrucción → versión nueva |
| Guardar edición | Valida, comprueba y crea versión nueva |
| PDF | Rechaza si quedan avisos; si no, devuelve el archivo |

- Toda operación obtiene el usuario de la sesión y comprueba que la oferta es suya.
- **[Propuesta]** Librería oficial `@google/genai`. Modelo configurable con `GEMINI_MODEL`, por defecto `gemini-3.5-flash-lite`: Google lo recomienda como sustituto de `gemini-3.1-flash-lite`, cuyo cierre está anunciado para no antes del 7 de mayo de 2027.
- **[Propuesta]** PDF con `@react-pdf/renderer`, con texto seleccionable y fuente incrustada con acentos. Mantiene el diseño actual: títulos azules, foto redonda opcional y habilidades por categoría.
- **[Propuesta]** Cuentas permitidas en `CV_STUDIO_ALLOWED_EMAILS`. Si está vacía, el Estudio queda cerrado: cualquiera con cuenta de Google podría llegar a la web y consumir la cuota.
- **[Propuesta]** Límite de 50 operaciones de Gemini al día por usuario, configurable.
- Los registros del servidor no incluyen textos del CV, de la carta ni de la oferta.

## Análisis en dos pasos

`worker/tenant_worker.py` deja de generar carta, experiencia adaptada, preparación de entrevista, perfil de empresa y encaje de proyectos. Conserva la puntuación y añade salario estimado, experiencia requerida y consejos (`match_details`, que ya existe). Pasa de hasta seis llamadas por oferta nueva a dos.

- Los análisis guardados se conservan tal cual.
- Si falla la segunda llamada, la oferta conserva la puntuación y queda marcada para reintentar los detalles, sin darse por completa.
- La preparación de entrevista bajo demanda queda para una fase posterior. Las ya generadas no se borran.

## Arreglo necesario incluido

Guardar la configuración en la web sustituye todas las preferencias del usuario. Pasará a combinar los cambios con lo existente, porque la búsqueda depende de esos datos.

## Errores

| Situación | Qué ocurre |
|---|---|
| Cuota de Gemini agotada | Prueba la siguiente clave configurada; si no quedan, avisa y permite reintentar |
| Respuesta inválida | Un reintento; después, mensaje y ninguna versión guardada |
| CV sin texto legible | Se pide otro archivo o rellenar el CV base a mano |
| Oferta sin descripción suficiente | Se avisa y se permite pegar el texto de la oferta |
| Dos pestañas guardando a la vez | La segunda recibe un aviso y no pisa la primera |
| Fallo al regenerar | La versión actual y las ediciones sin guardar se mantienen |

## Pruebas

- Comprobador: porcentajes, miles con punto o coma, años, tecnologías con símbolos (`C++`, `.NET`) y hechos confirmados.
- Montaje: un identificador desconocido se rechaza y los hechos fijos coinciden con el CV base.
- Servidor con Gemini simulado: sesión, propiedad, cuenta permitida, límite diario, cuota agotada y respuesta inválida.
- PDF: el texto se puede extraer, conserva los acentos y admite más de una página.
- Worker: dos llamadas por oferta, reintento de detalles y análisis antiguos intactos.
- Recorrido en navegador: subir, confirmar, generar, resolver aviso, editar, ajustar, restaurar y descargar, en escritorio y móvil.
- Una prueba real con Gemini, con permiso del usuario, porque consume cuota.

## Lo que debe hacer el usuario

1. Añadir `GEMINI_API_KEY` (o `GEMINI_API_KEYS`) y `CV_STUDIO_ALLOWED_EMAILS` en Vercel.
2. Ejecutar la migración en Supabase.
3. Autorizar la publicación.

## Queda a criterio de quien lo construya

Nombres internos, división en componentes, textos menores y detalles visuales, siguiendo los estilos actuales de la web.
