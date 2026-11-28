begin;

create schema if not exists bv_private;
revoke all on schema bv_private from public, anon, authenticated;

create function bv_private.welcome_wallet() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
    values (new.id, coalesce(new.raw_user_meta_data->>'display_name', 'Player'))
    on conflict (id) do nothing;
  insert into public.bv_wallets (player_id, balance) values (new.id, 20) on conflict (player_id) do nothing;
  if found then
    insert into public.bv_coin_transactions (player_id, amount, balance_after, kind, description)
      values (new.id, 20, 20, 'welcome', 'Welcome reward');
  end if;
  return new;
end;
$$;
-- Lock auth.users first, in the same order as a signup that writes the profile.
-- The new trigger becomes visible only after the wallet tables and backfill commit.
create trigger zz_bv_welcome_wallet after insert on auth.users
  for each row execute function bv_private.welcome_wallet();

-- EXISTS always returns a boolean. Keep the existing name and signature used by RLS and paid entry.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Keep player profile edits on the existing display-name field. A table-wide grant
-- would override a column revoke, so clear both forms of grant for the role field.
revoke insert, update on public.profiles from public, anon, authenticated;
revoke insert (role), update (id, role) on public.profiles from public, anon, authenticated;
grant update (display_name) on public.profiles to authenticated;
create policy bv_profile_safe_insert on public.profiles as restrictive for insert to anon, authenticated
  with check ((id = (select auth.uid()) and role = 'player') or (select public.is_admin()) is true);
create policy bv_profile_safe_update on public.profiles as restrictive for update to anon, authenticated
  using (id = (select auth.uid()) or (select public.is_admin()) is true)
  with check ((id = (select auth.uid()) and role = 'player') or (select public.is_admin()) is true);

-- Keep the two existing free-entry catalogs and their registrations.
alter table public.tournaments add column if not exists bv_coin_cost integer not null default 0;
alter table public.tournaments add column if not exists bv_cancelled_at timestamptz;
alter table public.tournaments add constraint bv_free_tournament_coin_cost
  check (bv_coin_cost >= 0 and (entry_fee = 0 or bv_coin_cost = 0));
alter table public.tournaments add constraint bv_only_free_tournament_cancellation
  check (bv_cancelled_at is null or entry_fee = 0);

create table if not exists public.bv_free_tournament_slots (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  player_id uuid not null references public.profiles(id) on delete cascade,
  player_name text not null,
  game_uid text not null,
  team_name text default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  slot_number integer,
  primary key (tournament_id, player_id)
);
alter table public.bv_free_tournament_slots add column if not exists slot_number integer;
alter table public.bv_free_tournament_slots add column bv_uid_key text;

create table if not exists public.bv_community_matches (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  starts_at timestamptz not null,
  mode text not null check (mode in ('Solo', 'Duo', 'Squad')),
  slots integer not null check (slots between 1 and 100),
  state text not null default 'open' check (state in ('open', 'closed', 'cancelled'))
);
alter table public.bv_community_matches add column if not exists bv_coin_cost integer not null default 0;
alter table public.bv_community_matches add constraint bv_community_coin_cost check (bv_coin_cost >= 0);

create table if not exists public.bv_community_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  nickname text not null,
  team text default ''
);
alter table public.bv_community_profiles add column if not exists game_uid text;

create table if not exists public.bv_community_entries (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.bv_community_matches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  nickname text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  slot_number integer
);
alter table public.bv_community_entries add column if not exists slot_number integer;
alter table public.bv_community_entries add column if not exists game_uid text;
alter table public.bv_community_entries add column bv_uid_key text;

create table if not exists public.bv_community_rooms (
  match_id uuid primary key references public.bv_community_matches(id) on delete cascade,
  room_code text not null,
  room_password text not null
);
create table if not exists public.bv_community_scores (
  id uuid primary key default gen_random_uuid(),
  player_name text not null,
  matches integer not null default 0,
  wins integer not null default 0,
  eliminations integer not null default 0,
  points integer not null default 0
);
create table if not exists public.bv_community_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists bv_free_one_registration on public.bv_free_tournament_slots(tournament_id, player_id);
create unique index if not exists bv_community_one_registration on public.bv_community_entries(match_id, user_id);
create unique index if not exists bv_free_one_booking on public.bv_free_tournament_slots(tournament_id, slot_number)
  where status = 'approved' and slot_number is not null;
create unique index if not exists bv_community_one_booking on public.bv_community_entries(match_id, slot_number)
  where status = 'approved' and slot_number is not null;
-- Legacy UID collisions retain both existing records and bookings. The write
-- trigger checks legacy rows, and these indexes enforce new UID claims.
create unique index bv_free_one_uid on public.bv_free_tournament_slots(tournament_id, bv_uid_key)
  where status = 'approved' and bv_uid_key is not null;
create unique index bv_community_one_uid on public.bv_community_entries(match_id, bv_uid_key)
  where status = 'approved' and bv_uid_key is not null;
create index if not exists bv_free_entries_by_player on public.bv_free_tournament_slots(player_id);
create index if not exists bv_community_entries_by_player on public.bv_community_entries(user_id);

create table public.bv_wallets (
  player_id uuid primary key references public.profiles(id) on delete cascade,
  balance bigint not null default 0 check (balance >= 0)
);
create table public.bv_coin_transactions (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.bv_wallets(player_id) on delete cascade,
  amount integer not null check (amount <> 0),
  balance_after bigint not null check (balance_after >= 0),
  kind text not null,
  description text not null,
  match_source text check (match_source in ('community', 'tournament')),
  match_id uuid,
  admin_id uuid references public.profiles(id) on delete set null,
  request_id uuid unique,
  refund_of uuid unique references public.bv_coin_transactions(id),
  created_at timestamptz not null default clock_timestamp(),
  constraint bv_coin_transaction_kind check (
    (kind = 'welcome' and amount = 20 and refund_of is null)
    or (kind = 'registration' and amount < 0 and match_source is not null and match_id is not null and refund_of is null)
    or (kind = 'refund' and amount > 0 and match_source is not null and match_id is not null and refund_of is not null)
    or (kind = 'admin_adjustment' and request_id is not null and refund_of is null)
  )
);
create index bv_coin_history on public.bv_coin_transactions(player_id, created_at desc, id desc);
create unique index bv_coin_welcome_once on public.bv_coin_transactions(player_id) where kind = 'welcome';
create unique index bv_coin_join_once on public.bv_coin_transactions(match_source, match_id, player_id)
  where kind = 'registration';

-- Existing accounts start at zero. Signup opens new wallets with the welcome credit.
insert into public.profiles (id, display_name)
  select id, coalesce(raw_user_meta_data->>'display_name', 'Player') from auth.users
  on conflict (id) do nothing;
insert into public.bv_wallets (player_id) select id from public.profiles on conflict (player_id) do nothing;

alter table public.bv_wallets enable row level security;
alter table public.bv_coin_transactions enable row level security;
revoke all on public.bv_wallets, public.bv_coin_transactions from public, anon, authenticated;
grant select on public.bv_wallets, public.bv_coin_transactions to authenticated;
create policy bv_wallet_read on public.bv_wallets for select to authenticated
  using (player_id = (select auth.uid()) or (select public.is_admin()));
create policy bv_coin_history_read on public.bv_coin_transactions for select to authenticated
  using (player_id = (select auth.uid()) or (select public.is_admin()));

-- Replace legacy free-entry policies so clients cannot bypass the atomic RPCs.
do $$
declare item record;
begin
  for item in select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'bv_free_tournament_slots', 'bv_community_matches', 'bv_community_profiles', 'bv_community_entries',
      'bv_community_rooms', 'bv_community_scores', 'bv_community_announcements'
    )
  loop
    execute format('drop policy %I on public.%I', item.policyname, item.tablename);
  end loop;
  for item in select p.oid::regprocedure as signature from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'bv_join_community_match', 'bv_review_community_entry', 'bv_choose_community_slot',
      'bv_request_free_slot', 'bv_decide_free_slot', 'bv_reserve_free_slot'
    )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', item.signature);
  end loop;
end;
$$;

alter table public.bv_free_tournament_slots enable row level security;
alter table public.bv_community_matches enable row level security;
alter table public.bv_community_profiles enable row level security;
alter table public.bv_community_entries enable row level security;
alter table public.bv_community_rooms enable row level security;
alter table public.bv_community_scores enable row level security;
alter table public.bv_community_announcements enable row level security;

revoke all on public.bv_free_tournament_slots, public.bv_community_entries from public, anon, authenticated;
grant select on public.bv_free_tournament_slots, public.bv_community_entries to authenticated;
grant select on public.bv_community_matches, public.bv_community_scores, public.bv_community_announcements to anon, authenticated;
grant insert, update on public.bv_community_matches, public.bv_community_scores, public.bv_community_announcements to authenticated;
grant select, insert, update on public.bv_community_profiles, public.bv_community_rooms to authenticated;

create policy bv_free_entry_read on public.bv_free_tournament_slots for select to authenticated
  using (player_id = (select auth.uid()) or (select public.is_admin()));

-- Retain access for any hosts already recognized by the Community Hub.
create function public.bv_can_manage_community() returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  legacy_role regprocedure := to_regprocedure('public.bv_is_community_admin()');
  allowed boolean;
begin
  if public.is_admin() is true then return true; end if;
  if legacy_role is null or not has_function_privilege(legacy_role, 'execute') then return false; end if;
  execute 'select public.bv_is_community_admin()' into allowed;
  return coalesce(allowed, false);
end;
$$;
revoke execute on function public.bv_can_manage_community() from public, anon, authenticated;
grant execute on function public.bv_can_manage_community() to authenticated;

create policy bv_community_entry_read on public.bv_community_entries for select to authenticated
  using (user_id = (select auth.uid()) or (select public.bv_can_manage_community()));
create policy bv_community_match_read on public.bv_community_matches for select using (true);
create policy bv_community_match_admin on public.bv_community_matches for all to authenticated
  using ((select public.bv_can_manage_community())) with check ((select public.bv_can_manage_community()));
create policy bv_community_scores_read on public.bv_community_scores for select using (true);
create policy bv_community_scores_admin on public.bv_community_scores for all to authenticated
  using ((select public.bv_can_manage_community())) with check ((select public.bv_can_manage_community()));
create policy bv_community_news_read on public.bv_community_announcements for select using (true);
create policy bv_community_news_admin on public.bv_community_announcements for all to authenticated
  using ((select public.bv_can_manage_community())) with check ((select public.bv_can_manage_community()));
create policy bv_community_profile_own on public.bv_community_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy bv_community_room_read on public.bv_community_rooms for select to authenticated
  using ((select public.bv_can_manage_community()) or exists (
    select 1 from public.bv_community_entries e join public.bv_community_matches m on m.id = e.match_id
    where e.match_id = bv_community_rooms.match_id and e.user_id = (select auth.uid())
      and e.status = 'approved' and m.state <> 'cancelled'
  ));
create policy bv_community_room_admin on public.bv_community_rooms for all to authenticated
  using ((select public.bv_can_manage_community())) with check ((select public.bv_can_manage_community()));

create view bv_private.matches as
  select 'tournament'::text as source, id, title::text, mode::text, slots_total as capacity, starts_at,
         bv_coin_cost as cost, is_published as visible, is_published and bv_cancelled_at is null as joining,
         is_published and bv_cancelled_at is null as booking, bv_cancelled_at is not null as cancelled
    from public.tournaments where entry_fee = 0
  union all
  select 'community', id, title::text, mode::text, slots, starts_at, bv_coin_cost, true, state = 'open',
         state <> 'cancelled', state = 'cancelled'
    from public.bv_community_matches;

create view bv_private.entries as
  select 'tournament'::text as source, tournament_id as match_id, player_id, player_name::text,
         game_uid::text, status::text, slot_number::integer
    from public.bv_free_tournament_slots
  union all
  select 'community', match_id, user_id, nickname::text, game_uid::text, status::text, slot_number::integer
    from public.bv_community_entries;

create function bv_private.lock_match(p_source text, p_match uuid) returns bv_private.matches
language plpgsql set search_path = '' as $$
declare match_row bv_private.matches;
begin
  if p_source = 'tournament' then
    perform 1 from public.tournaments where id = p_match and entry_fee = 0 for update;
  elsif p_source = 'community' then
    perform 1 from public.bv_community_matches where id = p_match for update;
  else
    raise exception 'Unknown free match type.';
  end if;
  if not found then raise exception 'Free match not found.'; end if;
  select * into match_row from bv_private.matches where source = p_source and id = p_match;
  return match_row;
end;
$$;

create function bv_private.free_uid_key(p_uid text) returns text
language sql immutable strict set search_path = '' as $$
  select case when normalized ~ '^[0-9]+$' then coalesce(nullif(ltrim(normalized, '0'), ''), '0')
              else nullif(normalized, '') end
  from (select regexp_replace(lower(p_uid), '[[:space:]]+', '', 'g') as normalized) uid;
$$;

create function bv_private.check_free_uid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  match_source text := tg_argv[0];
  target_match uuid;
  player uuid;
  uid_key text;
begin
  if new.status is distinct from 'approved' then
    new.bv_uid_key := null;
    return new;
  end if;
  uid_key := bv_private.free_uid_key(new.game_uid::text);
  if match_source = 'tournament' then
    target_match := new.tournament_id;
    player := new.player_id;
    if tg_op = 'UPDATE' and old.status = 'approved' and old.tournament_id = target_match and old.player_id = player
       and bv_private.free_uid_key(old.game_uid::text) is not distinct from uid_key then
      new.bv_uid_key := old.bv_uid_key;
      return new;
    end if;
  else
    target_match := new.match_id;
    player := new.user_id;
    if tg_op = 'UPDATE' and old.status = 'approved' and old.match_id = target_match and old.user_id = player
       and bv_private.free_uid_key(old.game_uid::text) is not distinct from uid_key then
      new.bv_uid_key := old.bv_uid_key;
      return new;
    end if;
  end if;
  if uid_key is null then raise exception 'Enter a Free Fire UID.'; end if;
  perform bv_private.lock_match(match_source, target_match);
  if exists (
    select 1 from bv_private.entries e where e.source = match_source and e.match_id = target_match
      and e.player_id <> player and e.status = 'approved' and bv_private.free_uid_key(e.game_uid) = uid_key
  ) or (match_source = 'tournament' and exists (
    select 1 from public.registrations r where r.tournament_id = target_match and r.status = 'approved'
      and bv_private.free_uid_key(r.game_uid::text) = uid_key
  )) then raise exception 'This Free Fire UID is already registered for this match.'; end if;
  new.bv_uid_key := uid_key;
  return new;
end;
$$;
create trigger zz_bv_tournament_uid before insert or update of tournament_id, player_id, status, game_uid, bv_uid_key
  on public.bv_free_tournament_slots for each row execute function bv_private.check_free_uid('tournament');
create trigger zz_bv_community_uid before insert or update of match_id, user_id, status, game_uid, bv_uid_key
  on public.bv_community_entries for each row execute function bv_private.check_free_uid('community');

-- Require a matching debit for a new approval, including writes through older functions.
-- Existing approved rows are grandfathered, including when a player books a slot.
create function bv_private.require_join_debit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target_source text := tg_argv[0];
  target_match uuid;
  player uuid;
  required_cost integer;
begin
  if new.status is distinct from 'approved' then return null; end if;
  if target_source = 'tournament' then
    target_match := new.tournament_id;
    player := new.player_id;
    if tg_op = 'UPDATE' and old.status = 'approved' and old.tournament_id = target_match and old.player_id = player then
      return null;
    end if;
  else
    target_match := new.match_id;
    player := new.user_id;
    if tg_op = 'UPDATE' and old.status = 'approved' and old.match_id = target_match and old.user_id = player then
      return null;
    end if;
  end if;
  select m.cost into required_cost from bv_private.matches m where m.source = target_source and m.id = target_match;
  if required_cost > 0 and not exists (
    select 1 from public.bv_coin_transactions debit
    where debit.match_source = target_source and debit.match_id = target_match and debit.player_id = player
      and debit.kind = 'registration' and debit.amount = -required_cost
      and not exists (select 1 from public.bv_coin_transactions refund where refund.refund_of = debit.id)
  ) then raise exception 'Use the free tournament join flow to pay the BV Coin requirement.'; end if;
  return null;
end;
$$;
create trigger bv_tournament_join_debit after insert or update of tournament_id, player_id, status
  on public.bv_free_tournament_slots for each row execute function bv_private.require_join_debit('tournament');
create trigger bv_community_join_debit after insert or update of match_id, user_id, status
  on public.bv_community_entries for each row execute function bv_private.require_join_debit('community');

-- Keep historical free rows in the original registration table, but send new
-- free registrations to the wallet-backed path. Paid registrations are unaffected.
create function bv_private.require_free_join() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.tournament_id = old.tournament_id and new.player_id = old.player_id then return new; end if;
  if exists (select 1 from public.tournaments where id = new.tournament_id and entry_fee = 0) then
    raise exception 'Use the free tournament join flow to register for this match.';
  end if;
  return new;
end;
$$;
create trigger bv_require_free_join before insert or update of tournament_id, player_id on public.registrations
  for each row execute function bv_private.require_free_join();

create function bv_private.team_number(p_mode text, p_slot integer) returns integer
language sql immutable strict set search_path = '' as $$
  select case p_mode when 'Duo' then 1 + (p_slot - 1) / 2 when 'Squad' then 1 + (p_slot - 1) / 4 end
$$;

create function bv_private.check_match_capacity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  seats integer;
  approved_count integer;
  highest_slot integer;
begin
  if tg_argv[0] = 'tournament' then
    if old.entry_fee <> 0 then return new; end if;
    if new.entry_fee <> 0 and exists (
      select 1 from public.bv_free_tournament_slots where tournament_id = old.id
    ) then raise exception 'This free tournament already has registrations.'; end if;
    seats := new.slots_total;
  else
    seats := new.slots;
  end if;
  select count(*), max(slot_number) into approved_count, highest_slot from bv_private.entries
    where source = tg_argv[0] and match_id = old.id and status = 'approved';
  if seats < greatest(approved_count, coalesce(highest_slot, 0)) then
    raise exception 'Capacity must cover confirmed players and their slot numbers.';
  end if;
  if new.mode is distinct from old.mode and highest_slot is not null then
    raise exception 'Mode cannot change after a slot is confirmed.';
  end if;
  return new;
end;
$$;
create trigger bv_tournament_capacity before update of slots_total, mode, entry_fee on public.tournaments
  for each row execute function bv_private.check_match_capacity('tournament');
create trigger bv_community_capacity before update of slots, mode on public.bv_community_matches
  for each row execute function bv_private.check_match_capacity('community');

create function bv_private.preserve_cancelled_match() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target_source text := tg_argv[0];
  has_legacy_registration boolean := false;
begin
  if tg_op = 'DELETE' then
    if target_source = 'tournament' then
      if old.entry_fee <> 0 then return old; end if;
      select exists (select 1 from public.registrations where tournament_id = old.id) into has_legacy_registration;
    end if;
    if has_legacy_registration
      or exists (select 1 from bv_private.entries e where e.source = target_source and e.match_id = old.id)
      or exists (select 1 from public.bv_coin_transactions t where t.match_source = target_source and t.match_id = old.id) then
      raise exception 'This free match has registrations or coin history. Cancel it to preserve those records.';
    end if;
    return old;
  end if;
  if target_source = 'tournament' then
    if old.bv_cancelled_at is not null and new.bv_cancelled_at is null then
      raise exception 'A cancelled free match cannot be reopened.';
    end if;
    if new.bv_cancelled_at is not null then new.bv_cancelled_at := coalesce(old.bv_cancelled_at, clock_timestamp()); end if;
  elsif old.state = 'cancelled' and new.state is distinct from old.state then
    raise exception 'A cancelled free match cannot be reopened.';
  end if;
  return new;
end;
$$;
create trigger bv_preserve_tournament before update of bv_cancelled_at or delete on public.tournaments
  for each row execute function bv_private.preserve_cancelled_match('tournament');
create trigger bv_preserve_community_match before update of state or delete on public.bv_community_matches
  for each row execute function bv_private.preserve_cancelled_match('community');

create function bv_private.refund_cancelled_match() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target_source text := tg_argv[0];
  debit public.bv_coin_transactions;
  refunded_balance bigint;
begin
  -- The match update holds the same row lock used by joins and slot reservations.
  -- All cancellations acquire wallet locks in the same player order.
  for debit in select d.* from public.bv_coin_transactions d
    where d.match_source = target_source and d.match_id = new.id and d.kind = 'registration'
      and not exists (select 1 from public.bv_coin_transactions r where r.refund_of = d.id)
    order by d.player_id
  loop
    update public.bv_wallets set balance = balance - debit.amount
      where player_id = debit.player_id returning balance into refunded_balance;
    if found then
      insert into public.bv_coin_transactions
        (player_id, amount, balance_after, kind, description, match_source, match_id, refund_of)
      values (debit.player_id, -debit.amount, refunded_balance, 'refund', debit.description, target_source, new.id, debit.id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger bv_refund_tournament after update on public.tournaments
  for each row when (old.bv_cancelled_at is null and new.bv_cancelled_at is not null)
  execute function bv_private.refund_cancelled_match('tournament');
create trigger bv_refund_community_match after update on public.bv_community_matches
  for each row when (old.state is distinct from 'cancelled' and new.state = 'cancelled')
  execute function bv_private.refund_cancelled_match('community');

create function public.bv_match_counts(p_source text)
returns table (match_id uuid, occupied integer, available integer, registered integer)
language sql stable security definer set search_path = '' as $$
  select m.id, count(e.slot_number)::integer, m.capacity - count(e.slot_number)::integer, count(e.player_id)::integer
  from bv_private.matches m left join bv_private.entries e
    on e.source = m.source and e.match_id = m.id and e.status = 'approved'
  where m.source = p_source and (m.visible or (select public.is_admin()) is true)
  group by m.id, m.capacity
$$;

create function public.bv_confirm_free_join(
  p_source text, p_match uuid, p_cost integer, p_name text, p_uid text, p_team text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  player uuid := auth.uid();
  match_row bv_private.matches;
  entry_row bv_private.entries;
  current_balance bigint;
  player_name text := btrim(coalesce(p_name, ''));
  game_uid text := btrim(coalesce(p_uid, ''));
  team_name text := btrim(coalesce(p_team, ''));
  tournament_uid public.bv_free_tournament_slots.game_uid%type;
  entry_uid public.bv_community_entries.game_uid%type;
  profile_uid public.bv_community_profiles.game_uid%type;
begin
  if player is null then raise exception 'Sign in to join a tournament.'; end if;
  match_row := bv_private.lock_match(p_source, p_match);
  select * into entry_row from bv_private.entries where source = p_source and match_id = p_match and player_id = player;
  select balance into current_balance from public.bv_wallets where player_id = player for update;
  if not found then raise exception 'Your wallet is unavailable.'; end if;
  if match_row.cancelled is true then raise exception 'This match was cancelled.'; end if;
  if entry_row.status = 'approved' then
    return jsonb_build_object('balance', current_balance, 'slot_number', entry_row.slot_number);
  end if;
  if entry_row.status = 'rejected' then raise exception 'This registration was declined.'; end if;
  if match_row.joining is not true or match_row.starts_at is null or match_row.starts_at <= clock_timestamp() then
    raise exception 'Registration for this match is closed.';
  end if;
  if p_cost is distinct from match_row.cost then raise exception 'The BV Coin requirement changed. Review the new cost and try again.'; end if;
  if length(player_name) not between 1 and 80 or length(game_uid) not between 1 and 32
    or bv_private.free_uid_key(game_uid) is null or length(team_name) > 80 then
    raise exception 'Enter a player name and Free Fire UID.';
  end if;
  if (select count(*) from bv_private.entries where source = p_source and match_id = p_match and status = 'approved') >= match_row.capacity then
    raise exception 'This match is full.';
  end if;
  if current_balance < match_row.cost then raise exception 'You need more BV Coins to join this match.'; end if;

  if match_row.cost > 0 then
    update public.bv_wallets set balance = balance - match_row.cost where player_id = player returning balance into current_balance;
    insert into public.bv_coin_transactions (player_id, amount, balance_after, kind, description, match_source, match_id)
    values (player, -match_row.cost, current_balance, 'registration', match_row.title, p_source, p_match);
  end if;

  if p_source = 'community' then
    entry_uid := game_uid;
    profile_uid := game_uid;
    insert into public.bv_community_entries (match_id, user_id, nickname, game_uid, status)
    values (p_match, player, player_name, entry_uid, 'approved')
    on conflict (match_id, user_id) do update set nickname = excluded.nickname,
      game_uid = excluded.game_uid, slot_number = null, status = 'approved';
    insert into public.bv_community_profiles (user_id, nickname, team, game_uid)
    values (player, player_name, team_name, profile_uid)
    on conflict (user_id) do update set nickname = excluded.nickname, team = excluded.team, game_uid = excluded.game_uid;
  else
    tournament_uid := game_uid;
    insert into public.bv_free_tournament_slots (tournament_id, player_id, player_name, game_uid, team_name, status)
    values (p_match, player, player_name, tournament_uid, team_name, 'approved')
    on conflict (tournament_id, player_id) do update set player_name = excluded.player_name,
      game_uid = excluded.game_uid, team_name = excluded.team_name, slot_number = null, status = 'approved';
  end if;

  return jsonb_build_object('balance', current_balance, 'slot_number', null);
end;
$$;

create function public.bv_free_match_slot_state(p_source text, p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  player uuid := auth.uid();
  match_row bv_private.matches;
  own_slot integer;
  taken integer[];
begin
  if player is null then raise exception 'Sign in to view your slots.'; end if;
  select * into match_row from bv_private.matches where source = p_source and id = p_match;
  if not found then raise exception 'Free match not found.'; end if;
  select slot_number into own_slot from bv_private.entries
    where source = p_source and match_id = p_match and player_id = player and status = 'approved';
  if not found then raise exception 'Confirm your registration before selecting a slot.'; end if;
  select coalesce(array_agg(slot_number order by slot_number), '{}') into taken from bv_private.entries
    where source = p_source and match_id = p_match and status = 'approved' and slot_number is not null;
  return jsonb_build_object('title', match_row.title, 'mode', match_row.mode, 'capacity', match_row.capacity,
    'open', match_row.booking is true and match_row.starts_at > now(), 'cancelled', match_row.cancelled,
    'taken', taken, 'mine', own_slot,
    'team_number', bv_private.team_number(match_row.mode, own_slot));
end;
$$;

create function public.bv_confirm_free_match_slot(p_source text, p_match uuid, p_slot integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  player uuid := auth.uid();
  match_row bv_private.matches;
  own_slot integer;
begin
  if player is null then raise exception 'Sign in to select a slot.'; end if;
  match_row := bv_private.lock_match(p_source, p_match);
  select slot_number into own_slot from bv_private.entries
    where source = p_source and match_id = p_match and player_id = player and status = 'approved';
  if not found then raise exception 'Confirm your registration before selecting a slot.'; end if;
  if own_slot = p_slot then return public.bv_free_match_slot_state(p_source, p_match); end if;
  if own_slot is not null and p_source = 'tournament' then raise exception 'You already have a confirmed slot.'; end if;
  if match_row.booking is not true or match_row.starts_at is null or match_row.starts_at <= clock_timestamp() then
    raise exception 'Slot selection is closed.';
  end if;
  if p_slot is null or p_slot not between 1 and match_row.capacity then raise exception 'Choose a valid slot.'; end if;
  if p_source = 'community' then
    update public.bv_community_entries set slot_number = p_slot where match_id = p_match and user_id = player;
  else
    update public.bv_free_tournament_slots set slot_number = p_slot where tournament_id = p_match and player_id = player;
  end if;
  return public.bv_free_match_slot_state(p_source, p_match);
exception when unique_violation then
  raise exception 'That slot was just taken. Choose another available slot.';
end;
$$;

create function public.bv_adjust_coins(p_player uuid, p_amount integer, p_reason text, p_request uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  current_balance bigint;
  old_transaction public.bv_coin_transactions;
  reason text := btrim(coalesce(p_reason, ''));
begin
  if actor is null or public.is_admin() is not true then raise exception 'Admin access required.'; end if;
  if p_amount is null or p_amount = 0 or length(reason) not between 1 and 160 or p_request is null then
    raise exception 'Enter a nonzero whole-coin amount and a reason.';
  end if;
  select balance into current_balance from public.bv_wallets where player_id = p_player for update;
  if not found then raise exception 'Player wallet not found.'; end if;
  select * into old_transaction from public.bv_coin_transactions where request_id = p_request;
  if found then
    if old_transaction.player_id is distinct from p_player or old_transaction.admin_id is distinct from actor
      or old_transaction.amount is distinct from p_amount or old_transaction.description is distinct from reason then
      raise exception 'This reward request has already been used.';
    end if;
    return current_balance;
  end if;
  if current_balance::numeric + p_amount not between 0 and 9007199254740991 then raise exception 'The resulting balance is out of range.'; end if;
  update public.bv_wallets set balance = balance + p_amount where player_id = p_player returning balance into current_balance;
  insert into public.bv_coin_transactions (player_id, amount, balance_after, kind, description, admin_id, request_id)
    values (p_player, p_amount, current_balance, 'admin_adjustment', reason, actor, p_request);
  return current_balance;
end;
$$;

create function public.bv_admin_coin_players(p_search text, p_offset integer)
returns table (player_id uuid, player_name text, game_uid text, balance bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.is_admin() is not true then raise exception 'Admin access required.'; end if;
  return query
  select p.id, coalesce(nullif(cp.nickname, ''), nullif(p.display_name, ''), 'Player'), uid.value, w.balance
  from public.profiles p join public.bv_wallets w on w.player_id = p.id
  left join public.bv_community_profiles cp on cp.user_id = p.id
  left join lateral (
    select coalesce(nullif(cp.game_uid::text, ''),
      (select e.game_uid from bv_private.entries e where e.player_id = p.id and nullif(e.game_uid, '') is not null
        order by e.match_id limit 1),
      (select r.game_uid::text from public.registrations r where r.player_id = p.id order by r.created_at desc limit 1)
    ) as value
  ) uid on true
  where strpos(lower(coalesce(cp.nickname, '')), lower(coalesce(p_search, ''))) > 0
    or strpos(lower(coalesce(p.display_name, '')), lower(coalesce(p_search, ''))) > 0
    or strpos(coalesce(uid.value, ''), coalesce(p_search, '')) > 0
  order by coalesce(nullif(cp.nickname, ''), nullif(p.display_name, ''), 'Player'), p.id
  limit 26 offset greatest(0, p_offset);
end;
$$;

create function public.bv_admin_coin_player_matches(p_player uuid)
returns table (source text, match_id uuid, title text, player_name text, game_uid text, status text, slot_number integer, team_number integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.is_admin() is not true then raise exception 'Admin access required.'; end if;
  return query
  select e.source, e.match_id, m.title, e.player_name, e.game_uid, e.status, e.slot_number,
    bv_private.team_number(m.mode, e.slot_number)
  from bv_private.entries e join bv_private.matches m on m.source = e.source and m.id = e.match_id
  where e.player_id = p_player
  union all
  select 'paid', t.id, t.title::text, r.player_name::text, r.game_uid::text, r.status::text, s.slot,
    bv_private.team_number(t.mode::text, s.slot)
  from public.registrations r join public.tournaments t on t.id = r.tournament_id
  cross join lateral (select (to_jsonb(r)->>'slot_number')::integer as slot) s
  where r.player_id = p_player;
end;
$$;

revoke execute on all functions in schema bv_private from public, anon, authenticated;
revoke execute on function public.bv_match_counts(text), public.bv_confirm_free_join(text, uuid, integer, text, text, text),
  public.bv_free_match_slot_state(text, uuid), public.bv_confirm_free_match_slot(text, uuid, integer),
  public.bv_adjust_coins(uuid, integer, text, uuid), public.bv_admin_coin_players(text, integer),
  public.bv_admin_coin_player_matches(uuid) from public, anon, authenticated;
grant execute on function public.bv_match_counts(text) to anon, authenticated;
grant execute on function public.bv_confirm_free_join(text, uuid, integer, text, text, text),
  public.bv_free_match_slot_state(text, uuid), public.bv_confirm_free_match_slot(text, uuid, integer),
  public.bv_adjust_coins(uuid, integer, text, uuid), public.bv_admin_coin_players(text, integer),
  public.bv_admin_coin_player_matches(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
