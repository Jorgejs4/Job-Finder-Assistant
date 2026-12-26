-- Estudio de CV: CV base, versiones de documentos y límite diario de Gemini.
-- Requiere 001_multitenant.sql. Se puede ejecutar más de una vez.

create table if not exists public.base_cvs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    content jsonb not null,
    confirmed_facts jsonb not null default '[]'::jsonb,
    photo_path text,
    source_path text,
    status text not null default 'draft' check (status in ('draft', 'confirmed', 'archived')),
    created_at timestamptz not null default timezone('utc', now()),
    updated_at timestamptz not null default timezone('utc', now()),
    unique (user_id, id)
);
create unique index if not exists idx_base_cvs_one_confirmed on public.base_cvs(user_id) where status = 'confirmed';
create unique index if not exists idx_base_cvs_one_draft on public.base_cvs(user_id) where status = 'draft';

create table if not exists public.job_documents (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    job_id uuid not null,
    kind text not null check (kind in ('cv', 'cover_letter')),
    version integer not null check (version > 0),
    language text not null check (language in ('es', 'en')),
    content jsonb not null,
    claims jsonb not null default '[]'::jsonb,
    missing_skills jsonb not null default '[]'::jsonb,
    origin text not null check (origin in ('gemini', 'adjust', 'edit', 'restore')),
    instruction text,
    parent_id uuid,
    base_cv_id uuid not null,
    offer_text text not null default '',
    created_at timestamptz not null default timezone('utc', now()),
    unique (user_id, job_id, kind, version),
    foreign key (user_id, job_id) references public.jobs(user_id, id) on delete cascade,
    foreign key (user_id, base_cv_id) references public.base_cvs(user_id, id)
);

create table if not exists public.ai_usage (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    operation text not null,
    outcome text not null default 'pending',
    created_at timestamptz not null default now()
);
create index if not exists idx_ai_usage_user_day on public.ai_usage(user_id, created_at desc);

drop trigger if exists set_base_cvs_updated_at on public.base_cvs;
create trigger set_base_cvs_updated_at before update on public.base_cvs
for each row execute function public.set_updated_at();

alter table public.base_cvs enable row level security;
alter table public.job_documents enable row level security;
alter table public.ai_usage enable row level security;

drop policy if exists base_cvs_owner on public.base_cvs;
create policy base_cvs_owner on public.base_cvs
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Las versiones son inmutables: no hay política de actualización ni de borrado.
drop policy if exists job_documents_select on public.job_documents;
create policy job_documents_select on public.job_documents
for select to authenticated using (user_id = auth.uid());
drop policy if exists job_documents_insert on public.job_documents;
create policy job_documents_insert on public.job_documents
for insert to authenticated with check (user_id = auth.uid());

-- El uso solo se escribe mediante las funciones de abajo.
drop policy if exists ai_usage_select on public.ai_usage;
create policy ai_usage_select on public.ai_usage
for select to authenticated using (user_id = auth.uid());

-- Supabase ya no concede permisos por defecto a las tablas nuevas.
revoke all on public.base_cvs, public.job_documents, public.ai_usage from anon, authenticated;
grant select, insert, update, delete on public.base_cvs to authenticated;
grant select, insert on public.job_documents to authenticated;
grant select on public.ai_usage to authenticated;

-- Hace vigente un borrador, archiva el anterior y conserva sus hechos confirmados.
create or replace function public.confirm_base_cv(p_id uuid)
returns public.base_cvs
language plpgsql
security invoker
set search_path = public
as $$
declare
    v_old public.base_cvs;
    v_new public.base_cvs;
begin
    perform pg_advisory_xact_lock(hashtextextended('base_cv:' || auth.uid()::text, 0));
    select * into v_new from public.base_cvs
     where id = p_id and user_id = auth.uid() and status = 'draft';
    if not found then
        raise exception 'borrador no encontrado' using errcode = 'P0002';
    end if;
    select * into v_old from public.base_cvs where user_id = auth.uid() and status = 'confirmed';
    if found then
        update public.base_cvs set status = 'archived' where id = v_old.id;
    end if;
    update public.base_cvs
       set status = 'confirmed',
           confirmed_facts = coalesce((
               select jsonb_agg(distinct fact)
               from jsonb_array_elements(v_new.confirmed_facts || coalesce(v_old.confirmed_facts, '[]'::jsonb)) fact
           ), '[]'::jsonb)
     where id = p_id
    returning * into v_new;
    if v_new.source_path is not null then
        update public.user_profiles set cv_path = v_new.source_path where id = auth.uid();
    end if;
    return v_new;
end;
$$;

-- Reserva una operación del día (UTC). Devuelve null si se ha alcanzado el límite.
create or replace function public.reserve_ai_usage(p_operation text, p_limit integer)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_id uuid;
begin
    if auth.uid() is null then
        raise exception 'no autenticado' using errcode = '28000';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('ai_usage:' || auth.uid()::text, 0));
    if (select count(*) from public.ai_usage
         where user_id = auth.uid()
           and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc') >= p_limit then
        return null;
    end if;
    insert into public.ai_usage(user_id, operation) values (auth.uid(), left(p_operation, 50)) returning id into v_id;
    return v_id;
end;
$$;

create or replace function public.finish_ai_usage(p_id uuid, p_outcome text)
returns void
language sql
security definer
set search_path = public
as $$
    update public.ai_usage set outcome = left(p_outcome, 50) where id = p_id and user_id = auth.uid();
$$;

revoke all on function public.confirm_base_cv(uuid) from public, anon;
revoke all on function public.reserve_ai_usage(text, integer) from public, anon;
revoke all on function public.finish_ai_usage(uuid, text) from public, anon;
grant execute on function public.confirm_base_cv(uuid) to authenticated;
grant execute on function public.reserve_ai_usage(text, integer) to authenticated;
grant execute on function public.finish_ai_usage(uuid, text) to authenticated;
