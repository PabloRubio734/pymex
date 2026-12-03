-- Emulación mínima de Supabase Auth para PGlite (modo local y pruebas).
-- NO se despliega en Supabase.
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  is_anonymous boolean not null default true,
  email text,
  created_at timestamptz not null default now()
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
-- Igual que Supabase: todo objeto nuevo en "public" se concede por defecto a anon/authenticated.
-- Así las pruebas detectan tablas o funciones que una migración olvide proteger.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
