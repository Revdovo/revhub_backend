do $$
begin
  if exists (
    select 1
    from public.reviews
    where order_id is not null
    group by order_id
    having count(*) > 1
  ) then
    raise exception 'Cannot enforce one review per order: duplicate order-linked reviews already exist';
  end if;
end;
$$;

create unique index if not exists reviews_one_per_order_idx
  on public.reviews(order_id)
  where order_id is not null;
