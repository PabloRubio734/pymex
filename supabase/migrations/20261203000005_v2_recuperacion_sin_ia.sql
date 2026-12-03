-- =====================================================================
-- PYMEX v2
--  1. Se elimina todo lo relacionado con IA.
--  2. Recuperación de tienda con CÓDIGO DE RECUPERACIÓN (ya no basta con
--     nombre + dirección, que son datos visibles en el letrero).
--  3. Historial de ventas, anulación de ventas y resumen por período.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Sin IA
-- ---------------------------------------------------------------------
drop function if exists public.advisor_context(uuid, text, date);
drop function if exists public.save_closure_ai(uuid, date, text);
alter table public.monthly_closures drop column if exists resumen_ia;

-- El cierre ya no guarda texto de IA.
create or replace function public._build_closure(p_store uuid, p_mes date)
returns public.monthly_closures language plpgsql security definer set search_path = public as $$
declare
  v_ini date := date_trunc('month', p_mes)::date;
  v_fin date := (date_trunc('month', p_mes) + interval '1 month')::date;
  v monthly_closures; v_prev bigint;
begin
  select coalesce(sum(total), 0) into v_prev from sales
   where store_id = p_store and pymex_day(created_at) >= (v_ini - interval '1 month')::date
     and pymex_day(created_at) < v_ini;

  insert into monthly_closures (store_id, mes, ventas, ganancia, margen, ventas_mes_anterior, variacion_pct,
    inversion, mejor_dia, mejor_dia_ventas, ticket_promedio, num_ventas, top_productos, sin_salida, por_categoria)
  select p_store, v_ini, m.ventas, m.ganancia,
         case when m.ventas > 0 then round(m.ganancia * 100.0 / m.ventas, 1) else 0 end,
         v_prev,
         case when v_prev > 0 then round((m.ventas - v_prev) * 100.0 / v_prev, 1) end,
         (select coalesce(sum(total), 0) from purchases
           where store_id = p_store and pymex_day(created_at) >= v_ini and pymex_day(created_at) < v_fin),
         bd.d, bd.v,
         case when m.n > 0 then round(m.ventas::numeric / m.n)::bigint else 0 end,
         m.n,
         coalesce((select jsonb_agg(t order by t.unidades desc) from (
            select p.id as product_id, p.nombre, p.categoria, sum(i.cantidad)::int as unidades,
                   sum(i.subtotal)::bigint as ventas
            from sale_items i join sales s on s.id = i.sale_id join products p on p.id = i.product_id
            where s.store_id = p_store and pymex_day(s.created_at) >= v_ini and pymex_day(s.created_at) < v_fin
            group by p.id having sum(i.cantidad) > 0 order by sum(i.cantidad) desc limit 5) t), '[]'::jsonb),
         coalesce((select jsonb_agg(z order by z.stock desc) from (
            select p.id as product_id, p.nombre, p.categoria, p.stock
            from products p
            where p.store_id = p_store and p.activo and p.created_at < v_fin
              and not exists (select 1 from sale_items i join sales s on s.id = i.sale_id
                              where i.product_id = p.id and i.cantidad > 0
                                and pymex_day(s.created_at) >= v_ini and pymex_day(s.created_at) < v_fin)
            order by p.stock desc limit 10) z), '[]'::jsonb),
         coalesce((select jsonb_agg(c order by c.ventas desc) from (
            select p.categoria, sum(i.subtotal)::bigint as ventas, sum(i.cantidad)::int as unidades
            from sale_items i join sales s on s.id = i.sale_id join products p on p.id = i.product_id
            where s.store_id = p_store and pymex_day(s.created_at) >= v_ini and pymex_day(s.created_at) < v_fin
            group by p.categoria) c), '[]'::jsonb)
  from (
    select coalesce(sum(total), 0)::bigint as ventas, coalesce(sum(total - costo_total), 0)::bigint as ganancia,
           (count(*) filter (where total > 0))::int as n
    from sales where store_id = p_store and pymex_day(created_at) >= v_ini and pymex_day(created_at) < v_fin
  ) m
  left join lateral (
    select pymex_day(created_at) as d, sum(total)::bigint as v from sales
    where store_id = p_store and pymex_day(created_at) >= v_ini and pymex_day(created_at) < v_fin
    group by 1 order by 2 desc, 1 limit 1
  ) bd on true
  on conflict (store_id, mes) do update set
    ventas = excluded.ventas, ganancia = excluded.ganancia, margen = excluded.margen,
    ventas_mes_anterior = excluded.ventas_mes_anterior, variacion_pct = excluded.variacion_pct,
    inversion = excluded.inversion, mejor_dia = excluded.mejor_dia, mejor_dia_ventas = excluded.mejor_dia_ventas,
    ticket_promedio = excluded.ticket_promedio, num_ventas = excluded.num_ventas,
    top_productos = excluded.top_productos, sin_salida = excluded.sin_salida,
    por_categoria = excluded.por_categoria, created_at = now()
  returning * into v;

  -- Aviso "Se acabó [mes]" solo para el último mes cerrado (no para meses viejos).
  if v_ini = (date_trunc('month', pymex_today()) - interval '1 month')::date then
    insert into notifications (store_id, tipo, titulo, cuerpo, link, dedupe_key)
    values (p_store, 'cierre', 'Se acabó ' || pymex_month_name(v_ini),
            'Mira cómo te fue en ' || pymex_month_name(v_ini) || ' y qué hacer este mes.',
            '/cierres?mes=' || to_char(v_ini, 'YYYY-MM'), 'cierre-' || to_char(v_ini, 'YYYY-MM'))
    on conflict (store_id, dedupe_key) do nothing;
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 2. Código de recuperación
--    Formato XXXX-XXXX con 32 símbolos sin confusiones (sin I, O, 0, 1): 40 bits.
--    Se guarda solo un hash SHA-256 con sal por tienda, en una tabla sin acceso
--    para usuarios. El código se muestra una sola vez.
-- ---------------------------------------------------------------------
create table public.store_recovery (
  store_id        uuid primary key references public.stores(id) on delete cascade,
  salt            text not null,
  code_hash       text not null,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now()
);
alter table public.store_recovery enable row level security;  -- sin políticas: nadie la lee

create or replace function public._recovery_alphabet()
returns text language sql immutable as $$ select 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' $$;

create or replace function public._normalize_recovery_code(p text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

create or replace function public._hash_recovery(p_salt text, p_code text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(p_salt || ':' || public._normalize_recovery_code(p_code), 'UTF8')), 'hex')
$$;

-- Genera un código nuevo para la tienda y devuelve el texto plano (única vez que existe).
create or replace function public._issue_recovery_code(p_store uuid)
returns text language plpgsql volatile security definer set search_path = public as $$
declare v_code text := ''; v_salt text; i int; v_byte int;
begin
  for i in 1..8 loop
    -- primer byte de un UUID v4 (aleatorio criptográfico); 256 es múltiplo de 32: sin sesgo
    v_byte := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 2))::bit(8)::int;
    v_code := v_code || substr(_recovery_alphabet(), (v_byte % 32) + 1, 1);
  end loop;
  v_salt := replace(gen_random_uuid()::text, '-', '');
  insert into store_recovery (store_id, salt, code_hash)
  values (p_store, v_salt, _hash_recovery(v_salt, v_code))
  on conflict (store_id) do update
    set salt = excluded.salt, code_hash = excluded.code_hash,
        failed_attempts = 0, locked_until = null, updated_at = now();
  return substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4);
end $$;

-- Registro: igual que antes, pero devuelve además el código de recuperación.
create or replace function public.create_store(p_nombre text, p_localidad text, p_direccion text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v stores;
begin
  if auth.uid() is null then raise exception 'NO_AUTH' using errcode = '28000'; end if;
  insert into stores (nombre, localidad, direccion, nombre_normalizado, direccion_normalizada)
  values (btrim(p_nombre), p_localidad, btrim(p_direccion),
          pymex_normalize(p_nombre), pymex_normalize(p_direccion))
  returning * into v;
  insert into store_members (store_id, user_id) values (v.id, auth.uid());
  return store_json(v) || jsonb_build_object('recovery_code', _issue_recovery_code(v.id));
end $$;

-- Un miembro puede generar un código nuevo (el anterior deja de servir).
create or replace function public.regenerate_recovery_code(p_store uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return _issue_recovery_code(p_store);
end $$;

-- Solo para la Edge Function recover-store (service_role) y el modo local.
-- Busca por nombre + localidad y verifica el código. Tras 10 intentos fallidos
-- la recuperación de esa tienda se bloquea 1 hora (frena ataques dirigidos
-- desde muchos celulares o IPs).
create or replace function public.recover_store(p_nombre text, p_localidad text, p_code text, p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare r record; v stores; v_locked boolean := false; v_candidates int := 0;
begin
  if char_length(_normalize_recovery_code(p_code)) <> 8 then
    return jsonb_build_object('error', 'CODIGO_INVALIDO');
  end if;
  for r in
    select s.id, sr.salt, sr.code_hash, sr.locked_until
    from stores s join store_recovery sr on sr.store_id = s.id
    where s.nombre_normalizado = pymex_normalize(p_nombre) and s.localidad = p_localidad
    for update of sr
  loop
    v_candidates := v_candidates + 1;
    if r.locked_until is not null and r.locked_until > now() then
      v_locked := true;
      continue;
    end if;
    if _hash_recovery(r.salt, p_code) = r.code_hash then
      update store_recovery set failed_attempts = 0, locked_until = null, updated_at = now() where store_id = r.id;
      insert into store_members (store_id, user_id) values (r.id, p_user) on conflict do nothing;
      insert into notifications (store_id, tipo, titulo, cuerpo)
      values (r.id, 'seguridad', 'Un celular nuevo entró a tu tienda',
              'Se usó tu código de recuperación. Si no fuiste tú, genera un código nuevo en Más → Código de recuperación.');
      select * into v from stores where id = r.id;
      return jsonb_build_object('store', store_json(v));
    end if;
  end loop;

  -- Fallo: suma intento a cada tienda candidata no bloqueada.
  update store_recovery sr set
    failed_attempts = case when sr.locked_until is not null and sr.locked_until <= now() then 1 else sr.failed_attempts + 1 end,
    locked_until = case
      when (case when sr.locked_until is not null and sr.locked_until <= now() then 1 else sr.failed_attempts + 1 end) >= 10
      then now() + interval '1 hour' else null end,
    updated_at = now()
  from stores s
  where s.id = sr.store_id and s.nombre_normalizado = pymex_normalize(p_nombre) and s.localidad = p_localidad
    and (sr.locked_until is null or sr.locked_until <= now());

  return jsonb_build_object('error', case when v_locked then 'BLOQUEADA' else 'NO_COINCIDE' end);
end $$;

-- La recuperación por datos públicos queda eliminada.
drop function if exists public.find_store_candidates(text, text);
drop function if exists public.link_store_member(uuid, uuid);

-- ---------------------------------------------------------------------
-- 3a. Anulación de ventas (devuelve el inventario y deja registro)
-- ---------------------------------------------------------------------
create table public.voided_sales (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.stores(id) on delete cascade,
  sale_id    uuid not null,
  client_id  uuid,
  total      bigint not null,
  items      jsonb not null,
  sold_at    timestamptz not null,
  voided_at  timestamptz not null default now(),
  voided_by  uuid
);
create index voided_sales_store_idx on public.voided_sales (store_id, voided_at desc);
create unique index voided_sales_client_idx on public.voided_sales (store_id, client_id) where client_id is not null;
alter table public.voided_sales enable row level security;
create policy voided_sales_select on public.voided_sales for select to authenticated
  using (public.is_member(store_id));

create or replace function public.void_sale(p_store uuid, p_sale uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v sales; v_items jsonb; r record;
begin
  perform assert_member(p_store);
  select * into v from sales where id = p_sale and store_id = p_store for update;
  if not found then raise exception 'VENTA_NO_EXISTE'; end if;
  if v.source = 'importacion' then raise exception 'VENTA_IMPORTADA'; end if;

  select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'nombre', p.nombre, 'cantidad', i.cantidad,
                                      'precio_unitario', i.precio_unitario))
    into v_items
  from sale_items i join products p on p.id = i.product_id where i.sale_id = p_sale;

  -- devuelve el inventario (bloqueo en orden estable)
  for r in select product_id, sum(cantidad)::int as qty from sale_items where sale_id = p_sale group by 1 order by 1 loop
    update products set stock = stock + r.qty, updated_at = now() where id = r.product_id and stock + r.qty >= 0;
    if not found then raise exception 'STOCK_NEGATIVO'; end if;
  end loop;

  insert into voided_sales (store_id, sale_id, client_id, total, items, sold_at, voided_by)
  values (p_store, p_sale, v.client_id, v.total, coalesce(v_items, '[]'::jsonb), v.created_at, auth.uid());
  delete from sales where id = p_sale;  -- sale_items se borran en cascada
  return jsonb_build_object('sale_id', p_sale, 'total', v.total);
end $$;

-- register_sale: igual que v1 + una venta anulada no "revive" si se reintenta su envío.
create or replace function public.register_sale(
  p_store uuid, p_client_id uuid, p_items jsonb,
  p_source text default 'rapida', p_sold_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_sale uuid; v_total bigint := 0; v_cost bigint := 0; r record; v_p products;
  v_existing sales;
begin
  perform assert_member(p_store);
  if p_client_id is null then raise exception 'CLIENT_ID_REQUERIDO'; end if;

  select * into v_existing from sales where store_id = p_store and client_id = p_client_id;
  if found then
    return jsonb_build_object('sale_id', v_existing.id, 'total', v_existing.total, 'duplicate', true);
  end if;
  if exists (select 1 from voided_sales where store_id = p_store and client_id = p_client_id) then
    return jsonb_build_object('sale_id', null, 'total', 0, 'duplicate', true, 'voided', true);
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VENTA_VACIA';
  end if;
  if p_source not in ('rapida','escaner','cierre_dia','pos') then
    raise exception 'ORIGEN_INVALIDO';
  end if;

  insert into sales (store_id, client_id, source, created_at)
  values (p_store, p_client_id, p_source, least(coalesce(p_sold_at, now()), now()))
  returning id into v_sale;

  for r in
    select (e->>'product_id')::uuid as pid, sum((e->>'quantity')::int)::int as qty
    from jsonb_array_elements(p_items) e
    group by 1 order by 1
  loop
    if r.qty is null or r.qty <= 0 then raise exception 'CANTIDAD_INVALIDA'; end if;
    select * into v_p from products where id = r.pid and store_id = p_store for update;
    if not found then raise exception 'PRODUCTO_NO_EXISTE'; end if;
    if v_p.stock < r.qty then
      raise exception 'STOCK_INSUFICIENTE: % (quedan %)', v_p.nombre, v_p.stock;
    end if;
    update products set stock = stock - r.qty, updated_at = now() where id = r.pid;
    insert into sale_items (sale_id, store_id, product_id, cantidad, precio_unitario, costo_unitario, subtotal)
    values (v_sale, p_store, r.pid, r.qty, v_p.precio, v_p.costo, v_p.precio * r.qty);
    v_total := v_total + v_p.precio * r.qty;
    v_cost := v_cost + v_p.costo * r.qty;
  end loop;

  update sales set total = v_total, costo_total = v_cost where id = v_sale;
  return jsonb_build_object('sale_id', v_sale, 'total', v_total, 'duplicate', false);
exception when unique_violation then
  select * into v_existing from sales where store_id = p_store and client_id = p_client_id;
  if found then
    return jsonb_build_object('sale_id', v_existing.id, 'total', v_existing.total, 'duplicate', true);
  end if;
  raise;
end $$;

-- ---------------------------------------------------------------------
-- 3b. Historial de ventas (paginado por fecha) y resumen por período
-- ---------------------------------------------------------------------
create or replace function public.sales_history(p_store uuid, p_before timestamptz default null, p_limit int default 40)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((
    select jsonb_agg(x order by x.created_at desc) from (
      select s.id, s.total, s.costo_total, s.source, s.created_at, pymex_day(s.created_at) as dia,
        (select jsonb_agg(jsonb_build_object('nombre', p.nombre, 'cantidad', i.cantidad, 'categoria', p.categoria,
                                             'precio_unitario', i.precio_unitario) order by p.nombre)
           from sale_items i join products p on p.id = i.product_id where i.sale_id = s.id) as items
      from sales s
      where s.store_id = p_store and (p_before is null or s.created_at < p_before)
      order by s.created_at desc
      limit least(greatest(p_limit, 1), 100)
    ) x), '[]'::jsonb);
end $$;

-- p_period: 'hoy' | 'semana' (últimos 7 días) | 'mes' (mes en curso)
-- Compara con el período anterior de la misma duración (al mismo punto).
create or replace function public.period_summary(p_store uuid, p_period text default 'hoy')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := pymex_today(); v_ini date; v_fin date; v_pini date; v_pfin date;
  v_ventas bigint; v_ganancia bigint; v_num int; v_prev bigint;
begin
  perform assert_member(p_store);
  if p_period = 'semana' then
    v_ini := v_today - 6; v_fin := v_today; v_pini := v_today - 13; v_pfin := v_today - 7;
  elsif p_period = 'mes' then
    v_ini := date_trunc('month', v_today)::date; v_fin := v_today;
    v_pini := (v_ini - interval '1 month')::date;
    v_pfin := least((v_pini + (v_today - v_ini))::date, (v_ini - 1));
  else
    v_ini := v_today; v_fin := v_today; v_pini := v_today - 1; v_pfin := v_today - 1;
  end if;

  select coalesce(sum(total), 0), coalesce(sum(total - costo_total), 0), count(*) filter (where total > 0)
    into v_ventas, v_ganancia, v_num
  from sales where store_id = p_store and pymex_day(created_at) between v_ini and v_fin;

  select coalesce(sum(total), 0) into v_prev
  from sales where store_id = p_store and pymex_day(created_at) between v_pini and v_pfin;

  return jsonb_build_object(
    'periodo', coalesce(nullif(p_period, ''), 'hoy'), 'desde', v_ini, 'hasta', v_fin,
    'ventas', v_ventas, 'ganancia', v_ganancia, 'num_ventas', v_num,
    'ticket_promedio', case when v_num > 0 then round(v_ventas::numeric / v_num)::bigint else 0 end,
    'margen', case when v_ventas > 0 then round(v_ganancia * 100.0 / v_ventas, 1) else 0 end,
    'ventas_anterior', v_prev);
end $$;

-- ---------------------------------------------------------------------
-- Privilegios (Supabase concede por defecto todo lo nuevo a anon/authenticated)
-- ---------------------------------------------------------------------
revoke all on public.store_recovery, public.voided_sales from anon, authenticated;
grant select on public.voided_sales to authenticated;

revoke execute on function
  public._recovery_alphabet(), public._normalize_recovery_code(text), public._hash_recovery(text, text),
  public._issue_recovery_code(uuid), public.create_store(text, text, text),
  public.regenerate_recovery_code(uuid), public.recover_store(text, text, text, uuid),
  public.void_sale(uuid, uuid), public.register_sale(uuid, uuid, jsonb, text, timestamptz),
  public.sales_history(uuid, timestamptz, int), public.period_summary(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.create_store(text, text, text), public.regenerate_recovery_code(uuid),
  public.void_sale(uuid, uuid), public.register_sale(uuid, uuid, jsonb, text, timestamptz),
  public.sales_history(uuid, timestamptz, int), public.period_summary(uuid, text)
to authenticated;

grant execute on function public.recover_store(text, text, text, uuid) to service_role;
