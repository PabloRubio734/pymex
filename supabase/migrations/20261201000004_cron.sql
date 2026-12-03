-- =====================================================================
-- PYMEX · Cierre mensual automático
-- Día 1 de cada mes a las 00:05 hora de Bogotá (= 05:05 UTC; Colombia no
-- tiene horario de verano). pg_cron en Supabase evalúa en UTC.
-- Respaldo: la app llama ensure_closures() al abrir, por si el cron no corrió.
-- =====================================================================
create extension if not exists pg_cron;

select cron.schedule(
  'pymex-cierre-mensual',
  '5 5 1 * *',
  $$ select public.run_monthly_closures(); $$
);
