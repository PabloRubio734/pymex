// Carga las MISMAS migraciones que se despliegan en Supabase para correrlas en PGlite.
// El cron (pg_cron) no existe en PGlite; en local los cierres se generan al abrir la app.
import authStub from '../../../supabase/local/auth_stub.sql?raw'
import m1 from '../../../supabase/migrations/20261201000001_schema.sql?raw'
import m2 from '../../../supabase/migrations/20261201000002_functions.sql?raw'
import m3 from '../../../supabase/migrations/20261201000003_security.sql?raw'
import m5 from '../../../supabase/migrations/20261203000005_v2_recuperacion_sin_ia.sql?raw'
import m6 from '../../../supabase/migrations/20261203000006_fix_safeupdate.sql?raw'

/** Versión del esquema local y los scripts que la componen (en orden). */
export const SCHEMA_STEPS: Array<{ version: number; scripts: string[] }> = [
  { version: 1, scripts: [authStub, m1, m2, m3] },
  { version: 2, scripts: [m5] },
  { version: 3, scripts: [m6] },
]
export const SCHEMA_VERSION = SCHEMA_STEPS[SCHEMA_STEPS.length - 1].version
export const MIGRATIONS: string[] = SCHEMA_STEPS.flatMap((s) => s.scripts)
