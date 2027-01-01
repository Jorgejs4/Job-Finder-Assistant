# Prueba de la web sin cuenta ni Supabase

Sustituye a revisar la web a mano en el navegador. En `web/`:

```sh
export NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=x
export NEXT_PUBLIC_GOOGLE_CLIENT_ID=fake.apps.googleusercontent.com CV_STUDIO_ALLOWED_EMAILS=prueba@example.com
npm i --no-save playwright && npx playwright install chromium
npx next build && npm run qa
```

CI la ejecuta en cada subida. Si cambia una pantalla o una API, actualiza `fake.js` y `click.js`.
