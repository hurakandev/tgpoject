import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, setToken } from '../api';
import type { AppConfigView } from '../types';

interface Props {
  config: AppConfigView | null;
  onAuthed: () => void;
}

export default function LoginScreen({ config, onAuthed }: Props) {
  const [nickname, setNickname] = useState('');
  const [link, setLink] = useState<{ loginId: string; code: string; deepLink: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  async function startTelegramLogin() {
    setError(null);
    try {
      const request = await api.linkRequest();
      setLink({ loginId: request.loginId, code: request.code, deepLink: request.deepLink });
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        try {
          const result = await api.linkPoll(request.loginId);
          if (result.status === 'ok') {
            if (pollRef.current) window.clearInterval(pollRef.current);
            setToken(result.token);
            onAuthed();
          }
        } catch (err) {
          if (pollRef.current) window.clearInterval(pollRef.current);
          setError(err instanceof Error ? err.message : 'Ошибка входа');
        }
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать запрос входа');
    }
  }

  async function devLogin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.devLogin(nickname.trim());
      setToken(result.token);
      onAuthed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось войти');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen login-screen">
      <div className="logo logo-big">
        CLUTCH<span className="accent">.GG</span>
      </div>
      <p className="muted center small">
        Соревновательная платформа Counter Flame. Вход и игровые сценарии работают через Telegram-бота.
      </p>

      <section className="card">
        <div className="card-head">Вход через Telegram</div>
        {!link && (
          <button className="btn btn-primary btn-block" onClick={startTelegramLogin}>
            ПОДКЛЮЧИТЬ TELEGRAM
          </button>
        )}
        {link && (
          <>
            <p className="muted small">
              Откройте бота и подтвердите вход. Код на экране должен совпасть с кодом в боте.
            </p>
            <div className="login-code">{link.code}</div>
            {link.deepLink ? (
              <a className="btn btn-block" href={link.deepLink} target="_blank" rel="noreferrer">
                ОТКРЫТЬ TELEGRAM
              </a>
            ) : (
              <p className="muted small">
                Бот не настроен. В dev-режиме используйте имитацию команды{' '}
                <code>/start login_{link.loginId.slice(0, 8)}…</code> в консоли бота.
              </p>
            )}
            <p className="muted tiny">Ожидание подтверждения…</p>
          </>
        )}
      </section>

      {config?.devMode && (
        <form className="card" onSubmit={devLogin}>
          <div className="card-head">Локальный вход (dev)</div>
          <label className="field">
            <span>Никнейм</span>
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="например gleb" maxLength={24} />
          </label>
          <button className="btn btn-block" type="submit" disabled={busy || nickname.trim().length < 2}>
            ВОЙТИ КАК {nickname.trim() || 'PLAYER'}
          </button>
        </form>
      )}

      {error && <p className="error center">{error}</p>}
    </div>
  );
}
