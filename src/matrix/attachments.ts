export type EncryptedFile = {
  v: string;
  url: string;
  key: JsonWebKey;
  iv: string;
  hashes: { sha256: string };
  mimetype?: string;
};

const fromBase64 = (value: string) => {
  const normal = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normal.padEnd(Math.ceil(normal.length / 4) * 4, "=")), (char) => char.charCodeAt(0));
};

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "");

const sha256 = async (data: BufferSource) => toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));

export async function decryptAttachment(data: ArrayBuffer, file: EncryptedFile): Promise<ArrayBuffer> {
  if (file.v !== "v2") throw new Error("Unsupported attachment version");
  if ((await sha256(data)) !== file.hashes.sha256.replace(/=+$/, "")) throw new Error("Attachment hash mismatch");
  const key = await crypto.subtle.importKey("jwk", file.key, { name: "AES-CTR" }, false, ["decrypt"]);
  return crypto.subtle.decrypt({ name: "AES-CTR", counter: fromBase64(file.iv), length: 64 }, key, data);
}

export async function encryptAttachment(data: ArrayBuffer) {
  const key = await crypto.subtle.generateKey({ name: "AES-CTR", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv = new Uint8Array(16);
  crypto.getRandomValues(iv.subarray(0, 8));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-CTR", counter: iv, length: 64 }, key, data);
  return {
    data: encrypted,
    file: {
      v: "v2",
      key: await crypto.subtle.exportKey("jwk", key),
      iv: toBase64(iv),
      hashes: { sha256: await sha256(encrypted) },
    },
  };
}
