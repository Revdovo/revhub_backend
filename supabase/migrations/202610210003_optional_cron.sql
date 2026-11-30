create function public.run_expire_holds_job()
returns integer language sql security definer set search_path = ''
as $$ select public.expire_holds(); $$;
revoke all on function public.run_expire_holds_job() from public, anon, authenticated;
grant execute on function public.run_expire_holds_job() to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name='pg_cron') then
    begin
      execute 'create extension if not exists pg_cron';
      execute $schedule$select cron.schedule('revhub-expire-holds','* * * * *','select public.run_expire_holds_job()')$schedule$;
    exception when others then
      raise notice 'pg_cron is available but could not be scheduled in this local environment; call public.expire_holds() directly in tests. (%).', sqlerrm;
    end;
  else
    raise notice 'pg_cron is not available; call public.expire_holds() directly.';
  end if;
end;
$$;
