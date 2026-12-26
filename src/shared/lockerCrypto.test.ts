import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  deriveKeys,
  fromRecoveryCode,
  open,
  pairingFragment,
  randomBytes,
  seal,
  secretFromPairing,
  toRecoveryCode,
  unwrapSecret,
  wrapSecret,
} from './lockerCrypto'

const secret = Uint8Array.from({ length: 32 }, (_, index) => index * 7)

describe('locker keys', () => {
  it('derive the same ids on every device', async () => {
    const a = await deriveKeys(secret)
    const b = await deriveKeys(Uint8Array.from(secret))
    expect(a.lockerId).toBe(b.lockerId)
    expect(a.writeToken).toBe(b.writeToken)
    expect(a.lockerId).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a.lockerId).not.toBe(a.writeToken)
  })

  it('seal batches only that locker can open', async () => {
    const keys = await deriveKeys(secret)
    const other = await deriveKeys(randomBytes(32))
    const sealed = await seal(keys, '[{"key":"follow x"}]')
    expect(sealed).not.toContain('follow')
    expect(await open(keys, sealed)).toEqual(
      Option.some('[{"key":"follow x"}]'),
    )
    expect(await open(other, sealed)).toEqual(Option.none())
    expect(await open(keys, `${sealed.slice(0, -2)}AA`)).toEqual(Option.none())
  })

  it('wrap the secret for one passkey slot', async () => {
    const prf = randomBytes(32)
    const wrapped = await wrapSecret(prf, secret, 'slot-a')
    expect(await unwrapSecret(prf, wrapped, 'slot-a')).toEqual(
      Option.some(secret),
    )
    expect(await unwrapSecret(prf, wrapped, 'slot-b')).toEqual(Option.none())
    expect(await unwrapSecret(randomBytes(32), wrapped, 'slot-a')).toEqual(
      Option.none(),
    )
  })
})

describe('the locker card', () => {
  it('round-trips the recovery code, forgiving how people type', () => {
    const code = toRecoveryCode(secret)
    expect(code).toMatch(/^([0-9A-Z*~$=]{4}-){13}[0-9A-Z*~$=]$/)
    expect(fromRecoveryCode(code)).toEqual(Option.some(secret))
    expect(fromRecoveryCode(code.toLowerCase().replaceAll('-', ' '))).toEqual(
      Option.some(secret),
    )
  })

  it('catches a mistyped symbol', () => {
    const code = toRecoveryCode(secret)
    const typo = `${code[0] === 'A' ? 'B' : 'A'}${code.slice(1)}`
    expect(fromRecoveryCode(typo)).toEqual(Option.none())
    expect(fromRecoveryCode('too short')).toEqual(Option.none())
  })

  it('carries the secret in a pairing link fragment', () => {
    expect(secretFromPairing(`#${pairingFragment(secret)}`)).toEqual(
      Option.some(secret),
    )
    expect(secretFromPairing('#pair=short')).toEqual(Option.none())
  })
})
