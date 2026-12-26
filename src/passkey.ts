// Passkeys for the Locker, through the WebAuthn PRF extension. A passkey is
// created per Locker "slot": its user handle is a random slot id, and its PRF
// output (evaluated on a fixed salt) wraps the Locker secret. The relay keeps
// the wrapped secret under the slot id. On a new device, signing in with the
// passkey (synced by iCloud Keychain or Google Password Manager) returns the
// slot id and the same PRF output, which unwraps the secret.
//
// The relay never verifies an assertion and needs no challenge from a server:
// a wrapped secret is useless without the authenticator that made it.

import { Option } from 'effect'

import { decodeBytes, encodeBytes } from './shared/base64url'
import { PRF_SALT, randomBytes } from './shared/lockerCrypto'

export class PasskeyError extends Error {}

interface PrfOutput {
  readonly first?: BufferSource
}

interface PrfExtensionResults {
  readonly prf?: { readonly enabled?: boolean; readonly results?: PrfOutput }
}

const toBytes = (
  source: BufferSource | undefined,
): Option.Option<Uint8Array> =>
  source === undefined
    ? Option.none()
    : Option.some(
        source instanceof ArrayBuffer
          ? new Uint8Array(source)
          : new Uint8Array(source.buffer, source.byteOffset, source.byteLength),
      )

const prfOutputOf = (
  credential: PublicKeyCredential,
): Option.Option<Uint8Array> => {
  const results: PrfExtensionResults = credential.getClientExtensionResults()
  return toBytes(results.prf?.results?.first)
}

const prfEnabledOn = (credential: PublicKeyCredential): boolean => {
  const results: PrfExtensionResults = credential.getClientExtensionResults()
  return results.prf?.enabled === true || Option.isSome(prfOutputOf(credential))
}

const bufferOf = (bytes: Uint8Array): ArrayBuffer =>
  new Uint8Array(bytes).buffer

const prfInputs = { prf: { eval: { first: bufferOf(PRF_SALT) } } }

export const isPasskeySupported = (): boolean =>
  typeof window !== 'undefined' &&
  'PublicKeyCredential' in window &&
  typeof navigator.credentials?.create === 'function'

const describe = (error: unknown): PasskeyError =>
  error instanceof PasskeyError
    ? error
    : error instanceof DOMException && error.name === 'NotAllowedError'
      ? new PasskeyError('The passkey prompt was closed.')
      : error instanceof DOMException && error.name === 'InvalidStateError'
        ? new PasskeyError('This device already has a passkey for this Locker.')
        : new PasskeyError('Passkeys aren’t available here.')

const isPublicKeyCredential = (
  credential: Credential | null,
): credential is PublicKeyCredential =>
  credential !== null && credential.type === 'public-key'

const assertWith = async (
  allowCredentials: ReadonlyArray<PublicKeyCredentialDescriptor>,
): Promise<PublicKeyCredential> => {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: bufferOf(randomBytes(32)),
      rpId: window.location.hostname,
      userVerification: 'required',
      allowCredentials: [...allowCredentials],
      extensions: prfInputs,
    },
  })
  if (!isPublicKeyCredential(credential)) {
    throw new PasskeyError('No passkey was chosen.')
  }
  return credential
}

export interface CreatedPasskey {
  readonly slotId: string
  readonly prfOutput: Uint8Array
}

// Makes a passkey for a new slot and returns its PRF output. Some
// authenticators only evaluate PRF on sign-in, so when creation doesn't
// return it, one immediate sign-in with the new passkey does.
export const createPasskey = async (): Promise<CreatedPasskey> => {
  try {
    const slot = randomBytes(16)
    const created = await navigator.credentials.create({
      publicKey: {
        challenge: bufferOf(randomBytes(32)),
        rp: { id: window.location.hostname, name: 'Audetic Tapes' },
        user: {
          id: bufferOf(slot),
          name: 'Audetic Tapes Locker',
          displayName: 'Audetic Tapes Locker',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        extensions: prfInputs,
      },
    })
    if (!isPublicKeyCredential(created)) {
      throw new PasskeyError('No passkey was made.')
    }
    if (!prfEnabledOn(created)) {
      throw new PasskeyError(
        'This passkey can’t protect a Locker (no PRF support). Use the Locker card or pair with a QR code instead.',
      )
    }
    const prfOutput = await Option.match(prfOutputOf(created), {
      onSome: output => Promise.resolve(output),
      onNone: async () => {
        const asserted = await assertWith([
          { type: 'public-key', id: created.rawId },
        ])
        return Option.getOrThrowWith(
          prfOutputOf(asserted),
          () =>
            new PasskeyError('The passkey gave no key to protect the Locker.'),
        )
      },
    })
    return { slotId: encodeBytes(slot), prfOutput }
  } catch (error) {
    throw describe(error)
  }
}

export interface PasskeySignIn {
  readonly slotId: string
  readonly prfOutput: Uint8Array
}

// Signs in with any Tapes passkey on this device or synced to it.
export const signInWithPasskey = async (): Promise<PasskeySignIn> => {
  try {
    const credential = await assertWith([])
    const response = credential.response
    const userHandle =
      response instanceof AuthenticatorAssertionResponse
        ? response.userHandle
        : null
    const maybeSlot = Option.flatMap(toBytes(userHandle ?? undefined), bytes =>
      decodeBytes(encodeBytes(bytes)),
    )
    const prfOutput = prfOutputOf(credential)
    if (Option.isNone(maybeSlot) || Option.isNone(prfOutput)) {
      throw new PasskeyError('This passkey can’t open a Locker.')
    }
    return { slotId: encodeBytes(maybeSlot.value), prfOutput: prfOutput.value }
  } catch (error) {
    throw describe(error)
  }
}
