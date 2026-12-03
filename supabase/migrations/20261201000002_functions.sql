-- =====================================================================
-- PYMEX · Lógica de negocio (fuente de verdad)
-- Las funciones de escritura son SECURITY DEFINER y verifican pertenencia
-- con assert_member(); el rol "authenticated" no puede escribir tablas
-- directamente (ver migración de seguridad).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Acceso
-- ---------------------------------------------------------------------

create or replace function public.is_member(p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from store_members where store_id = p_store and user_id = auth.uid())
$$;

create or replace function public.assert_member(p_store uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'NO_AUTH' using errcode = '28000';
  end if;
  if not exists (select 1 from store_members where store_id = p_store and user_id = auth.uid()) then
    raise exception 'NO_ACCESS' using errcode = '42501';
  end if;
end $$;

create or replace function public.store_json(s public.stores)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', s.id, 'nombre', s.nombre, 'localidad', s.localidad, 'direccion', s.direccion,
    'tamano', s.tamano, 'plata_disponible', s.plata_disponible,
    'import_mapping', s.import_mapping, 'created_at', s.created_at)
$$;

create or replace function public.my_stores()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(store_json(s) order by s.created_at), '[]'::jsonb)
  from stores s join store_members m on m.store_id = s.id
  where m.user_id = auth.uid()
$$;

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
  return store_json(v);
end $$;

-- Solo para la edge function find-store (service_role): candidatos por nombre y localidad.
create or replace function public.find_store_candidates(p_nombre_normalizado text, p_localidad text)
returns table (id uuid, direccion text) language sql stable security definer set search_path = public as $$
  select s.id, s.direccion from stores s
  where s.nombre_normalizado = p_nombre_normalizado and s.localidad = p_localidad
  limit 20
$$;

-- Solo para find-store (service_role): vincula un dispositivo/usuario a una tienda.
create or replace function public.link_store_member(p_store uuid, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v stores;
begin
  insert into store_members (store_id, user_id) values (p_store, p_user) on conflict do nothing;
  insert into notifications (store_id, tipo, titulo, cuerpo)
  values (p_store, 'seguridad', 'Un celular nuevo entró a tu tienda',
          'Alguien escribió el nombre, la localidad y la dirección de tu tienda desde otro celular.');
  select * into v from stores where id = p_store;
  return store_json(v);
end $$;

create or replace function public.update_store_settings(
  p_store uuid, p_tamano text default null, p_plata_disponible bigint default null,
  p_import_mapping jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v stores;
begin
  perform assert_member(p_store);
  if p_plata_disponible is not null and p_plata_disponible < 0 then
    raise exception 'PLATA_INVALIDA';
  end if;
  update stores set
    tamano = coalesce(p_tamano, tamano),
    plata_disponible = coalesce(p_plata_disponible, plata_disponible),
    import_mapping = coalesce(p_import_mapping, import_mapping)
  where id = p_store returning * into v;
  return store_json(v);
end $$;

-- ---------------------------------------------------------------------
-- Productos e inventario
-- ---------------------------------------------------------------------

create or replace function public.product_json(p public.products)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', p.id, 'nombre', p.nombre, 'categoria', p.categoria, 'costo', p.costo,
    'precio', p.precio, 'stock', p.stock, 'stock_minimo', p.stock_minimo,
    'codigo_barras', p.codigo_barras, 'fotos', to_jsonb(p.fotos), 'activo', p.activo,
    'is_demo', p.is_demo, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

create or replace function public.list_products(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((
    select jsonb_agg(product_json(p) order by p.nombre_normalizado)
    from products p where p.store_id = p_store and p.activo), '[]'::jsonb);
end $$;

-- Agregar producto / registrar compra.
-- Si ya existe (mismo nombre normalizado) suma unidades y recalcula costo por promedio ponderado.
create or replace function public.add_product_purchase(
  p_store uuid, p_client_id uuid, p_nombre text, p_costo bigint, p_precio bigint,
  p_cantidad integer, p_categoria text default 'otros', p_codigo_barras text default null,
  p_descontar boolean default false, p_supplier_order uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_prod products; v_created boolean := false; v_total bigint; v_norm text;
  v_store stores; v_existing uuid;
begin
  perform assert_member(p_store);
  if p_costo is null or p_costo < 0 then raise exception 'COSTO_INVALIDO'; end if;
  if p_precio is null or p_precio < 0 then raise exception 'PRECIO_INVALIDO'; end if;
  if p_cantidad is null or p_cantidad < 0 then raise exception 'CANTIDAD_INVALIDA'; end if;
  v_norm := pymex_normalize(p_nombre);
  if v_norm = '' then raise exception 'NOMBRE_INVALIDO'; end if;

  -- Idempotencia (cola offline): si esta compra ya se aplicó, no se repite.
  if p_client_id is not null then
    select product_id into v_existing from purchases where store_id = p_store and client_id = p_client_id;
    if v_existing is not null then
      select * into v_prod from products where id = v_existing;
      return jsonb_build_object('product', product_json(v_prod), 'created', false, 'duplicate', true);
    end if;
  end if;

  select * into v_prod from products
   where store_id = p_store and nombre_normalizado = v_norm for update;

  if not found then
    insert into products (store_id, nombre, nombre_normalizado, categoria, costo, precio, stock, codigo_barras)
    values (p_store, btrim(p_nombre), v_norm, coalesce(p_categoria, 'otros'), p_costo, p_precio,
            p_cantidad, nullif(btrim(coalesce(p_codigo_barras, '')), ''))
    returning * into v_prod;
    v_created := true;
  else
    update products set
      costo = case when stock + p_cantidad > 0
                   then round((stock::numeric * costo + p_cantidad::numeric * p_costo) / (stock + p_cantidad))::bigint
                   else p_costo end,
      precio = p_precio,
      stock = stock + p_cantidad,
      activo = true,
      categoria = case when p_categoria is not null and p_categoria <> 'otros' then p_categoria else categoria end,
      codigo_barras = coalesce(nullif(btrim(coalesce(p_codigo_barras, '')), ''), codigo_barras),
      updated_at = now()
    where id = v_prod.id returning * into v_prod;
  end if;

  v_total := p_costo * p_cantidad;
  if p_cantidad > 0 then
    insert into purchases (store_id, product_id, client_id, cantidad, costo_unitario, total,
                           descontado_de_plata, supplier_order_id)
    values (p_store, v_prod.id, p_client_id, p_cantidad, p_costo, v_total, p_descontar, p_supplier_order);
  end if;

  if p_descontar and v_total > 0 then
    update stores set plata_disponible = greatest(0, coalesce(plata_disponible, 0) - v_total)
    where id = p_store;
  end if;

  select * into v_store from stores where id = p_store;
  return jsonb_build_object('product', product_json(v_prod), 'created', v_created,
                            'plata_disponible', v_store.plata_disponible);
end $$;

create or replace function public.adjust_stock(p_store uuid, p_product uuid, p_delta integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v products;
begin
  perform assert_member(p_store);
  update products set stock = stock + p_delta, updated_at = now()
   where id = p_product and store_id = p_store and stock + p_delta >= 0
  returning * into v;
  if not found then
    if exists (select 1 from products where id = p_product and store_id = p_store) then
      raise exception 'STOCK_NEGATIVO';
    end if;
    raise exception 'PRODUCTO_NO_EXISTE';
  end if;
  return product_json(v);
end $$;

create or replace function public.update_product(
  p_store uuid, p_product uuid, p_nombre text default null, p_categoria text default null,
  p_costo bigint default null, p_precio bigint default null, p_stock_minimo integer default null,
  p_codigo_barras text default null, p_fotos text[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v products;
begin
  perform assert_member(p_store);
  update products set
    nombre = coalesce(nullif(btrim(p_nombre), ''), nombre),
    nombre_normalizado = coalesce(nullif(pymex_normalize(p_nombre), ''), nombre_normalizado),
    categoria = coalesce(p_categoria, categoria),
    costo = coalesce(p_costo, costo),
    precio = coalesce(p_precio, precio),
    stock_minimo = coalesce(p_stock_minimo, stock_minimo),
    codigo_barras = case when p_codigo_barras is null then codigo_barras
                         else nullif(btrim(p_codigo_barras), '') end,
    fotos = coalesce(p_fotos, fotos),
    updated_at = now()
  where id = p_product and store_id = p_store returning * into v;
  if not found then raise exception 'PRODUCTO_NO_EXISTE'; end if;
  return product_json(v);
end $$;

-- Quita el producto del catálogo. Si tiene ventas se archiva (se conserva la historia).
create or replace function public.archive_product(p_store uuid, p_product uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  if exists (select 1 from sale_items where product_id = p_product) then
    update products set activo = false, updated_at = now() where id = p_product and store_id = p_store;
  else
    delete from products where id = p_product and store_id = p_store;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Ventas
-- ---------------------------------------------------------------------

-- Registra una venta de uno o varios productos en UNA transacción.
-- p_items: [{"product_id": uuid, "quantity": int}]
-- Idempotente por p_client_id (reintentos y cola offline no duplican).
-- Nunca deja stock negativo: si falta stock se aborta toda la venta.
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

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VENTA_VACIA';
  end if;
  if p_source not in ('rapida','escaner','cierre_dia','pos') then
    raise exception 'ORIGEN_INVALIDO';
  end if;

  insert into sales (store_id, client_id, source, created_at)
  values (p_store, p_client_id, p_source, least(coalesce(p_sold_at, now()), now()))
  returning id into v_sale;

  -- Agrupa por producto y bloquea en orden estable (evita interbloqueos).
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
  -- Dos envíos simultáneos con el mismo client_id: devuelve la venta existente.
  select * into v_existing from sales where store_id = p_store and client_id = p_client_id;
  if found then
    return jsonb_build_object('sale_id', v_existing.id, 'total', v_existing.total, 'duplicate', true);
  end if;
  raise;
end $$;

create or replace function public.recent_sales(p_store uuid, p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((
    select jsonb_agg(x order by x.created_at desc) from (
      select s.id, s.total, s.source, s.created_at,
        (select jsonb_agg(jsonb_build_object('nombre', p.nombre, 'cantidad', i.cantidad, 'categoria', p.categoria))
           from sale_items i join products p on p.id = i.product_id where i.sale_id = s.id) as items
      from sales s where s.store_id = p_store
      order by s.created_at desc limit least(p_limit, 100)
    ) x), '[]'::jsonb);
end $$;

-- Resumen de "Hoy".
create or replace function public.today_summary(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := pymex_today();
  v_ventas bigint; v_ganancia bigint; v_num int; v_ayer bigint; v_has_products boolean;
  v_has_sales boolean; v_has_demo boolean;
begin
  perform assert_member(p_store);
  select coalesce(sum(total), 0), coalesce(sum(total - costo_total), 0), count(*) filter (where total > 0)
    into v_ventas, v_ganancia, v_num
  from sales where store_id = p_store and pymex_day(created_at) = v_today;

  select coalesce(sum(total), 0) into v_ayer
  from sales where store_id = p_store and pymex_day(created_at) = v_today - 1;

  select exists (select 1 from products where store_id = p_store and activo) into v_has_products;
  select exists (select 1 from sales where store_id = p_store) into v_has_sales;
  select exists (select 1 from products where store_id = p_store and is_demo) into v_has_demo;

  return jsonb_build_object(
    'fecha', v_today, 'ventas', v_ventas, 'ganancia', v_ganancia, 'num_ventas', v_num,
    'ventas_ayer', v_ayer,
    'has_products', v_has_products, 'has_sales', v_has_sales, 'has_demo', v_has_demo,
    'poco_stock', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'stock', p.stock,
                                          'stock_minimo', p.stock_minimo, 'categoria', p.categoria)
                       order by p.stock, p.nombre)
      from products p where p.store_id = p_store and p.activo and p.stock <= p.stock_minimo), '[]'::jsonb),
    'avisos', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'tipo', n.tipo, 'titulo', n.titulo,
                                          'cuerpo', n.cuerpo, 'link', n.link, 'created_at', n.created_at)
                       order by n.created_at desc)
      from notifications n where n.store_id = p_store and not n.leida), '[]'::jsonb)
  );
end $$;

create or replace function public.mark_notification_read(p_store uuid, p_notification uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  update notifications set leida = true where id = p_notification and store_id = p_store;
end $$;

-- ---------------------------------------------------------------------
-- Estadísticas por producto (base del radar y del pedido)
-- ---------------------------------------------------------------------

create or replace function public.product_stats(p_store uuid)
returns table (
  product_id uuid, nombre text, categoria text, costo bigint, precio bigint, stock int,
  unidades_30 bigint, dias_historial int, tasa_diaria numeric, ultima_venta date, dias_sin_venta int
) language sql stable security definer set search_path = public as $$
  with hoy as (select pymex_today() as d),
  primera as (
    select min(pymex_day(s.created_at)) as d from sales s
    where s.store_id = p_store and s.total > 0
  ),
  dias as (
    -- días con historial dentro de la ventana de 30 días, mínimo 7
    select greatest(7, least(30, coalesce((select hoy.d - primera.d + 1 from hoy, primera), 7)))::int as n
  ),
  u as (
    select i.product_id,
           sum(i.cantidad) filter (where pymex_day(s.created_at) > (select d from hoy) - 30) as u30,
           max(pymex_day(s.created_at)) filter (where i.cantidad > 0) as ultima
    from sale_items i join sales s on s.id = i.sale_id
    where i.store_id = p_store
    group by i.product_id
  )
  select p.id, p.nombre, p.categoria, p.costo, p.precio, p.stock,
         greatest(coalesce(u.u30, 0), 0)::bigint,
         dias.n,
         round(greatest(coalesce(u.u30, 0), 0)::numeric / dias.n, 3),
         u.ultima,
         case when u.ultima is null then null else ((select d from hoy) - u.ultima)::int end
  from products p cross join dias left join u on u.product_id = p.id
  where p.store_id = p_store and p.activo
$$;

-- Radar: estrella, bien, lento, dormido + los que se agotan.
create or replace function public.product_radar(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((
    select jsonb_agg(x order by x.orden, x.unidades_30 desc, x.nombre) from (
      select st.product_id as id, st.nombre, st.categoria, st.stock, st.unidades_30,
             st.tasa_diaria, st.dias_sin_venta, st.ultima_venta,
             case when st.tasa_diaria > 0 then floor(st.stock / st.tasa_diaria)::int end as dias_para_agotarse,
             (st.tasa_diaria > 0 and st.stock / st.tasa_diaria < 5) as se_agota,
             lbl.etiqueta,
             case lbl.etiqueta when 'estrella' then 1 when 'bien' then 2 when 'lento' then 3 else 4 end as orden
      from product_stats(p_store) st
      cross join lateral (
        select case
          when st.ultima_venta is null or st.dias_sin_venta >= 14 then 'dormido'
          when st.unidades_30 > 0 and st.unidades_30 >= (
                 select percentile_cont(0.8) within group (order by s2.unidades_30)
                 from product_stats(p_store) s2 where s2.unidades_30 > 0)
               and st.dias_sin_venta <= 3 then 'estrella'
          when st.dias_sin_venta >= 7 or st.tasa_diaria < 0.2 then 'lento'
          else 'bien' end as etiqueta
      ) lbl
    ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Pedido recomendado (SQL, sin IA)
-- tasa = unidades 30 días / días con historial (mín. 7)
-- cobertura = 10 / 14 / 21 días según tamaño
-- necesidad = ceil(tasa × cobertura − stock)
-- prioridad = tasa × (precio − costo) / costo
-- reparto en 2 pasadas: hasta 2 u. por producto (variedad), luego por prioridad.
-- ---------------------------------------------------------------------
create or replace function public.recommended_order(p_store uuid, p_plata bigint default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_store stores; v_cobertura int; v_plata bigint; v_restante bigint; r record;
  v_alloc jsonb := '{}'::jsonb; v_q int; v_add int; v_items jsonb; v_need_total bigint := 0;
begin
  perform assert_member(p_store);
  select * into v_store from stores where id = p_store;
  v_cobertura := case v_store.tamano when 'pequena' then 10 when 'grande' then 21 else 14 end;
  v_plata := coalesce(p_plata, v_store.plata_disponible);

  create temp table if not exists _need (
    product_id uuid primary key, nombre text, categoria text, costo bigint, precio bigint,
    stock int, tasa numeric, necesidad int, prioridad numeric, asignado int default 0
  ) on commit drop;
  delete from _need;

  insert into _need (product_id, nombre, categoria, costo, precio, stock, tasa, necesidad, prioridad)
  select st.product_id, st.nombre, st.categoria, st.costo, st.precio, st.stock, st.tasa_diaria,
         ceil(st.tasa_diaria * v_cobertura - st.stock)::int,
         case when st.costo > 0 then st.tasa_diaria * (st.precio - st.costo) / st.costo else 0 end
  from product_stats(p_store) st
  where st.tasa_diaria > 0 and ceil(st.tasa_diaria * v_cobertura - st.stock) > 0;

  select coalesce(sum(costo * necesidad), 0) into v_need_total from _need;

  if v_plata is not null then
    v_restante := v_plata;
    -- Pasada 1: variedad (hasta 2 unidades por producto)
    for r in select * from _need order by prioridad desc, product_id loop
      v_q := least(2, r.necesidad);
      if r.costo > 0 then v_q := least(v_q, (v_restante / r.costo)::int); end if;
      if v_q > 0 then
        update _need set asignado = v_q where product_id = r.product_id;
        v_restante := v_restante - v_q * r.costo;
      end if;
    end loop;
    -- Pasada 2: por prioridad hasta agotar la plata
    for r in select * from _need order by prioridad desc, product_id loop
      v_add := r.necesidad - r.asignado;
      if r.costo > 0 then v_add := least(v_add, (v_restante / r.costo)::int); end if;
      if v_add > 0 then
        update _need set asignado = asignado + v_add where product_id = r.product_id;
        v_restante := v_restante - v_add * r.costo;
      end if;
    end loop;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'product_id', n.product_id, 'nombre', n.nombre, 'categoria', n.categoria,
      'cantidad', case when v_plata is null then n.necesidad else n.asignado end,
      'necesidad', n.necesidad, 'costo_unitario', n.costo, 'precio', n.precio,
      'costo_total', n.costo * (case when v_plata is null then n.necesidad else n.asignado end),
      'ganancia_estimada', (n.precio - n.costo) * (case when v_plata is null then n.necesidad else n.asignado end),
      'tasa_diaria', round(n.tasa, 2), 'stock', n.stock, 'prioridad', round(n.prioridad, 3),
      'razon', format('Vendes %s al día y te quedan %s. Para %s días necesitas %s; deja %s %% de margen.',
                      replace(trim(to_char(round(n.tasa, 1), 'FM999990.0')), '.', ','),
                      n.stock, v_cobertura, n.necesidad,
                      case when n.costo > 0 then round((n.precio - n.costo) * 100.0 / n.costo)::text else '—' end)
    ) order by n.prioridad desc, n.nombre), '[]'::jsonb)
  into v_items
  from _need n where (v_plata is null or n.asignado > 0);

  return jsonb_build_object(
    'cobertura_dias', v_cobertura, 'tamano', v_store.tamano,
    'plata_disponible', v_plata,
    'total', (select coalesce(sum((i->>'costo_total')::bigint), 0) from jsonb_array_elements(v_items) i),
    'ganancia_estimada', (select coalesce(sum((i->>'ganancia_estimada')::bigint), 0) from jsonb_array_elements(v_items) i),
    'necesidad_total', v_need_total,
    'items', v_items);
end $$;

-- ---------------------------------------------------------------------
-- Cierre del día asistido: propone ventas típicas que faltan por registrar hoy
-- Promedio de unidades del mismo día de la semana en las últimas 4 semanas,
-- menos lo ya registrado hoy, limitado por el stock.
-- ---------------------------------------------------------------------
create or replace function public.day_close_proposal(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_today date := pymex_today();
begin
  perform assert_member(p_store);
  return coalesce((
    select jsonb_agg(x order by x.sugerido desc, x.nombre) from (
      with hist as (
        select i.product_id, pymex_day(s.created_at) as d, sum(i.cantidad) as u
        from sale_items i join sales s on s.id = i.sale_id
        where i.store_id = p_store
          and pymex_day(s.created_at) between v_today - 28 and v_today - 1
          and extract(dow from pymex_day(s.created_at)) = extract(dow from v_today)
        group by 1, 2
      ),
      tipico as (select product_id, round(sum(u)::numeric / 4) as u from hist group by 1),
      hoy as (
        select i.product_id, sum(i.cantidad) as u from sale_items i join sales s on s.id = i.sale_id
        where i.store_id = p_store and pymex_day(s.created_at) = v_today group by 1
      )
      select p.id as product_id, p.nombre, p.categoria, p.precio, p.stock,
             t.u::int as tipico, coalesce(h.u, 0)::int as registrado_hoy,
             least(p.stock, greatest(0, t.u - coalesce(h.u, 0)))::int as sugerido
      from tipico t join products p on p.id = t.product_id and p.activo
      left join hoy h on h.product_id = t.product_id
      where least(p.stock, greatest(0, t.u - coalesce(h.u, 0))) > 0
    ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Importación de reportes de caja
-- p_rows: [{fingerprint, product_id, quantity, price, sold_at}]
--   quantity < 0 = devolución (regresa stock). Filas anuladas no llegan aquí.
-- La huella única (store_id, fingerprint) hace que subir el mismo archivo
-- dos veces no descuente dos veces.
-- ---------------------------------------------------------------------
create or replace function public.existing_fingerprints(p_store uuid, p_fingerprints text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((select jsonb_agg(fingerprint) from sales
                   where store_id = p_store and fingerprint = any(p_fingerprints)), '[]'::jsonb);
end $$;

create or replace function public.apply_import(
  p_store uuid, p_archivo text, p_rows jsonb,
  p_filas_leidas int default 0, p_con_error int default 0, p_anuladas int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_import uuid; r record; v_p products; v_sale uuid;
  v_ok int := 0; v_dup int := 0; v_err int := 0; v_dev int := 0; v_errores jsonb := '[]'::jsonb;
  v_price bigint;
begin
  perform assert_member(p_store);
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'FILAS_INVALIDAS'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'ARCHIVO_MUY_GRANDE'; end if;

  insert into imports (store_id, archivo, filas_leidas) values (p_store, left(p_archivo, 120), p_filas_leidas)
  returning id into v_import;

  for r in
    select e->>'fingerprint' as fp, (e->>'product_id')::uuid as pid, (e->>'quantity')::int as qty,
           nullif(e->>'price', '')::bigint as price,
           coalesce(nullif(e->>'sold_at', '')::timestamptz, now()) as sold_at,
           ord
    from jsonb_array_elements(p_rows) with ordinality as t(e, ord)
    order by ord
  loop
    begin  -- subtransacción por fila
      if r.fp is null or r.qty is null or r.qty = 0 then raise exception 'FILA_INVALIDA'; end if;

      insert into sales (store_id, fingerprint, source, created_at, import_id)
      values (p_store, r.fp, 'importacion', least(r.sold_at, now()), v_import)
      on conflict (store_id, fingerprint) do nothing
      returning id into v_sale;

      if v_sale is null then
        v_dup := v_dup + 1;
        continue;
      end if;

      select * into v_p from products where id = r.pid and store_id = p_store for update;
      if not found then raise exception 'PRODUCTO_NO_EXISTE'; end if;
      if r.qty > 0 and v_p.stock < r.qty then
        raise exception 'Sin stock suficiente de % (tienes %, la fila dice %)', v_p.nombre, v_p.stock, r.qty;
      end if;

      v_price := coalesce(nullif(r.price, 0), v_p.precio);
      update products set stock = stock - r.qty, activo = true, updated_at = now() where id = v_p.id;
      insert into sale_items (sale_id, store_id, product_id, cantidad, precio_unitario, costo_unitario, subtotal)
      values (v_sale, p_store, v_p.id, r.qty, v_price, v_p.costo, v_price * r.qty);
      update sales set total = v_price * r.qty, costo_total = v_p.costo * r.qty where id = v_sale;

      if r.qty < 0 then v_dev := v_dev + 1; end if;
      v_ok := v_ok + 1;
      v_sale := null;
    exception when others then
      v_err := v_err + 1;
      v_sale := null;
      if jsonb_array_length(v_errores) < 20 then
        v_errores := v_errores || jsonb_build_object('fila', r.ord, 'error', sqlerrm);
      end if;
    end;
  end loop;

  update imports set actualizadas = v_ok, duplicadas = v_dup, con_error = p_con_error + v_err,
                     anuladas = p_anuladas, devoluciones = v_dev
  where id = v_import;

  return jsonb_build_object('import_id', v_import, 'filas_leidas', p_filas_leidas,
    'actualizadas', v_ok, 'duplicadas', v_dup, 'con_error', p_con_error + v_err,
    'anuladas', p_anuladas, 'devoluciones', v_dev, 'errores', v_errores);
end $$;

create or replace function public.list_imports(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((select jsonb_agg(to_jsonb(i) - 'store_id' order by i.created_at desc)
                   from (select * from imports where store_id = p_store order by created_at desc limit 30) i),
                  '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Proveedores y pedidos (comisión 2 % a cargo del distribuidor)
-- ---------------------------------------------------------------------
create or replace function public.list_suppliers(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'nombre', s.nombre,
                     'whatsapp', s.whatsapp, 'categorias', to_jsonb(s.categorias)) order by s.nombre)
                   from suppliers s where s.store_id = p_store), '[]'::jsonb);
end $$;

create or replace function public.upsert_supplier(
  p_store uuid, p_nombre text, p_whatsapp text, p_categorias text[] default '{}', p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v suppliers; v_phone text;
begin
  perform assert_member(p_store);
  v_phone := regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g');
  if char_length(v_phone) = 10 then v_phone := '57' || v_phone; end if;
  if v_phone !~ '^573[0-9]{9}$' and v_phone !~ '^576[0-9]{9}$' then
    raise exception 'WHATSAPP_INVALIDO';
  end if;
  if p_id is null then
    insert into suppliers (store_id, nombre, whatsapp, categorias)
    values (p_store, btrim(p_nombre), v_phone, coalesce(p_categorias, '{}')) returning * into v;
  else
    update suppliers set nombre = btrim(p_nombre), whatsapp = v_phone, categorias = coalesce(p_categorias, '{}')
    where id = p_id and store_id = p_store returning * into v;
    if not found then raise exception 'PROVEEDOR_NO_EXISTE'; end if;
  end if;
  return jsonb_build_object('id', v.id, 'nombre', v.nombre, 'whatsapp', v.whatsapp, 'categorias', to_jsonb(v.categorias));
end $$;

create or replace function public.delete_supplier(p_store uuid, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  delete from suppliers where id = p_id and store_id = p_store;
end $$;

-- p_items: [{product_id, cantidad}] — los costos se toman del servidor.
create or replace function public.create_supplier_order(
  p_store uuid, p_client_id uuid, p_supplier uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v supplier_orders; v_items jsonb; v_total bigint; v_sup suppliers; v_msg text; v_store stores;
begin
  perform assert_member(p_store);
  select * into v from supplier_orders where store_id = p_store and client_id = p_client_id;
  if found then return to_jsonb(v); end if;

  select * into v_sup from suppliers where id = p_supplier and store_id = p_store;
  if not found then raise exception 'PROVEEDOR_NO_EXISTE'; end if;
  select * into v_store from stores where id = p_store;

  select jsonb_agg(jsonb_build_object('product_id', p.id, 'nombre', p.nombre,
           'cantidad', (e->>'cantidad')::int, 'costo_unitario', p.costo) order by p.nombre),
         sum(p.costo * (e->>'cantidad')::int),
         string_agg(format('• %s x %s', (e->>'cantidad')::int, p.nombre), E'\n' order by p.nombre)
    into v_items, v_total, v_msg
  from jsonb_array_elements(p_items) e
  join products p on p.id = (e->>'product_id')::uuid and p.store_id = p_store
  where (e->>'cantidad')::int > 0;

  if v_items is null then raise exception 'PEDIDO_VACIO'; end if;

  v_msg := format(E'Hola %s, le escribo de la tienda %s (%s, %s).\nQuisiera hacer este pedido:\n%s\n\nQuedo atento a la confirmación y el valor. ¡Gracias!\n— Enviado con Pymex',
                  v_sup.nombre, v_store.nombre, v_store.direccion, v_store.localidad, v_msg);

  insert into supplier_orders (store_id, supplier_id, client_id, productos, total, comision, mensaje)
  values (p_store, p_supplier, p_client_id, v_items, v_total, round(v_total * 0.02)::bigint, v_msg)
  returning * into v;
  return to_jsonb(v);
end $$;

create or replace function public.list_supplier_orders(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((select jsonb_agg(to_jsonb(o) || jsonb_build_object('proveedor', s.nombre, 'whatsapp', s.whatsapp)
                                    order by o.created_at desc)
                   from supplier_orders o left join suppliers s on s.id = o.supplier_id
                   where o.store_id = p_store), '[]'::jsonb);
end $$;

-- Marcar un pedido como recibido suma la mercancía al inventario (una sola vez).
create or replace function public.set_supplier_order_status(
  p_store uuid, p_order uuid, p_estado text, p_descontar boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v supplier_orders; e jsonb; v_p products;
begin
  perform assert_member(p_store);
  select * into v from supplier_orders where id = p_order and store_id = p_store for update;
  if not found then raise exception 'PEDIDO_NO_EXISTE'; end if;
  if v.estado <> 'enviado' then raise exception 'PEDIDO_YA_CERRADO'; end if;
  if p_estado not in ('recibido','cancelado') then raise exception 'ESTADO_INVALIDO'; end if;

  if p_estado = 'recibido' then
    for e in select * from jsonb_array_elements(v.productos) loop
      select * into v_p from products where id = (e->>'product_id')::uuid and store_id = p_store;
      if found then
        perform add_product_purchase(p_store, null, v_p.nombre, (e->>'costo_unitario')::bigint,
                                     v_p.precio, (e->>'cantidad')::int, v_p.categoria, null,
                                     p_descontar, v.id);
      end if;
    end loop;
  end if;
  update supplier_orders set estado = p_estado, updated_at = now() where id = p_order returning * into v;
  return to_jsonb(v);
end $$;

create or replace function public.list_promos(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'marca', marca, 'producto', producto,
                     'texto', texto, 'categoria_objetivo', categoria_objetivo) order by created_at desc)
                   from sponsored_promos where activa), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Cierre mensual
-- ---------------------------------------------------------------------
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
    por_categoria = excluded.por_categoria, resumen_ia = null, created_at = now()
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

-- Genera los cierres que falten (meses completos desde que hay actividad). Idempotente.
-- Lo llama el cron del día 1 y, como respaldo, la app al abrir.
create or replace function public._ensure_closures(p_store uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_from date; v_mes date; v_n int := 0; v_last date := (date_trunc('month', pymex_today()) - interval '1 month')::date;
begin
  select date_trunc('month', least(
           (select pymex_day(created_at) from stores where id = p_store),
           coalesce((select min(pymex_day(created_at)) from sales where store_id = p_store), pymex_today())
         ))::date into v_from;
  v_from := greatest(v_from, (v_last - interval '11 months')::date);
  v_mes := v_from;
  while v_mes <= v_last loop
    if not exists (select 1 from monthly_closures where store_id = p_store and mes = v_mes) then
      perform _build_closure(p_store, v_mes);
      v_n := v_n + 1;
    end if;
    v_mes := (v_mes + interval '1 month')::date;
  end loop;
  return v_n;
end $$;

create or replace function public.ensure_closures(p_store uuid)
returns int language plpgsql security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return _ensure_closures(p_store);
end $$;

-- Para pg_cron: día 1, 00:05 hora de Bogotá.
create or replace function public.run_monthly_closures()
returns int language plpgsql security definer set search_path = public as $$
declare s record; v_n int := 0;
begin
  for s in select id from stores loop
    v_n := v_n + _ensure_closures(s.id);
  end loop;
  return v_n;
end $$;

create or replace function public.list_closures(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  return coalesce((select jsonb_agg(to_jsonb(c) - 'store_id' order by c.mes desc)
                   from monthly_closures c where c.store_id = p_store), '[]'::jsonb);
end $$;

create or replace function public.save_closure_ai(p_store uuid, p_mes date, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform assert_member(p_store);
  update monthly_closures set resumen_ia = left(p_texto, 4000) where store_id = p_store and mes = p_mes;
end $$;

-- Mes en curso (parcial), mismo formato que un cierre.
create or replace function public.current_month_snapshot(p_store uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v monthly_closures; v_mes date := date_trunc('month', pymex_today())::date;
begin
  perform assert_member(p_store);
  -- se calcula dentro de una subtransacción que se revierte: no deja rastro
  begin
    v := _build_closure(p_store, v_mes);
    raise exception 'ROLLBACK_SNAPSHOT';
  exception when raise_exception then
    if sqlerrm <> 'ROLLBACK_SNAPSHOT' then raise; end if;
  end;
  return to_jsonb(v) - 'store_id' - 'id';
end $$;

-- ---------------------------------------------------------------------
-- Datos de ejemplo (dos meses de ventas). Todo queda marcado is_demo.
-- Productos genéricos sin marcas reales.
-- ---------------------------------------------------------------------
create or replace function public.load_demo_data(p_store uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_today date := pymex_today(); d date; n_tickets int; t int; k int; v_sale uuid;
  p record; v_total bigint; v_cost bigint; q int; v_ids uuid[]; v_weights numeric[]; v_pick uuid;
  v_sum numeric; v_rnd numeric; v_dow int; v_n_sales int := 0; i int; v_hours numeric;
begin
  perform assert_member(p_store);
  if exists (select 1 from products where store_id = p_store and is_demo) then
    raise exception 'DEMO_YA_CARGADA';
  end if;
  if exists (select 1 from sales where store_id = p_store) then
    raise exception 'TIENDA_CON_DATOS';
  end if;

  perform setseed(0.42);

  insert into products (store_id, nombre, nombre_normalizado, categoria, costo, precio, stock, stock_minimo, is_demo, created_at)
  select p_store, x.nombre, pymex_normalize(x.nombre), x.cat, x.costo, x.precio, 0, x.minimo, true,
         now() - interval '70 days'
  from (values
    ('Agua 600 ml',            'bebidas',   900,  1500, 6),
    ('Gaseosa 400 ml',         'bebidas',  1500,  2500, 6),
    ('Gaseosa 1,5 L',          'bebidas',  3600,  5000, 4),
    ('Jugo en caja 200 ml',    'bebidas',  1100,  1800, 5),
    ('Papas fritas paquete',   'mecato',   1300,  2000, 6),
    ('Galletas de soda',       'mecato',    700,  1200, 6),
    ('Maní salado',            'mecato',    900,  1500, 4),
    ('Chocolatina',            'dulces',    800,  1300, 6),
    ('Bombones x unidad',      'dulces',    150,   300, 20),
    ('Chicle x unidad',        'dulces',    100,   200, 20),
    ('Leche entera 1 L',       'lacteos',  3300,  4200, 6),
    ('Yogur vaso',             'lacteos',  1700,  2500, 4),
    ('Queso campesino 250 g',  'lacteos',  4800,  6500, 3),
    ('Pan tajado',             'panaderia',4200,  5500, 3),
    ('Pan francés x unidad',   'panaderia', 250,   500, 15),
    ('Arroz 500 g',            'abarrotes',1900,  2600, 6),
    ('Huevos x unidad',        'abarrotes', 550,   800, 30),
    ('Aceite 500 ml',          'abarrotes',5200,  6900, 3),
    ('Azúcar 500 g',           'abarrotes',1800,  2400, 4),
    ('Jabón en barra',         'aseo',     2100,  3000, 3),
    ('Papel higiénico x 4',    'aseo',     5500,  7500, 2),
    ('Detergente 500 g',       'aseo',     4300,  5800, 2),
    ('Velas x unidad',         'otros',     300,   600, 5),
    ('Fósforos caja',          'otros',     200,   400, 5)
  ) as x(nombre, cat, costo, precio, minimo)
  on conflict (store_id, nombre_normalizado) do nothing;

  -- pesos de popularidad (huevos, pan, agua y gaseosa son los que más rotan)
  select array_agg(id order by nombre), array_agg(
    case nombre_normalizado
      when 'huevos x unidad' then 9 when 'pan frances x unidad' then 9 when 'agua 600 ml' then 6
      when 'gaseosa 400 ml' then 6 when 'bombones x unidad' then 4 when 'chicle x unidad' then 3
      when 'leche entera 1 l' then 5 when 'papas fritas paquete' then 4 when 'arroz 500 g' then 3
      when 'velas x unidad' then 0.05 when 'detergente 500 g' then 0.3 when 'mani salado' then 0.4
      else 1.5 end order by nombre)
    into v_ids, v_weights
  from products where store_id = p_store and is_demo;
  select sum(w) into v_sum from unnest(v_weights) w;

  -- stock alto temporal para poder simular; luego se ajusta a un nivel realista
  update products set stock = 100000 where store_id = p_store and is_demo;

  d := v_today - 60;
  while d <= v_today loop
    v_dow := extract(dow from d)::int;
    -- horas de venta del día (7 a. m. a 9 p. m.); hoy, solo hasta la hora actual
    v_hours := case
      when d < v_today then 14
      when v_today = (now() at time zone 'America/Bogota')::date then
        greatest(0, least(14, extract(epoch from ((now() at time zone 'America/Bogota') - (d + time '07:00'))) / 3600))
      else 0 end;
    n_tickets := round((14 + floor(random() * 10)::int + case when v_dow in (5, 6) then 8 when v_dow = 0 then 4 else 0 end) * v_hours / 14)::int;
    for t in 1..n_tickets loop
      insert into sales (store_id, source, created_at, is_demo, client_id)
      values (p_store, 'rapida',
              (d + time '07:00' + (random() * v_hours * interval '1 hour')) at time zone 'America/Bogota',
              true, gen_random_uuid())
      returning id into v_sale;
      v_total := 0; v_cost := 0;
      for k in 1..(1 + floor(random() * 3)::int) loop
        v_rnd := random() * v_sum;
        v_pick := v_ids[1];
        for i in 1..array_length(v_ids, 1) loop
          v_rnd := v_rnd - v_weights[i];
          if v_rnd <= 0 then v_pick := v_ids[i]; exit; end if;
        end loop;
        select * into p from products where id = v_pick;
        q := case when p.nombre_normalizado in ('huevos x unidad','pan frances x unidad','bombones x unidad')
                  then 1 + floor(random() * 6)::int else 1 + floor(random() * 2)::int end;
        insert into sale_items (sale_id, store_id, product_id, cantidad, precio_unitario, costo_unitario, subtotal)
        values (v_sale, p_store, p.id, q, p.precio, p.costo, p.precio * q);
        update products set stock = stock - q where id = p.id;
        v_total := v_total + p.precio * q; v_cost := v_cost + p.costo * q;
      end loop;
      update sales set total = v_total, costo_total = v_cost where id = v_sale;
      v_n_sales := v_n_sales + 1;
    end loop;
    -- compras semanales de ejemplo (para la inversión del cierre)
    if v_dow = 1 then
      insert into purchases (store_id, product_id, cantidad, costo_unitario, total, is_demo, created_at)
      select p_store, pr.id, 12, pr.costo, pr.costo * 12, true,
             (d + time '06:30') at time zone 'America/Bogota'
      from products pr where pr.store_id = p_store and pr.is_demo
        and pr.nombre_normalizado in ('agua 600 ml','gaseosa 400 ml','leche entera 1 l','papas fritas paquete','arroz 500 g');
    end if;
    d := d + 1;
  end loop;

  -- stock final realista: unos bien surtidos, otros a punto de agotarse
  update products set stock = case nombre_normalizado
      when 'huevos x unidad' then 24 when 'pan frances x unidad' then 12 when 'agua 600 ml' then 4
      when 'gaseosa 400 ml' then 9 when 'leche entera 1 l' then 3 when 'velas x unidad' then 40
      when 'detergente 500 g' then 8 when 'mani salado' then 15 when 'chicle x unidad' then 60
      when 'bombones x unidad' then 45 else 6 + floor(random() * 12)::int end
  where store_id = p_store and is_demo;

  perform _ensure_closures(p_store);

  return jsonb_build_object('productos', array_length(v_ids, 1), 'ventas', v_n_sales);
end $$;

create or replace function public.clear_demo_data(p_store uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sales int; v_products int;
begin
  perform assert_member(p_store);
  delete from sales where store_id = p_store and is_demo;
  get diagnostics v_sales = row_count;
  delete from purchases where store_id = p_store and is_demo;
  -- productos de ejemplo usados en ventas reales se conservan (y dejan de ser "ejemplo")
  update products set is_demo = false
   where store_id = p_store and is_demo and exists (select 1 from sale_items i where i.product_id = products.id);
  delete from products where store_id = p_store and is_demo;
  get diagnostics v_products = row_count;
  delete from monthly_closures where store_id = p_store;
  delete from notifications where store_id = p_store and tipo = 'cierre';
  return jsonb_build_object('ventas_borradas', v_sales, 'productos_borrados', v_products);
end $$;

-- Datos ya calculados para el Asesor IA (la IA redacta, no calcula).
create or replace function public.advisor_context(p_store uuid, p_mode text, p_mes date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_store stores; v_c jsonb;
begin
  perform assert_member(p_store);
  select * into v_store from stores where id = p_store;
  if p_mode = 'mes' then
    if p_mes is not null then
      select to_jsonb(c) - 'store_id' - 'id' - 'resumen_ia' into v_c
      from monthly_closures c where c.store_id = p_store and c.mes = date_trunc('month', p_mes)::date;
    end if;
    if v_c is null then v_c := current_month_snapshot(p_store) || jsonb_build_object('parcial', true); end if;
    return jsonb_build_object('tienda', v_store.nombre, 'localidad', v_store.localidad,
                              'mes_nombre', pymex_month_name((v_c->>'mes')::date), 'cierre', v_c);
  elsif p_mode = 'compras' then
    return jsonb_build_object('tienda', v_store.nombre, 'localidad', v_store.localidad,
      'pedido', recommended_order(p_store),
      'radar', (select jsonb_agg(r) from jsonb_array_elements(product_radar(p_store)) r
                where r->>'etiqueta' in ('estrella','dormido') or (r->>'se_agota')::boolean));
  end if;
  raise exception 'MODO_INVALIDO';
end $$;
