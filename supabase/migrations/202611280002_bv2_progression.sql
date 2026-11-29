begin;

create table public.bv2_ranks (
  name text primary key,
  xp integer not null unique check (xp >= 0)
);
insert into public.bv2_ranks values ('Bronze',0),('Silver',300),('Gold',850),('Platinum',1800),
  ('Diamond',3500),('Master',6500),('Immortal',11000),('Legendary',18000);

create table public.bv2_achievements (
  id text primary key,
  title text not null,
  description text not null,
  metric text not null check (metric in ('matches','wins','eliminations','streak','team','mvp','fair_play','xp')),
  threshold integer not null check (threshold > 0),
  theme text unique
);
insert into public.bv2_achievements values
  ('first-blood','First Blood','Record your first verified elimination.','eliminations',1,'void'),
  ('champion','Champion','Win your first verified match.','wins',1,'divine'),
  ('unstoppable','Unstoppable','Win five consecutive verified matches.','streak',5,'inferno'),
  ('veteran','Veteran','Complete 100 verified matches.','matches',100,null),
  ('elite-warrior','Elite Warrior','Record 500 verified eliminations.','eliminations',500,null),
  ('legend','Legend','Reach Legendary rank.','xp',18000,null),
  ('squad-commander','Squad Commander','Complete 20 verified Duo or Squad matches.','team',20,'cosmic'),
  ('thunder-master','Thunder Master','Earn five verified MVP awards to unlock Singularity Core.','mvp',5,'singularity'),
  ('fair-player','Fair Player','Earn five host-verified fair play recognitions.','fair_play',5,null),
  ('first-drop','First Drop','Complete your first verified free match.','matches',1,null);

create table public.bv2_player_identity (
  player_id uuid primary key references public.profiles(id) on delete cascade,
  public_code uuid not null unique default gen_random_uuid(),
  avatar text not null default 'spark' check (avatar in ('spark','eclipse','nova','sentinel','phoenix','orbit')),
  public_card boolean not null default false,
  badges text[] not null default '{}' check (cardinality(badges) <= 3),
  reactor text not null default 'thunder' check (reactor in ('thunder','void','divine','singularity','cosmic','inferno')),
  xp integer not null default 0 check (xp >= 0),
  match_count integer not null default 0,
  wins integer not null default 0,
  eliminations integer not null default 0,
  streak integer not null default 0,
  team_matches integer not null default 0,
  mvps integer not null default 0,
  fair_play integer not null default 0
);

create table public.bv2_results (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('tournament','community')),
  match_id uuid not null,
  player_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  format text not null check (format in ('Solo','Duo','Squad')),
  started_at timestamptz not null,
  submitted_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','verified','rejected')),
  note text not null check (char_length(note) <= 500),
  claimed_eliminations integer not null check (claimed_eliminations between 0 and 100),
  claimed_win boolean not null,
  eliminations integer check (eliminations between 0 and 100),
  won boolean,
  mvp boolean,
  fair_play boolean,
  verified_at timestamptz,
  reviewer uuid references public.profiles(id) on delete set null,
  reason text check (char_length(reason) <= 500),
  unique (source,match_id,player_id)
);
create index bv2_results_player_date on public.bv2_results (player_id,started_at desc);
create index bv2_results_status_date on public.bv2_results (status,submitted_at desc);

create table public.bv2_xp_awards (
  player_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in ('match','achievement')),
  event text not null,
  amount integer not null check (amount > 0),
  awarded_at timestamptz not null default now(),
  primary key(player_id,category,event)
);
create table public.bv2_unlocks (
  player_id uuid not null references public.profiles(id) on delete cascade,
  achievement text not null references public.bv2_achievements(id),
  unlocked_at timestamptz not null default now(),
  primary key(player_id,achievement)
);
create table public.bv2_rank_history (
  player_id uuid not null references public.profiles(id) on delete cascade,
  rank text not null references public.bv2_ranks(name),
  reached_at timestamptz not null default now(),
  primary key(player_id,rank)
);

alter table public.bv2_ranks enable row level security;
alter table public.bv2_achievements enable row level security;
alter table public.bv2_player_identity enable row level security;
alter table public.bv2_results enable row level security;
alter table public.bv2_xp_awards enable row level security;
alter table public.bv2_unlocks enable row level security;
alter table public.bv2_rank_history enable row level security;
revoke all on public.bv2_ranks, public.bv2_achievements, public.bv2_player_identity, public.bv2_results,
  public.bv2_xp_awards, public.bv2_unlocks, public.bv2_rank_history from public,anon,authenticated;
grant select on public.bv2_ranks, public.bv2_achievements to anon,authenticated;
create policy bv2_ranks_read on public.bv2_ranks for select using (true);
create policy bv2_achievements_read on public.bv2_achievements for select using (true);
grant select (id,source,match_id,player_id,title,format,started_at,submitted_at,status,note,claimed_eliminations,claimed_win,
  eliminations,won,mvp,fair_play,verified_at,reason) on public.bv2_results to authenticated;
create policy bv2_result_read on public.bv2_results for select to authenticated
  using (player_id = (select auth.uid()) or (select public.is_admin()));

create function bv_private.bv2_rank(p_xp integer) returns text language sql stable set search_path = '' as $$
  select name from public.bv2_ranks where xp <= p_xp order by xp desc limit 1;
$$;

create function public.bv2_submit_result(p_source text,p_match uuid,p_eliminations integer,p_won boolean,p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m record; result uuid;
begin
  if uid is null then raise exception 'Sign in to submit a result'; end if;
  if p_source = 'tournament' then
    select t.title,t.mode,t.starts_at into m from public.tournaments t
      join public.bv_free_tournament_slots e on e.tournament_id=t.id
      where t.id=p_match and t.entry_fee=0 and t.is_published and t.bv_cancelled_at is null
        and e.player_id=uid and e.status='approved' and e.slot_number is not null;
  elsif p_source = 'community' then
    select t.title,t.mode,t.starts_at into m from public.bv_community_matches t
      join public.bv_community_entries e on e.match_id=t.id
      where t.id=p_match and t.state<>'cancelled' and e.user_id=uid and e.status='approved' and e.slot_number is not null;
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

create function public.bv2_review_result(p_id uuid,p_verify boolean,p_eliminations integer,p_won boolean,p_mvp boolean,p_fair_play boolean,p_reason text)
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
  if match_row.booking is not true or match_row.starts_at is null or match_row.starts_at > now() then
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

create function public.bv2_identity() returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.bv2_player_identity; answer jsonb;
begin
  if uid is null then return null; end if;
  insert into public.bv2_player_identity(player_id) values (uid) on conflict do nothing;
  select * into p from public.bv2_player_identity where player_id=uid;
  select (to_jsonb(p)-'player_id') || jsonb_build_object(
    'nickname',coalesce((select nullif(trim(nickname),'') from public.bv_community_profiles where user_id=uid),'Player'),
    'rank',bv_private.bv2_rank(p.xp), 'level',1+p.xp/250,
    'rank_start',(select max(xp) from public.bv2_ranks where xp<=p.xp),
    'next_rank',(select to_jsonb(r) from public.bv2_ranks r where r.xp>p.xp order by r.xp limit 1),
    'achievements', (select jsonb_agg(to_jsonb(a) || jsonb_build_object('unlocked_at',u.unlocked_at,'progress',
      case a.metric when 'matches' then p.match_count when 'wins' then p.wins when 'streak' then p.streak
        when 'eliminations' then p.eliminations when 'team' then p.team_matches when 'mvp' then p.mvps when 'fair_play' then p.fair_play else p.xp end)
      order by a.id) from public.bv2_achievements a left join public.bv2_unlocks u on u.achievement=a.id and u.player_id=uid),
    'rank_history',coalesce((select jsonb_agg(jsonb_build_object('rank',h.rank,'reached_at',h.reached_at) order by h.reached_at desc,r.xp desc)
      from public.bv2_rank_history h join public.bv2_ranks r on r.name=h.rank where h.player_id=uid),'[]'::jsonb),
    'matches',coalesce((select jsonb_agg(to_jsonb(m) order by m.started_at desc) from
      (select title,started_at,status,won,eliminations,mvp,reason,verified_at as reviewed_at from public.bv2_results where player_id=uid order by started_at desc limit 20) m),'[]'::jsonb)
  ) into answer;
  return answer;
end;
$$;

create function public.bv2_save_identity(p_avatar text,p_public boolean,p_badges text[],p_theme text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in to customize your card'; end if;
  if p_badges is null or cardinality(p_badges)>3 or cardinality(p_badges) <> (select count(distinct tag) from unnest(p_badges) tag)
    or exists(select 1 from unnest(p_badges) b where not exists(select 1 from public.bv2_unlocks where player_id=uid and achievement=b)) then
    raise exception 'Select up to three distinct unlocked badges';
  end if;
  if p_theme is null or (p_theme<>'thunder' and not exists(select 1 from public.bv2_unlocks u join public.bv2_achievements a on a.id=u.achievement
      where u.player_id=uid and a.theme=p_theme)) then raise exception 'Unlock this reactor before equipping it'; end if;
  insert into public.bv2_player_identity(player_id,avatar,public_card,badges,reactor)
    values(uid,p_avatar,p_public,p_badges,p_theme) on conflict(player_id) do update
    set avatar=excluded.avatar,public_card=excluded.public_card,badges=excluded.badges,reactor=excluded.reactor;
end;
$$;

create function public.bv2_hall_of_fame() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('players',coalesce((select jsonb_agg(to_jsonb(players)) from (
    select i.public_code,i.avatar,i.rank,i.xp,i.match_count,i.wins,i.eliminations,i.mvps,i.reactor,i.badges,i.nickname from (
      select p.*,bv_private.bv2_rank(p.xp) as rank,coalesce(nullif(trim(case when position('@' in c.nickname)=0 then c.nickname end),''),'Player') as nickname
      from public.bv2_player_identity p left join public.bv_community_profiles c on c.user_id=p.player_id
      where p.public_card and p.match_count>0 order by p.xp desc,p.public_code limit 24
    ) i) players),'[]'::jsonb),'highlights',coalesce((select jsonb_agg(to_jsonb(records)) from (
      select r.title,r.started_at,r.format,r.won,r.mvp,r.eliminations,p.public_code,p.avatar,
        coalesce(nullif(trim(case when position('@' in c.nickname)=0 then c.nickname end),''),'Player') as nickname
      from public.bv2_results r join public.bv2_player_identity p on p.player_id=r.player_id and p.public_card
      left join public.bv_community_profiles c on c.user_id=r.player_id
      where r.status='verified' and (r.won or r.mvp)
        and ((r.source='tournament' and exists(select 1 from public.tournaments t where t.id=r.match_id and t.is_published))
          or (r.source='community' and exists(select 1 from public.bv_community_matches t where t.id=r.match_id)))
      order by r.started_at desc,r.id limit 30
    ) records),'[]'::jsonb),'teams',coalesce((select jsonb_agg(to_jsonb(team)) from (
      select r.title,r.started_at,r.format,1+(slot.seat-1)/case when r.format='Squad' then 4 else 2 end as team,
        count(*) as verified_players,sum(r.eliminations) as eliminations
      from public.bv2_results r join public.bv2_player_identity p on p.player_id=r.player_id and p.public_card
      join lateral (
        select e.slot_number as seat from public.bv_free_tournament_slots e join public.tournaments t on t.id=e.tournament_id
        where r.source='tournament' and t.is_published and t.bv_cancelled_at is null and e.status='approved' and e.player_id=r.player_id and e.tournament_id=r.match_id
        union all select e.slot_number from public.bv_community_entries e join public.bv_community_matches t on t.id=e.match_id
        where r.source='community' and t.state<>'cancelled' and e.status='approved' and e.user_id=r.player_id and e.match_id=r.match_id
      ) slot on slot.seat is not null
      where r.status='verified' and r.won and r.format<>'Solo'
      group by r.source,r.match_id,r.title,r.started_at,r.format,team having count(*)>=2
      order by sum(r.eliminations) desc,r.started_at desc limit 12
    ) team),'[]'::jsonb));
$$;

revoke all on function public.bv2_submit_result(text,uuid,integer,boolean,text),
  public.bv2_review_result(uuid,boolean,integer,boolean,boolean,boolean,text),public.bv2_identity(),
  public.bv2_save_identity(text,boolean,text[],text),public.bv2_hall_of_fame() from public,anon,authenticated;
grant execute on function public.bv2_submit_result(text,uuid,integer,boolean,text),
  public.bv2_review_result(uuid,boolean,integer,boolean,boolean,boolean,text),public.bv2_identity(),
  public.bv2_save_identity(text,boolean,text[],text) to authenticated;
grant execute on function public.bv2_hall_of_fame() to anon,authenticated;

commit;
