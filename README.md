# Job Finder Assistant

Busca ofertas de empleo en varios portales, calcula con **Gemini** cuánto encajan contigo y te ayuda a preparar el CV y la carta de cada una.

**Web:** https://jobfinderassistant.vercel.app

## Cómo funciona

| Parte | Qué hace | Dónde está |
| --- | --- | --- |
| Web | Ofertas, candidaturas, estadísticas, configuración y Estudio de CV | `web/` (Next.js en Vercel) |
| Buscador | Recorre los portales y analiza cada oferta con Gemini | `worker/`, `scrapers/` (GitHub Actions) |
| Datos | Ofertas, configuración y archivos privados de cada usuario | Supabase (`migrations/`) |

El reloj de Vercel (`web/vercel.json`) lanza cada 15 minutos `tenant-scheduler.yml`, que comprueba si toca buscar y lanza `tenant-scrape.yml` con la configuración guardada en la web. `tenant-reanalyze.yml` vuelve a analizar las ofertas guardadas.

## Privacidad

Los CV, las cartas y las ofertas viven en Supabase. **No añadas nunca al repositorio** tu CV, fotos ni resultados de búsquedas.

## Puesta en marcha

1. [Variables y servicios](docs/environment_setup.md)
2. [Base de datos multiusuario](docs/supabase_multitenant.md)
3. [Web y Estudio de CV](web/README.md)

## Pruebas

```bash
pip install -r requirements.txt pytest
python -m pytest tests -q --ignore=tests/test_scrapers.py

cd web && npm test && npx tsc --noEmit && npm run build
```

## Herramientas antiguas

`main.py`, `analyze_pending.py`, `refilter.py` y el resto de scripts de la raíz pertenecen a la primera versión, que guardaba los datos en `results/data.json`. No los usa ni la web ni el buscador.
