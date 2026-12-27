-- Menos trabajo para la base de datos. No cambia ningún dato ni quién puede ver qué.
-- Solo toca tablas de Job Finder: la base se comparte con otro proyecto.
begin;
set local lock_timeout = '5s';

-- Tres índices repetidos: las restricciones jobs_user_id_canonical_url_key y
-- jobs_user_id_source_source_job_id_key ya cubren las mismas columnas.
drop index if exists public.jobs_user_canonical_url_unique;
drop index if exists public.jobs_user_source_job_unique;
drop index if exists public.idx_jobs_user_source_identity;

-- Dos claves externas sin índice.
create index if not exists idx_feedback_user_job on public.feedback (user_id, job_id);
create index if not exists idx_job_documents_user_base_cv on public.job_documents (user_id, base_cv_id);

-- Mismas reglas de acceso, pero el usuario se consulta una vez y no en cada fila.
alter policy user_profiles_owner on public.user_profiles using (id = (select auth.uid())) with check (id = (select auth.uid()));
alter policy jobs_owner on public.jobs using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy job_runs_owner on public.job_runs using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy feedback_owner on public.feedback using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy notion_connections_owner on public.notion_connections using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy workflow_schedules_owner on public.workflow_schedules using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy base_cvs_owner on public.base_cvs using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy job_documents_select on public.job_documents using (user_id = (select auth.uid()));
alter policy job_documents_insert on public.job_documents with check (user_id = (select auth.uid()));
alter policy ai_usage_select on public.ai_usage using (user_id = (select auth.uid()));
alter policy run_jobs_owner on public.run_jobs
  using (user_id = (select auth.uid())
    and exists (select 1 from public.job_runs r where r.id = run_jobs.run_id and r.user_id = (select auth.uid()))
    and exists (select 1 from public.jobs j where j.id = run_jobs.job_id and j.user_id = (select auth.uid())))
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.job_runs r where r.id = run_jobs.run_id and r.user_id = (select auth.uid()))
    and exists (select 1 from public.jobs j where j.id = run_jobs.job_id and j.user_id = (select auth.uid())));

commit;
