const TEXT = new TextEncoder()
const TEXT_D = new TextDecoder()

function b64Encode(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function b64Decode(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function randomBytes(n) {
  const u = new Uint8Array(n)
  crypto.getRandomValues(u)
  return u
}

export async function deriveAesKeyFromPassphrase(passphrase, saltB64) {
  const salt = saltB64 ? b64Decode(saltB64) : randomBytes(16)
  const baseKey = await crypto.subtle.importKey('raw', TEXT.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 250_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  return { key, saltB64: b64Encode(salt) }
}

export async function encryptJson(key, obj) {
  const iv = randomBytes(12)
  const pt = TEXT.encode(JSON.stringify(obj))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt))
  return { ivB64: b64Encode(iv), ctB64: b64Encode(ct) }
}

export async function decryptJson(key, payload) {
  const iv = b64Decode(payload.ivB64)
  const ct = b64Decode(payload.ctB64)
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct))
  return JSON.parse(TEXT_D.decode(pt))
}

export async function encryptBytes(key, bytes) {
  const iv = randomBytes(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes))
  return { ivB64: b64Encode(iv), ctB64: b64Encode(ct) }
}

export async function decryptBytes(key, payload) {
  const iv = b64Decode(payload.ivB64)
  const ct = b64Decode(payload.ctB64)
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct))
  return pt
}

