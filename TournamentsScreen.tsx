import { useEffect, useState } from 'react';
import { api } from '../api';
import { formatDate, type Mode } from '../data';
import type { TournamentDetailView, TournamentView } from '../types';

function prizeLabel(t: TournamentView): string {
  if (t.prizeType === 'NONE' || !t.prizeAmount) return 'Без приза';
  const unit = t.prizeType === 'STARS' ? '★' : t.prizeType === 'CASH' ? '₽' : '';
  return `${t.prizeAmount.toLocaleString('ru-RU')} ${unit}`.trim();
}

export default function TournamentsScreen({ meId }: { meId: string }) {
  const [list, setList] = useState<TournamentView[]>([]);
  const [filter, setFilter] = useState<'all' | Mode>('all');
  const [detail, setDetail] = useState<TournamentDetailView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setError(null);
    try {
      const response = await api.tournaments(filter === 'all' ? undefined : filter);
      setList(response.tournaments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить турниры');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function openDetail(id: string) {
    setError(null);
    try {
      setDetail(await api.tournament(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось открыть турнир');
    }
  }

  async function toggleRegistration(tournament: TournamentView, registered: boolean) {
    setError(null);
    try {
      if (registered) await api.unregisterTournament(tournament.id);
      else await api.registerTournament(tournament.id);
      await load();
      if (detail?.tournament.id === tournament.id) await openDetail(tournament.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка регистрации');
    }
  }

  return (
    <div className="screen">
      <h1 className="screen-title">Турниры</h1>
      <div className="seg">
        {(['all', '5v5', '1v1'] as const).map((f) => (
          <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
            {f === 'all' ? 'Все' : f}
          </button>
        ))}
      </div>

      {error && <p className="error small">{error}</p>}
      {loading && <p className="muted center">Загрузка…</p>}
      {!loading && list.length === 0 && (
        <p className="muted center">Турниров нет. Создавать турниры может только администратор.</p>
      )}

      {list.map((tournament) => {
        const registered = detail?.tournament.id === tournament.id ? !!detail.myEntry : false;
        const open = tournament.status === 'REGISTRATION OPEN';
        const full = tournament.registered >= tournament.capacity;
        return (
          <div key={tournament.id} className="card tour-card">
            <div className="card-head">
              <span className="tour-title">{tournament.title}</span>
              <span className="chip">{tournament.mode}</span>
            </div>
            <div className="tour-meta">
              <span className="accent">{prizeLabel(tournament)}</span>
              <span className="muted small">{formatDate(tournament.startsAt)}</span>
            </div>
            <div className="muted small">
              {tournament.status} · {tournament.registered}/{tournament.capacity} · Round Robin
            </div>
            <div className="row-gap">
              <button className="btn btn-small" onClick={() => void openDetail(tournament.id)}>
                Сетка и итоги
              </button>
              {open && (
                <button
                  className={registered || full ? 'btn btn-small btn-done' : 'btn btn-small btn-primary'}
                  disabled={!registered && full}
                  onClick={() => void toggleRegistration(tournament, registered)}
                >
                  {registered ? 'ВЫ ЗАРЕГИСТРИРОВАНЫ' : full ? 'МЕСТ НЕТ' : 'ЗАРЕГИСТРИРОВАТЬСЯ'}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div className="step-title">{detail.tournament.title}</div>
                <div className="muted tiny">
                  {detail.tournament.mode} · {detail.tournament.status} · призовой фонд{' '}
                  {detail.tournament.prizeAmount.toLocaleString('ru-RU')} ({detail.prizes.join(' / ')})
                </div>
              </div>
              <button className="btn btn-small" onClick={() => setDetail(null)}>
                Закрыть
              </button>
            </div>

            <div className="muted small">Участники ({detail.entries.length})</div>
            <div className="chips">
              {detail.entries.map((entry) => (
                <span key={entry.id} className="chip">
                  {entry.nickname}
                  {entry.place ? ` · #${entry.place}` : ''}
                </span>
              ))}
            </div>

            {detail.standings.length > 0 && (
              <>
                <div className="muted small">Таблица (победа = 3 очка)</div>
                <table className="table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Игрок</th>
                      <th>И</th>
                      <th>О</th>
                      <th>Раунды</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.standings.map((row) => (
                      <tr key={row.userId} className={row.userId === meId ? 'me' : ''}>
                        <td>{row.place}</td>
                        <td>{row.nickname}</td>
                        <td>{row.played}</td>
                        <td>{row.points}</td>
                        <td>
                          {row.roundsWon}:{row.roundsLost}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {detail.matches.length > 0 && (
              <>
                <div className="muted small">Матчи по раундам (внутри раунда идут параллельно)</div>
                <div className="list">
                  {[...new Set(detail.matches.map((m) => m.round))].map((round) => (
                    <div key={round}>
                      <div className="muted tiny">Раунд {round}</div>
                      {detail.matches
                        .filter((m) => m.round === round)
                        .map((match) => (
                          <div key={match.id} className="list-row">
                            <span>
                              {detail.entries.find((e) => e.userId === match.aUserId)?.nickname ?? '—'} vs{' '}
                              {detail.entries.find((e) => e.userId === match.bUserId)?.nickname ?? '—'}
                            </span>
                            <span className="muted small">
                              {match.status === 'COMPLETED' || match.status === 'NO_SHOW'
                                ? `${match.scoreA}:${match.scoreB}`
                                : match.status}
                            </span>
                          </div>
                        ))}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
