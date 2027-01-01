-- Revisión de las búsquedas sin leer ofertas ni registros: solo devuelve lo que va mal.
-- Solo lectura. Sin filas = todo bien. Se ejecuta en el editor SQL de Supabase.
with recientes as (
    select status, errors from public.job_runs
    where started_at > now() - interval '24 hours'
)
select 'sin búsquedas en 24 h' as problema, 1::bigint as veces
where not exists (select 1 from recientes)
union all
select 'búsqueda ' || status, count(*) from recientes
where status not in ('completed', 'running', 'queued') group by status
union all
select left(e #>> '{}', 160), count(*)
from recientes, jsonb_array_elements(errors) e group by 1
order by veces desc;
