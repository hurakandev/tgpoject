import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { formatDate, type Mode } from '../data';
import type { AdminMatchView, AdminStatsView, AdminUploadView, AdminUserView, AuditEntryView, MeView, TournamentView } from '../types';

type Tab = 'stats' | 'matches' | 'users' | 'tournaments' | 'uploads' | 'audit';

const TABS: { id: Tab; label: string }[] = [
  { id: 'stats', label: 'Сводка' },
  { id: 'matches', label: 'Матчи' },
  { id: 'users', label: 'Игроки' },
  { id: 'tournaments', label: 'Турниры' },
  { id: 'uploads', label: 'Файлы' },
  { id: 'audit', label: 'Аудит' },
];

export default function AdminScreen({ me, onClose }: { me: MeView; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('stats');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStatsView | null>(null);
  const [matches, setMatches] = useState<AdminMatchView[]>([]);
  const [users, setUsers] = useState<AdminUserView[]>([]);
  const [query, setQuery] = useState('');
  const [tournaments, setTournaments] = useState<TournamentView[]>([]);
  const [uploads, setUploads] = useState<AdminUploadView[]>([]);
  const [audit, setAudit] = useState<AuditEntryView[]>([]);
  const [createForm, setCreateForm] = useState({
    title: '',
    mode: '5v5' as Mode,
    capacity: 8,
    prizeAmount: 5000,
    prizeType: 'STARS',
    startsAt: '',
  });

  const run = useCallback(async (action: () => Promise<unknown>, successMessage?: string) => {
    setError(null);
    setNotice(null);
    try {
      await action();
      if (successMessage) setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    }
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      if (tab === 'stats') setStats(await api.adminStats());
      if (tab === 'matches') setMatches((await api.adminMatches()).matches);
      if (tab === 'users') setUsers((await api.adminUsers(query)).users);
      if (tab === 'tournaments') setTournaments((await api.adminTournaments()).tournaments);
      if (tab === 'uploads') setUploads((await api.adminUploads()).uploads);
      if (tab === 'audit') setAudit((await api.adminAudit()).entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить данные');
    }
  }, [tab, query]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="step-title">ADMIN PANEL</div>
            <div className="muted tiny">
              {me.nickname} · {me.role}
            </div>
          </div>
          <div className="row-gap">
            <button className="btn btn-small" onClick={() => void load()}>
              Обновить
            </button>
            <button className="btn btn-small" onClick={onClose}>
              Закрыть
            </button>
          </div>
        </div>

        <div className="seg wrap">
          {TABS.map((item) => (
            <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>
              {item.label}
            </button>
          ))}
        </div>

        {error && <p className="error small">{error}</p>}
        {notice && <p className="accent small">{notice}</p>}

        {tab === 'stats' && stats && (
          <div className="stat-grid">
            <Stat label="Игроки" value={stats.users} />
            <Stat label="Онлайн" value={stats.online} />
            <Stat label="В очереди" value={stats.inQueue} />
            <Stat label="Матчи" value={stats.activeMatches} />
            <Stat label="Ждут STAFF" value={stats.needingStaff} />
            <Stat label="Турниры" value={`${stats.openTournaments}/${stats.tournaments}`} />
            <Stat label="Санкции" value={stats.activeSanctions} />
            <Stat label="Файлы" value={stats.uploads} />
            <Stat label="Дружбы" value={stats.friends} />
            <Stat label="Сообщения" value={stats.messages} />
            <Stat label="Боты" value={stats.bots} />
          </div>
        )}

        {tab === 'matches' && (
          <div className="list">
            {matches.length === 0 && <p className="muted small">Активных матчей нет.</p>}
            {matches.map((match) => (
              <div key={match.id} className="admin-card">
                <div className="row-between">
                  <span>
                    <strong>{match.mode}</strong> · {match.phase} · {match.pickedMap ?? 'карта не выбрана'}
                  </span>
                  <span className="muted tiny">{formatDate(match.createdAt)}</span>
                </div>
                <div className="muted tiny">
                  {match.players.map((p) => `${p.nickname}(${p.side.toUpperCase()},${p.elo})`).join(', ')}
                </div>
                {match.submissions.length > 0 && (
                  <div className="muted tiny">
                    Результаты:{' '}
                    {match.submissions.map((s) => `${s.nickname} CT ${s.ctScore}:${s.tScore} T`).join(' · ')}
                  </div>
                )}
                {match.adminNote && <div className="error tiny">{match.adminNote}</div>}
                <div className="row-gap">
                  {(match.phase === 'AWAITING_ADMIN' || match.phase === 'DISPUTED') && (
                    <button
                      className="btn btn-small btn-primary"
                      onClick={() => {
                        const ct = Number(window.prompt('Счёт CT', '9') ?? NaN);
                        const t = Number(window.prompt('Счёт T', '6') ?? NaN);
                        if (!Number.isFinite(ct) || !Number.isFinite(t)) return;
                        void run(
                          () => api.adminResolveMatch(match.id, ct, t, window.prompt('Причина решения') ?? 'Решение STAFF'),
                          'Матч разрешён',
                        );
                      }}
                    >
                      Решить спор
                    </button>
                  )}
                  <button
                    className="btn btn-small btn-danger"
                    onClick={() =>
                      void run(
                        () => api.adminCancelMatch(match.id, window.prompt('Причина отмены') ?? 'Решение STAFF'),
                        'Матч отменён',
                      )
                    }
                  >
                    Отменить матч
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'users' && (
          <div className="list">
            <div className="chat-form">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Никнейм, Telegram ID, CF ID" />
              <button className="btn btn-small" onClick={() => void load()}>
                Найти
              </button>
            </div>
            {users.map((user) => (
              <div key={user.id} className="admin-card">
                <div className="row-between">
                  <span>
                    <strong>{user.nickname}</strong> {user.isBot && <span className="chip">BOT</span>}
                  </span>
                  <span className={user.status === 'ACTIVE' ? 'muted tiny' : 'error tiny'}>{user.status}</span>
                </div>
                <div className="muted tiny">
                  {user.elo5} / {user.elo1} ELO · карма {user.karma.toFixed(1)} ({user.karmaCategory}) · {user.role}
                  {user.online ? ' · в сети' : ''}
                </div>
                <div className="row-gap">
                  <button
                    className="btn btn-small"
                    onClick={() => {
                      const mode: Mode = window.prompt('Режим: 5v5 или 1v1', '5v5') === '1v1' ? '1v1' : '5v5';
                      const value = Number(window.prompt('Новое значение ELO', '800') ?? NaN);
                      if (!Number.isFinite(value)) return;
                      void run(
                        () => api.adminSetElo(user.id, mode, value, window.prompt('Причина корректировки') ?? ''),
                        'ELO обновлён',
                      );
                    }}
                  >
                    ELO
                  </button>
                  <button
                    className="btn btn-small"
                    onClick={() => {
                      const role = window.prompt('Роль: PLAYER, MODERATOR, ADMIN, OWNER', user.role) ?? '';
                      if (!role) return;
                      void run(() => api.adminSetRole(user.id, role), 'Роль обновлена');
                    }}
                  >
                    Роль
                  </button>
                  <button
                    className="btn btn-small btn-danger"
                    onClick={() => {
                      const level = window.prompt('Уровень: L1_WARNING, L2_RANKED_BAN, L3_SUSPENSION, L4_BAN', 'L2_RANKED_BAN') ?? '';
                      if (!level) return;
                      const reason = window.prompt('Причина санкции') ?? '';
                      const hours = Number(window.prompt('Длительность в часах (0 — бессрочно)', '0') ?? 0);
                      void run(() => api.adminSanction(user.id, level, reason, hours), 'Санкция выдана');
                    }}
                  >
                    Санкция
                  </button>
                  {user.sanctions
                    .filter((s) => s.status === 'ACTIVE')
                    .map((sanction) => (
                      <button
                        key={sanction.id}
                        className="btn btn-small"
                        onClick={() =>
                          void run(
                            () => api.adminLiftSanction(sanction.id, window.prompt('Причина снятия') ?? ''),
                            'Санкция снята',
                          )
                        }
                      >
                        Снять {sanction.level}
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'tournaments' && (
          <div className="list">
            <div className="admin-card">
              <div className="muted small">Создание турнира (только персонал)</div>
              <label className="field">
                <span>Название</span>
                <input value={createForm.title} onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} />
              </label>
              <div className="row-gap">
                <label className="field">
                  <span>Режим</span>
                  <select
                    value={createForm.mode}
                    onChange={(e) => setCreateForm({ ...createForm, mode: e.target.value as Mode })}
                  >
                    <option value="5v5">5v5</option>
                    <option value="1v1">1v1</option>
                  </select>
                </label>
                <label className="field">
                  <span>Сетка</span>
                  <select
                    value={createForm.capacity}
                    onChange={(e) => setCreateForm({ ...createForm, capacity: Number(e.target.value) })}
                  >
                    <option value={4}>4 игрока</option>
                    <option value={8}>8 игроков</option>
                  </select>
                </label>
                <label className="field">
                  <span>Приз</span>
                  <input
                    type="number"
                    value={createForm.prizeAmount}
                    onChange={(e) => setCreateForm({ ...createForm, prizeAmount: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>Валюта</span>
                  <select
                    value={createForm.prizeType}
                    onChange={(e) => setCreateForm({ ...createForm, prizeType: e.target.value })}
                  >
                    <option value="STARS">STARS</option>
                    <option value="CASH">CASH</option>
                    <option value="REWARD_ITEM">REWARD_ITEM</option>
                    <option value="NONE">NONE</option>
                  </select>
                </label>
                <label className="field">
                  <span>Старт</span>
                  <input
                    type="datetime-local"
                    value={createForm.startsAt}
                    onChange={(e) => setCreateForm({ ...createForm, startsAt: e.target.value })}
                  />
                </label>
              </div>
              <button
                className="btn btn-primary btn-block"
                disabled={createForm.title.trim().length < 3}
                onClick={() =>
                  void run(async () => {
                    const startsAt = createForm.startsAt
                      ? Date.parse(createForm.startsAt)
                      : Date.now() + 24 * 3600_000;
                    await api.adminCreateTournament({
                      title: createForm.title,
                      mode: createForm.mode,
                      capacity: createForm.capacity,
                      prizeAmount: createForm.prizeAmount,
                      prizeType: createForm.prizeType,
                      prizeText: '',
                      startsAt,
                      publish: true,
                    });
                    setCreateForm({ ...createForm, title: '' });
                    await load();
                  }, 'Турнир создан')
                }
              >
                СОЗДАТЬ И ОТКРЫТЬ РЕГИСТРАЦИЮ
              </button>
            </div>

            {tournaments.map((tournament) => (
              <div key={tournament.id} className="admin-card">
                <div className="row-between">
                  <span>
                    <strong>{tournament.title}</strong> <span className="chip">{tournament.mode}</span>
                  </span>
                  <span className="muted tiny">{tournament.status}</span>
                </div>
                <div className="muted tiny">
                  {tournament.registered}/{tournament.capacity} · приз {tournament.prizeAmount} · старт{' '}
                  {formatDate(tournament.startsAt)}
                </div>
                <div className="row-gap">
                  {tournament.status === 'DRAFT' && (
                    <button
                      className="btn btn-small btn-primary"
                      onClick={() => void run(() => api.adminPublishTournament(tournament.id), 'Открыто')}
                    >
                      Открыть регистрацию
                    </button>
                  )}
                  {tournament.status === 'REGISTRATION OPEN' && (
                    <button
                      className="btn btn-small btn-primary"
                      onClick={() =>
                        void run(async () => {
                          await api.adminCloseRegistration(tournament.id, true);
                          await load();
                        }, 'Сетка собрана')
                      }
                    >
                      Закрыть регистрацию и собрать сетку
                    </button>
                  )}
                  {tournament.status === 'IN PROGRESS' && (
                    <>
                      <button
                        className="btn btn-small"
                        onClick={async () => {
                          const detail = await api.tournament(tournament.id);
                          const pending = detail.matches.find((m) => m.status === 'SCHEDULED');
                          if (!pending) {
                            setNotice('Все матчи заполнены');
                            return;
                          }
                          const scoreA = Number(window.prompt('Счёт первого игрока', '9') ?? NaN);
                          const scoreB = Number(window.prompt('Счёт второго игрока', '3') ?? NaN);
                          if (!Number.isFinite(scoreA) || !Number.isFinite(scoreB)) return;
                          await run(
                            () => api.adminReportTournamentResult(tournament.id, pending.id, scoreA, scoreB),
                            'Результат записан',
                          );
                        }}
                      >
                        Записать результат
                      </button>
                      <button
                        className="btn btn-small btn-primary"
                        onClick={() => void run(() => api.adminFinishTournament(tournament.id), 'Турнир завершён')}
                      >
                        Завершить и распределить призы
                      </button>
                    </>
                  )}
                  {tournament.status !== 'COMPLETED' && tournament.status !== 'CANCELLED' && (
                    <button
                      className="btn btn-small btn-danger"
                      onClick={() =>
                        void run(
                          () => api.adminCancelTournament(tournament.id, window.prompt('Причина отмены') ?? ''),
                          'Турнир отменён',
                        )
                      }
                    >
                      Отменить
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'uploads' && (
          <div className="list">
            {uploads.length === 0 && <p className="muted small">Загрузок нет.</p>}
            {uploads.map((upload) => (
              <div key={upload.id} className="admin-card">
                <div className="row-between">
                  <span>
                    {upload.kind} · {(upload.size / 1024).toFixed(0)} KB · {upload.mime}
                  </span>
                  <a className="btn btn-small" href={upload.url} target="_blank" rel="noreferrer">
                    Открыть
                  </a>
                </div>
                <div className="muted tiny">
                  sha256 {upload.sha256.slice(0, 16)}… · phash {upload.phash || '—'} · {formatDate(upload.createdAt)}
                  {upload.matchId ? ` · матч ${upload.matchId}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'audit' && (
          <div className="list">
            {audit.length === 0 && <p className="muted small">Записей нет.</p>}
            {audit.map((entry) => (
              <div key={entry.id} className="list-row">
                <div>
                  <strong>{entry.action}</strong>
                  <div className="muted tiny">
                    {formatDate(entry.createdAt)} · {entry.targetType}:{entry.targetId}
                    {entry.reason ? ` · ${entry.reason}` : ''}
                  </div>
                </div>
                <span className="muted tiny">{entry.actorId}</span>
              </div>
            ))}
            <p className="muted tiny">Журнал неизменяем: исправления добавляются отдельной записью с пометкой.</p>
          </div>
        )}
      </div>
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
