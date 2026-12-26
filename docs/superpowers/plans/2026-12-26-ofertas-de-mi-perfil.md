# Ofertas de mi perfil: plan

**Spec:** `docs/superpowers/specs/2026-12-26-ofertas-de-mi-perfil-design.md`

**Orden de publicación:** la migración va antes de fusionar; la web pide columnas que aún no existen.

- [x] **1. Reglas** — `utils/offer_rules.py`: `required_years(title, description) -> int | None`, `outside_experience(years, minimum, maximum) -> bool`. Solo cuenta un número si el texto lo exige («mínimo», «al menos», «N+ years»): «empresa con 20 años de experiencia» no cuenta.
- [x] **2. Disponibilidad** — `worker/availability.py`: `classify`, `is_checkable`, `is_available`, `check_jobs`. Un hilo por portal, con pausas; tres bloqueos seguidos detienen ese portal.
- [x] **3. Profesión** — `GeminiClient.off_profile_titles(profession, titles) -> set[int]`.
- [x] **4. Worker** — `worker/tenant_worker.py`: filtrar, guardar, comprobar, archivar y analizar, en ese orden.
- [x] **5. Web** — configuración, `visible()` en `lib/jobs/query.ts`, `POST /api/jobs/check` y etiqueta «Cerrada».
- [ ] **6. Migración** — `migrations/004_offer_visibility.sql`, pendiente de aplicar con el visto bueno del usuario.

**Casos que deben tener prueba:** Gemini falla; el CV cambia; una cerrada vuelve a salir en una búsqueda; página 200 que es un captcha; mínimo mayor que máximo; enlace que no es de un portal conocido.
