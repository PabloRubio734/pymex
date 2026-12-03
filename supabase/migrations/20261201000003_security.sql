-- =====================================================================
-- PYMEX · Seguridad: RLS + privilegios mínimos
-- - Lectura directa de tablas: solo filas de las tiendas del usuario (RLS).
-- - Escritura: SOLO a través de funciones validadas en el servidor.
-- - Funciones internas (_build_closure, link_store_member, ...) solo para service_role.
-- =====================================================================

alter table public.stores              enable row level security;
alter table public.store_members       enable row level security;
alter table public.products            enable row level security;
alter table public.purchases           enable row level security;
alter table public.sales               enable row level security;
alter table public.sale_items          enable row level security;
alter table public.imports             enable row level security;
alter table public.monthly_closures    enable row level security;
alter table public.notifications       enable row level security;
alter table public.suppliers           enable row level security;
alter table public.supplier_orders     enable row level security;
alter table public.sponsored_promos    enable row level security;
alter table public.find_store_attempts enable row level security;

create policy stores_select on public.stores for select to authenticated
  using (public.is_member(id));
create policy members_select on public.store_members for select to authenticated
  using (user_id = auth.uid());
create policy products_select on public.products for select to authenticated
  using (public.is_member(store_id));
create policy purchases_select on public.purchases for select to authenticated
  using (public.is_member(store_id));
create policy sales_select on public.sales for select to authenticated
  using (public.is_member(store_id));
create policy sale_items_select on public.sale_items for select to authenticated
  using (public.is_member(store_id));
create policy imports_select on public.imports for select to authenticated
  using (public.is_member(store_id));
create policy closures_select on public.monthly_closures for select to authenticated
  using (public.is_member(store_id));
create policy notifications_select on public.notifications for select to authenticated
  using (public.is_member(store_id));
create policy suppliers_select on public.suppliers for select to authenticated
  using (public.is_member(store_id));
create policy supplier_orders_select on public.supplier_orders for select to authenticated
  using (public.is_member(store_id));
create policy promos_select on public.sponsored_promos for select to authenticated
  using (activa);
-- find_store_attempts: sin políticas => nadie salvo service_role.

-- Privilegios de tablas: solo lectura para usuarios; nada para anónimos sin sesión.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.stores, public.store_members, public.products, public.purchases,
  public.sales, public.sale_items, public.imports, public.monthly_closures,
  public.notifications, public.suppliers, public.supplier_orders, public.sponsored_promos
  to authenticated;

-- Funciones: nada por defecto; luego se habilitan explícitamente.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.pymex_normalize(text), public.pymex_today(), public.pymex_day(timestamptz),
  public.pymex_month_name(date), public.is_member(uuid),
  public.my_stores(), public.create_store(text, text, text),
  public.update_store_settings(uuid, text, bigint, jsonb),
  public.list_products(uuid),
  public.add_product_purchase(uuid, uuid, text, bigint, bigint, integer, text, text, boolean, uuid),
  public.adjust_stock(uuid, uuid, integer),
  public.update_product(uuid, uuid, text, text, bigint, bigint, integer, text, text[]),
  public.archive_product(uuid, uuid),
  public.register_sale(uuid, uuid, jsonb, text, timestamptz),
  public.recent_sales(uuid, int), public.today_summary(uuid),
  public.mark_notification_read(uuid, uuid),
  public.product_radar(uuid), public.recommended_order(uuid, bigint),
  public.day_close_proposal(uuid),
  public.existing_fingerprints(uuid, text[]),
  public.apply_import(uuid, text, jsonb, int, int, int), public.list_imports(uuid),
  public.list_suppliers(uuid), public.upsert_supplier(uuid, text, text, text[], uuid),
  public.delete_supplier(uuid, uuid), public.create_supplier_order(uuid, uuid, uuid, jsonb),
  public.list_supplier_orders(uuid), public.set_supplier_order_status(uuid, uuid, text, boolean),
  public.list_promos(uuid),
  public.ensure_closures(uuid), public.list_closures(uuid), public.save_closure_ai(uuid, date, text),
  public.current_month_snapshot(uuid),
  public.load_demo_data(uuid), public.clear_demo_data(uuid),
  public.advisor_context(uuid, text, date)
to authenticated;

-- Internas: solo service_role (edge functions) y el dueño (cron).
grant execute on function
  public.find_store_candidates(text, text), public.link_store_member(uuid, uuid),
  public.run_monthly_closures(), public._ensure_closures(uuid), public._build_closure(uuid, date),
  public.product_stats(uuid), public.assert_member(uuid), public.store_json(public.stores),
  public.product_json(public.products)
to service_role;

-- assert_member/product_stats/json helpers se usan dentro de funciones SECURITY DEFINER
-- (se ejecutan con el rol dueño), por eso no necesitan grant a authenticated.

alter default privileges in schema public revoke execute on functions from public, anon;
