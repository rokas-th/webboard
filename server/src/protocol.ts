export const CLIENT_HEADER = 'x-webboard-client';
export const LOWEST_PROTOCOL = 0;
export const ERASE_DATE_PROTOCOL = 1;

const CLIENT = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[0-9A-Za-z.-]{1,32})?; protocol=(\d{1,6})$/;

export function protocolOf(req: Request): number | null {
  const header = req.headers.get(CLIENT_HEADER);
  if (header === null) {
    return 0;
  }
  const match = CLIENT.exec(header);
  return match === null ? null : Number(match[1]);
}
