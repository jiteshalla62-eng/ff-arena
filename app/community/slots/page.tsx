'use client';
import {useCallback,useEffect,useMemo,useState} from 'react';
import {supabase} from '@/lib/supabase';
import '../community.css';
import './slots.css';
type Match={id:string;title:string;mode:string;slots:number;state:string;starts_at:string};
type Entry={match_id:string;slot_number:number|null};
export default function Slots(){
 const db=useMemo(()=>supabase(),[]);
 const [matches,setMatches]=useState<Match[]>([]),[entries,setEntries]=useState<Entry[]>([]),[matchId,setMatchId]=useState(''),[taken,setTaken]=useState<number[]>([]),[choice,setChoice]=useState<number|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
 useEffect(()=>{setMatchId(new URLSearchParams(window.location.search).get('match')||'');},[]);
 const refresh=useCallback(async()=>{
  const {data:{user},error:authError}=await db.auth.getUser();
  if(authError||!user){setMatches([]);setEntries([]);setTaken([]);setReady(true);return;}
  const e=await db.from('bv_community_entries').select('match_id,slot_number').eq('user_id',user.id).eq('status','approved');if(e.error)throw e.error;
  const list=(e.data||[]) as Entry[];setEntries(list);
  if(!list.length){setMatches([]);setTaken([]);setReady(true);return;}
  const m=await db.from('bv_community_matches').select('id,title,mode,slots,state,starts_at').in('id',list.map(x=>x.match_id)).order('starts_at');if(m.error)throw m.error;
  const ms=(m.data||[]) as Match[];setMatches(ms);
  const active=ms.find(x=>x.id===matchId)||ms[0];
  if(active&&active.id!==matchId){setMatchId(active.id);setTaken([]);return;}
  if(active){const r=await db.rpc('bv_community_taken_slots',{p_match:active.id});if(r.error)throw r.error;setTaken(r.data||[]);}
  setReady(true);
 },[db,matchId]);
 useEffect(()=>{const load=()=>refresh().catch(e=>{setNotice(e.message||'Could not load slots');setReady(true);});load();const timer=setInterval(load,5000);return()=>clearInterval(timer);},[refresh]);
 const match=matches.find(m=>m.id===matchId),mine=entries.find(e=>e.match_id===matchId)?.slot_number??null;
 const group=match?.mode==='Squad'?4:match?.mode==='Duo'?2:1;
 const open=!!match&&match.state!=='cancelled'&&new Date(match.starts_at).getTime()>Date.now();
 const seatButton=(n:number)=>{const own=n===mine,occupied=taken.includes(n)&&!own;return <button key={n} type="button" disabled={busy||!open||occupied} aria-label={`Slot ${n}${occupied?', occupied':own?', your slot':', available'}`} aria-pressed={choice===n} className={occupied?'occupied':choice===n?'selected':own?'own':''} onClick={()=>setChoice(n)}>{n}</button>;};
 async function confirm(){if(!match||!open||choice===null||choice<1||choice>match.slots||(taken.includes(choice)&&choice!==mine))return;setBusy(true);setNotice('');try{const r=await db.rpc('bv_choose_community_slot',{p_match:match.id,p_slot:choice});if(r.error)throw r.error;setNotice(`Slot ${choice} reserved.`);setChoice(null);await refresh();}catch(e:any){setNotice(e.message||'Could not reserve slot');await refresh().catch(()=>{});}finally{setBusy(false);}}
 return <main className="bv-community bv-slots"><nav className="bv-nav"><a href="/community">← COMMUNITY HUB</a><span>FREE MATCHES ONLY</span><a href="/">Home</a></nav><header className="bv-hero"><p>ROOM ALLOCATION</p><h1>CHOOSE YOUR <em>SLOT.</em></h1><p>Pick a seat in your approved community match. Each player reserves one seat.</p></header>{notice&&<p role="status" className="bv-notice">{notice}</p>}{!ready?<p>Loading slots…</p>:!matches.length?<div className="bv-card"><h2>No approved entries</h2><p>Join a free match and wait for host approval first.</p><a href="/community">Back to Community Hub</a></div>:<><label>Approved match<select value={matchId} onChange={e=>{setMatchId(e.target.value);setChoice(null);setTaken([]);setReady(false);}}>{matches.map(m=><option key={m.id} value={m.id}>{m.title} · {m.mode}</option>)}</select></label>{match&&<section className="bv-card"><h2>{match.title}</h2><p>{match.mode} · {match.slots} seats · {match.slots-taken.length} available</p><p className="bv-slot-legend">Available · <span>Occupied</span> · <b>Your seat: {mine??'None'}</b></p>{!open&&<p>Slot selection is closed.</p>}<div className={`bv-slot-grid ${group===1?'solo-grid':group===2?'duo-grid':'squad-grid'}`}>{group===1?Array.from({length:match.slots},(_,i)=>seatButton(i+1)):Array.from({length:Math.ceil(match.slots/group)},(_,i)=><div className="bv-seat-row" key={i}><strong>{group===4?'Squad':'Duo'} {i+1}</strong><div className="bv-team-seats">{Array.from({length:Math.min(group,match.slots-i*group)},(_,j)=>seatButton(i*group+j+1))}</div></div>)}</div><div className="bv-slot-actions"><p>{choice===null?'Choose an available slot.':`Selected slot ${choice}${group===1?'':` · ${group===4?'Squad':'Duo'} ${Math.ceil(choice/group)}`}`}</p><button disabled={busy||!open||choice===null||choice>match.slots||taken.includes(choice)&&choice!==mine} onClick={confirm}>{busy?'Saving…':'Confirm slot'}</button> <a href="/community">Return to lobby</a></div></section>}</>}</main>;
}
