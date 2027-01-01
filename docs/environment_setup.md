# Configuración de variables

La aplicación tiene dos superficies: la web de Vercel y los workers de GitHub Actions. Usa siempre secretos; no los escribas en `README.md`, `data.json`, commits ni capturas.

## 1. Crear Supabase

1. Crea un proyecto en [Supabase](https://supabase.com/dashboard).
2. Abre `SQL Editor` y ejecuta `migrations/001_multitenant.sql`.
3. En `Project Settings > API` copia:
   - `Project URL` como `SUPABASE_URL`.
   - `Publishable key` o `anon key` como `SUPABASE_ANON_KEY`.
   - una clave secreta (`sb_secret_...`) como `SUPABASE_SERVICE_ROLE_KEY`. La antigua `service_role` (`eyJ...`) todavía sirve, pero Supabase la va a retirar.
4. Esa clave omite RLS. Solo debe existir en el servidor de la web y en GitHub Actions, nunca en código del navegador.

## 2. Configurar el acceso con Google

1. En [Google Cloud Console](https://console.cloud.google.com/) crea un cliente OAuth de tipo `Web application`.
2. Añade como URI de redirección autorizado el de Supabase, no el de la web:

```text
https://TU_PROYECTO.supabase.co/auth/v1/callback
```

3. En Supabase, abre `Authentication > Providers > Google` y pega el client ID y el client secret.
4. En `Authentication > URL Configuration` añade `https://TU_DOMINIO/auth/callback`.
5. Configura en Vercel las variables de `web/.env.example`. `GITHUB_TOKEN` necesita permiso de escritura en Actions sobre este repositorio, también si es privado.

## 3. Configurar GitHub Actions

En `Settings > Secrets and variables > Actions > New repository secret`, crea:

| Secreto | Uso |
|---|---|
| `SUPABASE_URL` | Conexión al proyecto Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker y scheduler server-side |
| `GEMINI_API_KEY` | Análisis Gemini |
| `GEMINI_API_KEYS` | Rotación opcional de claves Gemini, separadas por comas y sin comillas |
| `JOOBLE_API_KEY` | Opcional. Activa Jooble; la clave es gratuita en https://jooble.org/api/about |
| `INFOJOBS_CLIENT_ID`, `INFOJOBS_CLIENT_SECRET` | Opcionales. Usan la API oficial de InfoJobs en vez de leer su web; se dan al registrar una aplicación en https://developer.infojobs.net/app/manage-app/create.xhtml |
| `TELEGRAM_BOT_TOKEN` | Opcional. Activa los avisos; los pasos están en `web/README.md` |

El scheduler usa el `GITHUB_TOKEN` automático del workflow y necesita `actions: write`, ya incluido en `tenant-scheduler.yml`.

Activa manualmente `Tenant workflow scheduler` una vez para comprobar la configuración. Después comprobará cada 15 minutos los usuarios cuyo horario haya vencido.

## 4. Ejecutar la migración legacy

Antes de migrar, crea una copia de seguridad de `results/data.json`, `results/jobs.db` y del CV original. Desde la raíz del proyecto:

```bash
set MIGRATION_USER_ID=UUID_DE_AUTH_USERS
python scripts/migrate_legacy_to_supabase.py --user-id "%MIGRATION_USER_ID%"
```

En PowerShell:

```powershell
$env:MIGRATION_USER_ID = "UUID_DE_AUTH_USERS"
python scripts/migrate_legacy_to_supabase.py --user-id $env:MIGRATION_USER_ID
```

El UUID debe pertenecer a `Authentication > Users` en Supabase. La primera entrada de Google OAuth lo crea automáticamente; también se puede obtener después del primer login.

La migración:

- Importa ofertas deduplicadas por URL canónica.
- Importa ejecuciones e historial.
- Conserva estados, archivado y análisis existentes.
- Importa feedback pendiente.
- Sube el CV original y los artefactos CV referenciados al bucket privado.
- No importa tokens de Notion globales.
- Ignora ejecuciones y ofertas de prueba.

## 5. Notion por usuario

Notion es opcional. Cada usuario debe conectar su propio `database_id` y token desde una futura pantalla de conexión segura. No reutilices el `NOTION_TOKEN` global anterior entre usuarios.

## 6. Rotación de secretos expuestos

Si una clave se ha guardado en un archivo, commit, log o captura:

1. Revócala en el proveedor inmediatamente.
2. Genera una nueva.
3. Actualiza las variables de Vercel y los secretos de GitHub Actions.
4. Elimina el secreto del historial Git si llegó a publicarse.
