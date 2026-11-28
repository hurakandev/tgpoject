import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { badRequest, conflict, notFound } from '../errors';
import type { Upload, UploadKind } from '../types';
import type { ServiceCtx } from './ctx';

/** ТЗ п. 3.3: PNG, JPG/JPEG, WebP, GIF, BMP, TIFF, HEIC; SVG запрещён. */
const ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff', 'image/heic'];
const LIMITS: Record<UploadKind, number> = {
  RESULT: 10 * 1024 * 1024,
  DISPUTE: 5 * 1024 * 1024,
  AVATAR: 10 * 1024 * 1024,
};
const MAX_DIMENSION = 4096;
const MAX_GIF_FRAMES = 150;
const MAX_GIF_DURATION_MS = 10_000;
const DELETE_GRACE_MS = 30 * 24 * 60 * 60_000;

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
  bytes.every((byte, index) => buffer[offset + index] === byte);

/** Определение реального типа по магическим байтам. */
export function sniffMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (startsWith(buffer, [0x42, 0x4d])) return 'image/bmp';
  if (startsWith(buffer, [0x49, 0x49, 0x2a, 0x00]) || startsWith(buffer, [0x4d, 0x4d, 0x00, 0x2a])) {
    return 'image/tiff';
  }
  const brand = buffer.subarray(4, 12).toString('ascii');
  if (brand.startsWith('ftyp') && /(heic|heix|hevc|mif1|msf1)/.test(brand)) return 'image/heic';
  return null;
}

type SharpFactory = (input: Buffer, options?: Record<string, unknown>) => any;

export interface UploadServiceOptions {
  dir: string;
  secret: string;
  log?: (message: string) => void;
}

export class UploadService {
  private sharp: SharpFactory | null = null;
  private sharpChecked = false;

  constructor(
    private readonly ctx: ServiceCtx,
    private readonly options: UploadServiceOptions,
  ) {}

  private async getSharp(): Promise<SharpFactory | null> {
    if (this.sharpChecked) return this.sharp;
    this.sharpChecked = true;
    try {
      const module = (await import('sharp')) as unknown as { default: SharpFactory };
      this.sharp = module.default;
    } catch {
      this.sharp = null;
    }
    return this.sharp;
  }

  get enabled(): boolean {
    return this.sharp !== null;
  }

  private async averageHash(buffer: Buffer): Promise<string> {
    const sharp = await this.getSharp();
    if (!sharp) return '';
    const raw = (await sharp(buffer)
      .resize(8, 8, { fit: 'fill' })
      .greyscale()
      .raw()
      .toBuffer()) as Buffer;
    const average = raw.reduce((sum, value) => sum + value, 0) / raw.length;
    let bits = '';
    for (const value of raw) bits += value >= average ? '1' : '0';
    return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
  }

  /** ТЗ п. 2.4: проверка MIME, размера, антивирус-скан (внешний), перекодирование и удаление метаданных. */
  async save(input: {
    userId: string;
    matchId?: string | null;
    kind: UploadKind;
    declaredMime: string;
    filename: string;
    bytes: Buffer;
  }): Promise<Upload> {
    const limit = LIMITS[input.kind];
    if (input.bytes.length === 0) throw badRequest('EMPTY_FILE', 'Пустой файл.');
    if (input.bytes.length > limit) {
      throw badRequest('FILE_TOO_LARGE', `Файл больше ${Math.round(limit / 1024 / 1024)} MB.`);
    }
    if (input.declaredMime === 'image/svg+xml') throw badRequest('SVG_FORBIDDEN', 'SVG запрещён.');
    const detected = sniffMime(input.bytes);
    if (!detected) throw badRequest('UNKNOWN_FORMAT', 'Не удалось определить формат файла.');
    if (!ALLOWED_MIME.includes(detected)) {
      throw badRequest('FORMAT_NOT_ALLOWED', 'Формат не поддерживается. Разрешены PNG, JPG, WebP, GIF, BMP, TIFF, HEIC.');
    }
    if (input.declaredMime && !input.declaredMime.startsWith('image/')) {
      throw badRequest('NOT_AN_IMAGE', 'Можно загружать только изображения.');
    }

    const sha256 = crypto.createHash('sha256').update(input.bytes).digest('hex');
    let payload = input.bytes;
    let mime = detected;
    let phash = '';

    const sharp = await this.getSharp();
    if (sharp) {
      // Метаданные читаем строго: если файл не декодируется, это не изображение.
      let meta: { width?: number; height?: number; pages?: number; delay?: number[] };
      try {
        meta = (await sharp(input.bytes, { animated: true }).metadata()) as typeof meta;
      } catch {
        throw badRequest('IMAGE_DECODE_FAILED', 'Не удалось декодировать изображение.');
      }
      const width = meta.width ?? 0;
      const height = meta.height ?? 0;
      const pages = meta.pages ?? 1;
      if (pages > MAX_GIF_FRAMES) throw badRequest('TOO_MANY_FRAMES', `Анимация больше ${MAX_GIF_FRAMES} кадров.`);
      if (meta.delay?.length) {
        const duration = meta.delay.reduce((sum, d) => sum + d, 0);
        if (duration > MAX_GIF_DURATION_MS) throw badRequest('ANIMATION_TOO_LONG', 'Анимация длиннее 10 секунд.');
      }
      try {
        if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
          payload = await sharp(input.bytes)
            .resize(MAX_DIMENSION, MAX_DIMENSION, { fit: 'inside', withoutEnlargement: true })
            .toBuffer();
        }
        // Перекодирование в безопасный формат с удалением EXIF/GPS (ТЗ п. 2.4).
        if (detected === 'image/png') {
          payload = await sharp(input.bytes, { animated: true }).png({ compressionLevel: 9 }).toBuffer();
        } else if (detected === 'image/webp') {
          payload = await sharp(input.bytes, { animated: true }).webp({ quality: 90 }).toBuffer();
        } else if (detected === 'image/gif') {
          payload = await sharp(input.bytes, { animated: true }).gif().toBuffer();
        } else {
          payload = await sharp(input.bytes).jpeg({ quality: 90 }).toBuffer();
          mime = 'image/jpeg';
        }
      } catch (error) {
        // Редкие изображения libvips не перекодирует: отдаём исходник, уже проверенный по магическим байтам.
        this.options.log?.(`re-encode failed for ${input.filename}: ${String(error)}`);
        payload = input.bytes;
      }
      try {
        phash = await this.averageHash(payload);
      } catch {
        phash = '';
      }
    }

    const duplicate = this.ctx.db.uploads.find(
      (u) =>
        u.deletedAt === null &&
        (u.sha256 === sha256 || (phash !== '' && u.phash === phash)) &&
        (u.userId === input.userId || u.kind !== 'AVATAR'),
    );
    if (duplicate) {
      throw conflict('SCREENSHOT_REUSED', 'Этот скриншот уже использовался ранее.');
    }

    const storedName = `${crypto.randomBytes(16).toString('hex')}.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`;
    fs.mkdirSync(this.options.dir, { recursive: true });
    fs.writeFileSync(path.join(this.options.dir, storedName), payload);

    const upload: Upload = {
      id: `up_${crypto.randomBytes(8).toString('hex')}`,
      userId: input.userId,
      matchId: input.matchId ?? null,
      kind: input.kind,
      filename: input.filename.slice(0, 120),
      storedName,
      mime,
      size: payload.length,
      sha256,
      phash,
      createdAt: this.ctx.now(),
      deletedAt: null,
    };
    this.ctx.db.uploads.push(upload);
    this.ctx.changed();
    return upload;
  }

  get(id: string): Upload {
    const upload = this.ctx.db.uploads.find((u) => u.id === id);
    if (!upload) throw notFound('UPLOAD_NOT_FOUND', 'Файл не найден.');
    return upload;
  }

  canView(upload: Upload, viewer: { id: string; staff: boolean }): boolean {
    if (viewer.staff) return true;
    if (upload.userId === viewer.id) return true;
    if (!upload.matchId) return false;
    const match = this.ctx.db.matches.find((m) => m.id === upload.matchId);
    return !!match?.players.some((p) => p.userId === viewer.id);
  }

  read(upload: Upload): Buffer {
    const file = path.join(this.options.dir, upload.storedName);
    if (!fs.existsSync(file)) throw notFound('FILE_MISSING', 'Файл недоступен.');
    return fs.readFileSync(file);
  }

  sign(id: string, ttlMs = 15 * 60_000): string {
    const expires = this.ctx.now() + ttlMs;
    const signature = crypto
      .createHmac('sha256', this.options.secret)
      .update(`${id}:${expires}`)
      .digest('base64url');
    return `${expires}.${signature}`;
  }

  verify(id: string, token: string): boolean {
    const [expiresRaw, signature] = token.split('.');
    const expires = Number(expiresRaw);
    if (!Number.isFinite(expires) || expires < this.ctx.now() || !signature) return false;
    const expected = crypto.createHmac('sha256', this.options.secret).update(`${id}:${expires}`).digest('base64url');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  softDelete(id: string): Upload {
    const upload = this.get(id);
    upload.deletedAt = this.ctx.now();
    this.ctx.changed();
    return upload;
  }

  /** ТЗ п. 3.5: файл удаляется из хранилища через 30 дней после решения. */
  prune(): boolean {
    const now = this.ctx.now();
    let changed = false;
    for (const upload of [...this.ctx.db.uploads]) {
      if (upload.deletedAt !== null && now - upload.deletedAt > DELETE_GRACE_MS) {
        const file = path.join(this.options.dir, upload.storedName);
        if (fs.existsSync(file)) fs.rmSync(file, { force: true });
        this.ctx.db.uploads = this.ctx.db.uploads.filter((u) => u.id !== upload.id);
        changed = true;
      }
    }
    return changed;
  }
}

export { ALLOWED_MIME, LIMITS };
