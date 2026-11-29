begin;

create table public.bv2_admin_audit (
  id bigint generated always as identity primary key,
  actor uuid references public.profiles(id) on delete set null,
  action text not null,
  summary text not null check (char_length(summary)<=300),
  created_at timestamptz not null default now()
);
alter table public.bv2_admin_audit enable row level security;
revoke all on public.bv2_admin_audit from public,anon,authenticated;
create index bv2_audit_recent on public.bv2_admin_audit(created_at desc);

create function bv_private.bv2_log_host() returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); row_data jsonb:=to_jsonb(new); label text;
begin
  if actor is null or not public.is_admin() then return new; end if;
  label:=case tg_table_name
    when 'bv2_results' then 'Result ' || (row_data->>'status')
    when 'bv2_reports' then 'Report ' || (row_data->>'status')
    when 'bv2_squads' then case when row_data->>'suspended'='true' then 'Squad invitations paused' else 'Squad invitations restored' end
    when 'bv2_match_command' then 'Match marked ' || (row_data->>'status')
    else 'Host announcement saved' end;
  insert into public.bv2_admin_audit(actor,action,summary)
  values(actor,tg_table_name,left(label || ' · ' || coalesce(row_data->>'title',row_data->>'subject',row_data->>'name',row_data->>'match_id',''),300));
  return new;
end;
$$;
create trigger bv2_audit_result after update of status on public.bv2_results
  for each row when (old.status is distinct from new.status) execute function bv_private.bv2_log_host();
create trigger bv2_audit_report after update of status on public.bv2_reports
  for each row when (old.status is distinct from new.status) execute function bv_private.bv2_log_host();
create trigger bv2_audit_squad after update of suspended on public.bv2_squads
  for each row when (old.suspended is distinct from new.suspended) execute function bv_private.bv2_log_host();
create trigger bv2_audit_match after insert or update on public.bv2_match_command
  for each row execute function bv_private.bv2_log_host();
create trigger bv2_audit_announcement after insert or update on public.bv_community_announcements
  for each row execute function bv_private.bv2_log_host();

create function public.bv2_admin_announcement(p_id uuid,p_title text,p_body text,p_important boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare announcement uuid;
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  if char_length(trim(coalesce(p_title,''))) not between 1 and 100 or char_length(trim(coalesce(p_body,''))) not between 1 and 4000 then
    raise exception 'Enter an announcement title and message'; end if;
  if p_id is null then
    insert into public.bv_community_announcements(title,body,important)
    values(trim(p_title),trim(p_body),coalesce(p_important,false)) returning id into announcement;
  else
    update public.bv_community_announcements set title=trim(p_title),body=trim(p_body),important=coalesce(p_important,false)
    where id=p_id returning id into announcement;
    if announcement is null then raise exception 'Announcement unavailable'; end if;
  end if;
  return announcement;
end;
$$;

create function public.bv2_review_report(p_id uuid,p_dismiss boolean,p_decision text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  if p_dismiss is null or char_length(trim(coalesce(p_decision,''))) not between 1 and 500 then raise exception 'Record a moderation decision'; end if;
  update public.bv2_reports set status=case when p_dismiss then 'dismissed' else 'resolved' end,decision=trim(p_decision),reviewed_at=now()
  where id=p_id and status='pending';
  if not found then raise exception 'Report is no longer pending'; end if;
end;
$$;

create function public.bv2_moderate_squad(p_id uuid,p_suspend boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  update public.bv2_squads set suspended=p_suspend where id=p_id and archived_at is null;
  if not found then raise exception 'Squad is unavailable'; end if;
  if p_suspend then update public.bv2_squad_invites set state='revoked' where squad_id=p_id and state='pending'; end if;
end;
$$;

create function public.bv2_admin_overview() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  return jsonb_build_object(
    'metrics',jsonb_build_object('players',(select count(*) from public.profiles),
      'live',(select count(*) from public.bv2_match_command where status='live'),
      'verified',(select count(*) from public.bv2_results where status='verified'),
      'pending',(select count(*) from public.bv2_results where status='pending'),
      'reports',(select count(*) from public.bv2_reports where status='pending'),
      'squads',(select count(*) from public.bv2_squads where archived_at is null)),
    'catalog',coalesce((select jsonb_agg(to_jsonb(m) order by m.starts_at desc) from (
      select e.*,coalesce(c.status,'upcoming') as status,coalesce(c.rules,'') as rules,
        case when e.source='community' then (select count(*) from public.bv_community_entries t where t.match_id=e.id and t.status='approved' and slot_number is not null)
          else (select count(*) from public.bv_free_tournament_slots t where t.tournament_id=e.id and t.status='approved' and slot_number is not null) end as occupied
      from (select 'tournament' as source,id,title,starts_at,slots_total as slots from public.tournaments where entry_fee=0 and is_published and bv_cancelled_at is null
        union all select 'community',id,title,starts_at,slots from public.bv_community_matches where state<>'cancelled') e
      left join public.bv2_match_command c on c.source=e.source and c.match_id=e.id order by e.starts_at desc limit 100
    ) m),'[]'::jsonb),
    'announcements',coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc) from
      (select id,title,body,important,created_at from public.bv_community_announcements order by created_at desc limit 30) n),'[]'::jsonb),
    'squads',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select q.id,q.name,q.suspended,(select count(*) from public.bv2_squad_members where squad_id=q.id) as members
      from public.bv2_squads q where archived_at is null order by q.created_at desc limit 70) s),'[]'::jsonb),
    'log',coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at desc,l.id desc) from
      (select id,summary,created_at from public.bv2_admin_audit order by created_at desc,id desc limit 60) l),'[]'::jsonb),
    'achievements',coalesce((select jsonb_agg(to_jsonb(a) order by a.title) from (
      select d.title,d.description,count(u.player_id) as unlocked from public.bv2_achievements d left join public.bv2_unlocks u on u.achievement=d.id
      group by d.id) a),'[]'::jsonb),
    'leaders',coalesce((select jsonb_agg(to_jsonb(p) order by p.xp desc,p.nickname) from (
      select bv_private.bv2_display_name(player_id) as nickname,bv_private.bv2_rank(xp) as rank,xp,wins,mvps from public.bv2_player_identity
      where match_count>0 order by xp desc,public_code limit 20) p),'[]'::jsonb),
    'scores',coalesce((select jsonb_agg(to_jsonb(s) order by s.points desc) from (
      select id,player_name,matches,wins,eliminations,points from public.bv_community_scores order by points desc,wins desc limit 60) s),'[]'::jsonb)
  );
end;
$$;

create function public.bv2_save_legacy_score(p_id uuid,p_name text,p_matches integer,p_wins integer,p_eliminations integer,p_points integer) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  if char_length(trim(coalesce(p_name,''))) not between 1 and 80 or least(p_matches,p_wins,p_eliminations,p_points)<0 or p_wins>p_matches then
    raise exception 'Enter a valid name and nonnegative standings'; end if;
  if p_id is null then insert into public.bv_community_scores(player_name,matches,wins,eliminations,points)
    values(trim(p_name),p_matches,p_wins,p_eliminations,p_points);
  else update public.bv_community_scores set player_name=trim(p_name),matches=p_matches,wins=p_wins,eliminations=p_eliminations,points=p_points
    where id=p_id;
    if not found then raise exception 'Standing is unavailable'; end if;
  end if;
  insert into public.bv2_admin_audit(actor,action,summary) values(auth.uid(),'legacy_scores','Leaderboard standing saved · ' || trim(p_name));
end;
$$;

revoke all on function public.bv2_admin_overview(),public.bv2_admin_announcement(uuid,text,text,boolean),public.bv2_review_report(uuid,boolean,text),
  public.bv2_moderate_squad(uuid,boolean),public.bv2_save_legacy_score(uuid,text,integer,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.bv2_admin_overview(),public.bv2_admin_announcement(uuid,text,text,boolean),public.bv2_review_report(uuid,boolean,text),
  public.bv2_moderate_squad(uuid,boolean),public.bv2_save_legacy_score(uuid,text,integer,integer,integer,integer) to authenticated;
commit;
