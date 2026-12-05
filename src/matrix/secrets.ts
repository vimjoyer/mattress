export type SecretKeyInfo = {
  algorithm?: string;
  iv?: string;
  mac?: string;
  passphrase?: { algorithm: string; salt: string; iterations: number; bits?: number };
};

export type EncryptedSecret = { iv: string; ciphertext: string; mac: string };

export type Bytes = Uint8Array<ArrayBuffer>;

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const prefix = [0x8b, 0x01];
const text = new TextEncoder();

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const unpadded = (value: string) => value.replace(/=+$/, "");

export const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

function encodeBase58(bytes: Uint8Array) {
  let value = bytes.reduce((sum, byte) => sum * 256n + BigInt(byte), 0n);
  let out = "";
  while (value > 0n) {
    out = alphabet[Number(value % 58n)] + out;
    value /= 58n;
  }
  return "1".repeat(bytes.findIndex((byte) => byte !== 0)) + out;
}

function decodeBase58(value: string) {
  let number = 0n;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new Error("Invalid recovery key");
    number = number * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (number > 0n) {
    bytes.unshift(Number(number % 256n));
    number /= 256n;
  }
  const zeros = value.length - value.replace(/^1+/, "").length;
  return new Uint8Array([...new Array<number>(zeros).fill(0), ...bytes]);
}

const parity = (bytes: number[]) => bytes.reduce((sum, byte) => sum ^ byte, 0);

export function encodeRecoveryKey(key: Bytes) {
  const bytes = [...prefix, ...key];
  return encodeBase58(new Uint8Array([...bytes, parity(bytes)])).match(/.{1,4}/g)!.join(" ");
}

export function decodeRecoveryKey(value: string) {
  const bytes = [...decodeBase58(value.replace(/\s+/g, ""))];
  const valid =
    bytes.length === prefix.length + 33 &&
    bytes[0] === prefix[0] &&
    bytes[1] === prefix[1] &&
    parity(bytes) === 0;
  if (!valid) throw new Error("Invalid recovery key");
  return new Uint8Array(bytes.slice(prefix.length, -1));
}

export async function passphraseKey(passphrase: string, info: NonNullable<SecretKeyInfo["passphrase"]>) {
  const base = await crypto.subtle.importKey("raw", text.encode(passphrase), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: text.encode(info.salt), iterations: info.iterations, hash: "SHA-512" },
    base,
    info.bits ?? 256,
  );
  return new Uint8Array(bits);
}

async function deriveKeys(key: Bytes, name: string) {
  const base = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", salt: new Uint8Array(32), info: text.encode(name), hash: "SHA-256" },
      base,
      512,
    ),
  );
  const [aes, hmac] = await Promise.all([
    crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-CTR", false, ["encrypt", "decrypt"]),
    crypto.subtle.importKey("raw", bits.slice(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]),
  ]);
  return { aes, hmac };
}

async function encryptBytes(key: Bytes, name: string, plain: Bytes, iv = randomBytes(16)) {
  iv[8]! &= 0x7f;
  const keys = await deriveKeys(key, name);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-CTR", counter: iv, length: 64 }, keys.aes, plain),
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", keys.hmac, ciphertext));
  return { iv: toBase64(iv), ciphertext: toBase64(ciphertext), mac: toBase64(mac) };
}

export const encryptSecret = (key: Bytes, name: string, secret: string): Promise<EncryptedSecret> =>
  encryptBytes(key, name, text.encode(secret));

export async function decryptSecret(key: Bytes, name: string, secret: EncryptedSecret) {
  const keys = await deriveKeys(key, name);
  const ciphertext = fromBase64(secret.ciphertext);
  const valid = await crypto.subtle.verify("HMAC", keys.hmac, fromBase64(secret.mac), ciphertext);
  if (!valid) throw new Error("Wrong recovery key");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-CTR", counter: fromBase64(secret.iv), length: 64 },
    keys.aes,
    ciphertext,
  );
  return new TextDecoder().decode(plain);
}

export async function keyCheck(key: Bytes, iv?: string) {
  const { iv: used, mac } = await encryptBytes(key, "", new Uint8Array(32), iv ? fromBase64(iv) : undefined);
  return { iv: used, mac };
}

export async function matchesKey(key: Bytes, info: SecretKeyInfo) {
  if (!info.iv || !info.mac) return true;
  const { mac } = await keyCheck(key, info.iv);
  return unpadded(mac) === unpadded(info.mac);
}
