# Configuración multiusuario con Supabase

La base multiusuario usa Supabase como fuente principal. Ejecuta `migrations/001_multitenant.sql` en el SQL Editor de Supabase antes de usarla. Para el Estudio de CV, ejecuta después `migrations/002_cv_studio.sql`; sus variables están en `web/README.md`.

## Variables

Configura en el entorno del servidor:

```text
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_ANON_KEY=<publishable-or-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<server-only-secret>
```

`create_browser_client()` solo usa la clave anon/publishable. `create_server_client()` exige `SUPABASE_SERVICE_ROLE_KEY`; nunca expongas esa clave en el navegador ni la pongas en GitHub Actions logs.

El dashboard permite configurar por usuario las ubicaciones, salario, experiencia, fuentes, límites de ofertas, modo headless, frecuencia y límites de reanálisis. Esos valores se validan con `WorkflowConfig`, se guardan en `user_profiles.preferences` y se envían al workflow como JSON validado.

## Sesiones y RLS

La web usa Supabase Auth con Google, así que `auth.uid()` aplica RLS en cada consulta. Los procesos de servidor usan la service-role y crean `TenantRepository(client, user_id)` con el UUID de `auth.users`; el repositorio vuelve a filtrar cada operación por `user_id`.

## CVs privados

La migración crea el bucket privado `cv-files`. `utils.cv_storage.CVStorage` genera rutas `<user_id>/<random>.<ext>` y URLs firmadas con expiración. No uses `custom_cv_url` apuntando a GitHub para CVs nuevos y no subas CVs originales a `results/` ni al repositorio. Los CVs históricos del flujo SQLite/GitHub requieren una migración explícita posterior, no automática.

## Scheduler y workflows

Activa el workflow `.github/workflows/tenant-scheduler.yml` y configura los secretos `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_API_KEYS` y `GITHUB_TOKEN`. El scheduler consulta `workflow_schedules` cada 15 minutos y reclama usuarios con `FOR UPDATE SKIP LOCKED`. El dashboard puede iniciar scraping o reanálisis bajo demanda mediante los workflows tenant.

## Tests

Los tests `tests/test_multitenant.py` usan dobles en memoria y no hacen llamadas de red ni escriben datos reales.

## Workflows por usuario

`utils.workflow_config.WorkflowConfig` valida los parámetros permitidos y aplica sus defaults. La aplicación servidor despacha `tenant-scrape.yml` o `tenant-reanalyze.yml` con `user_id` y un `config_json`; el token de GitHub se obtiene exclusivamente de `os.environ` en `utils.workflow_dispatch`.

Los workflows tienen `contents: read`, reciben únicamente inputs tipados como texto y usan `SUPABASE_SERVICE_ROLE_KEY` y Gemini desde GitHub Secrets. No suben artifacts, CVs, `data.json` ni hacen commits.

El scheduler debe ejecutarse como proceso backend con `Scheduler(create_server_client(), dispatch_workflow)`. La función `claim_due_workflows` de la migración reclama filas con `FOR UPDATE SKIP LOCKED` y un lease, evitando que dos instancias despachen al mismo usuario.

El punto de integración del worker es `TenantWorker`: inyecta scrapers y analizador para producción o tests, y limita toda lectura/escritura a `TenantRepository(client, user_id)`. Un análisis se reutiliza mientras no cambie `content_hash` (el texto de la oferta); `analysis_hash` guarda con qué CV se hizo y solo cuenta al volver a analizar; el worker nunca usa el pipeline SQLite/GitHub legado.

Por cada oferta nueva, el worker hace dos llamadas a Gemini: puntuación y detalles (salario, experiencia y consejos). Si fallan los detalles, guarda la puntuación con `details_pending` y lo reintenta en la siguiente ejecución. El CV y la carta ya no se generan aquí: se crean bajo demanda en la web.

## Registros de Actions

En un repositorio público los registros los ve cualquiera. `worker/private_logs.py` descarta la salida del worker y solo publica recuentos o el tipo de error; el detalle se guarda en `job_runs` y se ve en la web, en Búsquedas. No pongas `inputs` en el `env` de los workflows: GitHub lo imprime.
