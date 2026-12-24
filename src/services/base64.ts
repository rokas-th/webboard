const LETTERS = new TextEncoder().encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const PAD = 61;

export function base64Of(bytes: Uint8Array): string {
  const out = new Uint8Array(4 * Math.ceil(bytes.length / 3)).fill(PAD);
  const whole = bytes.length - (bytes.length % 3);
  let at = 0;
  for (let i = 0; i < whole; i += 3) {
    const three = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[at] = LETTERS[three >> 18];
    out[at + 1] = LETTERS[(three >> 12) & 63];
    out[at + 2] = LETTERS[(three >> 6) & 63];
    out[at + 3] = LETTERS[three & 63];
    at += 4;
  }
  const left = bytes.length - whole;
  if (left > 0) {
    const last = (bytes[whole] << 16) | (left === 2 ? bytes[whole + 1] << 8 : 0);
    out[at] = LETTERS[last >> 18];
    out[at + 1] = LETTERS[(last >> 12) & 63];
    if (left === 2) out[at + 2] = LETTERS[(last >> 6) & 63];
  }
  return new TextDecoder().decode(out);
}
