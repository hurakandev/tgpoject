import { useEffect, useState } from 'react';
import { api } from '../api';
import type { ConversationView, DirectMessageView, DirectorySearchResult, FriendView, FriendsResponse } from '../types';

const KARMA_COLOR: Record<string, string> = {
  EXCELLENT: '#22C55E',
  GOOD: '#22C55E',
  NEUTRAL: '#EAB308',
  LOW: '#EF4444',
  NEW: '#9CA3AF',
};

export function FriendsScreen({ onClose, onOpenDialog }: { onClose: () => void; onOpenDialog: (id: string) => void }) {
  const [data, setData] = useState<FriendsResponse | null>(null);
  const [tab, setTab] = useState<'list' | 'requests' | 'search'>('list');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<DirectorySearchResult[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setData(await api.friends());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить друзей');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    }
  }

  async function search() {
    setError(null);
    try {
      const response = await api.searchPlayers(query);
      setResults(response.players);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка поиска');
    }
  }

  const incoming = data?.requests.incoming ?? [];
  const outgoing = data?.requests.outgoing ?? [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="step-title">ДРУЗЬЯ</div>
          <button className="btn btn-small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="seg">
          <button className={tab === 'list' ? 'active' : ''} onClick={() => setTab('list')}>
            Друзья {data ? `(${data.friends.length}/50)` : ''}
          </button>
          <button className={tab === 'requests' ? 'active' : ''} onClick={() => setTab('requests')}>
            Заявки {incoming.length ? `(${incoming.length})` : ''}
          </button>
          <button className={tab === 'search' ? 'active' : ''} onClick={() => setTab('search')}>
            Поиск
          </button>
        </div>

        {error && <p className="error small">{error}</p>}

        {tab === 'list' && (
          <div className="list">
            {data?.friends.length === 0 && <p className="muted small">Список пуст. Найдите игроков во вкладке «Поиск».</p>}
            {data?.friends.map((friend: FriendView) => (
              <div key={friend.id} className="list-row">
                <div>
                  <strong>{friend.nickname}</strong>
                  {friend.online && <span className="online-dot" style={{ marginLeft: 6 }} />}
                  <div className="muted tiny">
                    {friend.elo5} / {friend.elo1} ELO · карма{' '}
                    <span style={{ color: KARMA_COLOR[friend.karmaCategory] }}>
                      {friend.karma ? friend.karma.toFixed(1) : '—'}
                    </span>
                  </div>
                </div>
                <div className="row-gap">
                  <button className="btn btn-small" onClick={() => onOpenDialog(friend.id)}>
                    Написать
                  </button>
                  <button className="btn btn-small btn-danger" onClick={() => void run(() => api.removeFriend(friend.id))}>
                    Удалить
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'requests' && (
          <div className="list">
            <div className="muted small">Входящие</div>
            {incoming.length === 0 && <p className="muted small">Нет входящих заявок.</p>}
            {incoming.map((request) => (
              <div key={request.id} className="list-row">
                <strong>{request.nickname}</strong>
                <div className="row-gap">
                  <button className="btn btn-small btn-primary" onClick={() => void run(() => api.acceptFriend(request.id))}>
                    Принять
                  </button>
                  <button className="btn btn-small" onClick={() => void run(() => api.declineFriend(request.id))}>
                    Отклонить
                  </button>
                </div>
              </div>
            ))}
            <div className="muted small" style={{ marginTop: 8 }}>
              Исходящие
            </div>
            {outgoing.length === 0 && <p className="muted small">Нет исходящих заявок.</p>}
            {outgoing.map((request) => (
              <div key={request.id} className="list-row">
                <span>{request.nickname}</span>
                <span className="muted tiny">ожидает ответа</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'search' && (
          <div className="list">
            <div className="chat-form">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Никнейм или CLUTCH.GG ID"
                onKeyDown={(e) => e.key === 'Enter' && void search()}
              />
              <button className="btn btn-small" onClick={() => void search()}>
                Найти
              </button>
            </div>
            {results.map((player) => (
              <div key={player.id} className="list-row">
                <div>
                  <strong>{player.nickname}</strong>
                  <div className="muted tiny">
                    {player.elo5} ELO · карма {player.karma ? player.karma.toFixed(1) : '—'}
                    {player.online ? ' · в сети' : ''}
                  </div>
                </div>
                {player.relationship === 'NONE' && (
                  <button className="btn btn-small" onClick={() => void run(() => api.sendFriendRequest(player.id))}>
                    Добавить
                  </button>
                )}
                {player.relationship === 'FRIEND' && <span className="chip">друзья</span>}
                {player.relationship === 'OUTGOING' && <span className="chip">заявка отправлена</span>}
                {player.relationship === 'INCOMING' && (
                  <button className="btn btn-small btn-primary" onClick={() => void run(async () => {
                    const request = await api.sendFriendRequest(player.id);
                    void request;
                  })}>
                    Принять заявку
                  </button>
                )}
              </div>
            ))}
            {query && results.length === 0 && <p className="muted small">Ничего не найдено.</p>}
            <p className="muted tiny">Лимит: 50 принятых друзей. Личные сообщения — только между друзьями, только текст.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function MessagesScreen({
  initialFriendId,
  onClose,
}: {
  initialFriendId?: string | null;
  onClose: () => void;
}) {
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [active, setActive] = useState<string | null>(initialFriendId ?? null);
  const [messages, setMessages] = useState<DirectMessageView[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function loadConversations() {
    try {
      const response = await api.conversations();
      setConversations(response.conversations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить диалоги');
    }
  }

  async function loadThread(friendId: string) {
    try {
      const response = await api.conversation(friendId);
      setMessages(response.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить переписку');
    }
  }

  useEffect(() => {
    void loadConversations();
  }, []);

  useEffect(() => {
    if (!active) return;
    void loadThread(active);
    const timer = window.setInterval(() => void loadThread(active), 5000);
    return () => window.clearInterval(timer);
  }, [active]);

  async function send() {
    if (!active || !text.trim()) return;
    setError(null);
    try {
      await api.sendMessage(active, text);
      setText('');
      await loadThread(active);
      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Сообщение не отправлено');
    }
  }

  const activeConversation = conversations.find((c) => c.friendId === active);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="step-title">{active ? activeConversation?.nickname ?? 'ДИАЛОГ' : 'СООБЩЕНИЯ'}</div>
          <div className="row-gap">
            {active && (
              <button className="btn btn-small" onClick={() => setActive(null)}>
                ← Диалоги
              </button>
            )}
            <button className="btn btn-small" onClick={onClose}>
              Закрыть
            </button>
          </div>
        </div>

        {error && <p className="error small">{error}</p>}

        {!active && (
          <div className="list">
            {conversations.length === 0 && (
              <p className="muted small">Диалогов нет. Личные сообщения доступны только между друзьями.</p>
            )}
            {conversations.map((conversation) => (
              <button key={conversation.friendId} className="list-row link-row" onClick={() => setActive(conversation.friendId)}>
                <div style={{ textAlign: 'left' }}>
                  <strong>{conversation.nickname}</strong>
                  {conversation.online && <span className="online-dot" style={{ marginLeft: 6 }} />}
                  <div className="muted tiny">{conversation.lastMessage || 'Нет сообщений'}</div>
                </div>
                {conversation.unread > 0 && <span className="badge static">{conversation.unread}</span>}
              </button>
            ))}
          </div>
        )}

        {active && (
          <>
            <div className="chat-list tall">
              {messages.length === 0 && <p className="muted small">Начните переписку.</p>}
              {messages.map((message) => (
                <div key={message.id} className={message.mine ? 'dm-msg mine' : 'dm-msg'}>
                  {message.text}
                  <span className="muted tiny">{new Date(message.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              ))}
            </div>
            <form
              className="chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Только текст" maxLength={1000} />
              <button className="btn" type="submit">
                ➤
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
