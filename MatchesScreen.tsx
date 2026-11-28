import { useState } from 'react';
import { formatDate, type Mode } from '../data';
import type { HistoryItem } from '../types';

export default function MatchesScreen({ history, loading }: { history: HistoryItem[]; loading: boolean }) {
  const [filter, setFilter] = useState<'all' | Mode>('all');
  const list = history.filter((m) => filter === 'all' || m.mode === filter);

  return (
    <div className="screen">
      <h1 className="screen-title">Матчи</h1>
      <div className="seg">
        {(['all', '5v5', '1v1'] as const).map((f) => (
          <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
            {f === 'all' ? 'Все' : f}
          </button>
        ))}
      </div>
      {loading && <p className="muted center">Загрузка…</p>}
      {!loading && list.length === 0 && <p className="muted center">Завершённых матчей пока нет.</p>}
      {list.map((m) => (
        <div key={m.matchId} className={`card match-row ${m.won ? 'win' : 'loss'}`}>
          <div>
            <div className="small muted">
              {m.matchId} · {m.mode} · {formatDate(m.playedAt)}
            </div>
            <div>
              <strong>{m.won ? 'Победа' : 'Поражение'}</strong> · {m.map ?? '—'}
            </div>
          </div>
          <div className="right">
            <div className="score">
              {m.ourScore}:{m.theirScore}
            </div>
            <div className={m.delta > 0 ? 'win-text small' : 'loss-text small'}>
              {m.delta > 0 ? '+' : ''}
              {m.delta} ELO{m.floorProtection ? ' — FLOOR PROTECTION' : ''}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
