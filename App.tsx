import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken, setToken, subscribeSnapshots } from './api';
import { getLevel, type Mode } from './data';
import MatchScreen from './match/MatchScreen';
import AdminScreen from './screens/AdminScreen';
import HomeScreen, { type PartyMember } from './screens/HomeScreen';
import LoginScreen from './screens/LoginScreen';
import MatchesScreen from './screens/MatchesScreen';
import ProfileScreen from './screens/ProfileScreen';
import { FriendsScreen, MessagesScreen } from './screens/SocialScreens';
import TournamentsScreen from './screens/TournamentsScreen';
import BotConsole from './screens/BotConsole';
import type { AppConfigView, HistoryItem, Snapshot } from './types';

type Tab = 'home' | 'matches' | 'profile' | 'tournaments';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'home', label: 'Главная', icon: '⌂' },
  { id: 'matches', label: 'Матчи', icon: '⚔' },
  { id: 'profile', label: 'Профиль', icon: '◉' },
  { id: 'tournaments', label: 'Турниры', icon: '♛' },
];

const PHASE_LABEL: Record<string, string> = {
  ACCEPTING: 'Матч найден',
  VETO: 'Пик карт',
  ROOM_SETUP: 'Комната',
  IN_PROGRESS: 'Матч идёт',
  RESULT_PENDING: 'Результат',
  DISPUTED: 'Спор',
  AWAITING_ADMIN: 'Админ',
  COMPLETED: 'Завершён',
  CANCELLED: 'Отменён',
};

interface NotificationItem {
  id: string;
  text: string;
  read: boolean;
}

export default function App() {
  const [config, setConfig] = useState<AppConfigView | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>('home');
  const [mode, setMode] = useState<Mode>('5v5');
  const [party, setParty] = useState<PartyMember[]>([]);
  const [friends, setFriends] = useState<PartyMember[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [minimized, setMinimized] = useState(false);
  const [dismissedMatchId, setDismissedMatchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [botConsole, setBotConsole] = useState(false);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [dmTarget, setDmTarget] = useState<string | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [bellOpen, setBellOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [offset, setOffset] = useState(0);

  const lastPhase = useRef<string | null>(null);

  const applySnapshot = useCallback((next: Snapshot) => {
    setSnapshot(next);
    setOffset(next.serverNow - Date.now());

    const match = next.match;
    const key = match ? `${match.id}:${match.phase}` : next.queue ? `queue:${next.queue.mode}` : null;
    if (key && key !== lastPhase.current) {
      lastPhase.current = key;
      setMinimized(false);
      if (match && match.phase === 'ACCEPTING') {
        pushNotification(`Матч найден · ${match.mode} · примите за 30 секунд`);
      } else if (match && match.phase === 'VETO' && match.me?.canBan) {
        pushNotification('Veto: ваш ход — забаньте карту');
      } else if (match && match.phase === 'ROOM_SETUP' && match.me?.canPublishRoom) {
        pushNotification('Вы HOST: создайте комнату и опубликуйте код');
      } else if (match && match.phase === 'COMPLETED') {
        const won = match.me?.side === match.outcome?.winner;
        pushNotification(
          `${won ? 'Победа' : 'Поражение'} ${match.outcome?.ctScore}:${match.outcome?.tScore} · ${
            match.outcome?.eloDelta && match.outcome.eloDelta > 0 ? '+' : ''
          }${match.outcome?.eloDelta ?? 0} ELO`,
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pushNotification(text: string) {
    setNotifications((list) => [{ id: `${Date.now()}-${Math.random()}`, text, read: false }, ...list].slice(0, 20));
  }

  const refreshHistory = useCallback(async () => {
    try {
      const result = await api.history();
      setHistory(result.matches);
    } catch {
      /* ignore */
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const refreshSocial = useCallback(async () => {
    try {
      const [friendsResponse, conversations] = await Promise.all([api.friends(), api.conversations()]);
      setFriends(
        friendsResponse.friends.map((friend) => ({
          id: friend.id,
          nickname: friend.nickname,
          elo5: friend.elo5,
          online: friend.online,
        })),
      );
      setUnread(conversations.unread);
    } catch {
      /* ignore */
    }
  }, []);

  const loadState = useCallback(async () => {
    applySnapshot(await api.state());
  }, [applySnapshot]);

  useEffect(() => {
    void (async () => {
      try {
        const cfg = await api.config();
        setConfig(cfg);
        const telegram = window.Telegram?.WebApp;
        if (telegram?.initData) {
          telegram.ready();
          telegram.expand();
          const auth = await api.telegramAuth(telegram.initData);
          setToken(auth.token);
          await loadState();
          return;
        }
        if (getToken()) {
          try {
            await loadState();
          } catch {
            setToken(null);
            setSnapshot(null);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Сервер недоступен.');
      } finally {
        setBooting(false);
      }
    })();
  }, [loadState]);

  const meId = snapshot?.me.id ?? null;

  useEffect(() => {
    if (!meId) return;
    return subscribeSnapshots(applySnapshot);
  }, [meId, applySnapshot]);

  useEffect(() => {
    if (!meId) return;
    void refreshHistory();
    void refreshSocial();
    const timer = window.setInterval(() => void refreshSocial(), 20_000);
    return () => window.clearInterval(timer);
  }, [meId, refreshHistory, refreshSocial]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(null), 6000);
    return () => window.clearTimeout(timer);
  }, [error]);

  if (booting) {
    return (
      <div className="app boot">
        <div className="logo logo-big">
          CLUTCH<span className="accent">.GG</span>
        </div>
        <p className="muted small">Подключение к серверу…</p>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="app">
        <LoginScreen config={config} onAuthed={() => void loadState().then(() => setBooting(false))} />
        {error && <div className="toast error-toast">{error}</div>}
      </div>
    );
  }

  const me = snapshot.me;
  const queue = snapshot.queue;
  const match = snapshot.match;
  const activeMatch = match && !['COMPLETED', 'CANCELLED'].includes(match.phase);
  const overlayVisible = !minimized && (!!queue || (!!match && match.id !== dismissedMatchId));
  const isStaff = me.role !== 'PLAYER';

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await loadState();
      await refreshSocial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка запроса.');
    } finally {
      setBusy(false);
    }
  }

  async function startSearch() {
    const partyIds = mode === '5v5' ? party.map((p) => p.id) : [];
    if (mode === '5v5' && party.length + 1 === 4) {
      setError('Пати из 4 игроков запрещено: добавьте пятого или уберите одного.');
      return;
    }
    setMinimized(false);
    await run(async () => {
      applySnapshot(await api.search(mode, partyIds));
    });
  }

  function toggleParty(player: PartyMember) {
    setParty((list) =>
      list.some((p) => p.id === player.id) ? list.filter((p) => p.id !== player.id) : [...list, player],
    );
  }

  const bellUnread = notifications.filter((n) => !n.read).length;

  return (
    <div className="app">
      <header className="header">
        <div className="logo">
          CLUTCH<span className="accent">.GG</span>
        </div>
        <div className="header-actions">
          {(queue || activeMatch) && (
            <button className="live-pill" onClick={() => setMinimized(false)}>
              <span className="live-dot" />
              {queue && !activeMatch ? 'Поиск' : match ? PHASE_LABEL[match.phase] : 'Матч'}
            </button>
          )}
          {isStaff && (
            <button className="btn btn-small" onClick={() => setAdminOpen(true)}>
              ADMIN
            </button>
          )}
          <button className="bell" aria-label="Сообщения" onClick={() => setMessagesOpen(true)}>
            💬{unread > 0 && <span className="badge">{unread}</span>}
          </button>
          <button
            className="bell"
            aria-label="Уведомления"
            onClick={() => {
              setBellOpen((open) => !open);
              setNotifications((list) => list.map((n) => ({ ...n, read: true })));
            }}
          >
            🔔
            {bellUnread > 0 && <span className="badge">{bellUnread}</span>}
          </button>
        </div>
      </header>

      {bellOpen && (
        <div className="dropdown">
          <div className="dropdown-head">Уведомления</div>
          {notifications.length === 0 && <p className="muted small">Пока пусто.</p>}
          {notifications.map((n) => (
            <div key={n.id} className="notif">
              <span className="muted tiny">{n.read ? 'прочитано' : 'новое'}</span>
              <span>{n.text}</span>
            </div>
          ))}
        </div>
      )}

      <main className="content" onClick={() => bellOpen && setBellOpen(false)}>
        {tab === 'home' && (
          <HomeScreen
            me={me}
            mode={mode}
            onMode={setMode}
            queue={queue}
            party={party}
            candidates={friends}
            onToggleParty={toggleParty}
            onSearch={() => void startSearch()}
            partyError={null}
            offset={offset}
            devMode={config?.devMode ?? false}
            busy={busy}
            onOpenTournaments={() => setTab('tournaments')}
            onOpenFriends={() => setFriendsOpen(true)}
            onDemoSearch={(demoMode, bots) =>
              void run(async () => {
                applySnapshot(await api.devDemoSearch(demoMode, bots));
                setMode(demoMode);
              })
            }
            onReset={() =>
              void run(async () => {
                await api.devReset();
                setParty([]);
                setHistory([]);
              })
            }
            onOpenBotConsole={() => setBotConsole(true)}
          />
        )}
        {tab === 'matches' && <MatchesScreen history={history} loading={historyLoading} />}
        {tab === 'profile' && (
          <ProfileScreen
            me={me}
            history={history}
            onOpenFriends={() => setFriendsOpen(true)}
            onOpenMessages={() => setMessagesOpen(true)}
          />
        )}
        {tab === 'tournaments' && <TournamentsScreen meId={me.id} />}
      </main>

      <nav className="bottom-nav">
        {TABS.map((item) => (
          <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>
            <span className="nav-icon">{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {overlayVisible && (
        <MatchScreen
          snapshot={snapshot}
          offset={offset}
          onSnapshot={applySnapshot}
          onMinimize={() => setMinimized(true)}
          onCancelSearch={() =>
            void run(async () => {
              await api.cancelSearch();
              await loadState();
            })
          }
          onDismiss={() => {
            setDismissedMatchId(match?.id ?? null);
            setMinimized(false);
            if (!match) void loadState();
          }}
        />
      )}

      {minimized && (queue || activeMatch) && (
        <button className="minimized-bar" onClick={() => setMinimized(false)}>
          {queue && !activeMatch ? 'Поиск матча' : `Матч · ${match ? PHASE_LABEL[match.phase] : ''}`} · развернуть
        </button>
      )}

      {friendsOpen && (
        <FriendsScreen
          onClose={() => setFriendsOpen(false)}
          onOpenDialog={(id) => {
            setFriendsOpen(false);
            setDmTarget(id);
            setMessagesOpen(true);
          }}
        />
      )}

      {messagesOpen && (
        <MessagesScreen
          initialFriendId={dmTarget}
          onClose={() => {
            setMessagesOpen(false);
            setDmTarget(null);
            void refreshSocial();
          }}
        />
      )}

      {adminOpen && <AdminScreen me={me} onClose={() => setAdminOpen(false)} />}

      {botConsole && <BotConsole onClose={() => setBotConsole(false)} />}

      {error && <div className="toast error-toast">{error}</div>}

      <div className="app-footer muted tiny">
        {me.nickname} · {me.elo5} ELO 5v5 · {me.elo1} ELO 1v1 · {getLevel(me.elo5).label} LVL · роль {me.role}
        {me.telegramId ? ` · TG ${me.telegramId}` : ''}
        {config?.devMode && (
          <>
            {' · '}
            <button
              className="link"
              onClick={() =>
                void run(async () => {
                  const next = me.role === 'PLAYER' ? 'ADMIN' : 'PLAYER';
                  await api.devRole(next);
                  await loadState();
                })
              }
            >
              {me.role === 'PLAYER' ? 'стать админом' : 'снять админку'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
