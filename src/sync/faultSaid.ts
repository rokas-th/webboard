import { AppError, WordedError, type Said } from "../services/appError";
import { codeSaid, saidPlainly, saidWhole } from "../services/errorSaid";
import { T } from "../text";

export interface FaultWords {
  message: string | null;
  cause: string | null;
  said?: Said;
  reset?: true;
}

export type Raised = Pick<FaultWords, "cause" | "message" | "said">;

export const raisedBy = (e: AppError): Raised => ({ message: e.message, cause: e.code, ...(e instanceof WordedError ? { said: e.said } : {}) });

export function faultSaid({ message, cause, said, reset }: FaultWords): Said | null {
  if (message === null) return null;
  const { text, detail } = said ?? (cause === null ? saidPlainly(message) : codeSaid(cause, message));
  return { text: reset === true ? T.sync.fault.resetThenJoin(text) : text, detail };
}

export function faultWhole(f: FaultWords): string | null {
  const said = faultSaid(f);
  return said === null ? null : saidWhole(said);
}

export function faultError(code: string, f: FaultWords): AppError | null {
  const said = faultSaid(f);
  if (f.message === null || said === null) return null;
  return f.cause === code && f.said === undefined && f.reset !== true ? new AppError(code, f.message) : new WordedError(code, said);
}
