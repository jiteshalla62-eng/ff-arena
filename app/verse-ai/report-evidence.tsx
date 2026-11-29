'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import type { VerseData } from './engine';

const bucketName = 'bv2-report-video';
const maxBytes = 50_000_000;
const maxDuration = 120;
const videoTypes = new Set(['video/mp4', 'video/webm']);

function checkVideo(file: File): Promise<number> {
  if (!videoTypes.has(file.type)) return Promise.reject(new Error('Choose an MP4 or WebM gameplay video.'));
  if (file.size === 0 || file.size > maxBytes) return Promise.reject(new Error('Video must be 50 MB or less.'));
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    let done = false;
    const timeout = window.setTimeout(() => finish(new Error('Could not read video duration. Export a short MP4 and try again.')), 10000);
    function finish(error?: Error) {
      if (done) return;
      done = true;
      const duration = video.duration;
      window.clearTimeout(timeout);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      if (error) reject(error); else resolve(duration);
    }
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) finish(new Error('Video duration could not be verified. Export a short MP4.'));
      else if (video.duration > maxDuration) finish(new Error('Trim your recording to 2 minutes or less.'));
      else finish();
    };
    video.onerror = () => finish(new Error('This video could not be opened. Try an MP4 or WebM.'));
    video.src = url;
  });
}

export default function ReportEvidence({ data, explanation, onCancel, onComplete }: {
  data: VerseData; explanation: string; onCancel: () => void; onComplete: (id: string) => void;
}) {
  const [details, setDetails] = useState(explanation);
  const [match, setMatch] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [record, setRecord] = useState<string | null>(null);
  const guard = useRef(false);
  const revision = useRef(0);
  const [entries, setEntries] = useState<{ source: string; match_id: string; title: string; pending_details: string | null }[]>([]);
  const selected = entries.find(entry => entry.source + ':' + entry.match_id === match);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    if (!data.signedIn) { setEntries([]); setLoading(false); return; }
    async function load() {
      try {
        const response = await supabase().rpc('bv2_reportable_matches');
        if (response.error) throw new Error(response.error.message);
        if (active) setEntries(response.data ?? []);
      } catch (error) { if (active) setNotice(error instanceof Error ? error.message : 'Could not load reportable matches.'); }
      finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [data.signedIn]);
  async function choose(next: File | null) {
    const version = ++revision.current;
    setFile(null); setDuration(null); setNotice(''); setChecking(!!next);
    if (!next) return;
    try {
      const seconds = await checkVideo(next);
      if (version === revision.current) { setFile(next); setDuration(seconds); }
    } catch (error) { if (version === revision.current) setNotice(error instanceof Error ? error.message : 'Invalid video.'); }
    finally { if (version === revision.current) setChecking(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (guard.current || !file || checking || !selected || details.trim().length < 12 || !data.signedIn) return;
    guard.current = true; setBusy(true); setNotice('Saving your report…');
    let reportId = record;
    try {
      const db = supabase();
      const auth = await db.auth.getUser();
      if (auth.error || !auth.data.user) throw new Error('Sign in again to submit your report.');
      const uid = auth.data.user.id;
      if (!reportId) {
        const response = await db.rpc('bv2_start_video_report', {
          p_source: selected.source, p_match: selected.match_id, p_details: details.trim(),
        });
        if (response.error) throw new Error(response.error.message);
        reportId = response.data as string;
        if (!reportId) throw new Error('No report reference was returned.');
        setRecord(reportId);
      }
      setNotice('Uploading private video evidence…');
      const bucket = db.storage.from(bucketName);
      const path = uid + '/' + reportId;
      const uploaded = await bucket.upload(path, file, { contentType: file.type, upsert: false });
      if (uploaded.error) {
        const existing = await bucket.exists(path);
        if (existing.error || !existing.data) throw new Error(uploaded.error.message);
      }
      onComplete(reportId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Report request failed.';
      setNotice(reportId ? 'Your text report was saved, but the video upload was not confirmed. Retry attachment. ' + message : message);
    } finally { guard.current = false; setBusy(false); }
  }
  function chooseMatch(key: string) {
    setMatch(key);
    const entry = entries.find(item => item.source + ':' + item.match_id === key);
    setDetails(previous => entry?.pending_details ?? (selected?.pending_details ? explanation : previous));
  }

  return <form onSubmit={submit} className="verse-report-form">
    <strong>Private fair-play report</strong>
    <label>Match<select required value={match} disabled={busy || !!record} onChange={event => chooseMatch(event.target.value)}>
      <option value="">Select the match</option>{entries.map(entry => <option key={entry.source + ':' + entry.match_id} value={entry.source + ':' + entry.match_id}>{entry.title}{entry.pending_details ? ' · finish upload' : ''}</option>)}
    </select></label>
    {loading ? <p>Loading your matches…</p> : !entries.length && <p>No started match is available for a new report or an unfinished upload.</p>}
    <label>What happened?<textarea required minLength={12} maxLength={1000} value={details} disabled={busy || !!record || !!selected?.pending_details} onChange={event => setDetails(event.target.value)} /></label>
    <label>Attach gameplay video (MP4 / WebM, up to 2 minutes and 50 MB)<input type="file" accept="video/mp4,video/webm" disabled={busy} onChange={event => void choose(event.target.files?.[0] ?? null)} /></label>
    {checking && <p role="status">Checking video length…</p>}
    {file && duration !== null && <p>{file.name} · {Math.ceil(duration)} sec · {(file.size / 1_000_000).toFixed(1)} MB</p>}
    <p>Only attach relevant gameplay. Avoid private messages, personal details or unrelated recordings. Admins review allegations before deciding.</p>
    <button type="submit" disabled={busy || checking || !file || !match || !entries.length || details.trim().length < 12}>{busy ? 'Submitting…' : record ? 'Retry video upload' : selected?.pending_details ? 'Finish video upload' : 'Send report to admin'}</button>
    <button type="button" disabled={busy} onClick={onCancel}>{record || selected?.pending_details ? 'Close form' : 'Cancel report'}</button>
    {notice && <p role="status">{notice}</p>}
  </form>;
}
