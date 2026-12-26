// @vitest-environment node

import { Option, Schema } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import { encodeBytes } from '../shared/base64url'
import {
  BatchPage,
  MAX_SLOTS,
  MAX_WRITES_PER_WINDOW,
  Slot,
  batchPath,
  batchesPath,
  healthPath,
  lockerPath,
  lockerSlotPath,
  slotPath,
  snapshotPath,
} from '../shared/locker'
import {
  deriveKeys,
  open,
  randomBytes,
  seal,
  tokenHash,
  unwrapSecret,
  wrapSecret,
} from '../shared/lockerCrypto'
import { type WorkerEnv } from './env'
import { route } from './index'
import { fakeAssets, fakeD1 } from './testWorker'

const ORIGIN = 'https://tapes.audetic.link'

let env: WorkerEnv
let clock = 1_000

const call = (
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
) =>
  route(
    new Request(`${ORIGIN}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.token === undefined
          ? {}
          : { authorization: `Bearer ${init.token}` }),
        ...(init.body === undefined
          ? {}
          : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    env,
    () => clock,
  )

const newLocker = async () => {
  const secret = randomBytes(32)
  const keys = await deriveKeys(secret)
  const created = await call(lockerPath(keys.lockerId), {
    method: 'PUT',
    body: { tokenHash: await tokenHash(keys.writeToken) },
  })
  expect(created.status).toBe(201)
  return { secret, keys }
}

const device = encodeBytes(randomBytes(16))

const Cursor = Schema.Struct({ cursor: Schema.Number })

const readPage = async (response: Promise<Response>) =>
  Schema.decodeUnknownSync(BatchPage)(await (await response).json())
const readCursor = async (response: Promise<Response> | Response) =>
  Schema.decodeUnknownSync(Cursor)(await (await response).json()).cursor
const readSlot = async (response: Promise<Response>) =>
  Schema.decodeUnknownSync(Slot)(await (await response).json())

beforeEach(() => {
  env = { ASSETS: fakeAssets, DB: fakeD1() }
  clock = 1_000
})

describe('the relay', () => {
  it('says what it is', async () => {
    const response = await call(healthPath)
    expect(await response.json()).toMatchObject({
      ok: true,
      protocol: 1,
      software: 'audetic-tapes',
    })
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('syncs encrypted batches between devices', async () => {
    const { keys } = await newLocker()
    const data = await seal(keys, '[{"key":"follow https://wrens.example"}]')
    const put = await call(batchPath(keys.lockerId, device, 1), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data },
    })
    expect(put.status).toBe(201)

    const page = await readPage(
      call(batchesPath(keys.lockerId, 0), { token: keys.writeToken }),
    )
    expect(page).toMatchObject({ snapshot: null, more: false })
    expect(page.batches).toHaveLength(1)
    expect(await open(keys, page.batches[0]?.data ?? '')).toEqual(
      Option.some('[{"key":"follow https://wrens.example"}]'),
    )

    const later = await readPage(
      call(batchesPath(keys.lockerId, page.cursor), { token: keys.writeToken }),
    )
    expect(later.batches).toEqual([])
    expect(later.cursor).toBe(page.cursor)
  })

  it('stores nothing it can read', async () => {
    const { keys } = await newLocker()
    const data = await seal(keys, 'follow https://wrens.example')
    await call(batchPath(keys.lockerId, device, 1), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data },
    })
    const rows = await env.DB.prepare('SELECT * FROM batches').all()
    const lockers = await env.DB.prepare('SELECT * FROM lockers').all()
    const everything = JSON.stringify([rows.results, lockers.results])
    expect(everything).not.toContain('wrens')
    expect(everything).not.toContain(keys.writeToken)
  })

  it('accepts a retried batch and refuses a different one under the same number', async () => {
    const { keys } = await newLocker()
    const data = await seal(keys, 'a')
    const path = batchPath(keys.lockerId, device, 7)
    const first = await call(path, {
      method: 'PUT',
      token: keys.writeToken,
      body: { data },
    })
    const retry = await call(path, {
      method: 'PUT',
      token: keys.writeToken,
      body: { data },
    })
    expect(first.status).toBe(201)
    expect(retry.status).toBe(200)
    expect(await retry.json()).toEqual(await first.json())
    const clash = await call(path, {
      method: 'PUT',
      token: keys.writeToken,
      body: { data: await seal(keys, 'b') },
    })
    expect(clash.status).toBe(409)
  })

  it('refuses the wrong token, and answers an unknown locker the same way', async () => {
    const { keys } = await newLocker()
    const other = await deriveKeys(randomBytes(32))
    const wrongToken = await call(batchesPath(keys.lockerId, 0), {
      token: other.writeToken,
    })
    const unknown = await call(batchesPath(other.lockerId, 0), {
      token: other.writeToken,
    })
    const none = await call(batchesPath(keys.lockerId, 0))
    expect(wrongToken.status).toBe(403)
    expect(unknown.status).toBe(403)
    expect(none.status).toBe(401)
  })

  it('keeps a locker id with the token that claimed it', async () => {
    const { keys } = await newLocker()
    const again = await call(lockerPath(keys.lockerId), {
      method: 'PUT',
      body: { tokenHash: await tokenHash(keys.writeToken) },
    })
    const hijack = await call(lockerPath(keys.lockerId), {
      method: 'PUT',
      body: { tokenHash: await tokenHash('someone-elses-token-xx') },
    })
    expect(again.status).toBe(200)
    expect(hijack.status).toBe(409)
  })

  it('compacts into a snapshot and prunes what it covers', async () => {
    const { keys } = await newLocker()
    const cursors = await Promise.all(
      [1, 2, 3].map(async seq => {
        const response = await call(batchPath(keys.lockerId, device, seq), {
          method: 'PUT',
          token: keys.writeToken,
          body: { data: await seal(keys, `batch ${seq}`) },
        })
        return readCursor(response)
      }),
    )
    const covers = Math.max(...cursors)
    const snapshot = await seal(keys, 'everything')
    const stored = await call(snapshotPath(keys.lockerId), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data: snapshot, covers },
    })
    expect(stored.status).toBe(200)

    const fresh = await readPage(
      call(batchesPath(keys.lockerId, 0), { token: keys.writeToken }),
    )
    expect(fresh.snapshot).toEqual({ data: snapshot, covers })
    expect(fresh.batches).toEqual([])
    expect(fresh.cursor).toBe(covers)

    const upToDate = await readPage(
      call(batchesPath(keys.lockerId, covers), { token: keys.writeToken }),
    )
    expect(upToDate.snapshot).toBeNull()

    const stale = await call(snapshotPath(keys.lockerId), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data: snapshot, covers: covers - 1 },
    })
    expect(stale.status).toBe(409)
  })

  it('lets a passkey find its locker by slot, before it knows anything else', async () => {
    const { secret, keys } = await newLocker()
    const slotId = encodeBytes(randomBytes(16))
    const prf = randomBytes(32)
    const wrapped = await wrapSecret(prf, secret, slotId)
    const put = await call(lockerSlotPath(keys.lockerId, slotId), {
      method: 'PUT',
      token: keys.writeToken,
      body: { wrapped },
    })
    expect(put.status).toBe(200)

    const slot = await readSlot(call(slotPath(slotId)))
    expect(slot.lockerId).toBe(keys.lockerId)
    expect(await unwrapSecret(prf, slot.wrapped, slotId)).toEqual(
      Option.some(secret),
    )

    const gone = await call(lockerSlotPath(keys.lockerId, slotId), {
      method: 'DELETE',
      token: keys.writeToken,
    })
    expect(gone.status).toBe(204)
    expect((await call(slotPath(slotId))).status).toBe(404)
  })

  it(`holds at most ${MAX_SLOTS} passkeys`, async () => {
    const { keys } = await newLocker()
    const statuses = []
    for (let index = 0; index <= MAX_SLOTS; index++) {
      clock += 60_000
      const response = await call(
        lockerSlotPath(keys.lockerId, encodeBytes(randomBytes(16))),
        { method: 'PUT', token: keys.writeToken, body: { wrapped: 'x' } },
      )
      statuses.push(response.status)
    }
    expect(statuses.slice(0, MAX_SLOTS).every(status => status === 200)).toBe(
      true,
    )
    expect(statuses[MAX_SLOTS]).toBe(409)
  })

  it('limits how fast one locker can write', async () => {
    const { keys } = await newLocker()
    const statuses = []
    for (let seq = 1; seq <= MAX_WRITES_PER_WINDOW + 1; seq++) {
      const response = await call(batchPath(keys.lockerId, device, seq), {
        method: 'PUT',
        token: keys.writeToken,
        body: { data: 'AAAAAAAAAAAAAAAAAAAAAAAA' },
      })
      statuses.push(response.status)
    }
    expect(statuses[MAX_WRITES_PER_WINDOW - 1]).toBe(201)
    expect(statuses[MAX_WRITES_PER_WINDOW]).toBe(429)

    clock += 11 * 60 * 1000
    const later = await call(batchPath(keys.lockerId, device, 999), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data: 'AAAAAAAAAAAAAAAAAAAAAAAA' },
    })
    expect(later.status).toBe(201)
  })

  it('refuses an oversized batch', async () => {
    const { keys } = await newLocker()
    const response = await call(batchPath(keys.lockerId, device, 1), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data: 'A'.repeat(300 * 1024) },
    })
    expect(response.status).toBe(413)
  })

  it('deletes a locker and everything in it', async () => {
    const { secret, keys } = await newLocker()
    const slotId = encodeBytes(randomBytes(16))
    await call(batchPath(keys.lockerId, device, 1), {
      method: 'PUT',
      token: keys.writeToken,
      body: { data: await seal(keys, 'x') },
    })
    await call(lockerSlotPath(keys.lockerId, slotId), {
      method: 'PUT',
      token: keys.writeToken,
      body: { wrapped: await wrapSecret(randomBytes(32), secret, slotId) },
    })
    const deleted = await call(lockerPath(keys.lockerId), {
      method: 'DELETE',
      token: keys.writeToken,
    })
    expect(deleted.status).toBe(204)
    const counts = await env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM lockers) + (SELECT COUNT(*) FROM batches) + (SELECT COUNT(*) FROM slots) AS total',
    ).first<{ total: number }>()
    expect(counts?.total).toBe(0)
  })

  it('answers CORS preflights for other Tapes clients', async () => {
    const response = await call(batchesPath('x', 0), { method: 'OPTIONS' })
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-headers')).toContain(
      'Authorization',
    )
  })
})

describe('everything else', () => {
  it('is the app', async () => {
    const response = await call('/m')
    expect(await response.text()).toBe('asset /m')
  })
})
