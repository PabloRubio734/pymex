-- =====================================================================
-- PYMEX · Esquema base
-- Toda la plata se guarda en pesos colombianos enteros (bigint, sin decimales).
-- Las fechas de negocio se calculan en America/Bogota.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------

-- Normaliza texto: minúsculas, sin tildes, solo letras/números y espacios simples.
-- Debe coincidir con normalizeText() en supabase/functions/_shared/normalize.ts
create or replace function public.pymex_normalize(p text)
returns text language sql immutable parallel safe as $$
  select btrim(regexp_replace(
    regexp_replace(
      translate(lower(coalesce(p, '')),
        'áàäâãéèëêíìïîóòöôõúùüûñç',
        'aaaaaeeeeiiiiooooouuuunc'),
      '[^a-z0-9]+', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

-- "Hoy" en Bogotá. pymex.today permite fijar la fecha en pruebas automatizadas.
create or replace function public.pymex_today()
returns date language sql stable as $$
  select coalesce(
    nullif(current_setting('pymex.today', true), '')::date,
    (now() at time zone 'America/Bogota')::date)
$$;

create or replace function public.pymex_day(p timestamptz)
returns date language sql stable as $$
  select (p at time zone 'America/Bogota')::date
$$;

create or replace function public.pymex_month_name(p date)
returns text language sql immutable as $$
  select (array['enero','febrero','marzo','abril','mayo','junio','julio',
                'agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from p)::int]
$$;

-- ---------------------------------------------------------------------
-- Tiendas y acceso
-- ---------------------------------------------------------------------

create table public.stores (
  id                    uuid primary key default gen_random_uuid(),
  nombre                text not null check (char_length(btrim(nombre)) between 2 and 80),
  localidad             text not null check (localidad in (
    'Usaquén','Chapinero','Santa Fe','San Cristóbal','Usme','Tunjuelito','Bosa',
    'Kennedy','Fontibón','Engativá','Suba','Barrios Unidos','Teusaquillo',
    'Los Mártires','Antonio Nariño','Puente Aranda','La Candelaria',
    'Rafael Uribe Uribe','Ciudad Bolívar','Sumapaz')),
  direccion             text not null check (char_length(btrim(direccion)) between 3 and 120),
  nombre_normalizado    text not null,
  direccion_normalizada text not null,
  tamano                text not null default 'mediana' check (tamano in ('pequena','mediana','grande')),
  plata_disponible      bigint check (plata_disponible is null or plata_disponible >= 0),
  import_mapping        jsonb,
  created_at            timestamptz not null default now()
);
create index stores_lookup_idx on public.stores (nombre_normalizado, localidad);

create table public.store_members (
  store_id   uuid not null references public.stores(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
create index store_members_user_idx on public.store_members (user_id);

-- Intentos de "Ya tengo una cuenta" (límite: 5 cada 10 minutos por dispositivo).
create table public.find_store_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid,
  ip         text,
  success    boolean not null default false,
  created_at timestamptz not null default now()
);
create index find_store_attempts_user_idx on public.find_store_attempts (user_id, created_at);
create index find_store_attempts_ip_idx on public.find_store_attempts (ip, created_at);

-- ---------------------------------------------------------------------
-- Catálogo e inventario
-- ---------------------------------------------------------------------

create table public.products (
  id                 uuid primary key default gen_random_uuid(),
  store_id           uuid not null references public.stores(id) on delete cascade,
  nombre             text not null check (char_length(btrim(nombre)) between 1 and 80),
  nombre_normalizado text not null,
  categoria          text not null default 'otros' check (categoria in
                       ('bebidas','mecato','dulces','lacteos','panaderia','abarrotes','aseo','otros')),
  costo              bigint not null check (costo >= 0),
  precio             bigint not null check (precio >= 0),
  stock              integer not null default 0 check (stock >= 0),   -- nunca negativo
  stock_minimo       integer not null default 5 check (stock_minimo >= 0),
  codigo_barras      text,
  fotos              text[] not null default '{}',
  activo             boolean not null default true,
  is_demo            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (store_id, nombre_normalizado)
);
create index products_store_idx on public.products (store_id);
create index products_barcode_idx on public.products (store_id, codigo_barras) where codigo_barras is not null;

create table public.purchases (
  id                  uuid primary key default gen_random_uuid(),
  store_id            uuid not null references public.stores(id) on delete cascade,
  product_id          uuid not null references public.products(id) on delete cascade,
  client_id           uuid,
  cantidad            integer not null check (cantidad > 0),
  costo_unitario      bigint not null check (costo_unitario >= 0),
  total               bigint not null,
  descontado_de_plata boolean not null default false,
  supplier_order_id   uuid,
  is_demo             boolean not null default false,
  created_at          timestamptz not null default now(),
  unique (store_id, client_id)
);
create index purchases_store_idx on public.purchases (store_id, created_at);

-- ---------------------------------------------------------------------
-- Ventas
-- ---------------------------------------------------------------------

create table public.imports (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.stores(id) on delete cascade,
  archivo        text not null,
  filas_leidas   integer not null default 0,
  actualizadas   integer not null default 0,
  duplicadas     integer not null default 0,
  con_error      integer not null default 0,
  anuladas       integer not null default 0,
  devoluciones   integer not null default 0,
  created_at     timestamptz not null default now()
);
create index imports_store_idx on public.imports (store_id);

create table public.sales (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references public.stores(id) on delete cascade,
  client_id     uuid,                       -- idempotencia: evita ventas duplicadas
  fingerprint   text,                       -- huella de fila importada
  source        text not null default 'rapida'
                  check (source in ('rapida','escaner','importacion','cierre_dia','pos')),
  total         bigint not null default 0,  -- negativo en devoluciones
  costo_total   bigint not null default 0,
  import_id     uuid references public.imports(id) on delete set null,
  is_demo       boolean not null default false,
  created_at    timestamptz not null default now(),  -- momento de la venta
  registered_at timestamptz not null default now(),
  unique (store_id, client_id),
  unique (store_id, fingerprint)
);
create index sales_store_created_idx on public.sales (store_id, created_at);

create table public.sale_items (
  id             uuid primary key default gen_random_uuid(),
  sale_id        uuid not null references public.sales(id) on delete cascade,
  store_id       uuid not null references public.stores(id) on delete cascade,
  product_id     uuid not null references public.products(id) on delete restrict,
  cantidad       integer not null check (cantidad <> 0),
  precio_unitario bigint not null,   -- precio del momento
  costo_unitario  bigint not null,   -- costo del momento
  subtotal       bigint not null
);
create index sale_items_product_idx on public.sale_items (product_id);
create index sale_items_sale_idx on public.sale_items (sale_id);

-- ---------------------------------------------------------------------
-- Cierres, avisos, proveedores, publicidad
-- ---------------------------------------------------------------------

create table public.monthly_closures (
  id                  uuid primary key default gen_random_uuid(),
  store_id            uuid not null references public.stores(id) on delete cascade,
  mes                 date not null check (extract(day from mes) = 1),
  ventas              bigint not null,
  ganancia            bigint not null,
  margen              numeric(6,1) not null,
  ventas_mes_anterior bigint,
  variacion_pct       numeric(8,1),
  inversion           bigint not null,
  mejor_dia           date,
  mejor_dia_ventas    bigint,
  ticket_promedio     bigint not null,
  num_ventas          integer not null,
  top_productos       jsonb not null default '[]',
  sin_salida          jsonb not null default '[]',
  por_categoria       jsonb not null default '[]',
  resumen_ia          text,
  created_at          timestamptz not null default now(),
  unique (store_id, mes)
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.stores(id) on delete cascade,
  tipo       text not null,
  titulo     text not null,
  cuerpo     text,
  link       text,
  leida      boolean not null default false,
  dedupe_key text,
  created_at timestamptz not null default now(),
  unique (store_id, dedupe_key)
);
create index notifications_store_idx on public.notifications (store_id, created_at desc);

create table public.suppliers (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.stores(id) on delete cascade,
  nombre     text not null check (char_length(btrim(nombre)) between 2 and 60),
  whatsapp   text not null check (whatsapp ~ '^57[0-9]{10}$'),
  categorias text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index suppliers_store_idx on public.suppliers (store_id);

create table public.supplier_orders (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  client_id   uuid,
  productos   jsonb not null,            -- [{product_id, nombre, cantidad, costo_unitario}]
  total       bigint not null check (total >= 0),
  comision    bigint not null,           -- 2 % del total, a cargo del distribuidor
  estado      text not null default 'enviado' check (estado in ('enviado','recibido','cancelado')),
  mensaje     text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (store_id, client_id)
);
create index supplier_orders_store_idx on public.supplier_orders (store_id, created_at desc);

-- Espacio publicitario de marcas: SIEMPRE separado del pedido recomendado.
create table public.sponsored_promos (
  id                 uuid primary key default gen_random_uuid(),
  marca              text not null,
  producto           text not null,
  texto              text not null,
  categoria_objetivo text check (categoria_objetivo in
                       ('bebidas','mecato','dulces','lacteos','panaderia','abarrotes','aseo','otros')),
  activa             boolean not null default true,
  created_at         timestamptz not null default now()
);
