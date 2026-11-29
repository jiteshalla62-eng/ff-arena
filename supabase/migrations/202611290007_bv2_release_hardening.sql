-- Tighten evidence privacy and reporting for projects with the original 2.0 migrations.
begin;

alter table public.bv2_reports add column requires_video boolean not null default false;

update public.bv2_reports r set requires_video=true
where r.kind='match' and exists (select 1 from storage.objects o where o.bucket_id='bv2-report-video'
  and o.name in (r.player_id::text || '/' || r.id::text || '.mp4',r.player_id::text || '/' || r.id::text || '.webm'));

-- Reports are fetched with RLS. They do not need to publish changes over Realtime.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='bv2_reports') then
    alter publication supabase_realtime drop table public.bv2_reports;
  end if;
end $$;

-- Restrictive policies also apply when the project has older permissive Storage policies.
create policy bv2_private_evidence_read_guard on storage.objects as restrictive for select to authenticated
using (bucket_id not in ('bv2-report-video','bv2-evidence') or
  split_part(name,'/',1)=(select auth.uid())::text or (select public.is_admin()));
create policy bv2_private_evidence_anon_read on storage.objects as restrictive for select to anon
using (bucket_id not in ('bv2-report-video','bv2-evidence'));
create policy bv2_private_evidence_anon_insert on storage.objects as restrictive for insert to anon
with check (bucket_id not in ('bv2-report-video','bv2-evidence'));
create policy bv2_private_evidence_no_update on storage.objects as restrictive for update to anon,authenticated
using (bucket_id not in ('bv2-report-video','bv2-evidence'))
with check (bucket_id not in ('bv2-report-video','bv2-evidence'));
create policy bv2_private_evidence_no_delete on storage.objects as restrictive for delete to anon,authenticated
using (bucket_id not in ('bv2-report-video','bv2-evidence'));

drop policy bv2_report_video_insert_guard on storage.objects;
create policy bv2_report_video_upload_guard on storage.objects as restrictive for insert to authenticated
with check (bucket_id is distinct from 'bv2-report-video' or exists (
  select 1 from public.bv2_reports r
    where name=(select auth.uid())::text || '/' || r.id::text
      and r.player_id=(select auth.uid()) and r.kind='match' and r.requires_video and r.status='pending'
));

-- Return only the caller's approved seats and their own incomplete reports.
drop function public.bv2_reportable_matches();
create function public.bv2_reportable_matches()
returns table(source text,match_id uuid,title text,starts_at timestamptz,pending_details text)
language sql stable security definer set search_path='' as $$
  with matches as (
    select 'tournament'::text as source,t.id,t.title::text,t.starts_at
    from public.tournaments t join public.bv_free_tournament_slots e on e.tournament_id=t.id
    where e.player_id=auth.uid() and e.status='approved' and e.slot_number is not null
      and t.entry_fee=0 and t.bv_cancelled_at is null and t.starts_at<=now()
    union all
    select 'community'::text,t.id,t.title::text,t.starts_at
    from public.bv_community_matches t join public.bv_community_entries e on e.match_id=t.id
    where e.user_id=auth.uid() and e.status='approved' and e.slot_number is not null
      and t.state<>'cancelled' and t.starts_at<=now()
  )
  select m.source,m.id,m.title,m.starts_at,
    case when r.status='pending' and o.name is null then r.details end
  from matches m left join public.bv2_reports r on r.player_id=auth.uid() and r.kind='match' and r.context_id=m.id
  left join storage.objects o on o.bucket_id='bv2-report-video' and o.name in (r.player_id::text || '/' || r.id::text,r.player_id::text || '/' || r.id::text || '.mp4',r.player_id::text || '/' || r.id::text || '.webm')
  where r.id is null or (r.status='pending' and o.name is null)
  order by m.starts_at desc;
$$;

create function public.bv2_start_video_report(p_source text,p_match uuid,p_details text) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.bv2_reports; report_id uuid;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  if char_length(trim(coalesce(p_details,''))) not between 12 and 1000 then
    raise exception 'Enter a report explanation between 12 and 1000 characters'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,8));
  select * into existing from public.bv2_reports
    where player_id=uid and kind='match' and context_id=p_match for update;
  if found and (existing.status<>'pending' or existing.details<>trim(p_details)) then
    raise exception 'A report was already submitted for this event'; end if;
  -- A lost upload response can be retried with the same report id.
  if existing.id is not null and exists (
    select 1 from storage.objects where bucket_id='bv2-report-video' and name in (uid::text || '/' || existing.id::text,uid::text || '/' || existing.id::text || '.mp4',uid::text || '/' || existing.id::text || '.webm')
  ) then return existing.id; end if;
  if not exists (select 1 from public.bv2_reportable_matches() m where m.source=p_source and m.match_id=p_match) then
    raise exception 'An approved seat in an eligible match that has started is required'; end if;
  if existing.id is not null then
    update public.bv2_reports set requires_video=true where id=existing.id and not requires_video;
    return existing.id;
  end if;
  report_id:=public.bv2_submit_report('match',p_source,p_match,p_details);
  update public.bv2_reports set requires_video=true where id=report_id;
  return report_id;
end;
$$;

create or replace function public.bv2_review_report(p_id uuid,p_dismiss boolean,p_decision text) returns void
language plpgsql security definer set search_path='' as $$
declare report public.bv2_reports;
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  if p_dismiss is null or char_length(trim(coalesce(p_decision,''))) not between 1 and 500 then raise exception 'Record a moderation decision'; end if;
  select * into report from public.bv2_reports where id=p_id for update;
  if not found or report.status<>'pending' then raise exception 'Report is no longer pending'; end if;
  if not p_dismiss and report.requires_video and not exists (
    select 1 from storage.objects where bucket_id='bv2-report-video'
      and name in (report.player_id::text || '/' || report.id::text,report.player_id::text || '/' || report.id::text || '.mp4',report.player_id::text || '/' || report.id::text || '.webm')
  ) then raise exception 'The gameplay video has not been attached yet'; end if;
  update public.bv2_reports set status=case when p_dismiss then 'dismissed' else 'resolved' end,decision=trim(p_decision),reviewed_at=now()
    where id=p_id;
end;
$$;

revoke all on function public.bv2_reportable_matches(),public.bv2_start_video_report(text,uuid,text) from public,anon,authenticated;
grant execute on function public.bv2_reportable_matches(),public.bv2_start_video_report(text,uuid,text) to authenticated;
-- Align the new progression and match tools with the portal's zero-cost, no-prize catalog.

create or replace function public.bv2_submit_result(p_source text,p_match uuid,p_eliminations integer,p_won boolean,p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m record; result uuid;
begin
  if uid is null then raise exception 'Sign in to submit a result'; end if;
  if p_source = 'tournament' then
    select t.title,t.mode,t.starts_at into m from public.tournaments t
      join public.bv_free_tournament_slots e on e.tournament_id=t.id
      where t.id=p_match and t.entry_fee=0 and t.bv_coin_cost=0 and t.prize_pool=0 and t.is_published and t.bv_cancelled_at is null
        and e.player_id=uid and e.status='approved' and e.slot_number is not null;
  elsif p_source = 'community' then
    select t.title,t.mode,t.starts_at into m from public.bv_community_matches t
      join public.bv_community_entries e on e.match_id=t.id
      where t.id=p_match and t.state<>'cancelled' and t.bv_coin_cost=0 and e.user_id=uid and e.status='approved' and e.slot_number is not null;
  else raise exception 'Unknown match source';
  end if;
  if not found or m.starts_at > now() then raise exception 'A confirmed slot in an eligible match that has started is required'; end if;
  insert into public.bv2_results(source,match_id,player_id,title,format,started_at,claimed_eliminations,claimed_win,note)
    values (p_source,p_match,uid,m.title,m.mode,m.starts_at,p_eliminations,p_won,trim(coalesce(p_note,'')))
    on conflict (source,match_id,player_id) do nothing returning id into result;
  if result is null then raise exception 'You already submitted a result for this match'; end if;
  return result;
end;
$$;

create or replace function public.bv2_review_result(p_id uuid,p_verify boolean,p_eliminations integer,p_won boolean,p_mvp boolean,p_fair_play boolean,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare review public.bv2_results; match_row bv_private.matches; stats public.bv2_player_identity; old_xp integer; new_rank text;
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  select * into review from public.bv2_results where id=p_id for update;
  if not found or review.status<>'pending' then raise exception 'This result is no longer pending'; end if;
  if p_verify is null then raise exception 'Choose a review decision'; end if;
  if not p_verify then
    if nullif(trim(p_reason),'') is null then raise exception 'Enter a rejection reason'; end if;
    update public.bv2_results set status='rejected',reviewer=auth.uid(),verified_at=now(),reason=trim(p_reason) where id=p_id;
    return;
  end if;
  if p_eliminations is null or p_eliminations not between 0 and 100 or p_won is null or p_mvp is null or p_fair_play is null then
    raise exception 'Enter valid verified performance details';
  end if;
  -- Use the booking lock order and hold both rows through the award.
  match_row := bv_private.lock_match(review.source,review.match_id);
  if match_row.booking is not true or match_row.starts_at is null or match_row.starts_at > now() or match_row.cost<>0
    or (review.source='tournament' and exists(select 1 from public.tournaments where id=review.match_id and prize_pool<>0)) then
    raise exception 'This match is no longer eligible for verified progression';
  end if;
  if review.source='tournament' then
    perform 1 from public.bv_free_tournament_slots
      where tournament_id=review.match_id and player_id=review.player_id
        and status='approved' and slot_number between 1 and match_row.capacity for share;
  else
    perform 1 from public.bv_community_entries
      where match_id=review.match_id and user_id=review.player_id
        and status='approved' and slot_number between 1 and match_row.capacity for share;
  end if;
  if not found then raise exception 'An approved free-match registration with a confirmed slot is required to verify this result'; end if;
  -- Serialize progression awards for the same player, including simultaneous reviews of different matches.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(review.player_id::text,0));
  update public.bv2_results set status='verified',eliminations=p_eliminations,won=p_won,mvp=p_mvp,
    fair_play=p_fair_play,verified_at=now(),reviewer=auth.uid(),reason=nullif(trim(p_reason),'') where id=p_id;
  insert into public.bv2_player_identity(player_id) values(review.player_id) on conflict do nothing;
  select xp into old_xp from public.bv2_player_identity where player_id=review.player_id for update;
  insert into public.bv2_xp_awards (player_id,category,event,amount) values (review.player_id,'match',review.id::text,
    50 + 10 * p_eliminations + case when p_won then 100 else 0 end + case when p_fair_play then 25 else 0 end);
  with verified as (
    select *,count(*) filter (where not won) over (order by started_at,id) as streak_group
      from public.bv2_results where player_id=review.player_id and status='verified'
  ), totals as (
    select count(*) as match_count,count(*) filter (where won) as wins,coalesce(sum(eliminations),0) as eliminations,
      count(*) filter (where format <> 'Solo') as team_matches,count(*) filter (where mvp) as mvps,
      count(*) filter (where fair_play) as fair_play from verified
  ), streaks as (select count(*) as games from verified where won group by streak_group)
  update public.bv2_player_identity p set match_count=t.match_count,wins=t.wins,eliminations=t.eliminations,
    streak=coalesce((select max(games) from streaks),0),team_matches=t.team_matches,mvps=t.mvps,fair_play=t.fair_play,
    xp=(select sum(amount) from public.bv2_xp_awards where player_id=review.player_id)
    from totals t where p.player_id=review.player_id returning p.* into stats;

  insert into public.bv2_unlocks(player_id,achievement)
    select review.player_id,a.id from public.bv2_achievements a where a.metric <> 'xp' and a.threshold <=
      case a.metric when 'matches' then stats.match_count when 'wins' then stats.wins when 'eliminations' then stats.eliminations
        when 'streak' then stats.streak when 'team' then stats.team_matches when 'mvp' then stats.mvps when 'fair_play' then stats.fair_play end
    on conflict do nothing;
  insert into public.bv2_xp_awards(player_id,category,event,amount)
    select review.player_id,'achievement',achievement,25 from public.bv2_unlocks where player_id=review.player_id on conflict do nothing;
  insert into public.bv2_unlocks(player_id,achievement)
    select review.player_id,a.id from public.bv2_achievements a where a.metric='xp' and a.threshold <=
      (select sum(amount) from public.bv2_xp_awards where player_id=review.player_id) on conflict do nothing;
  insert into public.bv2_xp_awards(player_id,category,event,amount)
    select review.player_id,'achievement',achievement,25 from public.bv2_unlocks where player_id=review.player_id on conflict do nothing;
  update public.bv2_player_identity set xp=(select sum(amount) from public.bv2_xp_awards where player_id=review.player_id)
    where player_id=review.player_id returning bv_private.bv2_rank(xp) into new_rank;
  insert into public.bv2_rank_history (player_id,rank) select review.player_id,r.name from public.bv2_ranks r
    where r.xp > old_xp and r.xp <= (select xp from public.bv2_ranks where name=new_rank) on conflict do nothing;
end;
$$;

create or replace function public.bv2_set_match_command(p_source text,p_match uuid,p_status text,p_rules text) returns void
language plpgsql security definer set search_path = '' as $$
declare kickoff timestamptz; current_status text;
begin
  if not public.is_admin() then raise exception 'Host access required'; end if;
  if p_source='tournament' then
    select starts_at into kickoff from public.tournaments where id=p_match and is_published and entry_fee=0 and bv_coin_cost=0 and prize_pool=0 and bv_cancelled_at is null;
  elsif p_source='community' then
    select starts_at into kickoff from public.bv_community_matches where id=p_match and bv_coin_cost=0 and state<>'cancelled';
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

create or replace function public.bv2_squad_state() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); current_squad uuid; member_role text; squad jsonb; activity jsonb;
begin
  if uid is null then return null; end if;
  select squad_id,role into current_squad,member_role from public.bv2_squad_members where player_id=uid;
  if current_squad is not null then
    with entries as (
      select m.player_id,'tournament' as source,t.id as match_id,t.title,t.starts_at,t.mode,
        1+(e.slot_number-1)/case when t.mode='Squad' then 4 else 2 end as team
      from public.bv2_squad_members m join public.bv_free_tournament_slots e on e.player_id=m.player_id and e.status='approved' and e.slot_number is not null
        join public.tournaments t on t.id=e.tournament_id and t.entry_fee=0 and t.bv_coin_cost=0 and t.prize_pool=0 and t.mode<>'Solo' and t.bv_cancelled_at is null and t.starts_at>=m.joined_at
      where m.squad_id=current_squad
      union all
      select m.player_id,'community',t.id,t.title,t.starts_at,t.mode,1+(e.slot_number-1)/case when t.mode='Squad' then 4 else 2 end
      from public.bv2_squad_members m join public.bv_community_entries e on e.user_id=m.player_id and e.status='approved' and e.slot_number is not null
        join public.bv_community_matches t on t.id=e.match_id and t.bv_coin_cost=0 and t.mode<>'Solo' and t.state<>'cancelled' and t.starts_at>=m.joined_at
      where m.squad_id=current_squad
    ), teams as (
      select e.source,e.match_id,e.title,e.starts_at,e.mode,e.team,count(r.id) as verified,
        coalesce(bool_and(r.won),false) as victory,coalesce(sum(r.eliminations),0) as eliminations
      from entries e left join public.bv2_results r on r.source=e.source and r.match_id=e.match_id and r.player_id=e.player_id and r.status='verified'
      group by e.source,e.match_id,e.title,e.starts_at,e.mode,e.team having count(*)>1
    ), totals as (select count(*) filter(where verified>=2) matches,count(*) filter(where verified>=2 and victory) wins,
      coalesce(sum(eliminations) filter(where verified>=2),0) eliminations from teams)
    select jsonb_build_object('matches',t.matches,'wins',t.wins,'eliminations',t.eliminations,
      'rank',bv_private.bv2_rank(least(2147483647,t.matches*50+t.wins*150+t.eliminations*10)::integer),
      'upcoming',coalesce((select jsonb_agg(to_jsonb(g) order by g.starts_at) from
        (select distinct title,starts_at,mode from teams where starts_at>now() order by starts_at limit 12) g),'[]'::jsonb)) into activity from totals t;
    select jsonb_build_object('id',s.id,'name',s.name,'emblem',s.emblem,'role',member_role,'suspended',s.suspended,'activity',activity,
      'members',(select jsonb_agg(jsonb_build_object('public_code',p.public_code,'nickname',bv_private.bv2_display_name(m.player_id),
          'avatar',p.avatar,'role',m.role,'self',m.player_id=uid,'blocked',not bv_private.bv2_invitation_allowed(uid,m.player_id)) order by m.role,m.joined_at)
        from public.bv2_squad_members m join public.bv2_player_identity p on p.player_id=m.player_id where m.squad_id=s.id)) into squad
      from public.bv2_squads s where s.id=current_squad;
  end if;
  return jsonb_build_object('squad',squad,
    'invites',coalesce((select jsonb_agg(jsonb_build_object('token',i.token,'squad',s.name,'created_at',i.created_at,'expires_at',i.expires_at) order by i.created_at desc)
      from public.bv2_squad_invites i join public.bv2_squads s on s.id=i.squad_id
      where i.recipient=uid and i.state='pending' and i.expires_at>now() and not s.suspended and s.archived_at is null
        and bv_private.bv2_invitation_allowed(i.inviter,uid)),'[]'::jsonb),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object('public_code',p.public_code,'nickname',bv_private.bv2_display_name(p.player_id)))
      from public.bv2_blocks b join public.bv2_player_identity p on p.player_id=b.blocked where b.blocker=uid),'[]'::jsonb));
end;
$$;

create or replace function public.bv2_admin_overview() returns jsonb language plpgsql stable security definer set search_path='' as $$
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
      from (select 'tournament' as source,id,title,starts_at,slots_total as slots from public.tournaments where entry_fee=0 and bv_coin_cost=0 and prize_pool=0 and is_published and bv_cancelled_at is null
        union all select 'community',id,title,starts_at,slots from public.bv_community_matches where bv_coin_cost=0 and state<>'cancelled') e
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

commit;
