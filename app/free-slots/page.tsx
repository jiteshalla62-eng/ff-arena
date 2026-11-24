'use client';
import {useEffect,useState} from 'react';
import {supabase} from '@/lib/supabase';
import './free-slots.css';
type Draft={match:string;user:string;name:string;uid:string;team:string};
type State={id:string;title:string;mode:string;capacity:number;starts_at:string;open:boolean;taken:number[];mine:number|null};
type Entry={tournament_id:string;slot_number:number;player_name:string;game_uid:string;team_name:string};
const KEY='bv-free-slot-draft';
export default function FreeSlots(){
 const [draft,setDraft]=useState<Draft|null>(null),[info,setInfo]=useState<State|null>(null),[choice,setChoice]=useState<number|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[admin,setAdmin]=useState(false),[entries,setEntries]=useState<Entry[]>([]),[titles,setTitles]=useState<Record<string,string>>({});
 useEffect(()=>{let active=true;let timer:ReturnType<typeof setInterval>|undefined;const s=supabase();
 async function start(){const {data:{user}}=await s.auth.getUser();if(!active)return;if(!user){setNotice('Sign in from the homepage first.');return;}
 if(new URLSearchParams(window.location.search).get('host')==='1'){
 const {data:allowed,error}=await s.rpc('bv_free_slot_admin');if(!active)return;if(error||!allowed){setNotice('Host access required.');return;}setAdmin(true);
 async function loadHost(){const {data,error}=await s.from('bv_free_tournament_slots').select('tournament_id,slot_number,player_name,game_uid,team_name').order('slot_number');const {data:matches}=await s.from('tournaments').select('id,title').eq('entry_fee',0);if(!active)return;if(error){setNotice(error.message);return;}setEntries((data||[]) as Entry[]);setTitles(Object.fromEntries((matches||[]).map(m=>[m.id,m.title])));}
 await loadHost();if(active)timer=setInterval(()=>void loadHost(),5000);return;
 }
 let d:Draft;try{d=JSON.parse(sessionStorage.getItem(KEY)||'null');if(!d||d.user!==user.id||!d.match)throw Error();}catch{setNotice('Select a free tournament on the homepage first.');return;}setDraft(d);
 async function load(){const {data,error}=await s.rpc('bv_free_slot_state',{p_match:d.match});if(!active)return;if(error){setInfo(null);setNotice(error.message);return;}setInfo(data as State);}
 await load();if(active)timer=setInterval(()=>void load(),5000);
 }void start().catch(e=>{if(active)setNotice(e.message||'Could not load slots');});return()=>{active=false;if(timer)clearInterval(timer);};},[]);
 async function reserve(){if(!draft||!info||choice===null||busy||!info.open||info.mine!==null)return;setBusy(true);setNotice('');try{const s=supabase();const {error}=await s.rpc('bv_reserve_free_slot',{p_match:draft.match,p_slot:choice,p_name:draft.name,p_uid:draft.uid,p_team:draft.team});if(error)throw error;const {data,error:stateError}=await s.rpc('bv_free_slot_state',{p_match:draft.match});if(stateError)throw stateError;setInfo(data as State);setNotice('Registration complete. Your slot is reserved.');}catch(e:any){setNotice(e.message||'Reservation failed');}finally{setBusy(false);}}
 const group=info?.mode.toLowerCase()==='squad'?4:info?.mode.toLowerCase()==='duo'?2:1;
 const capacity=info&&Number.isInteger(info.capacity)&&info.capacity>=1&&info.capacity<=100?info.capacity:0;
 function seat(n:number){const mine=info?.mine===n;const taken=info?.taken.includes(n)&&!mine;return <button type="button" key={n} className={'bv-seat'+(mine?' mine':taken?' taken':choice===n?' chosen':'')} disabled={!!taken||!info?.open||info.mine!==null||busy} onClick={()=>setChoice(n)} aria-label={`Slot ${n}${mine?', yours':taken?', occupied':''}`} aria-pressed={mine||choice===n}>{n}</button>}
 return <main className="admin-wrap bv-free"><nav className="nav"><a className="brand" href="/">BATTLE_<b>VERSE</b></a><a href={admin?'/admin':'/#register'}>BACK ↗</a></nav><section className="section"><p className="eyebrow">FREE-ENTRY TOURNAMENTS</p><h1 className="admin-title">{admin?'HOST SLOT LIST':'CHOOSE YOUR SLOT'}</h1>{notice&&<div className="notice" role="status">{notice}</div>}{admin?<div className="panel">{entries.length?entries.map(e=><p key={e.tournament_id+':'+e.slot_number}>{titles[e.tournament_id]||e.tournament_id} · Slot {e.slot_number} · {e.player_name} · UID {e.game_uid} {e.team_name?`· ${e.team_name}`:''}</p>):<p>No free slots reserved yet.</p>}</div>:info&&<div className="panel"><h2>{info.title}</h2><p>{info.mode} · {capacity} players · {Math.max(0,capacity-info.taken.length)} available</p><p className="hint">Blue: selected · Red: occupied · Green: yours</p>{!info.open&&info.mine===null&&<p>Slot selection is closed or unavailable for this match.</p>}{group===1?<div className="bv-solo">{Array.from({length:capacity},(_,i)=>seat(i+1))}</div>:<div className="bv-groups">{Array.from({length:Math.ceil(capacity/group)},(_,i)=><div className="bv-team" key={i}><b>{info.mode} {i+1}</b><div className="bv-team-seats">{Array.from({length:group},(_,j)=>i*group+j+1).filter(n=>n<=capacity).map(seat)}</div></div>)}</div>}{info.mine!==null?<h3>YOUR RESERVED SLOT: {info.mine}</h3>:<button className="cta full" disabled={busy||!info.open||choice===null||info.taken.includes(choice)} onClick={reserve}>{busy?'RESERVING…':choice===null?'SELECT A SLOT':`CONFIRM SLOT ${choice}`}</button>}<p className="hint">Free entry only. No payment is required. Contact the host for room access.</p></div>}</section></main>
}
