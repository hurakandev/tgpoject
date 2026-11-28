import { GAME_FORMAT, type Mode, type Side } from '../../shared/rules';
import type { BotButton, Match } from './types';
import { captainOf, turnSideOf } from './views';

export interface OutgoingMessage {
  text: string;
  buttons: BotButton[][];
}

const sideTitle = (match: Match, side: Side): string => {
  const captain = captainOf(match.players, side);
  if (match.mode === '5v5') return `TEAM — ${captain?.nickname ?? '?'} (${side.toUpperCase()})`;
  return side.toUpperCase();
};

/** ЭКРАН 3: матч найден, принятие 30 сек. */
export function matchFound(match: Match, acceptSec: number): OutgoingMessage {
  return {
    text: [
      `🎯 МАТЧ НАЙДЕН · ${match.mode === '5v5' ? 'Ranked 5v5' : '1v1 Duel'}`,
      `Игроков: ${match.players.length}`,
      `Осталось времени: ${acceptSec} сек`,
    ].join('\n'),
    buttons: [
      [
        { text: '✅ ПРИНЯТЬ', action: `accept:${match.id}` },
        { text: '❌ ОТКЛОНИТЬ', action: `decline:${match.id}` },
      ],
    ],
  };
}

/** ЭКРАН 4: ваша очередь бана — сетка карт. */
export function vetoTurn(match: Match, banSec: number): OutgoingMessage {
  const side = turnSideOf(match);
  const remaining = match.maps.filter((m) => !match.bans.some((b) => b.map === m));
  return {
    text: [`🗺 VETO · ваш ход`, `Баните вы: ${sideTitle(match, side)}`, `Осталось: ${banSec} сек`].join('\n'),
    buttons: rows(remaining, 2, (m) => ({ text: m, action: `ban:${match.id}:${m}` })),
  };
}

export function vetoWaiting(match: Match, banSec: number): OutgoingMessage {
  const side = turnSideOf(match);
  const captain = captainOf(match.players, side);
  return {
    text: `🗺 VETO · банит ${captain?.nickname ?? '?'} (${side.toUpperCase()})\nОсталось: ${banSec} сек`,
    buttons: [],
  };
}

export function vetoAutoBanned(map: string): OutgoingMessage {
  return { text: `⏱ Тайм-аут VETO: система забанила карту «${map}».`, buttons: [] };
}

/** ЭКРАН 5: вы HOST — инструкция и ожидание кода. */
export function roomHost(match: Match, roomSec: number): OutgoingMessage {
  const f = GAME_FORMAT[match.mode];
  return {
    text: [
      '🔴 ВЫ ХОСТ',
      `1. Открыть Counter Flame.`,
      `2. Создать комнату (Карта: ${match.pickedMap ?? '—'}).`,
      `3. Режим: ${f.name}, до ${f.target} побед` +
        (match.mode === '5v5' ? ' + Overtime при 8:8.' : ' + Overtime при 4:4.'),
      `Осталось: ${Math.round(roomSec / 60)} мин`,
    ].join('\n'),
    buttons: [[{ text: 'ℹ️ Как создать комнату', action: `roomhelp:${match.id}` }]],
  };
}

/** ЭКРАН 6: вы ждёте хоста. */
export function roomWaiting(match: Match, hostNickname: string, roomSec: number): OutgoingMessage {
  return {
    text: [
      `🗺 Карта: ${match.pickedMap ?? '—'}`,
      `Хост (${hostNickname}) создаёт комнату...`,
      `Ожидание кода · ${Math.round(roomSec / 60)} мин`,
    ].join('\n'),
    buttons: [],
  };
}

export function roomPublished(match: Match, code: string): OutgoingMessage {
  return {
    text: [
      `🟢 КОМНАТА ГОТОВА`,
      `Карта: ${match.pickedMap ?? '—'}`,
      `Код: ${code}`,
      `Играйте. По завершении отправьте результат.`,
    ].join('\n'),
    buttons: [
      [
        { text: '🏆 МЫ ПОБЕДИЛИ', action: `result:${match.id}:win` },
        { text: '💀 МЫ ПРОИГРАЛИ', action: `result:${match.id}:lose` },
      ],
    ],
  };
}

/** ЭКРАН 7: ввод точного счёта — сетка кнопок. */
export function scoreGrid(match: Match, won: boolean): OutgoingMessage {
  const { target } = GAME_FORMAT[match.mode];
  const scores: [number, number][] = [];
  if (won) {
    for (let l = 0; l <= target - 2; l++) scores.push([target, l]);
    scores.push([target + 1, target - 1], [target + 2, target]);
  } else {
    for (let l = 0; l <= target - 2; l++) scores.push([l, target]);
    scores.push([target - 1, target + 1], [target, target + 2]);
  }
  return {
    text: `Введите точный счёт по раундам (${won ? 'в вашу пользу' : 'в пользу соперника'}). Ничьих нет.`,
    buttons: rows(scores, 3, ([a, b]) => ({ text: `${a}:${b}`, action: `score:${match.id}:${a}:${b}` })),
  };
}

export function resultAwaiting(match: Match, opponentNickname: string, ctScore: number, tScore: number): OutgoingMessage {
  const total = ctScore + tScore;
  return {
    text: [
      `📊 ${opponentNickname} указал счёт`,
      `CT ${ctScore} : ${tScore} T (всего раундов: ${total})`,
      `Подтвердите результат или оспорьте.`,
    ].join('\n'),
    buttons: [
      [
        { text: '✅ ПОДТВЕРДИТЬ', action: `confirm:${match.id}` },
        { text: '✏️ ВВЕСТИ СВОЙ СЧЁТ', action: `result:${match.id}:mine` },
      ],
      [{ text: '⚠️ ОСПОРИТЬ', action: `dispute:${match.id}` }],
    ],
  };
}

export function resultFinal(match: Match, won: boolean, delta: number, floorProtection: boolean, ctScore: number, tScore: number): OutgoingMessage {
  return {
    text: [
      `${won ? '🏆 ПОБЕДА' : '💀 ПОРАЖЕНИЕ'} · ${ctScore}:${tScore}`,
      `ELO: ${delta >= 0 ? '+' : ''}${delta}${floorProtection ? ' (FLOOR PROTECTION)' : ''}`,
      `Match ID: ${match.id}`,
    ].join('\n'),
    buttons: [],
  };
}

export function matchCancelled(reason: string): OutgoingMessage {
  return { text: `⚠️ Матч отменён: ${reason}`, buttons: [] };
}

export function disputeOpened(minutes: number): OutgoingMessage {
  return {
    text: `⚖️ Результаты не совпали. Открыто окно спора: ${minutes} мин на загрузку скриншотов Scoreboard.`,
    buttons: [],
  };
}

export function toAdmin(note: string): OutgoingMessage {
  return { text: `🛡 Матч передан администратору: ${note}`, buttons: [] };
}

export function queueTimeout(mode: Mode): OutgoingMessage {
  return {
    text: `⌛ Поиск матча (${mode}) отменён: прошло 10 минут без подходящих соперников.`,
    buttons: [],
  };
}

export function queueStarted(mode: Mode, partySize: number): OutgoingMessage {
  return {
    text: `🔎 Поиск матча ${mode === '5v5' ? 'Ranked 5v5' : '1v1 Duel'} запущен${partySize > 1 ? ` (пати: ${partySize})` : ''}.`,
    buttons: [],
  };
}

export function missPenalty(minutes: number): OutgoingMessage {
  return { text: `⛔ Вы не приняли матч. Ranked cooldown: ${minutes} мин.`, buttons: [] };
}

export function loginPrompt(loginId: string, code: string, ip: string | null): OutgoingMessage {
  return {
    text: [
      '🔐 Вход в CLUTCH.GG',
      `Код на экране: ${code}`,
      ip ? `IP: ${ip}` : '',
      'Подтвердите вход, если это вы.',
    ]
      .filter(Boolean)
      .join('\n'),
    buttons: [
      [
        { text: '✅ Войти', action: `login:approve:${loginId}` },
        { text: '❌ Отмена', action: `login:deny:${loginId}` },
      ],
    ],
  };
}

export function rows<T>(items: T[], perRow: number, toButton: (item: T) => BotButton): BotButton[][] {
  const out: BotButton[][] = [];
  for (let i = 0; i < items.length; i += perRow) {
    out.push(items.slice(i, i + perRow).map(toButton));
  }
  return out;
}
