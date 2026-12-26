-- Cuándo se vio abierta cada oferta y con qué CV se revisó su profesión.
alter table public.jobs add column if not exists last_seen_at timestamptz;
alter table public.jobs add column if not exists profile_key text;

-- Punto de partida: la última búsqueda en la que salió cada oferta.
update public.jobs j
set last_seen_at = coalesce(
    (select max(r.created_at) from public.run_jobs r where r.user_id = j.user_id and r.job_id = j.id),
    j.created_at
)
where j.last_seen_at is null;
