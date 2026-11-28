export interface Durations {
  /** ТЗ: 30 сек на принятие матча. */
  acceptMs: number;
  /** ТЗ: 15 сек на бан карты. */
  banMs: number;
  /** ТЗ: 5 мин на создание комнаты (на каждого HOST-а). */
  roomMs: number;
  /** ТЗ: 15 мин на подтверждение результата вторым капитаном. */
  resultMs: number;
  /** ТЗ: 10 мин на споры/скриншоты. */
  disputeMs: number;
  /** ТЗ: 90 мин — напоминание, 120 мин — передача админу. */
  watchdogWarnMs: number;
  watchdogKillMs: number;
  /** ТЗ: 10 мин максимум в очереди. */
  queueMaxMs: number;
  loginLinkMs: number;
  sessionMs: number;
  /** ТЗ п. 7.4: cooldown за пропуски принятия. */
  acceptCooldownMs: number;
}

export const DEFAULT_DURATIONS: Durations = {
  acceptMs: 30_000,
  banMs: 15_000,
  roomMs: 300_000,
  resultMs: 900_000,
  disputeMs: 600_000,
  watchdogWarnMs: 90 * 60_000,
  watchdogKillMs: 120 * 60_000,
  queueMaxMs: 600_000,
  loginLinkMs: 5 * 60_000,
  sessionMs: 30 * 24 * 60 * 60_000,
  acceptCooldownMs: 5 * 60_000,
};

export interface AppOptions {
  /** Путь к JSON-файлу БД. null — работать только в памяти (тесты). */
  dataFile?: string | null;
  /** Каталог для загруженных файлов (замена S3 в локальном режиме). */
  uploadsDir?: string;
  /** Драйвер хранилища: json (по умолчанию) или mysql (Prisma). */
  driver?: 'json' | 'mysql';
  durations?: Partial<Durations>;
  botToken?: string;
  /** Ключ для админских endpoints. */
  adminKey?: string;
  now?: () => number;
  /** Интервал планировщика таймеров. */
  tickMs?: number;
  ticker?: boolean;
}

export interface Config {
  durations: Durations;
  botToken: string | null;
  adminKey: string;
}
