import { getLevel } from '../data';
import type { HistoryItem, MeView } from '../types';

const KARMA_COLOR: Record<string, string> = {
  EXCELLENT: '#22C55E',
  GOOD: '#22C55E',
  NEUTRAL: '#EAB308',
  LOW: '#EF4444',
  NEW: '#9CA3AF',
};

export default function ProfileScreen({
  me,
  history,
  onOpenFriends,
  onOpenMessages,
}: {
  me: MeView;
  history: HistoryItem[];
  onOpenFriends: () => void;
  onOpenMessages: () => void;
}) {
  const modes = ['5v5', '1v1'] as const;

  function stats(mode: (typeof modes)[number]) {
    const list = history.filter((m) => m.mode === mode);
    const wins = list.filter((m) => m.won).length;
    const elo = mode === '5v5' ? me.elo5 : me.elo1;
    const best = Math.max(mode === '5v5' ? me.bestElo5 : me.bestElo1, ...list.map((m) => m.eloAfter), elo);
    return {
      played: me.stats[mode].played || list.length,
      wins: me.stats[mode].wins || wins,
      losses: me.stats[mode].losses || list.length - wins,
      best,
      elo,
    };
  }

  return (
    <div className="screen">
      <section className="card profile-head">
        <div className="banner" />
        <div className="avatar lg">{me.nickname.slice(0, 1).toUpperCase()}</div>
        <div className="nick">{me.nickname}</div>
        <div className="muted small">
          CLUTCH.GG ID: {me.id.toUpperCase()}
          {me.cfProfileId ? ` · ${me.cfProfileId}` : ''}
        </div>
        <div className="badges">
          <span className="chip" style={{ color: KARMA_COLOR[me.karma.category] }}>
            KARMA · {me.karma.category} {me.karma.value ? me.karma.value.toFixed(1) : ''}
          </span>
          <span className="chip">Друзья · {me.friends}/50</span>
          {me.telegramId && <span className="chip">TG {me.telegramId}</span>}
          {me.status !== 'ACTIVE' && <span className="chip error-text">{me.status}</span>}
        </div>
      </section>

      <section className="card">
        <div className="card-head">Карма</div>
        <div className="karma-row">
          <div className="karma-value" style={{ color: KARMA_COLOR[me.karma.category] }}>
            {me.karma.value ? me.karma.value.toFixed(1) : '—'}
          </div>
          <div>
            <div className="small">{me.karma.category}</div>
            <div className="muted tiny">
              учтено оценок: {me.karma.count} · уникальных: {me.karma.uniqueRaters}
            </div>
            <div className="muted tiny">Учитываются последние 50 оценок за 90 дней.</div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="list-row link-row" onClick={onOpenFriends} role="button">
          <span>Друзья</span>
          <span className="muted">›</span>
        </div>
        <div className="list-row link-row" onClick={onOpenMessages} role="button">
          <span>Личные сообщения</span>
          <span className="muted">›</span>
        </div>
        {['Инвентарь', 'Настройки', 'Поддержка'].map((item) => (
          <div key={item} className="list-row link-row">
            <span>{item}</span>
            <span className="muted">›</span>
          </div>
        ))}
      </section>

      {modes.map((mode) => {
        const s = stats(mode);
        const winRate = s.played ? Math.round((s.wins / s.played) * 100) : 0;
        return (
          <section key={mode} className="card">
            <div className="card-head">
              <span>Ranked {mode}</span>
              <span className="chip" style={{ color: getLevel(s.elo).color }}>
                LEVEL {getLevel(s.elo).label}
              </span>
            </div>
            <div className="stat-grid">
              <Stat label="ELO" value={s.elo} />
              <Stat label="BEST ELO" value={s.best} />
              <Stat label="Матчи" value={s.played} />
              <Stat label="Победы" value={s.wins} />
              <Stat label="Поражения" value={s.losses} />
              <Stat label="Win rate" value={`${winRate}%`} />
            </div>
          </section>
        );
      })}

      <section className="card">
        {['Инвентарь', 'Настройки', 'Поддержка'].map((item) => (
          <div key={item} className="list-row link-row">
            <span>{item}</span>
            <span className="muted">›</span>
          </div>
        ))}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat">
      <span className="muted tiny">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
