'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { formatLivingDate } from './identity';
import './living.css';

type Result = { id: string; player_id: string; title: string; submitted_at: string; status: string; claimed_eliminations: number; claimed_win: boolean; note: string; reason: string | null };
type Report = { id: string; player_id: string; subject: string; requires_video: boolean; created_at: string; status: string; details: string; decision: string | null };
type Match = { source: string; id: string; title: string; starts_at: string; slots: number; occupied: number; status: string; rules: string };
type Announcement = { id: string; title: string; body: string; important: boolean };
type Overview = {
  metrics: { players: number; live: number; verified: number; pending: number; reports: number; squads: number };
  catalog: Match[]; squads: { id: string; name: string; members: number; suspended: boolean }[]; announcements: Announcement[];
  log: { id: number; summary: string; created_at: string }[]; achievements: { title: string; description: string; unlocked: number }[];
  leaders: { nickname: string; rank: string; xp: number; wins: number; mvps: number }[];
};
type AdminAction = (rpc: string, parameters: Record<string, unknown>, done: string) => Promise<void>;

async function downloadEvidence(player: string, record: string) {
  const bucket = supabase().storage.from('bv2-evidence');
  const { data, error } = await bucket.list(player, { limit: 5, search: record + '.' });
  if (error) throw new Error(error.message);
  const file = data.find(item => item.name.startsWith(record + '.'));
  if (!file) throw new Error('No evidence image for this record.');
  const response = await bucket.download(`${player}/${file.name}`);
  if (response.error) throw new Error(response.error.message);
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url; link.download = 'evidence.' + file.name.split('.').at(-1); link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Review({ result, commit }: { result: Result; commit: AdminAction }) {
  const [eliminations, setEliminations] = useState(result.claimed_eliminations);
  const [won, setWon] = useState(result.claimed_win);
  const [mvp, setMvp] = useState(false);
  const [fairPlay, setFairPlay] = useState(false);
  const [reason, setReason] = useState('');
  const [hint, setHint] = useState('');
  function decide(verify: boolean) {
    if (!verify && !reason.trim()) { setHint('Enter a rejection reason.'); return; }
    if (!window.confirm(`${verify ? 'Verify' : 'Reject'} the result for ${result.title}?`)) return;
    void commit('bv2_review_result', {
      p_id: result.id, p_verify: verify, p_eliminations: eliminations, p_won: won, p_mvp: mvp, p_fair_play: fairPlay, p_reason: reason,
    }, verify ? 'Result verified and XP awarded.' : 'Result rejected.');
  }
  return <details className="living-admin-item">
    <summary>{result.title} · {result.status} · {formatLivingDate(result.submitted_at)}</summary>
    <p>{result.claimed_eliminations} claimed eliminations · {result.claimed_win ? 'Claimed victory' : 'Completed'}{result.note ? ` · ${result.note}` : ''}</p>
    <button className="outline" type="button" onClick={() => void downloadEvidence(result.player_id, result.id).catch(error => setHint(error.message))}>Download evidence</button>
    {result.status === 'pending' && <div className="living-mini-form">
      <label>Verified eliminations<input type="number" value={eliminations} min={0} max={100} onChange={event => setEliminations(Number(event.target.value))} /></label>
      <label className="living-check"><input type="checkbox" checked={won} onChange={event => setWon(event.target.checked)} /> Verified win</label>
      <label className="living-check"><input type="checkbox" checked={mvp} onChange={event => setMvp(event.target.checked)} /> MVP</label>
      <label className="living-check"><input type="checkbox" checked={fairPlay} onChange={event => setFairPlay(event.target.checked)} /> Fair play recognition</label>
      <label>Review reason<input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></label>
      <div className="living-actions"><button type="button" className="outline" onClick={() => decide(true)}>Verify result</button>
        <button type="button" className="outline" onClick={() => decide(false)}>Reject result</button></div>
    </div>}
    {result.reason && <p>{result.reason}</p>}{hint && <p role="status">{hint}</p>}
  </details>;
}

function ReportVideo({ report }: { report: Report }) {
  const [url, setUrl] = useState('');
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [valid, setValid] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function preview() {
    setBusy(true); setHint(''); setValid(false); setUrl('');
    try {
      const bucket = supabase().storage.from('bv2-report-video');
      const response = await bucket.list(report.player_id, { limit: 10, search: report.id });
      if (response.error) throw new Error(response.error.message);
      const clip = response.data.find(file => file.name === report.id) ??
        response.data.find(file => file.name === report.id + '.mp4' || file.name === report.id + '.webm');
      if (!clip) { setHint('No video attached yet. Refresh or try again later.'); return; }
      const download = await bucket.download(report.player_id + '/' + clip.name);
      if (download.error) throw new Error(download.error.message);
      setUrl(URL.createObjectURL(download.data));
    } catch (error) { setHint(error instanceof Error ? error.message : 'Video unavailable.'); }
    finally { setBusy(false); }
  }
  return <div className="living-mini-form">
    <button className="outline" type="button" disabled={busy} onClick={() => void preview()}>{busy ? 'Loading video…' : 'View private video evidence'}</button>
    {url && <video src={url} controls={valid} playsInline preload="metadata" style={{width:'100%', maxHeight:360}} onLoadedMetadata={event => {
      const seconds = event.currentTarget.duration;
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120) {
        setUrl(''); setValid(false); setHint('Evidence duration is invalid or exceeds two minutes.');
      } else setValid(true);
    }} onError={() => { setUrl(''); setValid(false); setHint('Video could not be played.'); }} />}
    {hint && <p role="status">{hint}</p>}
  </div>;
}

function ModerateReport({ report, commit }: { report: Report; commit: AdminAction }) {
  const [decision, setDecision] = useState('');
  const [hint, setHint] = useState('');
  return <details className="living-admin-item"><summary>{report.subject} · {report.status} · {formatLivingDate(report.created_at)}</summary>
    <p>{report.details}</p>
    {report.requires_video ? <ReportVideo report={report} /> : <button className="outline" type="button" onClick={() => void downloadEvidence(report.player_id, report.id).catch(error => setHint(error.message))}>Download evidence</button>}
    {report.status === 'pending' && <div className="living-mini-form">
      <label>Moderation decision<input value={decision} maxLength={500} onChange={event => setDecision(event.target.value)} /></label>
      <div className="living-actions">{[false, true].map(dismiss => <button type="button" className="outline" key={String(dismiss)} disabled={!decision.trim()} onClick={() => {
        if (window.confirm(`${dismiss ? 'Dismiss' : 'Resolve'} this report?`)) void commit('bv2_review_report', { p_id: report.id, p_dismiss: dismiss, p_decision: decision }, 'Moderation decision recorded.');
      }}>{dismiss ? 'Dismiss report' : 'Resolve report'}</button>)}</div>
    </div>}
    {report.decision && <p>{report.decision}</p>}{hint && <p role="status">{hint}</p>}
  </details>;
}

export default function AdminCommand() {
  const [data, setData] = useState<Overview | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [state, setState] = useState('pending');
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState('newest');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<number | null>(null);
  const [matchId, setMatchId] = useState('');
  const [live, setLive] = useState('upcoming');
  const [rules, setRules] = useState('');
  const [announcement, setAnnouncement] = useState<Announcement>({ id: '', title: '', body: '', important: false });

  const load = useCallback(async (signal: AbortSignal) => {
    const db = supabase();
    const start = performance.now();
    let resultQuery = db.from('bv2_results').select('id,player_id,title,submitted_at,status,claimed_eliminations,claimed_win,note,reason');
    let reportQuery = db.from('bv2_reports').select('id,player_id,subject,requires_video,created_at,status,details,decision');
    if (state !== 'all') { resultQuery = resultQuery.eq('status', state); reportQuery = reportQuery.eq('status', state); }
    const [overview, res, rep] = await Promise.all([
      db.rpc('bv2_admin_overview').abortSignal(signal), resultQuery.order('submitted_at', { ascending: order === 'oldest' }).limit(60).abortSignal(signal),
      reportQuery.order('created_at', { ascending: order === 'oldest' }).limit(60).abortSignal(signal),
    ]);
    if (signal.aborted) return;
    if (overview.error || res.error || rep.error) {
      setHealth(null); setNotice('The new host console is unavailable. Existing tournament and registration tools are below.'); return;
    }
    setHealth(Math.round(performance.now() - start));
    setData(overview.data as Overview); setResults(res.data as Result[]); setReports(rep.data as Report[]);
  }, [state, order]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { if (!document.hidden) void load(controller.signal).catch(() => { if (!controller.signal.aborted) setNotice('The host console is unavailable.'); }); };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [load]);

  async function commit(rpc: string, parameters: Record<string, unknown>, done: string) {
    setBusy(true); setNotice('');
    try {
      const { error } = await supabase().rpc(rpc, parameters);
      if (error) throw new Error(error.message);
      setNotice(done);
      await load(new AbortController().signal);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save this change.'); }
    finally { setBusy(false); }
  }

  const current = data?.catalog.find(match => `${match.source}:${match.id}` === matchId);
  const matching = (text: string) => text.toLowerCase().includes(search.trim().toLowerCase());
  function saveLive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current && window.confirm(`Save ${current.title} with status ${live}?`)) void commit('bv2_set_match_command', {
      p_source: current.source, p_match: current.id, p_status: live, p_rules: rules,
    }, 'Match command updated.');
  }

  return <section className="panel living-panel living-admin">
    <div className="living-heading"><h2>Admin Command Center</h2><span className="living-match-status">{health === null ? 'Data unavailable' : `Supabase · ${health} ms read`}</span></div>
    {notice && <p role="status">{notice}</p>}
    {!data ? <p>{notice ? 'New verification tools require the BATTLE_VERSE 2.0 migrations.' : 'Loading host tools…'}</p> : <fieldset className="living-admin-controls" disabled={busy}>
      <dl className="living-metrics">{Object.entries(data.metrics).map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>)}</dl>
      <div className="living-actions">
        <label>Search matches, reports, or squads<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>Review status<select value={state} onChange={event => setState(event.target.value)}><option value="pending">Pending</option><option value="all">All statuses</option></select></label>
        <label>Sort reviews<select value={order} onChange={event => setOrder(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
      </div>
      <details><summary>Match command and slot occupancy</summary>
        <form className="living-mini-form" onSubmit={saveLive}>
          <label>Eligible match<select required value={matchId} onChange={event => {
            const key = event.target.value;
            const next = data.catalog.find(match => `${match.source}:${match.id}` === key);
            setMatchId(key); setLive(next?.status ?? 'upcoming'); setRules(next?.rules ?? '');
          }}><option value="">Select a match</option>{data.catalog.filter(item => matching(item.title)).map(match =>
            <option key={`${match.source}:${match.id}`} value={`${match.source}:${match.id}`}>{match.title}</option>)}</select></label>
          {current && <p>{formatLivingDate(current.starts_at)} · {current.occupied} / {current.slots} confirmed slots
            <progress value={current.occupied} max={current.slots} aria-label="Confirmed slot occupancy" /></p>}
          <label>Status<select value={live} onChange={event => setLive(event.target.value)}><option value="upcoming">Upcoming</option><option value="live">Live</option><option value="completed">Completed</option></select></label>
          <label>Match rules<textarea value={rules} maxLength={2400} onChange={event => setRules(event.target.value)} /></label>
          <button className="outline" type="submit" disabled={!current}>Save match status and rules</button>
        </form>
      </details>
      <details><summary>Verify match results ({results.length})</summary>{results.filter(item => matching(item.title)).map(result => <Review key={result.id} result={result} commit={commit} />)}
        {!results.length && <p>No results match this status.</p>}</details>
      <details><summary>Fair-play reports ({reports.length})</summary>{reports.filter(item => matching(item.subject)).map(report => <ModerateReport key={report.id} report={report} commit={commit} />)}
        {!reports.length && <p>No reports match this status.</p>}</details>
      <details><summary>Squad moderation</summary><ul className="living-list">{data.squads.filter(item => matching(item.name)).map(squad => <li key={squad.id}>
        <b>{squad.name}</b><span>{squad.members} members</span><button type="button" className="outline" onClick={() => {
          if (window.confirm(`${squad.suspended ? 'Restore' : 'Pause'} invitations for ${squad.name}?`)) void commit('bv2_moderate_squad', { p_id: squad.id, p_suspend: !squad.suspended }, 'Squad moderation saved.');
        }}>{squad.suspended ? 'Restore invites' : 'Pause invites'}</button></li>)}</ul></details>
      <details><summary>Host announcements</summary>
        <form className="living-mini-form" onSubmit={event => {
          event.preventDefault();
          if (window.confirm('Publish this host announcement?')) void commit('bv2_admin_announcement', {
            p_id: announcement.id || null, p_title: announcement.title, p_body: announcement.body, p_important: announcement.important,
          }, 'Host announcement saved.');
        }}>
          <label>Announcement<select value={announcement.id} onChange={event => setAnnouncement(data.announcements.find(item => item.id === event.target.value) ?? { id: '', title: '', body: '', important: false })}>
            <option value="">New announcement</option>{data.announcements.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
          <label>Title<input value={announcement.title} maxLength={100} required onChange={event => setAnnouncement({ ...announcement, title: event.target.value })} /></label>
          <label>Message<textarea value={announcement.body} maxLength={4000} required onChange={event => setAnnouncement({ ...announcement, body: event.target.value })} /></label>
          <label className="living-check"><input type="checkbox" checked={announcement.important} onChange={event => setAnnouncement({ ...announcement, important: event.target.checked })} /> Important update</label>
          <button className="outline" type="submit">Publish announcement</button>
        </form>
      </details>
      <details><summary>Achievements and standings</summary>
        <div className="living-grid">{data.achievements.map(item => <article className="living-tile" key={item.title}><b>{item.title}</b><p>{item.description}</p><span>{item.unlocked} verified unlocks</span></article>)}</div>
        <ul className="living-list">{data.leaders.map((leader, index) => <li key={index}><b>{leader.nickname}</b><span>{leader.rank} · {leader.xp} verified XP · {leader.wins} wins</span></li>)}</ul>
      </details>
      <details><summary>Administrative activity log</summary><ul className="living-list">{data.log.map(event => <li key={event.id}><b>{event.summary}</b><time dateTime={event.created_at}>{formatLivingDate(event.created_at)}</time></li>)}</ul>
        {!data.log.length && <p>No recorded changes yet.</p>}</details>
    </fieldset>}
  </section>;
}
