import { useState } from 'react';
import { TOURNAMENTS, featuredTournaments, formatDate, formatPrize, getLevel, type Mode } from '../data';
import { useNow } from '../hooks';
import type { MeView, QueueView } from '../types';

export interface PartyMember {
  id: string;
  nickname: string;
  elo5: number;
  online: boolean;
}

interface Props {
  me: MeView;
  mode: Mode;
  onMode: (mode: Mode) => void;
  queue: QueueView | null;
  party: PartyMember[];
  candidates: PartyMember[];
  onToggleParty: (player: PartyMember) => void;
  onSearch: () => void;
  partyError: string | null;
  offset: number;
  devMode: boolean;
  busy: boolean;
  onOpenTournaments: () => void;
  onDemoSearch: (mode: Mode, bots: number) => void;
  onReset: () => void;
  onOpenBotConsole: () => void;
  onOpenFriends: () => void;
}

export default function HomeScreen({
  me,
  mode,
  onMode,
  queue,
  party,
  candidates,
  onToggleParty,
  onSearch,
  partyError,
  offset,
  devMode,
  busy,
  onOpenTournaments,
  onDemoSearch,
  onReset,
  onOpenBotConsole,
  onOpenFriends,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const now = useNow();
  const elo = mode === '5v5' ? me.elo5 : me.elo1;
  const level = getLevel(elo);
  const inQueue = !!queue;
  const cooldownLeft = me.cooldownUntil > now + offset ? Math.ceil((me.cooldownUntil - (now + offset)) / 60_000) : 0;

  return (
    <div className="screen">
      <section className="card player-card">
        <div className="player-top">
          <div className="avatar">{me.nickname.slice(0, 1).toUpperCase()}</div>
          <div className="player-meta">
            <div className="nick">{me.nickname}</div>
            <div className="muted small">5v5: {me.elo5} ELO</div>
            <div className="muted small">1v1: {me.elo1} ELO</div>
          </div>
          <div className="level-ring" style={{ width: 64, height: 64 }}>
            <div className="level-badge" style={{ color: level.color }}>
              LVL {level.label}
            </div>
          </div>
        </div>
        <div className="elo-pair">
          <div className={mode === '5v5' ? 'elo-box active' : 'elo-box'}>
            <span className="muted small">Ranked 5v5</span>
            <strong>{me.elo5} ELO</strong>
            <span className="tiny muted">
              BEST {me.bestElo5} · W{me.stats['5v5'].wins}/L{me.stats['5v5'].losses}
            </span>
          </div>
          <div className={mode === '1v1' ? 'elo-box active' : 'elo-box'}>
            <span className="muted small">Ranked 1v1</span>
            <strong>{me.elo1} ELO</strong>
            <span className="tiny muted">
              BEST {me.bestElo1} · W{me.stats['1v1'].wins}/L{me.stats['1v1'].losses}
            </span>
          </div>
        </div>
      </section>

      <div className="seg">
        <button className={mode === '5v5' ? 'active' : ''} onClick={() => onMode('5v5')} disabled={inQueue || busy}>
          5v5 Ranked
        </button>
        <button className={mode === '1v1' ? 'active' : ''} onClick={() => onMode('1v1')} disabled={inQueue || busy}>
          1v1 Duel
        </button>
      </div>

      {mode === '5v5' ? (
        <section className="card">
          <div className="card-head">
            <span>ВАШ СОСТАВ</span>
            <span className="muted small">{party.length + 1}/5</span>
          </div>
          <div className="party-row">
            <div className="party-slot filled">
              <div className="avatar sm">{me.nickname.slice(0, 1).toUpperCase()}</div>
              <span className="small">{me.nickname}</span>
              <span className="muted tiny">{me.elo5}</span>
            </div>
            {party.map((p) => (
              <button key={p.id} className="party-slot filled" onClick={() => onToggleParty(p)} title="Убрать из пати">
                <div className="avatar sm">{p.nickname.slice(0, 1).toUpperCase()}</div>
                <span className="small">{p.nickname}</span>
                <span className="muted tiny">{p.elo5}</span>
              </button>
            ))}
            {party.length < 4 && (
              <button className="party-slot add" onClick={() => setPickerOpen((o) => !o)}>
                +
              </button>
            )}
          </div>
          {pickerOpen && (
            <div className="picker">
              <div className="muted small">Только друзья онлайн. В пати допустимо 1/2/3/5 человек.</div>
              {candidates.filter((c) => !party.some((p) => p.id === c.id) && c.online).length === 0 && (
                <p className="muted small">
                  Друзей онлайн нет.{' '}
                  <button className="link" onClick={onOpenFriends}>
                    Найти игроков
                  </button>
                </p>
              )}
              {candidates
                .filter((c) => !party.some((p) => p.id === c.id) && c.online)
                .map((c) => (
                  <div key={c.id} className="list-row">
                    <span>
                      <strong>{c.nickname}</strong> <span className="muted tiny">{c.elo5} ELO</span>
                    </span>
                    <button
                      className="btn btn-small"
                      onClick={() => {
                        onToggleParty(c);
                        setPickerOpen(false);
                      }}
                    >
                      Пригласить
                    </button>
                  </div>
                ))}
            </div>
          )}
          {partyError && <p className="error small">{partyError}</p>}
        </section>
      ) : (
        <section className="card">
          <div className="card-head">1v1 Duel</div>
          <p className="muted small">Пати доступно только в режиме 5v5. В 1v1 подбирается один соперник.</p>
        </section>
      )}

      <button className="btn btn-primary btn-play" onClick={onSearch} disabled={inQueue || busy || cooldownLeft > 0}>
        {cooldownLeft > 0 ? `COOLDOWN ${cooldownLeft} МИН` : inQueue ? 'ПОИСК ИДЁТ…' : 'НАЧАТЬ ПОИСК'}
      </button>

      <section>
        <div className="section-head">
          <span>ТОП-2 ТУРНИРА</span>
          <button className="link" onClick={onOpenTournaments}>
            Все →
          </button>
        </div>
        <div className="tour-list">
          {featuredTournaments(TOURNAMENTS).map((t) => (
            <div key={t.id} className="card tour-card">
              <div className="tour-title">{t.title}</div>
              <div className="tour-meta">
                <span className="accent">{formatPrize(t)}</span>
                <span className="muted small">{formatDate(t.startsAt)}</span>
              </div>
              <button className="btn btn-small" onClick={onOpenTournaments}>
                СМОТРЕТЬ
              </button>
            </div>
          ))}
        </div>
      </section>

      {devMode && (
        <section className="card dev-card">
          <div className="card-head">ДЕМО-РЕЖИМ</div>
          <p className="muted small">
            Поиск реальный: в очередь попадают только те, кто нажал «Поиск». Демо-кнопки добавляют ботов в очередь.
          </p>
          <div className="row-gap">
            <button className="btn btn-small" onClick={() => onDemoSearch('5v5', 9)} disabled={busy || inQueue}>
              5v5 + 9 ботов
            </button>
            <button className="btn btn-small" onClick={() => onDemoSearch('1v1', 1)} disabled={busy || inQueue}>
              1v1 + бот
            </button>
            <button className="btn btn-small" onClick={onOpenBotConsole}>
              Консоль бота
            </button>
            <button className="btn btn-small" onClick={onReset}>
              Сброс матчей
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
