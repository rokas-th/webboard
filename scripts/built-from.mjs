const UNPACKED_LIMIT = 256 * 1024 * 1024;
const NSIS = Buffer.from("efbeadde4e756c6c736f6674496e7374", "hex");

/** @param {Buffer} source @param {number} limit @returns {Buffer} what the LZMA stream with its 5 property bytes holds */
function lzma(source, limit) {
  const properties = source[0];
  if (properties >= 225) throw new Error("its LZMA properties are not valid");
  const lc = properties % 9;
  const lp = Math.floor(properties / 9) % 5;
  const pb = Math.floor(properties / 45);
  const probs = (n) => new Uint16Array(n).fill(1024);
  const literals = probs(0x300 << (lc + lp));
  const isMatch = probs(192);
  const isRep = probs(12);
  const isRep0 = probs(12);
  const isRep1 = probs(12);
  const isRep2 = probs(12);
  const isRep0Long = probs(192);
  const slots = probs(256);
  const special = probs(128);
  const align = probs(16);
  /** @returns {{ choice: Uint16Array, low: Uint16Array, mid: Uint16Array, high: Uint16Array }} */
  const lengths = () => ({ choice: probs(2), low: probs(128), mid: probs(128), high: probs(256) });
  const matchLength = lengths();
  const repLength = lengths();
  let at = 5;
  let range = 0xffffffff;
  let code = 0;
  const next = () => {
    if (at >= source.length) throw new Error("its LZMA data ends too early");
    at += 1;
    return source[at - 1];
  };
  if (next() !== 0) throw new Error("its LZMA data does not start as LZMA does");
  for (let i = 0; i < 4; i += 1) code = ((code << 8) | next()) >>> 0;
  const normalize = () => {
    if (range < 0x1000000) {
      range = (range << 8) >>> 0;
      code = ((code << 8) | next()) >>> 0;
    }
  };
  const bit = (table, i) => {
    normalize();
    const bound = (range >>> 11) * table[i];
    if (code < bound) {
      range = bound;
      table[i] += (2048 - table[i]) >>> 5;
      return 0;
    }
    range -= bound;
    code -= bound;
    table[i] -= table[i] >>> 5;
    return 1;
  };
  const direct = (count) => {
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      normalize();
      range >>>= 1;
      const one = code >= range ? 1 : 0;
      if (one === 1) code -= range;
      value = value * 2 + one;
    }
    return value;
  };
  const tree = (table, base, bits) => {
    let m = 1;
    for (let i = 0; i < bits; i += 1) m = (m << 1) | bit(table, base + m);
    return m - (1 << bits);
  };
  const reversed = (table, base, bits) => {
    let m = 1;
    let value = 0;
    for (let i = 0; i < bits; i += 1) {
      const b = bit(table, base + m);
      m = (m << 1) | b;
      value |= b << i;
    }
    return value;
  };
  const lengthOf = (l, posState) => {
    if (bit(l.choice, 0) === 0) return tree(l.low, posState << 3, 3);
    if (bit(l.choice, 1) === 0) return 8 + tree(l.mid, posState << 3, 3);
    return 16 + tree(l.high, 0, 8);
  };
  let out = Buffer.allocUnsafe(Math.min(limit, source.length * 4 + 1024));
  let size = 0;
  const push = (byte) => {
    if (size === out.length) {
      if (size >= limit) throw new Error(`it unpacks to more than ${limit} bytes`);
      const larger = Buffer.allocUnsafe(Math.min(limit, size * 2));
      out.copy(larger, 0, 0, size);
      out = larger;
    }
    out[size] = byte;
    size += 1;
  };
  let state = 0;
  let reps = [0, 0, 0, 0];
  for (;;) {
    const posState = size & ((1 << pb) - 1);
    if (bit(isMatch, (state << 4) + posState) === 0) {
      const previous = size === 0 ? 0 : out[size - 1];
      const base = 0x300 * (((size & ((1 << lp) - 1)) << lc) + (previous >> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let match = out[size - reps[0] - 1];
        while (symbol < 0x100) {
          const matchBit = (match >> 7) & 1;
          match <<= 1;
          const b = bit(literals, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | b;
          if (matchBit !== b) break;
        }
      }
      while (symbol < 0x100) symbol = (symbol << 1) | bit(literals, base + symbol);
      push(symbol & 0xff);
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let length;
    if (bit(isRep, state) === 0) {
      length = lengthOf(matchLength, posState);
      const slot = tree(slots, Math.min(length, 3) << 6, 6);
      let distance = slot;
      if (slot >= 4) {
        const bits = (slot >> 1) - 1;
        const start = (2 | (slot & 1)) * 2 ** bits;
        distance = slot < 14 ? start + reversed(special, start - slot, bits) : start + direct(bits - 4) * 16 + reversed(align, 0, 4);
      }
      if (distance === 0xffffffff) return out.subarray(0, size);
      reps = [distance, reps[0], reps[1], reps[2]];
      state = state < 7 ? 7 : 10;
    } else if (bit(isRep0, state) === 0) {
      if (bit(isRep0Long, (state << 4) + posState) === 0) {
        if (reps[0] >= size) throw new Error("its LZMA data points before its start");
        push(out[size - reps[0] - 1]);
        state = state < 7 ? 9 : 11;
        continue;
      }
      length = lengthOf(repLength, posState);
      state = state < 7 ? 8 : 11;
    } else {
      const n = bit(isRep1, state) === 0 ? 1 : bit(isRep2, state) === 0 ? 2 : 3;
      const [distance] = reps.splice(n, 1);
      reps.unshift(distance);
      length = lengthOf(repLength, posState);
      state = state < 7 ? 8 : 11;
    }
    if (reps[0] >= size) throw new Error("its LZMA data points before its start");
    for (let i = 0; i < length + 2; i += 1) push(out[size - reps[0] - 1]);
  }
}

/** @param {Buffer} exe @returns {Buffer} the files of an NSIS installer, one after the other */
export function unpackInstaller(exe) {
  const mark = exe.indexOf(NSIS);
  if (mark < 4) throw new Error("it is no NSIS installer");
  const data = exe.subarray(mark + 24);
  if (data[0] !== 0x5d || data.readUInt16LE(1) !== 0) throw new Error("it is not packed with solid LZMA");
  return lzma(data, UNPACKED_LIMIT);
}

/** @param {Buffer} archive @param {string} wanted @returns {Buffer} */
export function arMember(archive, wanted) {
  if (archive.subarray(0, 8).toString("latin1") !== "!<arch>\n") throw new Error("it is no Debian package");
  const names = [];
  let at = 8;
  while (at + 60 <= archive.length) {
    const name = archive.subarray(at, at + 16).toString("latin1").trim().replace(/\/$/, "");
    const size = archive.subarray(at + 48, at + 58).toString("latin1").trim();
    if (archive.subarray(at + 58, at + 60).toString("latin1") !== "`\n" || !/^\d+$/.test(size)) throw new Error(`its entry at byte ${at} is damaged`);
    const end = at + 60 + Number(size);
    if (end > archive.length) throw new Error(`its entry ${name} runs past its end`);
    if (name === wanted) return archive.subarray(at + 60, end);
    names.push(name);
    at = end + (Number(size) % 2);
  }
  throw new Error(`it holds no ${wanted}, only ${names.join(", ")}`);
}

const MARK = "webboard-commit=";

/** @param {Buffer} program @returns {string} the commit src-tauri/build.rs put into the program */
export function commitIn(program) {
  const found = new Set();
  let at = program.indexOf(MARK);
  while (at !== -1) {
    const from = at + MARK.length;
    const text = program.subarray(from, from + 60).toString("latin1");
    const value = /^([0-9a-f]{12,40}(?:-changed)?|development);/.exec(text);
    if (value === null) throw new Error("its commit cannot be read");
    found.add(value[1]);
    at = program.indexOf(MARK, from);
  }
  if (found.size === 0) throw new Error("it carries no commit: it was built before builds carried one");
  if (found.size > 1) throw new Error(`it carries more than one commit: ${[...found].join(", ")}`);
  const [commit] = found;
  if (commit === "development") throw new Error("it is a development build");
  if (commit.endsWith("-changed")) throw new Error(`it was built from ${commit.slice(0, -"-changed".length)} with changes that were not committed`);
  return commit;
}
