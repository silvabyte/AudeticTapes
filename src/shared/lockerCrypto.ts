// The Locker's keys, all derived from one random 256-bit secret S that only
// the fan's devices hold (WebCrypto, so it runs in browsers, WKWebView,
// Android WebView, the Worker and Node alike):
//
//   lockerId   = HKDF(S, "id")     the opaque mailbox name on the relay
//   writeToken = HKDF(S, "write")  the relay stores only SHA-256(writeToken)
//   encKey     = HKDF(S, "enc")    AES-256-GCM for every op batch
//
// S reaches a new device by a passkey (its PRF output wraps S), by scanning a
// pairing QR, or from the printed Locker card (the recovery code below).

import { Array, Option, String, pipe } from 'effect'

import { decodeBytes, encodeBytes } from './base64url'

export const SECRET_BYTES = 32

const INFO_PREFIX = 'audetic-tapes/locker/v1/'
const SALT = new TextEncoder().encode('audetic-tapes')
// The fixed PRF input every Tapes passkey is evaluated with.
export const PRF_SALT = new TextEncoder().encode('audetic-tapes/locker/v1/prf')

const subtle = (): SubtleCrypto => crypto.subtle

const bufferOf = (bytes: Uint8Array): ArrayBuffer =>
  new Uint8Array(bytes).buffer

// Only ever called from Command execution, resource acquisition and the
// Worker, never while deciding what to do: keys must come from the platform
// CSPRNG directly.
export const randomBytes = (length: number): Uint8Array =>
  // oxlint-disable-next-line foldkit/no-impure-call-at-decision-time -- see above
  crypto.getRandomValues(new Uint8Array(length))

const hkdfBits = async (
  secret: Uint8Array,
  label: string,
  bits: number,
): Promise<Uint8Array> => {
  const base = await subtle().importKey(
    'raw',
    bufferOf(secret),
    'HKDF',
    false,
    ['deriveBits'],
  )
  return new Uint8Array(
    await subtle().deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: bufferOf(SALT),
        info: bufferOf(new TextEncoder().encode(`${INFO_PREFIX}${label}`)),
      },
      base,
      bits,
    ),
  )
}

const aesKey = async (secret: Uint8Array, label: string): Promise<CryptoKey> =>
  subtle().importKey(
    'raw',
    bufferOf(await hkdfBits(secret, label, 256)),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  )

export interface LockerKeys {
  readonly lockerId: string
  readonly writeToken: string
  readonly encKey: CryptoKey
}

export const deriveKeys = async (secret: Uint8Array): Promise<LockerKeys> => ({
  lockerId: encodeBytes(await hkdfBits(secret, 'id', 256)),
  writeToken: encodeBytes(await hkdfBits(secret, 'write', 256)),
  encKey: await aesKey(secret, 'enc'),
})

export const sha256 = async (text: string): Promise<string> =>
  encodeBytes(
    new Uint8Array(
      await subtle().digest(
        'SHA-256',
        bufferOf(new TextEncoder().encode(text)),
      ),
    ),
  )

export const tokenHash = sha256

const IV_BYTES = 12

const sealBytes = async (
  key: CryptoKey,
  plaintext: Uint8Array,
  context: string,
): Promise<string> => {
  const iv = randomBytes(IV_BYTES)
  const ciphertext = new Uint8Array(
    await subtle().encrypt(
      {
        name: 'AES-GCM',
        iv: bufferOf(iv),
        additionalData: bufferOf(new TextEncoder().encode(context)),
      },
      key,
      bufferOf(plaintext),
    ),
  )
  const sealed = new Uint8Array(IV_BYTES + ciphertext.byteLength)
  sealed.set(iv, 0)
  sealed.set(ciphertext, IV_BYTES)
  return encodeBytes(sealed)
}

const openBytes = async (
  key: CryptoKey,
  data: string,
  context: string,
): Promise<Option.Option<Uint8Array>> => {
  const maybeSealed = Option.filter(
    decodeBytes(data),
    bytes => bytes.byteLength > IV_BYTES,
  )
  if (Option.isNone(maybeSealed)) {
    return Option.none()
  }
  const sealed = maybeSealed.value
  return subtle()
    .decrypt(
      {
        name: 'AES-GCM',
        iv: bufferOf(sealed.slice(0, IV_BYTES)),
        additionalData: bufferOf(new TextEncoder().encode(context)),
      },
      key,
      bufferOf(sealed.slice(IV_BYTES)),
    )
    .then(
      plain => Option.some(new Uint8Array(plain)),
      () => Option.none(),
    )
}

// A batch or snapshot, bound to its Locker so ciphertext can't be replayed
// into another one.
export const seal = (keys: LockerKeys, plaintext: string): Promise<string> =>
  sealBytes(keys.encKey, new TextEncoder().encode(plaintext), keys.lockerId)

export const open = async (
  keys: LockerKeys,
  data: string,
): Promise<Option.Option<string>> =>
  Option.map(await openBytes(keys.encKey, data, keys.lockerId), bytes =>
    new TextDecoder().decode(bytes),
  )

// PASSKEY WRAP: the PRF output of a passkey wraps S for one slot.

const wrapKey = (prfOutput: Uint8Array): Promise<CryptoKey> =>
  aesKey(prfOutput, 'wrap')

export const wrapSecret = async (
  prfOutput: Uint8Array,
  secret: Uint8Array,
  slotId: string,
): Promise<string> => sealBytes(await wrapKey(prfOutput), secret, slotId)

export const unwrapSecret = async (
  prfOutput: Uint8Array,
  wrapped: string,
  slotId: string,
): Promise<Option.Option<Uint8Array>> =>
  Option.filter(
    await openBytes(await wrapKey(prfOutput), wrapped, slotId),
    bytes => bytes.byteLength === SECRET_BYTES,
  )

// RECOVERY CODE: Crockford base32 of S plus one check symbol, in groups of
// four, for the printed Locker card. 52 + 1 symbols. Reading it back forgives
// case, spaces, dashes and the usual look-alikes (O→0, I/L→1).

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CHECK_ALPHABET = `${ALPHABET}*~$=U`

const toBits = (bytes: Uint8Array): string =>
  Array.join(
    Array.map(Array.fromIterable(bytes), byte =>
      byte.toString(2).padStart(8, '0'),
    ),
    '',
  )

const checkSymbol = (bytes: Uint8Array): string => {
  const remainder = Array.reduce(
    Array.fromIterable(bytes),
    0,
    (sum, byte) => (sum * 256 + byte) % 37,
  )
  return CHECK_ALPHABET[remainder] ?? '0'
}

export const toRecoveryCode = (secret: Uint8Array): string => {
  const bits = toBits(secret)
  const padded = bits.padEnd(Math.ceil(bits.length / 5) * 5, '0')
  const symbols = Array.join(
    Array.map(
      Array.chunksOf(Array.fromIterable(padded), 5),
      chunk => ALPHABET[Number.parseInt(Array.join(chunk, ''), 2)] ?? '0',
    ),
    '',
  )
  const withCheck = `${symbols}${checkSymbol(secret)}`
  return Array.join(
    Array.map(Array.chunksOf(Array.fromIterable(withCheck), 4), group =>
      Array.join(group, ''),
    ),
    '-',
  )
}

const normalizeSymbol = (char: string): string =>
  char === 'O' ? '0' : char === 'I' || char === 'L' ? '1' : char

export const fromRecoveryCode = (code: string): Option.Option<Uint8Array> => {
  const symbols = pipe(
    code.toUpperCase().replace(/[\s-]/g, ''),
    String.split(''),
    Array.map(normalizeSymbol),
  )
  const expectedLength = Math.ceil((SECRET_BYTES * 8) / 5) + 1
  if (symbols.length !== expectedLength) {
    return Option.none()
  }
  const body = symbols.slice(0, -1)
  const check = symbols[symbols.length - 1]
  const values = Array.map(body, symbol => ALPHABET.indexOf(symbol))
  if (Array.some(values, value => value < 0)) {
    return Option.none()
  }
  const bits = Array.join(
    Array.map(values, value => value.toString(2).padStart(5, '0')),
    '',
  )
  const secret = Uint8Array.from(
    Array.map(
      Array.chunksOf(Array.fromIterable(bits.slice(0, SECRET_BYTES * 8)), 8),
      chunk => Number.parseInt(Array.join(chunk, ''), 2),
    ),
  )
  return checkSymbol(secret) === check ? Option.some(secret) : Option.none()
}

// PAIRING: the link a signed-in device shows as a QR. The secret rides in the
// fragment, which browsers never send to a server; scanning it with a phone
// camera opens Tapes straight onto "join this Locker".

export const PAIR_PARAM = 'pair'

export const pairingFragment = (secret: Uint8Array): string =>
  `${PAIR_PARAM}=${encodeBytes(secret)}`

export const secretFromPairing = (
  fragment: string,
): Option.Option<Uint8Array> => {
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  return Option.filter(
    Option.flatMap(Option.fromNullOr(params.get(PAIR_PARAM)), decodeBytes),
    bytes => bytes.byteLength === SECRET_BYTES,
  )
}

export const encodeSecret = encodeBytes
export const decodeSecret = (text: string): Option.Option<Uint8Array> =>
  Option.filter(decodeBytes(text), bytes => bytes.byteLength === SECRET_BYTES)
