-- Run only against a disposable development database with the ordered migrations applied.
begin;

create function pg_temp.check_test(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Assertion failed: %',p_label; end if;
end;
$$;
create function pg_temp.expect_denied(p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm ~* p_pattern then return; end if;
    raise;
  end;
  raise exception 'Expected query to be denied: %',p_sql;
end;
$$;

insert into auth.users(id,email,raw_user_meta_data) values
  ('10000000-0000-4000-8000-000000000001','alpha@example.test','{}'),
  ('10000000-0000-4000-8000-000000000002','beta@example.test','{}'),
  ('10000000-0000-4000-8000-000000000003','host@example.test','{}'),
  ('10000000-0000-4000-8000-000000000004','outsider@example.test','{}');
update public.profiles set role='admin' where id='10000000-0000-4000-8000-000000000003';
insert into public.bv_community_profiles(user_id,nickname,game_uid) values
  ('10000000-0000-4000-8000-000000000001','Alpha Core','9500441'),
  ('10000000-0000-4000-8000-000000000002','Beta Core','9500442');
insert into public.tournaments(id,title,mode,starts_at,entry_fee,is_published) values
  ('20000000-0000-4000-8000-000000000001','Blue arena','Duo',now()-interval '1 day',0,true),
  ('20000000-0000-4000-8000-000000000002','Future arena','Squad',now()+interval '1 day',0,true),
  ('20000000-0000-4000-8000-000000000003','Existing paid arena','Solo',now()-interval '1 day',100,true);
insert into public.bv_free_tournament_slots(tournament_id,player_id,player_name,game_uid,status,slot_number)
values('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Alpha Core','9500441','approved',1);
do $$ begin
  if to_regclass('storage.objects') is not null then
    -- A pre-existing permissive policy must not bypass the evidence requirements.
    create policy bv2_fixture_broad_upload on storage.objects for insert to anon,authenticated with check (true);
    insert into storage.buckets(id,name,public) values('bv2-fixture-other','bv2-fixture-other',false);
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.check_test((public.bv2_identity()->>'xp')::int=0,'new zero-XP identity');
select pg_temp.expect_denied($sql$select public.bv2_save_identity('spark',false,'{}','divine')$sql$,'unlock');
select pg_temp.expect_denied($sql$select public.bv2_admin_overview()$sql$,'host access');
select pg_temp.expect_denied($sql$update public.bv2_player_identity set xp=90000$sql$,'permission denied');
select pg_temp.expect_denied($sql$select public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000003',3,true,'paid')$sql$,'confirmed slot');
select set_config('bv2.test.result',public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000001',8,true,'Host can check my replay.')::text,true);
select pg_temp.expect_denied($sql$select public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000001',8,true,'duplicate')$sql$,'already submitted');
select pg_temp.expect_denied($sql$select public.bv2_review_result(current_setting('bv2.test.result')::uuid,true,8,true,true,true,'')$sql$,'host access');
select set_config('bv2.test.report',public.bv2_submit_report('match','tournament','20000000-0000-4000-8000-000000000001','Please review this match for unusual play.')::text,true);
select pg_temp.check_test((public.bv2_identity()->>'xp')::int=0,'pending submission and report award no XP');
do $$
declare
  evidence_key text := auth.uid()::text || '/' || current_setting('bv2.test.result');
  bad_key text;
begin
  if to_regclass('storage.objects') is not null then
    insert into storage.objects(bucket_id,name) values('bv2-evidence',evidence_key || '.png');
    insert into storage.objects(bucket_id,name)
      values('bv2-evidence',auth.uid()::text || '/' || current_setting('bv2.test.report') || '.jpg');
    foreach bad_key in array array[evidence_key || '.png//nested', evidence_key || '.png/', '/' || evidence_key || '.png',
        evidence_key || '.png/nested', evidence_key || '.gif', evidence_key || '.png.extra'] loop
      perform pg_temp.expect_denied(format('insert into storage.objects(bucket_id,name) values(%L,%L)', 'bv2-evidence',bad_key), 'row-level security');
    end loop;
  end if;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select set_config('bv2.test.beta',public.bv2_identity()->>'public_code',true);
select pg_temp.check_test((select count(id)=0 from public.bv2_results),'other player cannot see result');
select pg_temp.check_test((select count(id)=0 from public.bv2_reports),'other player cannot see report');
select pg_temp.expect_denied($sql$select public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000001',8,true,'another player')$sql$,'confirmed slot');
do $$ begin
  if to_regclass('storage.objects') is not null then
    perform pg_temp.check_test((select count(*)=0 from storage.objects where bucket_id='bv2-evidence'),'evidence owner scope');
    perform pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name)
      values('bv2-evidence','10000000-0000-4000-8000-000000000002/24000000-0000-4000-8000-000000000000.png')$sql$,'row-level security');
    perform pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name)
      values('bv2-evidence',auth.uid()::text || '/' || current_setting('bv2.test.result') || '.webp')$sql$,'row-level security');
    perform pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name)
      values('bv2-evidence','10000000-0000-4000-8000-000000000001/' || current_setting('bv2.test.result') || '.webp')$sql$,'row-level security');
  end if;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_denied($sql$select public.bv2_set_match_command('tournament','20000000-0000-4000-8000-000000000002','live','')$sql$,'has not started');
select pg_temp.expect_denied($sql$select public.bv2_set_match_command('tournament','20000000-0000-4000-8000-000000000003','live','')$sql$,'eligible free');
select public.bv2_set_match_command('tournament','20000000-0000-4000-8000-000000000001','live','Follow host rules.');
select public.bv2_set_match_command('tournament','20000000-0000-4000-8000-000000000001','completed','Follow host rules.');
select pg_temp.expect_denied($sql$select public.bv2_set_match_command('tournament','20000000-0000-4000-8000-000000000001','upcoming','')$sql$,'earlier status');
select public.bv2_review_result(current_setting('bv2.test.result')::uuid,true,8,true,true,true,'Checked by host.');
select pg_temp.expect_denied($sql$select public.bv2_review_result(current_setting('bv2.test.result')::uuid,true,8,true,true,true,'')$sql$,'no longer pending');
select public.bv2_review_report(current_setting('bv2.test.report')::uuid,false,'Reviewed, no automatic penalty recorded.');
select public.bv2_admin_announcement(null,'Schedule update','Read the updated start time.',true);
select pg_temp.check_test(jsonb_array_length(public.bv2_admin_overview()->'log')>=5,'host audit includes match/verification/report/announcement');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.check_test(public.bv2_identity()->>'rank'='Silver','verified XP reaches Silver');
select pg_temp.check_test((public.bv2_identity()->>'xp')::int=330,'verified result awards one match award and three achievement awards');
select pg_temp.check_test((select balance=20 from public.bv_wallets where player_id=auth.uid()),'XP leaves the BV Coin wallet unchanged');
do $$ begin
  if to_regclass('storage.objects') is not null then
    perform pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name)
      values('bv2-evidence',auth.uid()::text || '/' || current_setting('bv2.test.result') || '.webp')$sql$,'row-level security');
    perform pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name)
      values('bv2-evidence',auth.uid()::text || '/' || current_setting('bv2.test.report') || '.webp')$sql$,'row-level security');
  end if;
end $$;
select pg_temp.check_test(jsonb_array_length(public.bv2_hall_of_fame()->'players')=0,'public card defaults to private');
select pg_temp.expect_denied($sql$select public.bv2_save_identity('spark',true,array['unstoppable'],'divine')$sql$,'unlocked badges');
select public.bv2_save_identity('orbit',true,array['champion'],'divine');
select set_config('bv2.test.alpha',public.bv2_identity()->>'public_code',true);
select set_config('bv2.test.squad',public.bv2_create_squad('Blue Horizon','spark')::text,true);
select set_config('bv2.test.invite',public.bv2_invite_squad(current_setting('bv2.test.beta')::uuid)::text,true);

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
select pg_temp.expect_denied($sql$select public.bv2_decide_invite(current_setting('bv2.test.invite')::uuid,true)$sql$,'unavailable');
select pg_temp.check_test(jsonb_array_length(public.bv2_squad_state()->'invites')=0,'invitation visible only to its recipient');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select public.bv2_decide_invite(current_setting('bv2.test.invite')::uuid,true);
select pg_temp.check_test(public.bv2_squad_state()->'squad'->>'role'='member','authorized invite admits member');
select pg_temp.expect_denied($sql$select public.bv2_manage_squad(current_setting('bv2.test.alpha')::uuid)$sql$,'captain access');
select public.bv2_block_player(current_setting('bv2.test.alpha')::uuid,true);
select pg_temp.check_test(jsonb_array_length(public.bv2_squad_state()->'blocks')=1,'player controls their invite block');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select public.bv2_manage_squad();
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.check_test(public.bv2_squad_state()->'squad'->>'role'='captain','captain transfer preserves the squad');

reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.check_test(jsonb_array_length(public.bv2_hall_of_fame()->'players')=1,'public card opt-in');
select pg_temp.check_test(public.bv2_hall_of_fame()::text !~ '(9500441|alpha@example|10000000-0000-4000-8000-000000000001)', 'public card omits private fields');
select pg_temp.check_test(jsonb_array_length(public.bv2_match_standings('tournament','20000000-0000-4000-8000-000000000001'))=1,'public verified opt-in standings');
select pg_temp.expect_denied($sql$select public.bv2_identity()$sql$,'permission denied');
do $$ begin
  if to_regclass('storage.objects') is not null then
    perform pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name)
      values('bv2-evidence','10000000-0000-4000-8000-000000000001/' || current_setting('bv2.test.result') || '.webp')$sql$,'row-level security');
    insert into storage.objects(bucket_id,name) values('bv2-fixture-other','unrelated/nested/object.png');
  end if;
end $$;

reset role;
insert into public.tournaments(id,title,mode,starts_at,entry_fee,is_published)
values('20000000-0000-4000-8000-000000000004','Revoked registration fixture','Duo',now()-interval '1 day',0,true);
insert into public.bv_free_tournament_slots(tournament_id,player_id,player_name,game_uid,status,slot_number)
values('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','Beta Core','9500442','approved',1);
insert into public.bv_community_matches(id,title,mode,starts_at,slots,state)
values('30000000-0000-4000-8000-000000000001','Community slot fixture','Duo',now()-interval '1 day',20,'closed');
insert into public.bv_community_entries(match_id,user_id,nickname,game_uid,status,slot_number)
values('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Beta Core','9500442','approved',1);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select set_config('bv2.test.revoked',public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000004',2,true,'Fixture result.')::text,true);
select set_config('bv2.test.community',public.bv2_submit_result('community','30000000-0000-4000-8000-000000000001',2,true,'Fixture result.')::text,true);
reset role;
update public.bv_free_tournament_slots set status='rejected' where tournament_id='20000000-0000-4000-8000-000000000004';
update public.bv_community_entries set slot_number=null where match_id='30000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_denied($sql$select public.bv2_review_result(current_setting('bv2.test.revoked')::uuid,true,2,true,false,false,'')$sql$,'approved free-match registration');
select pg_temp.expect_denied($sql$select public.bv2_review_result(current_setting('bv2.test.community')::uuid,true,2,true,false,false,'')$sql$,'confirmed slot');
reset role;
select pg_temp.check_test((select count(*)=2 from public.bv2_results where id in (current_setting('bv2.test.revoked')::uuid,
  current_setting('bv2.test.community')::uuid) and status='pending'),'failed verification leaves both results pending');
select pg_temp.check_test((select count(*)=0 from public.bv2_xp_awards where player_id='10000000-0000-4000-8000-000000000002'),
  'failed verification grants no XP or achievement bonuses');
update public.bv_free_tournament_slots set status='approved' where tournament_id='20000000-0000-4000-8000-000000000004';
update public.tournaments set is_published=false where id='20000000-0000-4000-8000-000000000004';
update public.bv_community_entries set slot_number=1 where match_id='30000000-0000-4000-8000-000000000001';
update public.bv_community_matches set starts_at=now()+interval '1 day' where id='30000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_denied($sql$select public.bv2_review_result(current_setting('bv2.test.revoked')::uuid,true,2,true,false,false,'')$sql$,'no longer eligible');
select pg_temp.expect_denied($sql$select public.bv2_review_result(current_setting('bv2.test.community')::uuid,true,2,true,false,false,'')$sql$,'no longer eligible');
select public.bv2_review_result(current_setting('bv2.test.revoked')::uuid,false,null,null,null,null,'Tournament is unpublished.');
reset role;
update public.bv_community_matches set starts_at=now()-interval '1 day' where id='30000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select public.bv2_review_result(current_setting('bv2.test.community')::uuid,true,2,true,false,false,'Confirmed after restoring eligibility.');
reset role;
select pg_temp.check_test((select count(*)=1 from public.bv2_xp_awards
  where player_id='10000000-0000-4000-8000-000000000002' and category='match' and event=current_setting('bv2.test.community')),
  'an eligible closed community match awards XP once');

-- Video evidence is private even if the project also has broad legacy policies.
reset role;
create policy bv2_fixture_broad_read on storage.objects for select to anon,authenticated using (true);
create policy bv2_fixture_broad_update on storage.objects for update to anon,authenticated using (true) with check (true);
create policy bv2_fixture_broad_delete on storage.objects for delete to anon,authenticated using (true);
grant update,delete on storage.objects to anon,authenticated;
select pg_temp.check_test((select not public and file_size_limit=50000000 and allowed_mime_types=array['video/mp4','video/webm']
  from storage.buckets where id='bv2-report-video'),'private video bucket and file restrictions');
insert into public.tournaments(id,title,mode,starts_at,entry_fee,bv_coin_cost,prize_pool,is_published) values
  ('20000000-0000-4000-8000-000000000005','Report fixture','Solo',now()-interval '1 day',0,0,0,true),
  ('20000000-0000-4000-8000-000000000006','Coins fixture','Solo',now()-interval '1 day',0,0,0,true),
  ('20000000-0000-4000-8000-000000000007','Prize fixture','Solo',now()-interval '1 day',0,0,100,true);
insert into public.bv_free_tournament_slots(tournament_id,player_id,player_name,game_uid,status,slot_number)
  select id,'10000000-0000-4000-8000-000000000001','Alpha Core','9500441','approved',1
  from public.tournaments where id in ('20000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000006',
  '20000000-0000-4000-8000-000000000007','20000000-0000-4000-8000-000000000002');
update public.tournaments set bv_coin_cost=10 where id='20000000-0000-4000-8000-000000000006';

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_denied($sql$select public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000006',3,false,'coins')$sql$,'confirmed slot');
select pg_temp.expect_denied($sql$select public.bv2_submit_result('tournament','20000000-0000-4000-8000-000000000007',3,false,'prize')$sql$,'confirmed slot');
select pg_temp.expect_denied($sql$select public.bv2_start_video_report('tournament','20000000-0000-4000-8000-000000000002','A report for a future match.')$sql$,'match that has started');
select set_config('bv2.test.video',public.bv2_start_video_report('tournament','20000000-0000-4000-8000-000000000005','Video of the issue during the match.')::text,true);
select pg_temp.check_test(public.bv2_start_video_report('tournament','20000000-0000-4000-8000-000000000005','Video of the issue during the match.')::text=
  current_setting('bv2.test.video'),'identical retry reuses pending video report');
select pg_temp.check_test((select pending_details='Video of the issue during the match.' from public.bv2_reportable_matches()
  where match_id='20000000-0000-4000-8000-000000000005'),'reporter can resume an unfinished upload');
select pg_temp.expect_denied($sql$select public.bv2_start_video_report('tournament','20000000-0000-4000-8000-000000000005','Another explanation for the match.')$sql$,'already submitted');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.expect_denied($sql$select public.bv2_review_report(current_setting('bv2.test.video')::uuid,false,'Reviewed')$sql$,'has not been attached');
select pg_temp.expect_denied($sql$select public.bv2_set_match_command('tournament','20000000-0000-4000-8000-000000000006','completed','')$sql$,'eligible free');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name) values('bv2-report-video',auth.uid()::text || '/' || current_setting('bv2.test.video') || '/nested')$sql$,'row-level security');
select pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name) values('bv2-report-video',auth.uid()::text || '/' || current_setting('bv2.test.report'))$sql$,'row-level security');
insert into storage.objects(bucket_id,name) values('bv2-report-video',auth.uid()::text || '/' || current_setting('bv2.test.video'));
select pg_temp.check_test((select count(*)=1 from storage.objects where bucket_id='bv2-report-video'),'reporter can read their own video');
select pg_temp.check_test((select count(*)=0 from public.bv2_reportable_matches() where match_id='20000000-0000-4000-8000-000000000005'),
  'submitted report leaves the report picker');
with removed as (delete from storage.objects where bucket_id in ('bv2-report-video','bv2-evidence') returning 1)
select pg_temp.check_test((select count(*)=0 from removed),'reporter cannot delete submitted evidence');
with changed as (update storage.objects set name=name || '-changed' where bucket_id='bv2-report-video' returning 1)
select pg_temp.check_test((select count(*)=0 from changed),'reporter cannot overwrite submitted video');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.check_test((select count(*)=0 from storage.objects where bucket_id in ('bv2-report-video','bv2-evidence')
  and split_part(name,'/',1)='10000000-0000-4000-8000-000000000001'),'unrelated player cannot read submitted evidence');
select pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name) values('bv2-report-video','10000000-0000-4000-8000-000000000001/' || current_setting('bv2.test.video'))$sql$,'row-level security');
select pg_temp.expect_denied($sql$select public.bv2_review_report(current_setting('bv2.test.video')::uuid,false,'Reviewed')$sql$,'host access');

reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.check_test((select count(*)=0 from storage.objects where bucket_id in ('bv2-report-video','bv2-evidence')),'guest cannot see evidence');
select pg_temp.expect_denied($sql$select * from public.bv2_reportable_matches()$sql$,'permission denied');
select pg_temp.expect_denied($sql$insert into storage.objects(bucket_id,name) values('bv2-report-video','guest/file')$sql$,'row-level security');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.check_test((select count(*)=1 from storage.objects where bucket_id='bv2-report-video' and split_part(name,'/',2)=current_setting('bv2.test.video')),'host can privately review submitted video');
select public.bv2_review_report(current_setting('bv2.test.video')::uuid,false,'Video reviewed');
select pg_temp.check_test((select status='resolved' from public.bv2_reports where id=current_setting('bv2.test.video')::uuid),'host can resolve a video report after upload');

rollback;
