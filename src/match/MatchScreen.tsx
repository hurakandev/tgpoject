import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { getLevel, validateScore, type Side } from '../data';
import { mmss, useNow } from '../hooks';
import type { MatchView, PlayerView, QueueView, Snapshot } from '../types';

interface Props {
  snapshot: Snapshot;
  offset: number;
  onSnapshot: (snapshot: Snapshot) => void;
  onMinimize: () => void;
  onDismiss: () => void;
  onCancelSearch: () => void;
}

const PHASE_TITLE: Record<string, string> = {
  ACCEPTING: 'МАТЧ НАЙДЕН',
  VETO: 'ПИК КАРТ',
  ROOM_SETUP: 'СОЗДАНИЕ КОМНАТЫ',
  IN_PROGRESS: 'МАТЧ ИДЁТ',
  RESULT_PENDING: 'ОЖИДАНИЕ РЕЗУЛЬТАТА',
  DISPUTED: 'СПОР',
  AWAITING_ADMIN: 'НА РАССМОТРЕНИИ',
  COMPLETED: 'МАТЧ ЗАВЕРШЁН',
  CANCELLED: 'МАТЧ ОТМЕНЁН',
};

export default function MatchScreen({ snapshot, offset, onSnapshot, onMinimize, onDismiss, onCancelSearch }: Props) {
  const now = useNow(250) + offset;
  const [error, setError] = useState<string | null>(null);
  const [showResult, setShowResult] = useState(false);
  const queue = snapshot.queue;
  const match = snapshot.match;

  async function run(action: () => Promise<Snapshot>) {
    setError(null);
    try {
      onSnapshot(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить действие.');
    }
  }

  if (queue && !match) {
    return (
      <Shell title="ПОИСК МАТЧА" onMinimize={onMinimize} onClose={onDismiss} closeLabel="Отменить">
        <SearchPanel queue={queue} now={now} onCancel={onCancelSearch} />
        {error && <p className="error center">{error}</p>}
      </Shell>
    );
  }

  if (!match) return null;

  const secLeft = match.phaseEndsAt ? Math.max(0, Math.ceil((match.phaseEndsAt - now) / 1000)) : null;
  const isFinal = match.phase === 'COMPLETED' || match.phase === 'CANCELLED';

  return (
    <Shell
      title={PHASE_TITLE[match.phase] ?? match.phase}
      subtitle={`${match.mode === '5v5' ? 'Ranked 5v5' : '1v1 Duel'} · ${match.id}`}
      onMinimize={onMinimize}
      onClose={isFinal ? onDismiss : undefined}
      closeLabel={match.phase === 'COMPLETED' ? 'В ЛОББИ' : 'Закрыть'}
    >
      {match.phase === 'ACCEPTING' && (
        <AcceptPanel
          match={match}
          secLeft={secLeft ?? 0}
          onAccept={() => run(() => api.accept(match.id))}
          onDecline={() => run(() => api.decline(match.id))}
          error={error}
        />
      )}

      {match.phase === 'VETO' && (
        <VetoPanel
          match={match}
          secLeft={secLeft ?? 0}
          onBan={(map) => run(() => api.ban(match.id, map))}
          error={error}
        />
      )}

      {match.phase === 'ROOM_SETUP' && (
        <RoomPanel
          match={match}
          secLeft={secLeft ?? 0}
          onPublish={(code) => run(() => api.publishRoom(match.id, code))}
          error={error}
        />
      )}

      {match.phase === 'IN_PROGRESS' && !showResult && (
        <LivePanel
          match={match}
          secLeft={secLeft}
          onOpenResult={() => setShowResult(true)}
          onConfirm={() => run(() => api.confirmResult(match.id))}
          onLeave={() => run(() => api.leave(match.id))}
          error={error}
        />
      )}

      {match.phase === 'IN_PROGRESS' && showResult && (
        <ResultForm
          match={match}
          onCancel={() => setShowResult(false)}
          onSubmit={(won, ours, theirs, uploadId) =>
            run(() => api.submitResult(match.id, won, ours, theirs, uploadId))
          }
          error={error}
        />
      )}

      {match.phase === 'RESULT_PENDING' && (
        <PendingPanel
          match={match}
          secLeft={secLeft}
          onConfirm={() => run(() => api.confirmResult(match.id))}
          onEnterOwn={() => setShowResult(true)}
          onDispute={() => run(() => api.dispute(match.id))}
          onLeave={() => run(() => api.leave(match.id))}
          error={error}
        />
      )}

      {(match.phase === 'DISPUTED' || match.phase === 'AWAITING_ADMIN') && (
        <AdminPanel
          match={match}
          secLeft={secLeft}
          onLeave={() => run(() => api.leave(match.id))}
          error={error}
        />
      )}

      {match.phase === 'COMPLETED' && <CompletedPanel match={match} meLevel={getLevel} onDone={onDismiss} />}

      {match.phase === 'CANCELLED' && (
        <section className="step">
          <div className="waiting">ОТМЕНЕНО</div>
          <p className="muted center">{match.cancelReason ?? 'Матч отменён.'}</p>
          <button className="btn btn-block" onClick={onDismiss}>
            В ЛОББИ
          </button>
        </section>
      )}

      {!isFinal && <ChatBox match={match} onSnapshot={onSnapshot} />}
    </Shell>
  );
}

function Shell({
  title,
  subtitle,
  children,
  onMinimize,
  onClose,
  closeLabel,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onMinimize: () => void;
  onClose?: () => void;
  closeLabel?: string;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal match-modal">
        <div className="modal-head">
          <div>
            <div className="step-title">{title}</div>
            {subtitle && <div className="muted tiny">{subtitle}</div>}
          </div>
          <div className="modal-head-actions">
            {onClose && (
              <button className="btn btn-small" onClick={onClose}>
                {closeLabel ?? 'Закрыть'}
              </button>
            )}
            <button className="btn btn-small" onClick={onMinimize} aria-label="Свернуть">
              —
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function SearchPanel({ queue, now, onCancel }: { queue: QueueView; now: number; onCancel: () => void }) {
  const elapsed = Math.max(0, Math.floor((now - queue.joinedAt) / 1000));
  const total = Math.max(1, Math.ceil((queue.endsAt - queue.joinedAt) / 1000));
  return (
    <section className="step center">
      <p className="muted small">ПОИСК СОПЕРНИКОВ…</p>
      <div className="timer-big">{mmss(elapsed)}</div>
      <div className="progress">
        <div className="progress-fill" style={{ width: `${Math.min(100, (elapsed / total) * 100)}%` }} />
      </div>
      <div className="box-line">Диапазон ELO: ± {queue.range}</div>
      <div className="muted small">
        {queue.mode === '5v5' ? 'Ranked 5v5' : '1v1 Duel'} · в очереди: {queue.playersInQueue}
        {queue.partySize > 1 ? ` · пати ${queue.partySize}` : ''}
      </div>
      <button className="btn btn-danger btn-block" onClick={onCancel}>
        ОТМЕНИТЬ ПОИСК
      </button>
    </section>
  );
}

function AcceptPanel({
  match,
  secLeft,
  onAccept,
  onDecline,
  error,
}: {
  match: MatchView;
  secLeft: number;
  onAccept: () => void;
  onDecline: () => void;
  error: string | null;
}) {
  return (
    <section className="step center">
      <div className="accept-count">
        {match.acceptedCount} / {match.totalPlayers}
      </div>
      <div className="muted small">Игроков приняли матч</div>
      <div className="accept-dots">
        {Array.from({ length: match.totalPlayers }, (_, i) => (
          <span key={i} className={i < match.acceptedCount ? 'dot on' : 'dot'} />
        ))}
      </div>
      <div className="timer-danger">Осталось времени: {secLeft} сек</div>
      {error && <p className="error small">{error}</p>}
      <button className="btn btn-primary btn-block" disabled={match.me?.accepted} onClick={onAccept}>
        {match.me?.accepted ? 'ВЫ ПРИНЯЛИ' : 'ПРИНЯТЬ'}
      </button>
      {!match.me?.accepted && (
        <button className="btn btn-block" onClick={onDecline}>
          ОТКЛОНИТЬ
        </button>
      )}
    </section>
  );
}

function VetoPanel({
  match,
  secLeft,
  onBan,
  error,
}: {
  match: MatchView;
  secLeft: number;
  onBan: (map: string) => void;
  error: string | null;
}) {
  const turnSide = match.bans.length % 2 === 0 ? 'ct' : 't';
  const turnCaptain = match.sides[turnSide].find((p) => p.isCaptain);
  return (
    <section className="step">
      <div className="row-between">
        <strong className={match.me?.canBan ? 'accent' : ''}>
          {match.me?.canBan ? 'ВАШ ХОД' : `Банит ${turnCaptain?.nickname ?? '…'}`}
        </strong>
        <span className="timer-small timer-danger">{secLeft}с</span>
      </div>
      <Rosters match={match} />
      <div className="map-grid">
        {match.maps.map((map) => {
          const ban = match.bans.find((b) => b.map === map);
          const picked = map === match.map;
          return (
            <button
              key={map}
              className={`map-box${ban ? ' banned' : ''}${picked ? ' picked' : ''}`}
              disabled={!match.me?.canBan || !!ban || picked}
              onClick={() => onBan(map)}
            >
              <span>{map}</span>
              {ban && (
                <span className={`tiny ${ban.side === 'ct' ? 'side-ct' : 'side-t'}`}>
                  BAN{ban.auto ? ' · AUTO' : ''}
                </span>
              )}
              {picked && <span className="tiny pick">PICK</span>}
            </button>
          );
        })}
      </div>
      {error && <p className="error small">{error}</p>}
      <p className="muted tiny center">Тайм-аут бана — случайная карта.</p>
    </section>
  );
}

function RoomPanel({
  match,
  secLeft,
  onPublish,
  error,
}: {
  match: MatchView;
  secLeft: number;
  onPublish: (code: string) => void;
  error: string | null;
}) {
  const [code, setCode] = useState('CLUTCH-');
  const isHost = match.me?.isHost && match.me?.canPublishRoom;
  return (
    <section className="step">
      {isHost ? (
        <>
          <div className="box-line host-box">
            <strong>Инструкция:</strong>
            <ol>
              <li>Открыть Counter Flame.</li>
              <li>Создать комнату (Карта: {match.map}).</li>
              <li>
                Режим: {match.format.name} (до {match.format.target} побед)
                {match.mode === '5v5' ? ' + Overtime при 8:8.' : ' + Overtime при 4:4.'}
              </li>
            </ol>
          </div>
          <label className="field">
            <span>Введите код комнаты</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="CLUTCH-XXXX"
              maxLength={11}
            />
          </label>
          <div className="timer-big timer-danger">{mmss(secLeft)}</div>
          <button
            className="btn btn-primary btn-block"
            onClick={() => onPublish(code)}
            disabled={!/^CLUTCH-\d{4}$/.test(code)}
          >
            ОПУБЛИКОВАТЬ КОД
          </button>
        </>
      ) : (
        <>
          <div className="box-line">
            <div className="muted tiny">Карта</div>
            <div className="map-title">{match.map}</div>
          </div>
          <Rosters match={match} />
          <div className="box-line center">
            <div className="muted small">Хост ({match.hostNickname}) создаёт комнату…</div>
            <div className="timer-small">Ожидание кода · {mmss(secLeft)}</div>
          </div>
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </section>
  );
}

function LivePanel({
  match,
  secLeft,
  onOpenResult,
  onConfirm,
  onLeave,
  error,
}: {
  match: MatchView;
  secLeft: number | null;
  onOpenResult: () => void;
  onConfirm: () => void;
  onLeave: () => void;
  error: string | null;
}) {
  return (
    <section className="step">
      <div className="match-info">
        <div>
          <span className="muted tiny">Карта</span>
          <strong>{match.map}</strong>
        </div>
        <div>
          <span className="muted tiny">Код комнаты</span>
          <strong className="accent code">{match.roomCode}</strong>
        </div>
      </div>
      <Rosters match={match} />
      {error && <p className="error small">{error}</p>}
      {match.me?.canConfirmOpponent && match.opponentSubmission && (
        <div className="box-line">
          <div className="muted small">
            {match.opponentSubmission.nickname} указал счёт CT {match.opponentSubmission.ctScore}:
            {match.opponentSubmission.tScore} T
          </div>
          <button className="btn btn-primary btn-block" onClick={onConfirm}>
            ПОДТВЕРДИТЬ РЕЗУЛЬТАТ
          </button>
        </div>
      )}
      {match.me?.canSubmitResult && (
        <button className="btn btn-primary btn-block" onClick={onOpenResult}>
          ВВЕСТИ РЕЗУЛЬТАТ
        </button>
      )}
      {!match.me?.canSubmitResult && !match.me?.canConfirmOpponent && (
        <p className="muted small center">
          {match.submissions.length ? 'Ожидание второго капитана…' : 'Результат вводит капитан команды.'}
        </p>
      )}
      {secLeft !== null && <p className="muted tiny center">Осталось: {mmss(secLeft)}</p>}
      {match.me?.canLeave && <LeaveButton onLeave={onLeave} />}
    </section>
  );
}

function PendingPanel({
  match,
  secLeft,
  onConfirm,
  onEnterOwn,
  onDispute,
  onLeave,
  error,
}: {
  match: MatchView;
  secLeft: number | null;
  onConfirm: () => void;
  onEnterOwn: () => void;
  onDispute: () => void;
  onLeave: () => void;
  error: string | null;
}) {
  const submission = match.opponentSubmission;
  return (
    <section className="step">
      <p className="muted center small">
        {match.submissions.length
          ? 'Результат отправлен. Ждём подтверждения соперника.'
          : 'Ожидание результата.'}
      </p>
      {submission && (
        <div className="box-line center">
          <div className="muted small">{submission.nickname} указал</div>
          <div className="score-big">
            CT {submission.ctScore} : {submission.tScore} T
          </div>
        </div>
      )}
      {secLeft !== null && <div className="timer-big">{mmss(secLeft)}</div>}
      {error && <p className="error small">{error}</p>}
      {match.me?.canConfirmOpponent && (
        <>
          <button className="btn btn-primary btn-block" onClick={onConfirm}>
            ПОДТВЕРДИТЬ
          </button>
          <button className="btn btn-block" onClick={onEnterOwn}>
            ВВЕСТИ СВОЙ СЧЁТ
          </button>
          <button className="btn btn-danger btn-block" onClick={onDispute}>
            ОСПОРИТЬ
          </button>
        </>
      )}
      {match.me?.canLeave && <LeaveButton onLeave={onLeave} />}
    </section>
  );
}

function AdminPanel({
  match,
  secLeft,
  onLeave,
  error,
}: {
  match: MatchView;
  secLeft: number | null;
  onLeave: () => void;
  error: string | null;
}) {
  return (
    <section className="step">
      <div className="waiting">{match.phase === 'DISPUTED' ? 'СПОР' : 'ПЕРЕДАНО АДМИНИСТРАТОРУ'}</div>
      <p className="muted center small">
        {match.adminNote ?? match.cancelReason ?? 'Ожидайте решения STAFF.'}
      </p>
      {secLeft !== null && <div className="timer-big">{mmss(secLeft)}</div>}
      {error && <p className="error small">{error}</p>}
      {match.me?.canLeave && <LeaveButton onLeave={onLeave} />}
    </section>
  );
}

function CompletedPanel({
  match,
  meLevel,
  onDone,
}: {
  match: MatchView;
  meLevel: (elo: number) => { label: string };
  onDone: () => void;
}) {
  const outcome = match.outcome;
  if (!outcome) return null;
  const won = match.me?.side === outcome.winner;
  const myElo = match.me?.side === 'ct' ? match.sides.ct : match.sides.t;
  const myLevel = myElo?.find((p) => p.isMe)?.elo ?? 0;
  return (
    <section className="step center">
      <div className={won ? 'result-big win-text' : 'result-big loss-text'}>{won ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ'}</div>
      <div className="score-big">
        CT {outcome.ctScore} : {outcome.tScore} T
      </div>
      <div className={outcome.eloDelta && outcome.eloDelta > 0 ? 'win-text' : 'loss-text'}>
        {outcome.eloDelta !== null && `${outcome.eloDelta > 0 ? '+' : ''}${outcome.eloDelta} ELO`}
        {outcome.floorProtection && ' — FLOOR PROTECTION'}
      </div>
      {myLevel > 0 && <div className="muted small">Текущий уровень: {meLevel(myLevel).label}</div>}
      <KarmaPanel match={match} />
      <button className="btn btn-primary btn-block" onClick={onDone}>
        ВЕРНУТЬСЯ В ЛОББИ
      </button>
    </section>
  );
}

function ResultForm({
  match,
  onCancel,
  onSubmit,
  error,
}: {
  match: MatchView;
  onCancel: () => void;
  onSubmit: (won: boolean, ours: number, theirs: number, uploadId: string | null) => void;
  error: string | null;
}) {
  const [won, setWon] = useState<boolean | null>(null);
  const [ours, setOurs] = useState('');
  const [theirs, setTheirs] = useState('');
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const o = Number(ours);
  const t = Number(theirs);
  const filled = ours !== '' && theirs !== '';
  const scoreError = filled ? validateScore(match.mode, o, t) : null;
  const mismatch = filled && won !== null && won !== o > t;
  const valid = won !== null && filled && !scoreError && !mismatch && !!uploadId;

  return (
    <section className="step">
      <p className="muted small center">Выберите победителя и укажите точный счёт по раундам.</p>
      <div className="seg">
        <button className={won === true ? 'active' : ''} onClick={() => setWon(true)}>
          Мы победили
        </button>
        <button className={won === false ? 'active' : ''} onClick={() => setWon(false)}>
          Они победили
        </button>
      </div>
      <div className="score-row">
        <input
          inputMode="numeric"
          value={ours}
          onChange={(e) => setOurs(e.target.value.replace(/\D/g, '').slice(0, 2))}
          placeholder="0"
          aria-label="Наш счёт"
        />
        <span>:</span>
        <input
          inputMode="numeric"
          value={theirs}
          onChange={(e) => setTheirs(e.target.value.replace(/\D/g, '').slice(0, 2))}
          placeholder="0"
          aria-label="Счёт соперника"
        />
      </div>
      <p className="error tiny center">
        {scoreError ??
          (mismatch
            ? 'Счёт не совпадает с выбранным победителем.'
            : `При ${match.format.target - 1}:${match.format.target - 1} обязателен овертайм.`)}
      </p>

      <label className="field">
        <span>Скриншот Scoreboard (обязательно, до 10 MB)</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setUploading(true);
            setUploadError(null);
            try {
              const result = await api.upload(file, 'RESULT', match.id);
              setUploadId(result.upload.id);
            } catch (err) {
              setUploadError(err instanceof Error ? err.message : 'Не удалось загрузить файл');
              setUploadId(null);
            } finally {
              setUploading(false);
            }
          }}
        />
      </label>
      <p className="muted tiny center">
        {uploading
          ? 'Загрузка и проверка файла…'
          : uploadId
            ? 'Файл проверен и прикреплён к результату.'
            : 'Файл проверяется на формат, размер и повторное использование.'}
      </p>
      {uploadError && <p className="error small center">{uploadError}</p>}
      {error && <p className="error small">{error}</p>}

      <button
        className="btn btn-primary btn-block"
        disabled={!valid || uploading}
        onClick={() => won !== null && onSubmit(won, o, t, uploadId)}
      >
        ОТПРАВИТЬ РЕЗУЛЬТАТ
      </button>
      <button className="btn btn-block" onClick={onCancel}>
        Назад
      </button>
    </section>
  );
}

/** ТЗ п. 10.1: анонимная оценка соперников 1–5 в течение 24 часов. */
function KarmaPanel({ match }: { match: MatchView }) {
  const [pending, setPending] = useState<{ id: string; nickname: string }[]>([]);
  const [rated, setRated] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const response = await api.karmaPending(match.id);
        setPending(response.pending);
      } catch {
        /* нет кармы или матч не завершён */
      }
    })();
  }, [match.id]);

  if (!pending.length && !Object.keys(rated).length) return null;

  return (
    <div className="box-line">
      <div className="muted small">Оцените соперников (анонимно, окно 24 часа)</div>
      {error && <p className="error tiny">{error}</p>}
      {pending.map((target) => (
        <div key={target.id} className="row-between">
          <span className="small">{target.nickname}</span>
          <div className="row-gap">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                className="btn btn-small"
                onClick={async () => {
                  setError(null);
                  try {
                    const result = await api.rateKarma(match.id, target.id, value);
                    if (!result.applied) setError(result.reason ?? 'Оценка не учтена');
                    setRated((state) => ({ ...state, [target.id]: value }));
                    setPending((list) => list.filter((item) => item.id !== target.id));
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Оценка не принята');
                  }
                }}
              >
                {value}
              </button>
            ))}
          </div>
        </div>
      ))}
      {Object.entries(rated).map(([id, value]) => (
        <div key={id} className="muted tiny">
          Оценка выставлена: {value}/5
        </div>
      ))}
    </div>
  );
}

function LeaveButton({ onLeave }: { onLeave: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div className="box-line">
      <p className="error small center">Выйти из матча? Будет назначен Ranked cooldown.</p>
      <div className="row-gap">
        <button className="btn btn-danger" onClick={onLeave}>
          ПОДТВЕРДИТЬ ВЫХОД
        </button>
        <button className="btn" onClick={() => setConfirm(false)}>
          Остаться
        </button>
      </div>
    </div>
  ) : (
    <button className="btn btn-danger btn-block" onClick={() => setConfirm(true)}>
      ПОКИНУТЬ МАТЧ
    </button>
  );
}

function Rosters({ match }: { match: MatchView }) {
  return (
    <div className={`rosters${match.mode === '1v1' ? ' rosters-vs' : ''}`}>
      <RosterColumn match={match} side="ct" />
      {match.mode === '1v1' && <div className="vs">VS</div>}
      <RosterColumn match={match} side="t" />
    </div>
  );
}

function RosterColumn({ match, side }: { match: MatchView; side: Side }) {
  const players: PlayerView[] = match.sides[side];
  const captain = players.find((p) => p.isCaptain);
  return (
    <div className={`roster roster-${side}`}>
      <div className="roster-head">
        {match.mode === '5v5' ? `${side.toUpperCase()} — TEAM ${captain?.nickname ?? ''}` : side.toUpperCase()}
      </div>
      {players.map((p) => (
        <div key={p.userId} className={p.isMe ? 'roster-row me' : 'roster-row'}>
          <span className="roster-name">
            {p.isCaptain && <span title="Капитан">👑 </span>}
            {p.nickname}
            {p.isHost && <span className="host-tag">HOST</span>}
          </span>
          <span className="roster-elo">{p.elo}</span>
        </div>
      ))}
    </div>
  );
}

function ChatBox({ match, onSnapshot }: { match: MatchView; onSnapshot: (s: Snapshot) => void }) {
  const [channel, setChannel] = useState<'all' | Side>('all');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const mySide = match.me?.side ?? 'ct';
  const visible = match.chat.filter((m) => m.channel === channel || (channel === 'all' && m.system));

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [visible.length]);

  async function send() {
    const clean = text.trim();
    if (!clean) return;
    setError(null);
    try {
      onSnapshot(await api.chat(match.id, clean, channel));
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Сообщение не отправлено');
    }
  }

  return (
    <div className="chat">
      {match.mode === '5v5' && (
        <div className="tabs-inline">
          <button className={channel === 'all' ? 'active' : ''} onClick={() => setChannel('all')}>
            ОБЩИЙ
          </button>
          <button className={channel === mySide ? 'active' : ''} onClick={() => setChannel(mySide)}>
            КОМАНДА {mySide.toUpperCase()}
          </button>
        </div>
      )}
      <div className="chat-list" ref={listRef}>
        {visible.length === 0 && <p className="muted small">Сообщений пока нет.</p>}
        {visible.map((m) => (
          <div key={m.id} className={m.system ? 'chat-msg system' : 'chat-msg'}>
            {!m.system && <strong>{m.nickname}: </strong>}
            {m.text}
          </div>
        ))}
      </div>
      {error && <p className="error tiny">{error}</p>}
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Сообщение" maxLength={300} />
        <button className="btn" type="submit">
          ➤
        </button>
      </form>
    </div>
  );
}
