-- Private gameplay evidence for existing fair-play reports. No changes to matches or payments.
begin;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bv2-report-video', 'bv2-report-video', false, 50000000, array['video/mp4','video/webm'])
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

-- The restrictive policies protect this bucket even if older permissive storage policies exist.
create policy bv2_report_video_select on storage.objects for select to authenticated
using (bucket_id='bv2-report-video' and (split_part(name,'/',1)=(select auth.uid())::text or (select public.is_admin())));
create policy bv2_report_video_select_guard on storage.objects as restrictive for select to authenticated
using (bucket_id is distinct from 'bv2-report-video' or (split_part(name,'/',1)=(select auth.uid())::text or (select public.is_admin())));
create policy bv2_report_video_anon_read on storage.objects as restrictive for select to anon
using (bucket_id is distinct from 'bv2-report-video');
create policy bv2_report_video_insert on storage.objects for insert to authenticated
with check (bucket_id='bv2-report-video');
create policy bv2_report_video_insert_guard on storage.objects as restrictive for insert to authenticated
with check (bucket_id is distinct from 'bv2-report-video' or (
  name=(select auth.uid())::text || '/' || split_part(name,'/',2)
  and split_part(name,'/',2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp4|webm)$'
  and exists(select 1 from public.bv2_reports r where r.id::text=split_part(split_part(storage.objects.name,'/',2),'.',1)
    and r.player_id=(select auth.uid()) and r.kind='match' and r.status='pending')
));
create policy bv2_report_video_anon_insert on storage.objects as restrictive for insert to anon
with check (bucket_id is distinct from 'bv2-report-video');
create policy bv2_report_video_no_update on storage.objects as restrictive for update to anon,authenticated
using (bucket_id is distinct from 'bv2-report-video') with check (bucket_id is distinct from 'bv2-report-video');
create policy bv2_report_video_no_delete on storage.objects as restrictive for delete to anon,authenticated
using (bucket_id is distinct from 'bv2-report-video');
-- List only matches the signed-in player can already report, without exposing other players.
create function public.bv2_reportable_matches() returns table(source text, match_id uuid, title text, starts_at timestamptz)
language sql stable security definer set search_path='' as $$
  select distinct 'tournament'::text,t.id,t.title::text,t.starts_at
    from public.tournaments t join public.bv_free_tournament_slots e on e.tournament_id=t.id
    where e.player_id=auth.uid() and e.status='approved' and e.slot_number is not null
      and t.entry_fee=0 and t.bv_cancelled_at is null and t.starts_at<=now()
  union all
  select distinct 'community'::text,t.id,t.title::text,t.starts_at
    from public.bv_community_matches t join public.bv_community_entries e on e.match_id=t.id
    where e.user_id=auth.uid() and e.status='approved' and e.slot_number is not null
      and t.state<>'cancelled' and t.starts_at<=now();
$$;
revoke all on function public.bv2_reportable_matches() from public,anon,authenticated;
grant execute on function public.bv2_reportable_matches() to authenticated;
commit;
