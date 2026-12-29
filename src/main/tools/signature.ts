import { createHash, createPublicKey, createVerify } from 'node:crypto';
import key from './yt-dlp-key.json';

const HASHES: Record<number, string> = { 8: 'sha256', 9: 'sha384', 10: 'sha512' };
const RSA = 1;
const BINARY_DOCUMENT = 0;

function packetBody(data: Buffer): Buffer {
  const tag = data[0] ?? 0;
  const old = (tag & 0xc0) === 0x80 && ((tag >> 2) & 15) === 2;
  const modern = (tag & 0xc0) === 0xc0 && (tag & 63) === 2;
  if (!old && !modern) throw new Error('Not a signature');
  let start: number;
  let length: number;
  if (old) {
    const size = [1, 2, 4][tag & 3];
    if (!size) throw new Error('Unsupported length');
    length = data.readUIntBE(1, size);
    start = 1 + size;
  } else {
    const first = data.readUInt8(1);
    if (first < 192) [length, start] = [first, 2];
    else if (first < 224) [length, start] = [((first - 192) << 8) + data.readUInt8(2) + 192, 3];
    else if (first === 255) [length, start] = [data.readUInt32BE(2), 6];
    else throw new Error('Unsupported length');
  }
  if (start + length !== data.length) throw new Error('Unexpected data');
  return data.subarray(start);
}

export function isSignedByYtDlp(data: Buffer, signature: Buffer, jwk: { kty: string; n: string; e: string } = key.jwk): boolean {
  try {
    const body = packetBody(signature);
    const [version, type, algorithm, hashId] = body;
    const hash = HASHES[hashId ?? 0];
    if (version !== 4 || type !== BINARY_DOCUMENT || algorithm !== RSA || !hash) return false;
    const hashedEnd = 6 + body.readUInt16BE(4);
    const unhashedEnd = hashedEnd + 2 + body.readUInt16BE(hashedEnd);
    const check = body.subarray(unhashedEnd, unhashedEnd + 2);
    const bits = body.readUInt16BE(unhashedEnd + 2);
    const number = body.subarray(unhashedEnd + 4);
    if (number.length !== Math.ceil(bits / 8)) return false;

    const trailer = Buffer.alloc(6);
    trailer.writeUInt16BE(0x04ff, 0);
    trailer.writeUInt32BE(hashedEnd, 2);
    const signed = [data, body.subarray(0, hashedEnd), trailer];
    const digest = signed.reduce((sum, piece) => sum.update(piece), createHash(hash)).digest();
    if (!digest.subarray(0, 2).equals(check)) return false;

    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const size = Math.ceil((publicKey.asymmetricKeyDetails?.modulusLength ?? 0) / 8);
    if (size < 256 || number.length > size) return false;
    const padded = Buffer.concat([Buffer.alloc(size - number.length), number]);
    return signed.reduce((verify, piece) => verify.update(piece), createVerify(hash)).verify(publicKey, padded);
  } catch {
    return false;
  }
}

export function checksumFrom(sums: Buffer, name: string): string | null {
  const found = sums
    .toString('utf8')
    .split('\n')
    .map((line) => /^([0-9a-f]{64}) [ *](\S+)\s*$/.exec(line))
    .filter((match) => match?.[2] === name);
  return found.length === 1 ? found[0]![1]! : null;
}
