// Base64url without padding, for URL fragments, relay paths and key material.
// Works the same in browsers, the Worker and Node.

import { Array, Option } from 'effect'

export const encodeBytes = (bytes: Uint8Array): string =>
  btoa(Array.join(Array.map(Array.fromIterable(bytes), byteToChar), ''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')

const byteToChar = (byte: number): string =>
  globalThis.String.fromCharCode(byte)

const BASE64URL = /^[A-Za-z0-9_-]*$/

export const decodeBytes = (text: string): Option.Option<Uint8Array> => {
  if (!BASE64URL.test(text) || text.length % 4 === 1) {
    return Option.none()
  }
  const standard = text.replaceAll('-', '+').replaceAll('_', '/')
  const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, '=')
  return Option.liftThrowable(() =>
    Uint8Array.from(atob(padded), char => char.charCodeAt(0)),
  )()
}

export const encodeText = (text: string): string =>
  encodeBytes(new TextEncoder().encode(text))

export const decodeText = (code: string): Option.Option<string> =>
  Option.flatMap(
    decodeBytes(code),
    Option.liftThrowable(bytes =>
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    ),
  )
