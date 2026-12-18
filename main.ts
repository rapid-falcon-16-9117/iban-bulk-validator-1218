// Fastest Bulk IBAN Checksum Validator in Node.
// One pass over the raw input bytes: spaces are skipped and a-z is
// upper-cased in place (arithmetically), the first four characters are
// held back and folded in at the end of the line (the ISO 13616
// rearrangement, done by index rather than by slicing), and the
// running number is reduced mod 97 only when it grows past 2e7, so
// there is no BigInt, no string building and no per-line allocation.
// Lines that cannot be valid (fewer than two leading ASCII letters, a
// bad character, a letter among the check digits, more than 34
// characters) are answered at once and the rest of the line is skipped
// with a bare scan for the newline. Answers are written as bytes into
// one preallocated buffer and flushed with a single write.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const name: string = readdirSync('/input')[0];
const buf: Buffer = readFileSync('/input/' + name);
const n: number = buf.length;

let cap: number = n + (n >> 1) + 65536;
let out: Buffer = Buffer.allocUnsafe(cap);
let o: number = 0;
let i: number = 0;

while (i < n) {
  if (o + 11 > cap) {
    const grown: Buffer = Buffer.allocUnsafe(cap * 2);
    out.copy(grown, 0, 0, o);
    out = grown;
    cap *= 2;
  }

  // Phase A: the first four non-space characters. The first two must
  // be ASCII letters (they become the CC prefix, else XX), the next
  // two must be the check digits.
  let c0: number = 0;
  let c1: number = 0;
  let c2: number = 0;
  let c3: number = 0;
  let pos: number = 0; // non-space characters seen on this line
  let state: number = 0; // 0 = collecting, 1 = line ended, 2 = XX, 3 = CC but bad

  // Fast path: compact and groups-of-four lines (the common layouts)
  // start with the four header characters back to back, so take them
  // in one check instead of four turns of the collecting loop below.
  if (i + 3 < n) {
    let a: number = buf[i];
    let b: number = buf[i + 1];
    if (a >= 97 && a <= 122) a -= 32;
    if (b >= 97 && b <= 122) b -= 32;
    const d2: number = buf[i + 2];
    const d3: number = buf[i + 3];
    if (a >= 65 && a <= 90 && b >= 65 && b <= 90 && d2 >= 48 && d2 <= 57 && d3 >= 48 && d3 <= 57) {
      c0 = a;
      c1 = b;
      c2 = d2;
      c3 = d3;
      pos = 4;
      i += 4;
    }
  }

  while (i < n && pos < 4) {
    let c: number = buf[i++];
    if (c === 32) continue;
    if (c === 10) { state = 1; break; }
    if (c >= 97 && c <= 122) c -= 32;
    if (pos < 2) {
      if (c < 65 || c > 90) { state = 2; break; }
      if (pos === 0) c0 = c; else c1 = c;
    } else {
      if (c < 48 || c > 57) { state = 3; break; }
      if (pos === 2) c2 = c; else c3 = c;
    }
    pos++;
    if (pos === 4) break;
  }
  if (i >= n && state === 0 && pos < 4) state = 1; // last line, no LF

  if (state !== 0) {
    // Short, XX, or bad check digits: INVALID either way. Skip the
    // remainder of the line unless it already ended.
    if (state !== 1) {
      while (i < n && buf[i] !== 10) i++;
      if (i < n) i++;
    }
    if (state === 3 || (state === 1 && pos >= 2)) {
      out[o++] = c0;
      out[o++] = c1;
    } else {
      out[o++] = 88; // X
      out[o++] = 88;
    }
    out[o++] = 32;
    out[o++] = 73; // I
    out[o++] = 78; // N
    out[o++] = 86; // V
    out[o++] = 65; // A
    out[o++] = 76; // L
    out[o++] = 73; // I
    out[o++] = 68; // D
    out[o++] = 10;
    continue;
  }

  // Phase B: the account part. Digits append one decimal digit,
  // letters append two (A=10 .. Z=35). Reduce mod 97 only past 2e7:
  // the next step then stays under 2e9 for a digit and under 2e10 for
  // a letter, both exact in a double.
  let r: number = 0;
  let bad: boolean = false;
  while (i < n) {
    const c: number = buf[i++];
    if (c >= 48 && c <= 57) {
      // Digits usually come in runs (compact or groups of four), so
      // take a second digit in the same step when one follows: one
      // multiply by 100 instead of two loop turns. r <= 2e7 before
      // the step, so r * 100 + 99 stays under 2^31 and the mod-97
      // reduction below is a small-integer operation.
      const d: number = i < n ? buf[i] : 10;
      if (d >= 48 && d <= 57) {
        i++;
        pos += 2;
        if (pos > 34) { bad = true; break; }
        r = r * 100 + (c - 48) * 10 + (d - 48);
      } else {
        if (++pos > 34) { bad = true; break; }
        r = r * 10 + (c - 48);
      }
      if (r > 20000000) r %= 97;
    } else if (c === 32) {
      continue;
    } else if (c === 10) {
      break;
    } else if (c >= 65 && c <= 90) {
      if (++pos > 34) { bad = true; break; }
      r = r * 100 + (c - 55);
      if (r > 20000000) r %= 97;
    } else if (c >= 97 && c <= 122) {
      if (++pos > 34) { bad = true; break; }
      r = r * 100 + (c - 87);
      if (r > 20000000) r %= 97;
    } else {
      bad = true;
      break;
    }
  }
  if (bad) {
    while (i < n && buf[i] !== 10) i++;
    if (i < n) i++;
  }

  // Fold the held-back first four characters in at the end:
  // CC as two two-digit values, then the two check digits, is a
  // six-decimal-digit suffix. r <= 2e8 here, so r * 1e6 stays exact.
  const valid: boolean =
    !bad &&
    pos >= 15 &&
    (r * 1000000 + (c0 - 55) * 10000 + (c1 - 55) * 100 + (c2 - 48) * 10 + (c3 - 48)) % 97 === 1;

  out[o++] = c0;
  out[o++] = c1;
  out[o++] = 32;
  if (valid) {
    out[o++] = 86; // V
    out[o++] = 65; // A
    out[o++] = 76; // L
    out[o++] = 73; // I
    out[o++] = 68; // D
  } else {
    out[o++] = 73; // I
    out[o++] = 78; // N
    out[o++] = 86; // V
    out[o++] = 65; // A
    out[o++] = 76; // L
    out[o++] = 73; // I
    out[o++] = 68; // D
  }
  out[o++] = 10;
}

const outName: string = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
writeFileSync('/output/' + outName, out.subarray(0, o));
