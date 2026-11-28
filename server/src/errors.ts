export class GameError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GameError';
  }
}

export function badRequest(code: string, message: string): GameError {
  return new GameError(code, 400, message);
}

export function conflict(code: string, message: string): GameError {
  return new GameError(code, 409, message);
}

export function notFound(code: string, message: string): GameError {
  return new GameError(code, 404, message);
}

export function forbidden(code: string, message: string): GameError {
  return new GameError(code, 403, message);
}

export function unauthorized(message = 'Требуется авторизация.'): GameError {
  return new GameError('UNAUTHORIZED', 401, message);
}
