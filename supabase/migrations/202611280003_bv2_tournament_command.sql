begin;

create table public.bv2_match_command (
  source text not null check (source in ('tournament','community')),
  match_id uuid not null,
  status text not null check (status in ('upcoming','live','completed')),
  rules text not null default '' check (char_length(rules)<=2400),
  updated_at timestamptz not null default now(),
  primary key(source,match_id)
);
alter table public.bv2_match_command enable row level security;
revoke all on public.bv2_match_command from public,anon,authenticated;
grant select on public.bv2_match_command to anon,authenticated;
create policy bv2_command_read on public.bv2_match_command for select
  using ((source='tournament' and exists (select 1 from public.tournaments t where t.id=match_id and t.is_published))
    or (source='community' and exists (select 1 from public.bv_community_matches t where t.id=match_id))
    or (select public.is_admin()));

create function public.bv2_set_match_command(p_source text,p_match uuid,p_status text,p_rules text) returns void
language plpgsql security definer set search_path = '' as $$
declare kickoff timestamptz; current_status text;
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  if p_source='tournament' then
    select starts_at into kickoff from public.tournaments where id=p_match and is_published and entry_fee=0 and bv_cancelled_at is null;
  elsif p_source='community' then
    select starts_at into kickoff from public.bv_community_matches where id=p_match and state<>'cancelled';
  end if;
  if kickoff is null then raise exception 'Choose a published eligible free tournament'; end if;
  if p_status<>'upcoming' and kickoff>now() then raise exception 'The scheduled match has not started'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source || ':' || p_match,4));
  select status into current_status from public.bv2_match_command where source=p_source and match_id=p_match;
  if (current_status='completed' and p_status<>'completed') or (current_status='live' and p_status='upcoming') then
    raise exception 'Running or completed matches cannot return to an earlier status';
  end if;
  insert into public.bv2_match_command(source,match_id,status,rules) values(p_source,p_match,p_status,trim(coalesce(p_rules,'')))
  on conflict(source,match_id) do update set status=excluded.status,rules=excluded.rules,updated_at=now();
end;
$$;

create function public.bv2_match_standings(p_source text,p_match uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from (
    select p.public_code,coalesce(nullif(trim(case when position('@' in c.nickname)=0 then c.nickname end),''),'Player') as nickname,r.eliminations,r.won,r.mvp
    from public.bv2_results r join public.bv2_player_identity p on p.player_id=r.player_id and p.public_card
    left join public.bv_community_profiles c on c.user_id=r.player_id
    where r.source=p_source and r.match_id=p_match and r.status='verified'
      and ((p_source='tournament' and exists(select 1 from public.tournaments where id=p_match and is_published))
        or (p_source='community' and exists(select 1 from public.bv_community_matches where id=p_match)))
    order by r.won desc,r.eliminations desc,r.id limit 100
  ) s;
$$;

revoke all on function public.bv2_set_match_command(text,uuid,text,text),public.bv2_match_standings(text,uuid) from public,anon,authenticated;
grant execute on function public.bv2_set_match_command(text,uuid,text,text) to authenticated;
grant execute on function public.bv2_match_standings(text,uuid) to anon,authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.bv2_match_command,public.bv2_results;
  end if;
end $$;
commit;
