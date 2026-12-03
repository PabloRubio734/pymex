-- =====================================================================
-- PYMEX · Corrección encontrada en las pruebas contra Supabase real:
-- Supabase carga pg_safeupdate, que rechaza "DELETE" sin "WHERE".
-- recommended_order vaciaba su tabla temporal con "delete from _need;".
-- Se reemplaza por TRUNCATE (misma lógica). No toca datos.
-- =====================================================================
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
  truncate _need;  -- Supabase (pg_safeupdate) rechaza DELETE sin WHERE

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
