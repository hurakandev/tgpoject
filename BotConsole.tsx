import { useEffect, useState } from 'react';
import { api } from '../api';
import type { BotMessageView } from '../types';

export default function BotConsole({ onClose }: { onClose: () => void }) {
  const [messages, setMessages] = useState<BotMessageView[]>([]);
  const [telegramId, setTelegramId] = useState('555000111');
  const [text, setText] = useState('/start ');
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const result = await api.devOutbox();
      setMessages(result.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось получить сообщения');
    }
  }

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal bot-console" onClick={(e) => e.stopPropagation()}>
        <h2 className="step-title">КОНСОЛЬ БОТА</h2>
        <p className="muted small">
          Имитация Telegram: сообщения, которые бот отправляет игрокам, и нажатия кнопок. Без TELEGRAM_BOT_TOKEN всё
          остаётся здесь.
        </p>
        <div className="row-gap">
          <label className="field">
            <span>Telegram ID</span>
            <input value={telegramId} onChange={(e) => setTelegramId(e.target.value)} />
          </label>
          <label className="field">
            <span>Команда</span>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="/start login_..." />
          </label>
          <button
            className="btn btn-small"
            onClick={async () => {
              try {
                await api.devBotText(telegramId, text);
                await load();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Ошибка');
              }
            }}
          >
            Отправить команду
          </button>
        </div>
        {error && <p className="error small">{error}</p>}
        <div className="bot-log">
          {messages.length === 0 && <p className="muted small">Пока пусто.</p>}
          {messages.map((m) => (
            <div key={m.id} className="bot-message">
              <div className="tiny muted">
                {new Date(m.createdAt).toLocaleTimeString('ru-RU')} · {m.kind} · tg:{m.telegramId ?? '—'}
                {m.pressed ? ' · нажато' : ''}
              </div>
              <div className="bot-text">{m.text}</div>
              {m.buttons.map((row, ri) => (
                <div key={ri} className="bot-buttons">
                  {row.map((button, ci) => (
                    <button
                      key={ci}
                      className="btn btn-small"
                      onClick={async () => {
                        const flatIndex =
                          m.buttons.slice(0, ri).reduce((sum, r) => sum + r.length, 0) + ci;
                        try {
                          await api.devPress(m.id, flatIndex);
                          await load();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Ошибка');
                        }
                      }}
                    >
                      {button.text}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
        <button className="btn btn-block" onClick={onClose}>
          Закрыть
        </button>
      </div>
    </div>
  );
}
