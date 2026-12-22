-- The exact price the factory charges for each factory order (Daniel,
-- 2026-12-22), for the admin's All Orders list. Safe to re-run; run after
-- 30_admin_order_factory.sql and before kute-factory is deployed with
-- "order_detail".
--
-- kute-factory reads it from the factory's order detail (ordenprice) when it
-- checks a suit's status, and the hourly job fills in any order without one.
--
-- It has its own table instead of a column on public.orders because signed-in
-- customers can read every column of their own order rows, and must never see
-- the shop's cost. Only the admin can read this one; only the edge function
-- (service role) writes it.

create table if not exists public.factory_order_costs (
  factory_order_no text primary key,
  price_usd numeric not null check (price_usd > 0),
  updated_at timestamptz not null default now()
);
alter table public.factory_order_costs enable row level security;
revoke all on public.factory_order_costs from public, anon, authenticated;
grant select, insert, update, delete on public.factory_order_costs to service_role;

-- Each suit's factory cost next to what the customer paid for it. Admin only.
create or replace function public.admin_order_costs(p_limit int default 1000)
returns table (
  order_id text,
  suit_number int,
  factory_cost_usd numeric,
  item_price_usd numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only the shop admin can see factory costs';
  end if;
  return query
    select o.order_id, o.suit_number::int, c.price_usd, o.item_price_usd
      from public.orders o
      left join public.factory_order_costs c on c.factory_order_no = o.factory_order_no
     where o.order_id in (
       select x.order_id from public.orders x
        where x.order_id is not null
        group by x.order_id
        order by min(x.created_at) desc
        limit greatest(1, least(coalesce(p_limit, 1000), 5000)));
end;
$$;
revoke all on function public.admin_order_costs(int) from public, anon;
grant execute on function public.admin_order_costs(int) to authenticated;

-- kute_lookup() may also run order_detail and size (both read-only).
create or replace function public.kute_lookup(request jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if coalesce(request->>'action', '') not in ('status', 'order_detail', 'size', 'stock', 'fabric', 'archive', 'factory_preview', 'factory_probe') then
    raise exception 'kute_lookup only runs status, order_detail, size, stock, fabric, archive, factory_preview or factory_probe';
  end if;
  return net.http_post(
    url := 'https://nvlhngzycldysosvhglx.supabase.co/functions/v1/kute-factory',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-lookup-token', (select token from public.job_tokens where name = 'kute-factory-lookup')
    ),
    body := request,
    timeout_milliseconds := 60000
  );
end;
$$;
revoke all on function public.kute_lookup(jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
