export class AppError extends Error {
  readonly code: string;
  readonly cause: unknown;
  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.cause = cause;
  }
}

export interface Said {
  text: string;
  detail: string | null;
}

export class WordedError extends AppError {
  readonly said: Said;
  constructor(code: string, said: Said, cause?: unknown) {
    super(code, said.text, cause);
    this.said = said;
  }
}

export const worded = (code: string, text: string, cause?: unknown): WordedError => new WordedError(code, { text, detail: null }, cause);
