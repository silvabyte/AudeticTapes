// The Locker relay: a mailbox of encrypted shelf batches per Locker. It stores
// ciphertext it cannot read, under ids it cannot link to a person. The wire
// protocol is in ../shared/locker.ts; this file serves it from D1.
//
// It answers with `Access-Control-Allow-Origin: *`: nothing here rides on
// cookies (every write carries a bearer token the fan's device derived), and
// an open relay lets the native shells and other Tapes clients use it.

import { Option, Schema } from 'effect'

import {
  type BatchPage,
  CreateLocker,
  LOCKER_API,
  LOCKER_ID_PATTERN,
  MAX_BATCHES_PER_READ,
  MAX_BATCH_BYTES,
  MAX_LOCKER_BYTES,
  MAX_SLOTS,
  MAX_WRITES_PER_WINDOW,
  PROTOCOL_VERSION,
  PutSlot,
  PutSnapshot,
  SEQ_PATTERN,
  SHORT_ID_PATTERN,
  Sealed,
  WRITE_WINDOW_MS,
} from '../shared/locker'
import { sha256 } from '../shared/lockerCrypto'

export const SOFTWARE_NAME = 'audetic-tapes'

export interface RelayContext {
  readonly db: D1Database
  readonly version: string
  readonly now: () => number
}

// RESPONSES

const corsHeaders: Readonly<Record<string, string>> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type',
  'access-control-max-age': '86400',
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })

const failure = (status: number, error: string): Response =>
  json(status, { error })

export const preflight = (): Response =>
  new Response(null, { status: 204, headers: corsHeaders })

// REQUEST HELPERS

const readJson = async <A>(
  request: Request,
  schema: Schema.Codec<A, unknown>,
  maxBytes: number,
): Promise<Option.Option<A>> => {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > maxBytes) {
    return Option.none()
  }
  const text = await request.text().catch(() => '')
  if (text.length > maxBytes) {
    return Option.none()
  }
  return Schema.decodeOption(Schema.fromJsonString(schema))(text)
}

const bearerToken = (request: Request): Option.Option<string> => {
  const match = /^Bearer ([A-Za-z0-9_-]{16,128})$/.exec(
    request.headers.get('authorization') ?? '',
  )
  return Option.fromNullishOr(match?.[1])
}

const constantTimeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) {
    return false
  }
  const difference = Array.from(a).reduce(
    (acc, char, index) => acc | (char.charCodeAt(0) ^ b.charCodeAt(index)),
    0,
  )
  return difference === 0
}

// STORE

interface LockerRow {
  readonly id: string
  readonly token_hash: string
  readonly window_started_at: number
  readonly window_writes: number
  readonly snapshot: string | null
  readonly snapshot_covers: number
}

const findLocker = (db: D1Database, lockerId: string) =>
  db
    .prepare(
      'SELECT id, token_hash, window_started_at, window_writes, snapshot, snapshot_covers FROM lockers WHERE id = ?',
    )
    .bind(lockerId)
    .first<LockerRow>()

const usedBytes = async (
  db: D1Database,
  locker: LockerRow,
): Promise<number> => {
  const batches = await db
    .prepare(
      'SELECT COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM batches WHERE locker_id = ?',
    )
    .bind(locker.id)
    .first<{ bytes: number }>()
  const slots = await db
    .prepare(
      'SELECT COALESCE(SUM(LENGTH(wrapped)), 0) AS bytes FROM slots WHERE locker_id = ?',
    )
    .bind(locker.id)
    .first<{ bytes: number }>()
  return (
    (batches?.bytes ?? 0) + (slots?.bytes ?? 0) + (locker.snapshot?.length ?? 0)
  )
}

type Authorized =
  | { readonly ok: true; readonly locker: LockerRow }
  | { readonly ok: false; readonly response: Response }

const authorize = async (
  context: RelayContext,
  request: Request,
  lockerId: string,
): Promise<Authorized> => {
  const maybeToken = bearerToken(request)
  if (Option.isNone(maybeToken)) {
    return { ok: false, response: failure(401, 'Missing write token.') }
  }
  const locker = await findLocker(context.db, lockerId)
  const presented = await sha256(maybeToken.value)
  // NOTE: An unknown locker and a wrong token answer the same, so the relay
  // never confirms which lockers exist.
  if (locker === null || !constantTimeEqual(presented, locker.token_hash)) {
    return { ok: false, response: failure(403, 'Not your locker.') }
  }
  return { ok: true, locker }
}

// Counts one write against the locker's window. False once it's used up.
const takeWrite = async (
  context: RelayContext,
  locker: LockerRow,
): Promise<boolean> => {
  const now = context.now()
  const isNewWindow = now - locker.window_started_at >= WRITE_WINDOW_MS
  const writes = isNewWindow ? 0 : locker.window_writes
  if (writes >= MAX_WRITES_PER_WINDOW) {
    return false
  }
  await context.db
    .prepare(
      'UPDATE lockers SET window_started_at = ?, window_writes = ? WHERE id = ?',
    )
    .bind(isNewWindow ? now : locker.window_started_at, writes + 1, locker.id)
    .run()
  return true
}

const tooManyWrites = (): Response =>
  failure(429, 'Too many writes. Try again in a few minutes.')

const lockerFull = (): Response =>
  failure(
    507,
    `This locker is full (${MAX_LOCKER_BYTES / 1024 / 1024} MB). Compact it with a snapshot.`,
  )

// HANDLERS

const createLocker = async (
  context: RelayContext,
  request: Request,
  lockerId: string,
): Promise<Response> => {
  const maybeBody = await readJson(request, CreateLocker, 1024)
  if (
    Option.isNone(maybeBody) ||
    !LOCKER_ID_PATTERN.test(maybeBody.value.tokenHash)
  ) {
    return failure(400, 'Send {"tokenHash": "<base64url SHA-256>"}.')
  }
  const existing = await findLocker(context.db, lockerId)
  if (existing !== null) {
    return constantTimeEqual(existing.token_hash, maybeBody.value.tokenHash)
      ? json(200, { lockerId })
      : failure(409, 'That locker id is taken.')
  }
  await context.db
    .prepare(
      'INSERT INTO lockers (id, token_hash, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING',
    )
    .bind(lockerId, maybeBody.value.tokenHash, context.now())
    .run()
  return json(201, { lockerId })
}

const deleteLocker = async (
  context: RelayContext,
  locker: LockerRow,
): Promise<Response> => {
  await context.db.batch([
    context.db
      .prepare('DELETE FROM batches WHERE locker_id = ?')
      .bind(locker.id),
    context.db.prepare('DELETE FROM slots WHERE locker_id = ?').bind(locker.id),
    context.db.prepare('DELETE FROM lockers WHERE id = ?').bind(locker.id),
  ])
  return new Response(null, { status: 204, headers: corsHeaders })
}

const putBatch = async (
  context: RelayContext,
  request: Request,
  locker: LockerRow,
  device: string,
  seq: number,
): Promise<Response> => {
  const maybeBody = await readJson(request, Sealed, MAX_BATCH_BYTES + 1024)
  if (
    Option.isNone(maybeBody) ||
    maybeBody.value.data.length > MAX_BATCH_BYTES
  ) {
    return failure(
      413,
      `A batch must be JSON {"data"} under ${MAX_BATCH_BYTES} bytes.`,
    )
  }
  const data = maybeBody.value.data
  const existing = await context.db
    .prepare(
      'SELECT cursor, data FROM batches WHERE locker_id = ? AND device = ? AND seq = ?',
    )
    .bind(locker.id, device, seq)
    .first<{ cursor: number; data: string }>()
  if (existing !== null) {
    return existing.data === data
      ? json(200, { cursor: existing.cursor })
      : failure(409, 'That batch number is already used by different data.')
  }
  if ((await usedBytes(context.db, locker)) + data.length > MAX_LOCKER_BYTES) {
    return lockerFull()
  }
  if (!(await takeWrite(context, locker))) {
    return tooManyWrites()
  }
  const inserted = await context.db
    .prepare(
      'INSERT INTO batches (locker_id, device, seq, data) VALUES (?, ?, ?, ?) RETURNING cursor',
    )
    .bind(locker.id, device, seq, data)
    .first<{ cursor: number }>()
  return json(201, { cursor: inserted?.cursor ?? 0 })
}

const listBatches = async (
  context: RelayContext,
  locker: LockerRow,
  after: number,
): Promise<Response> => {
  const isBehindSnapshot =
    locker.snapshot !== null && after < locker.snapshot_covers
  const from = isBehindSnapshot ? locker.snapshot_covers : after
  const { results } = await context.db
    .prepare(
      'SELECT cursor, device, seq, data FROM batches WHERE locker_id = ? AND cursor > ? ORDER BY cursor LIMIT ?',
    )
    .bind(locker.id, from, MAX_BATCHES_PER_READ + 1)
    .all<{ cursor: number; device: string; seq: number; data: string }>()
  const batches = results.slice(0, MAX_BATCHES_PER_READ)
  const last = batches[batches.length - 1]
  const page: BatchPage = {
    snapshot:
      isBehindSnapshot && locker.snapshot !== null
        ? { data: locker.snapshot, covers: locker.snapshot_covers }
        : null,
    batches,
    cursor: last?.cursor ?? from,
    more: results.length > MAX_BATCHES_PER_READ,
    usedBytes: await usedBytes(context.db, locker),
  }
  return json(200, page)
}

const putSnapshot = async (
  context: RelayContext,
  request: Request,
  locker: LockerRow,
): Promise<Response> => {
  const maybeBody = await readJson(request, PutSnapshot, MAX_LOCKER_BYTES)
  if (Option.isNone(maybeBody)) {
    return failure(400, 'Send {"data", "covers"}.')
  }
  const { data, covers } = maybeBody.value
  if (!Number.isSafeInteger(covers) || covers < locker.snapshot_covers) {
    return failure(409, 'A newer snapshot is already stored.')
  }
  const newest = await context.db
    .prepare(
      'SELECT COALESCE(MAX(cursor), 0) AS cursor FROM batches WHERE locker_id = ?',
    )
    .bind(locker.id)
    .first<{ cursor: number }>()
  if (covers > Math.max(newest?.cursor ?? 0, locker.snapshot_covers)) {
    return failure(400, 'The snapshot covers batches the relay has not seen.')
  }
  if (!(await takeWrite(context, locker))) {
    return tooManyWrites()
  }
  await context.db.batch([
    context.db
      .prepare(
        'UPDATE lockers SET snapshot = ?, snapshot_covers = ? WHERE id = ?',
      )
      .bind(data, covers, locker.id),
    context.db
      .prepare('DELETE FROM batches WHERE locker_id = ? AND cursor <= ?')
      .bind(locker.id, covers),
  ])
  return json(200, { covers })
}

const putSlot = async (
  context: RelayContext,
  request: Request,
  locker: LockerRow,
  slotId: string,
): Promise<Response> => {
  const maybeBody = await readJson(request, PutSlot, 4096)
  if (Option.isNone(maybeBody)) {
    return failure(400, 'Send {"wrapped"}.')
  }
  const owner = await context.db
    .prepare('SELECT locker_id FROM slots WHERE id = ?')
    .bind(slotId)
    .first<{ locker_id: string }>()
  if (owner !== null && owner.locker_id !== locker.id) {
    return failure(409, 'That slot id is taken.')
  }
  const count = await context.db
    .prepare('SELECT COUNT(*) AS count FROM slots WHERE locker_id = ?')
    .bind(locker.id)
    .first<{ count: number }>()
  if (owner === null && (count?.count ?? 0) >= MAX_SLOTS) {
    return failure(409, `A locker holds at most ${MAX_SLOTS} passkeys.`)
  }
  if (!(await takeWrite(context, locker))) {
    return tooManyWrites()
  }
  await context.db
    .prepare(
      'INSERT INTO slots (id, locker_id, wrapped, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET wrapped = excluded.wrapped',
    )
    .bind(slotId, locker.id, maybeBody.value.wrapped, context.now())
    .run()
  return json(200, { slotId })
}

const deleteSlot = async (
  context: RelayContext,
  locker: LockerRow,
  slotId: string,
): Promise<Response> => {
  await context.db
    .prepare('DELETE FROM slots WHERE id = ? AND locker_id = ?')
    .bind(slotId, locker.id)
    .run()
  return new Response(null, { status: 204, headers: corsHeaders })
}

const getSlot = async (
  context: RelayContext,
  slotId: string,
): Promise<Response> => {
  const slot = await context.db
    .prepare('SELECT locker_id, wrapped FROM slots WHERE id = ?')
    .bind(slotId)
    .first<{ locker_id: string; wrapped: string }>()
  return slot === null
    ? failure(404, 'No locker uses this passkey.')
    : json(200, { lockerId: slot.locker_id, wrapped: slot.wrapped })
}

// ROUTING

const LOCKER_ROUTE = new RegExp(
  `^${LOCKER_API}/lockers/([A-Za-z0-9_-]{43})(?:/(batches|snapshot|slots)(?:/([^/]+))?(?:/([^/]+))?)?$`,
)
const SLOT_ROUTE = new RegExp(`^${LOCKER_API}/slots/([A-Za-z0-9_-]{22})$`)

export const isRelayPath = (pathname: string): boolean =>
  pathname === '/l' || pathname.startsWith('/l/')

export const handleRelay = async (
  context: RelayContext,
  request: Request,
): Promise<Response> => {
  const url = new URL(request.url)
  const method = request.method
  if (method === 'OPTIONS') {
    return preflight()
  }
  if (url.pathname === `${LOCKER_API}/health` && method === 'GET') {
    return json(200, {
      ok: true,
      protocol: PROTOCOL_VERSION,
      software: SOFTWARE_NAME,
      version: context.version,
    })
  }
  const slotMatch = SLOT_ROUTE.exec(url.pathname)
  if (slotMatch !== null && method === 'GET') {
    return getSlot(context, slotMatch[1] ?? '')
  }
  const match = LOCKER_ROUTE.exec(url.pathname)
  if (match === null) {
    return failure(404, 'Not a Locker relay path.')
  }
  const [, lockerId = '', resource, first, second] = match

  if (resource === undefined) {
    if (method === 'PUT') {
      return createLocker(context, request, lockerId)
    }
    if (method !== 'DELETE') {
      return failure(405, 'Use PUT or DELETE.')
    }
  }

  const authorized = await authorize(context, request, lockerId)
  if (!authorized.ok) {
    return authorized.response
  }
  const locker = authorized.locker

  if (resource === undefined) {
    return deleteLocker(context, locker)
  }
  if (resource === 'batches') {
    if (method === 'GET' && first === undefined) {
      const after = url.searchParams.get('after') ?? '0'
      return SEQ_PATTERN.test(after)
        ? listBatches(context, locker, Number(after))
        : failure(400, 'after must be a cursor number.')
    }
    if (
      method === 'PUT' &&
      first !== undefined &&
      second !== undefined &&
      SHORT_ID_PATTERN.test(first) &&
      SEQ_PATTERN.test(second)
    ) {
      return putBatch(context, request, locker, first, Number(second))
    }
    return failure(400, 'Use GET batches?after=n or PUT batches/:device/:seq.')
  }
  if (resource === 'snapshot' && method === 'PUT' && first === undefined) {
    return putSnapshot(context, request, locker)
  }
  if (resource === 'slots' && first !== undefined && second === undefined) {
    if (!SHORT_ID_PATTERN.test(first)) {
      return failure(400, 'Bad slot id.')
    }
    if (method === 'PUT') {
      return putSlot(context, request, locker, first)
    }
    if (method === 'DELETE') {
      return deleteSlot(context, locker, first)
    }
  }
  return failure(405, 'Method not allowed here.')
}
