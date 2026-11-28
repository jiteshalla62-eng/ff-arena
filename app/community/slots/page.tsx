'use client';

import { useEffect, useState } from 'react';
import { type FreeMatchSource } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import FreeSlotPicker from '../../components/free-slot-picker';
import '../community.css';
import './slots.css';

type MatchOption = { id: string; title: string };

export default function Slots() {
  const [match, setMatch] = useState('');
  const [source, setSource] = useState<FreeMatchSource>('community');
  const [matches, setMatches] = useState<MatchOption[]>([]);
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const matchSource = params.get('source') === 'tournament' ? 'tournament' : 'community';
    setSource(matchSource);
    const id = params.get('match');
    if (id) setMatch(id);
    if (matchSource === 'tournament') {
      if (!id) setReady(true);
      return;
    }

    let active = true;
    const db = supabase();
    async function loadJoinedMatches() {
      const { data: { user } } = await db.auth.getUser();
      if (!user) return false;
      const { data, error } = await db.from('bv_community_entries').select('match_id')
        .eq('user_id', user.id).eq('status', 'approved');
      if (error) throw error;
      if (!data.length) return false;
      const { data: options, error: matchError } = await db.from('bv_community_matches').select('id,title')
        .in('id', data.map(e => e.match_id)).order('starts_at');
      if (matchError) throw matchError;
      if (!active) return false;
      setMatches(options);
      if (!id && options[0]) setMatch(options[0].id);
      return Boolean(options[0]);
    }
    void loadJoinedMatches().then(hasMatch => {
      if (active && !id && !hasMatch) setReady(true);
    }).catch(error => {
      if (active && !id) {
        setNotice(error.message || 'Could not load your matches.');
        setReady(true);
      }
    });
    return () => { active = false; };
  }, []);

  return (
    <main className="bv-community bv-slots">
      <nav className="bv-nav">
        <a href="/">◆ BATTLE_VERSE</a>
        <a href="/#lobby">My Lobby</a>
      </nav>
      <header className="bv-hero"><h1>SELECT YOUR <em>SLOT</em></h1></header>
      {matches.length > 1 && <label>Registered match
        <select value={match} onChange={e => {
          setMatch(e.target.value);
          setNotice('');
          setReady(false);
        }}>
          {!matches.some(option => option.id === match) && <option value={match} disabled>Choose a registered match</option>}
          {matches.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
        </select>
      </label>}
      {notice && <p role="status" className="bv-notice">{notice}</p>}
      {match
        ? <FreeSlotPicker key={source + match} match={match} source={source} />
        : ready ? <p><a href="/#lobby">Open slot selection from your tournament registration.</a></p> : <p>Loading slots…</p>}
    </main>
  );
}
