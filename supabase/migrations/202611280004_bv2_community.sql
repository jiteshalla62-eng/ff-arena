begin;

alter table public.bv_community_announcements add column important boolean not null default false;

create table public.bv2_squads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 3 and 28 and position('@' in name)=0),
  emblem text not null check (emblem in ('spark','eclipse','nova','sentinel','phoenix','orbit')),
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  suspended boolean not null default false
);
create unique index bv2_active_squad_name on public.bv2_squads(lower(name)) where archived_at is null;

create table public.bv2_squad_members (
  player_id uuid primary key references public.profiles(id) on delete cascade,
  squad_id uuid not null references public.bv2_squads(id),
  role text not null check(role in ('captain','member')),
  joined_at timestamptz not null default now()
);
create index bv2_members_by_squad on public.bv2_squad_members(squad_id,joined_at);
create unique index bv2_one_captain on public.bv2_squad_members(squad_id) where role='captain';

create table public.bv2_squad_invites (
  token uuid primary key default gen_random_uuid(),
  squad_id uuid not null references public.bv2_squads(id),
  inviter uuid not null references public.profiles(id) on delete cascade,
  recipient uuid not null references public.profiles(id) on delete cascade,
  state text not null default 'pending' check(state in ('pending','accepted','declined','expired','revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default(now()+interval '48 hours'),
  check(inviter<>recipient)
);
create index bv2_invites_by_target on public.bv2_squad_invites(recipient,state,expires_at);
create index bv2_invites_rate_limit on public.bv2_squad_invites(inviter,created_at desc);
create unique index bv2_invite_once_pending on public.bv2_squad_invites(squad_id,recipient) where state='pending';

create table public.bv2_blocks (
  blocker uuid not null references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(blocker,blocked), check(blocker<>blocked)
);

create table public.bv2_reports (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check(kind in ('match','squad')),
  subject text not null,
  context_id uuid not null,
  details text not null check(char_length(trim(details)) between 12 and 1000),
  status text not null default 'pending' check (status in ('pending','resolved','dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  decision text check (char_length(decision)<=500),
  unique(player_id,kind,context_id)
);
create index bv2_report_queue on public.bv2_reports(status,created_at desc);
create index bv2_report_rate_limit on public.bv2_reports(player_id,created_at desc);

alter table public.bv2_squads enable row level security;
alter table public.bv2_squad_members enable row level security;
alter table public.bv2_squad_invites enable row level security;
alter table public.bv2_blocks enable row level security;
alter table public.bv2_reports enable row level security;
revoke all on public.bv2_squads,public.bv2_squad_members,public.bv2_squad_invites,public.bv2_blocks,public.bv2_reports from public,anon,authenticated;
grant select on public.bv2_reports to authenticated;
create policy bv2_reports_read on public.bv2_reports for select to authenticated using (player_id=(select auth.uid()) or (select public.is_admin()));
grant select (token,recipient,state,created_at,expires_at) on public.bv2_squad_invites to authenticated;
create policy bv2_invite_read_recipient on public.bv2_squad_invites for select to authenticated using (recipient=(select auth.uid()));

create function bv_private.bv2_display_name(p_player uuid) returns text language sql stable set search_path='' as $$
  select coalesce((select nullif(trim(nickname),'') from public.bv_community_profiles where user_id=p_player and position('@' in nickname)=0),'Player');
$$;

create function bv_private.bv2_invitation_allowed(a uuid,b uuid) returns boolean language sql stable set search_path='' as $$
  select not exists (select 1 from public.bv2_blocks where (blocker=a and blocked=b) or (blocker=b and blocked=a));
$$;

create function public.bv2_create_squad(p_name text,p_emblem text) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); squad uuid;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,6));
  if exists(select 1 from public.bv2_squad_members where player_id=uid) then raise exception 'Leave your current squad first'; end if;
  insert into public.bv2_squads(name,emblem) values(trim(p_name),p_emblem) returning id into squad;
  insert into public.bv2_squad_members(player_id,squad_id,role) values(uid,squad,'captain');
  insert into public.bv2_player_identity(player_id) values(uid) on conflict do nothing;
  return squad;
end;
$$;

create function public.bv2_invite_squad(p_public_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); squad uuid; target uuid; link uuid;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,7));
  select s.id into squad from public.bv2_squad_members m join public.bv2_squads s on s.id=m.squad_id
    where m.player_id=uid and m.role='captain' and s.archived_at is null and not s.suspended for update of s;
  if squad is null then raise exception 'Active squad captain access required'; end if;
  if (select count(*) from public.bv2_squad_invites where inviter=uid and created_at>now()-interval '1 hour')>=8 then
    raise exception 'Invitation limit reached. Try again later';
  end if;
  select player_id into target from public.bv2_player_identity where public_code=p_public_id;
  if target is null or target=uid or not bv_private.bv2_invitation_allowed(uid,target)
    or exists(select 1 from public.bv2_squad_members where player_id=target) then raise exception 'This player cannot receive an invitation'; end if;
  update public.bv2_squad_invites set state='expired' where squad_id=squad and recipient=target and state='pending' and expires_at<=now();
  select token into link from public.bv2_squad_invites where squad_id=squad and recipient=target and state='pending';
  if link is null then
    insert into public.bv2_squad_invites(squad_id,inviter,recipient) values(squad,uid,target) returning token into link;
  end if;
  return link;
end;
$$;

create function public.bv2_decide_invite(p_token uuid,p_accept boolean) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); invite public.bv2_squad_invites; locked_squad uuid;
begin
  if uid is null or p_accept is null then raise exception 'Sign in and choose a decision'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,6));
  select squad_id into locked_squad from public.bv2_squad_invites where token=p_token and recipient=uid;
  if not found then raise exception 'Invitation is unavailable'; end if;
  perform 1 from public.bv2_squads where id=locked_squad and archived_at is null and not suspended for update;
  if not found then raise exception 'Invitation is unavailable'; end if;
  select * into invite from public.bv2_squad_invites where token=p_token and recipient=uid and state='pending' and expires_at>now() for update;
  if not found or not bv_private.bv2_invitation_allowed(invite.inviter,uid) then raise exception 'Invitation is unavailable'; end if;
  if p_accept then
    if exists(select 1 from public.bv2_squad_members where player_id=uid) then raise exception 'Leave your current squad first'; end if;
    if (select count(*) from public.bv2_squad_members where squad_id=locked_squad)>=12 then raise exception 'This squad is full'; end if;
    insert into public.bv2_squad_members(player_id,squad_id,role) values(uid,locked_squad,'member');
  end if;
  update public.bv2_squad_invites set state=case when p_accept then 'accepted' else 'declined' end where token=p_token;
end;
$$;

create function public.bv2_manage_squad(p_remove uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); squad uuid; member uuid; heir uuid; captain boolean;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  select squad_id into squad from public.bv2_squad_members where player_id=uid;
  if squad is null then raise exception 'You are not in a squad'; end if;
  perform 1 from public.bv2_squads where id=squad for update;
  select (role='captain') into captain from public.bv2_squad_members where player_id=uid and squad_id=squad;
  if not found then raise exception 'Squad membership changed'; end if;
  member:=uid;
  if p_remove is not null then
    if not captain then raise exception 'Squad captain access required'; end if;
    select player_id into member from public.bv2_player_identity where public_code=p_remove;
    if member is null or member=uid then raise exception 'Choose another squad member'; end if;
  end if;
  delete from public.bv2_squad_members where player_id=member and squad_id=squad;
  if not found then raise exception 'Squad member is unavailable'; end if;
  if member=uid and captain then
    update public.bv2_squad_invites set state='revoked' where inviter=uid and squad_id=squad and state='pending';
    select player_id into heir from public.bv2_squad_members where squad_id=squad order by joined_at,player_id limit 1;
    if heir is null then update public.bv2_squads set archived_at=now() where id=squad;
    else update public.bv2_squad_members set role='captain' where player_id=heir; end if;
  end if;
end;
$$;

create function public.bv2_block_player(p_public_id uuid,p_block boolean) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid;
begin
  select player_id into target from public.bv2_player_identity where public_code=p_public_id;
  if uid is null or target is null or uid=target or p_block is null then raise exception 'Choose a valid player'; end if;
  if p_block then
    insert into public.bv2_blocks(blocker,blocked) values(uid,target) on conflict do nothing;
    update public.bv2_squad_invites set state='revoked' where state='pending'
      and ((inviter=uid and recipient=target) or (inviter=target and recipient=uid));
  else delete from public.bv2_blocks where blocker=uid and blocked=target;
  end if;
end;
$$;

create function public.bv2_squad_state() returns jsonb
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
        join public.tournaments t on t.id=e.tournament_id and t.entry_fee=0 and t.mode<>'Solo' and t.bv_cancelled_at is null and t.starts_at>=m.joined_at
      where m.squad_id=current_squad
      union all
      select m.player_id,'community',t.id,t.title,t.starts_at,t.mode,1+(e.slot_number-1)/case when t.mode='Squad' then 4 else 2 end
      from public.bv2_squad_members m join public.bv_community_entries e on e.user_id=m.player_id and e.status='approved' and e.slot_number is not null
        join public.bv_community_matches t on t.id=e.match_id and t.mode<>'Solo' and t.state<>'cancelled' and t.starts_at>=m.joined_at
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

create function public.bv2_submit_report(p_kind text,p_source text,p_context uuid,p_details text) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); label text; result uuid;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,8));
  if (select count(*) from public.bv2_reports where player_id=uid and created_at>now()-interval '1 day')>=6 then raise exception 'Report limit reached'; end if;
  if p_kind='squad' then
    select name into label from public.bv2_squads s where id=p_context and
      (exists(select 1 from public.bv2_squad_members where squad_id=s.id and player_id=uid)
        or exists(select 1 from public.bv2_squad_invites where squad_id=s.id and recipient=uid));
  elsif p_kind='match' and p_source='tournament' then
    select title into label from public.tournaments t join public.bv_free_tournament_slots e on e.tournament_id=t.id
      where t.id=p_context and t.entry_fee=0 and e.player_id=uid and e.status='approved' and e.slot_number is not null;
  elsif p_kind='match' and p_source='community' then
    select title into label from public.bv_community_matches t join public.bv_community_entries e on e.match_id=t.id
      where t.id=p_context and e.user_id=uid and e.status='approved' and e.slot_number is not null;
  end if;
  if label is null then raise exception 'You can only report a squad or match you can access'; end if;
  insert into public.bv2_reports(player_id,kind,subject,context_id,details) values(uid,p_kind,label,p_context,trim(p_details))
    on conflict(player_id,kind,context_id) do nothing returning id into result;
  if result is null then raise exception 'A report was already submitted for this event'; end if;
  return result;
end;
$$;

revoke all on function public.bv2_create_squad(text,text),public.bv2_invite_squad(uuid),public.bv2_decide_invite(uuid,boolean),
  public.bv2_manage_squad(uuid),public.bv2_block_player(uuid,boolean),public.bv2_squad_state(),public.bv2_submit_report(text,text,uuid,text)
  from public,anon,authenticated;
grant execute on function public.bv2_create_squad(text,text),public.bv2_invite_squad(uuid),public.bv2_decide_invite(uuid,boolean),
  public.bv2_manage_squad(uuid),public.bv2_block_player(uuid,boolean),public.bv2_squad_state(),public.bv2_submit_report(text,text,uuid,text) to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.bv2_squad_invites,public.bv2_reports;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='bv_community_announcements') then
      alter publication supabase_realtime add table public.bv_community_announcements;
    end if;
  end if;
  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
      values ('bv2-evidence','bv2-evidence',false,4194304,array['image/jpeg','image/png','image/webp']);
    execute $rule$create policy bv2_evidence_read on storage.objects for select to authenticated
      using (bucket_id='bv2-evidence' and (split_part(name,'/',1)=(select auth.uid())::text or (select public.is_admin())))$rule$;
    execute $rule$create policy bv2_evidence_upload on storage.objects for insert to authenticated
      with check (bucket_id='bv2-evidence')$rule$;
    execute $rule$create policy bv2_evidence_upload_signed_in on storage.objects as restrictive for insert to anon
      with check (bucket_id is distinct from 'bv2-evidence')$rule$;
    execute $rule$create policy bv2_evidence_upload_path on storage.objects as restrictive for insert to authenticated
      with check (bucket_id is distinct from 'bv2-evidence' or (
        name = (select auth.uid())::text || '/' || split_part(name,'/',2)
        and split_part(name,'/',2) ~ '^[0-9a-f-]{36}\.(png|jpg|webp)$'
        and (exists(select 1 from public.bv2_results r where r.id::text=split_part(split_part(storage.objects.name,'/',2),'.',1)
            and r.player_id=(select auth.uid()) and r.status='pending')
          or exists(select 1 from public.bv2_reports r where r.id::text=split_part(split_part(storage.objects.name,'/',2),'.',1)
            and r.player_id=(select auth.uid()) and r.status='pending'))))$rule$;
  end if;
end $$;
commit;
