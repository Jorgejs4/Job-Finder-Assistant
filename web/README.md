# Job Finder Assistant Web

Web de Job Finder Assistant (Next.js en Vercel). El buscador en Python está en la raíz del repositorio.

## Desarrollo

```bash
cp .env.example .env.local
npm install
npm run dev
```

Configura en `.env.local` las variables públicas de Supabase. `SUPABASE_SERVICE_ROLE_KEY` y `GITHUB_TOKEN` son exclusivamente server-side y no se usan en el navegador.

## Vercel

Configura el Root Directory como `web`, añade las variables de entorno para Preview y Production, y establece en Supabase Auth las URLs de redirección:

```text
https://TU_DOMINIO/auth/callback
http://localhost:3000/auth/callback
```

`POST /api/workflows` solo acepta las acciones `search` y `reanalyze`; el usuario y la configuración salen de la sesión y de la base de datos, nunca del navegador.

## Panel

`app/panel/` descarga un resumen de todas las ofertas y filtra en el navegador. La lógica y sus pruebas están en `lib/jobs/`. Las reglas de archivado de `lib/jobs/archive-rules.ts` son las de `config.py`: si cambias unas, cambia las otras. Las fechas de cada candidatura se guardan en `user_profiles.preferences.applications`. A los 7 días en «Aplicado» sin respuesta, el panel te recuerda que les escribas.

## Estudio de CV

Convierte el CV del usuario en datos revisables («Mi CV») y crea con Gemini un CV y una carta para cada oferta, editables y descargables en PDF. Los datos fijos (nombre, empresas, fechas, títulos) se copian siempre del CV confirmado; las cifras y tecnologías sin respaldo bloquean la descarga hasta resolverlas.

Para ponerlo en marcha, en este orden:

1. Ejecuta `migrations/002_cv_studio.sql` en el SQL Editor de Supabase.
2. Añade en Vercel, solo para el servidor:

| Variable | Uso |
| --- | --- |
| `GEMINI_API_KEY` | Clave principal. Usa una de un proyecto de Google con facturación si das acceso a otras personas |
| `GEMINI_API_KEYS` | Claves de reserva, separadas por comas (opcional) |
| `GEMINI_MODEL` | Por defecto, `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | Modelo de reserva si el principal está saturado. Por defecto, `gemini-3.1-flash-lite` |
| `CV_STUDIO_ALLOWED_EMAILS` | Correos con acceso, separados por comas. Vacío: Estudio cerrado |
| `CV_STUDIO_DAILY_LIMIT` | Operaciones con Gemini por usuario y día (50 por defecto) |

3. Publica la web.

En el detalle de una oferta, «Crear preguntas» prepara la entrevista con tu CV confirmado y cuenta para el mismo límite diario.

Comprobaciones: `npm test`, `npx tsc --noEmit` y `npm run build`.

## Avisos en Telegram

Como mucho una vez al día, después de una búsqueda, el buscador te envía las ofertas nuevas con un encaje suficiente y las candidaturas que toca reclamar. Para activarlo:

1. En Telegram, habla con `@BotFather`, envía `/newbot` y copia el token que te da.
2. Pégalo como `TELEGRAM_BOT_TOKEN` en las variables de entorno de Vercel y, con el mismo nombre, en los secretos de GitHub Actions. No lo pegues nunca en un chat ni en el repositorio.
3. Publica la web y, en «Configuración», abre el bot, pulsa Iniciar y confirma.

Lo que eliges se guarda en `user_profiles.preferences.notify` (`telegram_chat` y `min_score`, 80 por defecto).

## Respuestas en Gmail

En «Candidaturas», **Buscar respuestas en Gmail** busca correos de las empresas a las que te has apuntado y propone pasar la candidatura a Entrevista, Oferta o Rechazado. No cambia nada sin que lo confirmes. Pide el permiso `gmail.readonly` desde el navegador. Quien decide qué anuncia cada correo es **Gemini** (`lib/jobs/replies-ai.ts`): solo de los correos que nombran a una de tus empresas se envía remitente, asunto y los primeros 1.500 caracteres, sin direcciones completas ni teléfonos. El servidor no los guarda. Cada búsqueda con correos cuenta como un uso del límite diario del Estudio y exige que tu correo esté en `CV_STUDIO_ALLOWED_EMAILS`.

En [Google Cloud Console](https://console.cloud.google.com/), en el mismo proyecto que usa Supabase para entrar con Google:

1. **APIs y servicios > Biblioteca**: activa **Gmail API**.
2. **Google Auth Platform > Clientes**: en el cliente web, añade `https://jobfinderassistant.vercel.app` a **Orígenes de JavaScript autorizados** y copia el ID de cliente.
3. **Google Auth Platform > Público**: si la app está «En pruebas», añade tu correo como usuario de prueba. Google pedirá el permiso de nuevo cada 7 días.
4. En Vercel, crea `NEXT_PUBLIC_GOOGLE_CLIENT_ID` con ese ID y vuelve a desplegar.

Al dar el permiso, Google avisa de que no ha verificado la app. Para uso personal (menos de 100 usuarios) no hace falta verificarla.

## Vistas previas en Vercel

Con el repositorio privado y el plan Hobby, Vercel solo publica commits firmados por la cuenta dueña del proyecto (`Jorgejs4`). Si una vista previa sale como `Blocked`, revisa la firma de este repositorio con `git config user.name` y `git config user.email`: el correo debe pertenecer a esa cuenta de GitHub.

## Pruebas

CI exige que al menos el 80 % de las líneas nuevas o cambiadas pasen por alguna prueba (`diff-cover`): buscador con `pytest`, web con `vitest`. Las pantallas (`.tsx`) las prueba `npm run qa`: si añades un botón, añade su clic en `qa/click.js`.
