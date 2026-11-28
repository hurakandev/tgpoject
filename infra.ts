import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function twoDigitCode(): string {
  return String(crypto.randomInt(10, 100));
}

/** Простое JSON-хранилище с атомарной записью и дебаунсом. */
export class Store<T> {
  readonly driver = 'json' as const;
  readonly data: T;
  private readonly file: string | null;
  private timer: NodeJS.Timeout | null = null;

  constructor(file: string | null, init: () => T) {
    this.file = file;
    if (file && fs.existsSync(file)) {
      try {
        this.data = JSON.parse(fs.readFileSync(file, 'utf8')) as T;
      } catch {
        this.data = init();
      }
    } else {
      this.data = init();
    }
    if (file) this.flush();
  }

  async init(): Promise<void> {
    /* JSON-хранилище читается синхронно в конструкторе */
  }

  async close(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.flush();
  }

  touch(): void {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 150);
    this.timer.unref?.();
  }

  flush(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
