'use client';

import { useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { AVATARS, formatLivingDate, type Avatar } from './identity';
import { evidenceAccept, evidenceProblem, uploadEvidence, type SquadState } from './community-data';
import type { CatalogMatch } from './matches';

function EvidenceInput({ change }: { change: (file: File | null) => void }) {
  return <label>Evidence (optional, PNG/JPEG/WebP, maximum 4 MB)<input type="file" accept={evidenceAccept} onChange={event => change(event.target.files?.[0] ?? null)} /></label>;
}

function ReportForm({ player, kind, source, id }: { player: string; kind: 'match' | 'squad'; source: string; id: string }) {
  const [details, setDetails] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [record, setRecord] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [attached, setAttached] = useState(false);
  async function report(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const issue = evidenceProblem(file);
    if (issue) { setMessage(issue); return; }
    setBusy(true);
    try {
      let target = record;
      if (!target) {
        const { data, error } = await supabase().rpc('bv2_submit_report', { p_kind: kind, p_source: source, p_context: id, p_details: details });
        if (error) throw new Error(error.message);
        target = data as string;
        setRecord(target);
      }
      await uploadEvidence(player, target, file);
      setAttached(!!file);
      setMessage('Report submitted for host review.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not submit this report.'); }
    finally { setBusy(false); }
  }
  return <details>
    <summary>{kind === 'match' ? 'Report suspicious activity' : 'Report this squad'}</summary>
    <form className="living-mini-form" onSubmit={report}>
      {!record && <label>What happened?<textarea required minLength={12} maxLength={1000} value={details} onChange={event => setDetails(event.target.value)} /></label>}
      {!attached && <EvidenceInput change={setFile} />}
      <button className="outline" type="submit" disabled={busy || attached || (!!record && !file)}>{record ? 'Attach evidence' : 'Submit report for review'}</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}

export function PlayerResultForm({ player, eligible, refresh }: { player: string; eligible: CatalogMatch[]; refresh: () => Promise<void> }) {
  const [selected, setSelected] = useState('');
  const [eliminations, setEliminations] = useState(0);
  const [won, setWon] = useState(false);
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [record, setRecord] = useState<string | null>(null);
  const [attached, setAttached] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const match = eligible.find(item => item.key === selected) ?? eligible[0];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!match) return;
    const issue = evidenceProblem(file);
    if (issue) { setMessage(issue); return; }
    setBusy(true);
    try {
      let id = record;
      if (!id) {
        const { data, error } = await supabase().rpc('bv2_submit_result', {
          p_source: match.source, p_match: match.id, p_eliminations: eliminations, p_won: won, p_note: note,
        });
        if (error) throw new Error(error.message);
        id = data as string;
        setRecord(id);
        void refresh();
      }
      await uploadEvidence(player, id, file);
      setAttached(!!file);
      setMessage('Your result is pending host verification.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not submit your result.'); }
    finally { setBusy(false); }
  }

  if (!match) return null;
  return <section className="panel living-panel">
    <h2>Match results and fair play</h2>
    <label>Eligible match<select value={match.key} onChange={event => {
      setSelected(event.target.value); setRecord(null); setAttached(false); setMessage(''); setFile(null); setNote(''); setWon(false); setEliminations(0);
    }} disabled={busy}>{eligible.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}</select></label>
    <details key={match.key}>
      <summary>Submit a result</summary>
      <form className="living-mini-form" onSubmit={submit}>
        {!record && <>
          <label>Eliminations<input type="number" min="0" max="100" required value={eliminations} onChange={event => setEliminations(Number(event.target.value))} /></label>
          <label className="living-check"><input type="checkbox" checked={won} onChange={event => setWon(event.target.checked)} /> We won</label>
          <label>Notes for the host<textarea maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
        </>}
        {!attached && <EvidenceInput change={setFile} />}
        <button className="outline" type="submit" disabled={busy || attached || (!!record && !file)}>{record ? 'Attach evidence' : 'Send result for review'}</button>
        {message && <p role="status">{message}</p>}
      </form>
    </details>
    <ReportForm key={`report:${match.key}`} player={player} kind="match" source={match.source} id={match.id} />
  </section>;
}

export function SquadPanel({ player, data, loaded, refresh }: { player: string; data: SquadState | null; loaded: boolean; refresh: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [emblem, setEmblem] = useState<Avatar>('spark');
  const [memberId, setMemberId] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const linkInput = useRef<HTMLInputElement>(null);
  const squad = data?.squad;

  async function run(rpc: string, args: Record<string, unknown>, message: string, hasLink = false) {
    setBusy(true); setStatus('');
    try {
      const { data, error } = await supabase().rpc(rpc, args);
      if (error) throw new Error(error.message);
      if (hasLink && typeof data === 'string') {
        const url = new URL('/', window.location.origin);
        url.hash = `squad-invite=${data}`;
        setLink(url.href);
      }
      await refresh();
      setStatus(message);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Squad request failed.'); }
    finally { setBusy(false); }
  }

  return <section className="panel living-panel" data-verse-target="squad" tabIndex={-1}>
    <h2>Squad Headquarters</h2>
    {!data ? <p>{loaded ? 'Squad services are unavailable.' : 'Loading squad information…'}</p> : <>
      {squad ? <>
        <div className="living-heading"><h3><span className="living-squad-emblem" aria-hidden="true">{AVATARS[squad.emblem]}</span> {squad.name}</h3>
          <span className="living-match-status">{squad.activity.rank} · {squad.role === 'captain' ? 'Captain' : 'Member'}</span></div>
        {squad.suspended && <p role="status">The host has paused invitations to this squad.</p>}
        <dl className="living-metrics">
          <div><dt>Verified team matches</dt><dd>{squad.activity.matches}</dd></div><div><dt>Team wins</dt><dd>{squad.activity.wins}</dd></div>
          <div><dt>Eliminations</dt><dd>{squad.activity.eliminations}</dd></div>
          <div><dt>Team milestone</dt><dd>{squad.activity.matches >= 10 ? 'Squad Formation earned' : `${squad.activity.matches} / 10 shared matches`}</dd></div>
        </dl>
        <div className="living-grid">{squad.members.map(member => <article className="living-tile" key={member.public_code}>
          <span aria-hidden="true" className="living-squad-emblem">{AVATARS[member.avatar]}</span>
          <h3>{member.nickname}{member.self ? ' (you)' : ''}</h3><p>{member.role === 'captain' ? 'Captain' : 'Member'}</p>
          {!member.self && <div className="living-actions">
            {!member.blocked && <button className="outline" type="button" disabled={busy} onClick={() => void run('bv2_block_player', { p_public_id: member.public_code, p_block: true }, 'Invitations from this player are blocked.')}>Block invites</button>}
            {squad.role === 'captain' && <button className="outline" type="button" disabled={busy} onClick={() => {
              if (window.confirm(`Remove ${member.nickname} from ${squad.name}?`)) void run('bv2_manage_squad', { p_remove: member.public_code }, 'Squad member removed.');
            }}>Remove member</button>}
          </div>}
        </article>)}</div>
        <h3>Upcoming squad matches</h3>
        {squad.activity.upcoming.length ? <ul className="living-list">{squad.activity.upcoming.map(match => <li key={`${match.title}:${match.starts_at}`}>
          <b>{match.title}</b><span>{formatLivingDate(match.starts_at)} · {match.mode}</span></li>)}</ul> : <p>No upcoming shared team slots.</p>}
        {squad.role === 'captain' && !squad.suspended && <form className="living-mini-form" onSubmit={event => {
          event.preventDefault(); void run('bv2_invite_squad', { p_public_id: memberId.trim() }, 'Invitation created for this player.', true);
        }}>
          <label>Teammate’s public BATTLE_VERSE ID<input required value={memberId} maxLength={36} onChange={event => setMemberId(event.target.value)} /></label>
          <button className="outline" type="submit" disabled={busy}>Create invitation link</button>
          {link && <label>Invitation link<input readOnly value={link} ref={linkInput} onFocus={() => linkInput.current?.select()} /></label>}
        </form>}
        <div className="living-actions"><button className="outline" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Leave ${squad.name}?`)) { setLink(''); void run('bv2_manage_squad', {}, 'You left the squad.'); }
        }}>Leave squad</button></div>
        <ReportForm key={squad.id} player={player} kind="squad" source="squad" id={squad.id} />
      </> : <form className="living-mini-form" onSubmit={event => { event.preventDefault(); void run('bv2_create_squad', { p_name: name, p_emblem: emblem }, 'Squad created.'); }}>
        <label>Squad name<input required value={name} minLength={3} maxLength={28} onChange={event => setName(event.target.value)} /></label>
        <label>Emblem<select value={emblem} onChange={event => setEmblem(event.target.value as Avatar)}>{Object.entries(AVATARS).map(([key, mark]) => <option key={key} value={key}>{mark} {key}</option>)}</select></label>
        <button className="outline" type="submit" disabled={busy}>Create squad</button>
      </form>}
      {!!data.invites.length && <><h3>Invitations</h3><ul className="living-list">{data.invites.map(invite => <li key={invite.token}>
        <b>{invite.squad}</b><span>Expires {formatLivingDate(invite.expires_at)}</span>
        <button className="outline" type="button" disabled={busy || !!squad} onClick={() => void run('bv2_decide_invite', { p_token: invite.token, p_accept: true }, 'Invitation accepted.')}>Accept</button>
        <button className="outline" type="button" disabled={busy} onClick={() => void run('bv2_decide_invite', { p_token: invite.token, p_accept: false }, 'Invitation declined.')}>Decline</button>
      </li>)}</ul></>}
      {!!data.blocks.length && <details><summary>Blocked invitation senders</summary><ul className="living-list">{data.blocks.map(blocked => <li key={blocked.public_code}>
        <b>{blocked.nickname}</b><button className="outline" type="button" disabled={busy} onClick={() => void run('bv2_block_player', { p_public_id: blocked.public_code, p_block: false }, 'Player unblocked.')}>Unblock</button>
      </li>)}</ul></details>}
    </>}
    {status && <p role="status">{status}</p>}
  </section>;
}
