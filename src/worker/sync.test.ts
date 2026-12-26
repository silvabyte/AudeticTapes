// @vitest-environment node

// Two devices sharing one Locker through the real relay handler (in-memory
// D1): what one adds, the other gets, and the relay never sees a plaintext
// shelf.

import { Array, Option } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import { encodeBytes } from '../shared/base64url'
import { type DeviceState, freshDevice, joinLocker } from '../shared/device'
import * as Hlc from '../shared/hlc'
import { randomBytes } from '../shared/lockerCrypto'
import { type Op, followKey, merge, shelfOf } from '../shared/shelf'
import {
  COMPACT_AFTER_BATCHES,
  type DeviceStore,
  type RelayFetch,
  SyncError,
  memoryStore,
  sync,
} from '../shared/sync'
import { type WorkerEnv } from './env'
import { route } from './index'
import { fakeAssets, fakeD1 } from './testWorker'

let env: WorkerEnv

const relay: RelayFetch = (path, init) =>
  route(new Request(`https://tapes.audetic.link${path}`, init), env)

const follow = (
  device: string,
  origin: string,
  name: string,
  at: number,
): Op => ({
  at: Hlc.tick(Hlc.ZERO, at),
  device,
  key: followKey(origin),
  value: Option.some(JSON.stringify({ name, followedAt: at })),
})

// Adds ops the way the app does: to the shelf, and to the outbox when the
// device is in a Locker.
const addOps = (store: DeviceStore, ops: ReadonlyArray<Op>) =>
  store.update(state => ({
    ...state,
    ops: merge([...state.ops, ...ops]),
    pending: state.locker === null ? [] : [...state.pending, ...ops],
  }))

const names = (state: DeviceState) =>
  Array.map(shelfOf(state.ops).following, ({ name }) => name)

const secret = encodeBytes(randomBytes(32))

beforeEach(() => {
  env = { ASSETS: fakeAssets, DB: fakeD1() }
})

describe('Locker sync', () => {
  it('brings a shelf built before signing in to a second device', async () => {
    const phone = memoryStore(freshDevice('phone-device-id-000000'))
    await addOps(phone, [
      follow('phone-device-id-000000', 'https://wrens.example', 'The Wrens', 1),
    ])
    await phone.update(state => joinLocker(state, secret))
    const first = await sync(phone, relay)
    expect(first.pushed).toBe(1)

    const laptop = memoryStore(
      joinLocker(freshDevice('laptop-device-id-00000'), secret),
    )
    const second = await sync(laptop, relay)
    expect(names(second.state)).toEqual(['The Wrens'])
  })

  it('merges edits made on both devices while apart', async () => {
    const phone = memoryStore(
      joinLocker(freshDevice('phone-device-id-000000'), secret),
    )
    const laptop = memoryStore(
      joinLocker(freshDevice('laptop-device-id-00000'), secret),
    )
    await addOps(phone, [
      follow('phone-device-id-000000', 'https://wrens.example', 'The Wrens', 1),
    ])
    await addOps(laptop, [
      follow('laptop-device-id-00000', 'https://mara.band', 'Mara', 2),
    ])
    await sync(phone, relay)
    await sync(laptop, relay)
    const phoneAfter = await sync(phone, relay)
    const laptopAfter = await sync(laptop, relay)
    expect(names(phoneAfter.state)).toEqual(['Mara', 'The Wrens'])
    expect(laptopAfter.state.ops).toEqual(phoneAfter.state.ops)
    expect(phoneAfter.state.pending).toEqual([])
  })

  it('keeps the relay blind', async () => {
    const phone = memoryStore(
      joinLocker(freshDevice('phone-device-id-000000'), secret),
    )
    await addOps(phone, [
      follow('phone-device-id-000000', 'https://wrens.example', 'The Wrens', 1),
    ])
    await sync(phone, relay)
    const tables = await Promise.all(
      ['lockers', 'batches', 'slots'].map(table =>
        env.DB.prepare(`SELECT * FROM ${table}`).all(),
      ),
    )
    const stored = JSON.stringify(tables.map(table => table.results))
    expect(stored).not.toContain('wrens')
    expect(stored).not.toContain('Wrens')
    expect(stored).not.toContain('follow')
  })

  it('compacts a long backlog into a snapshot a new device starts from', async () => {
    const phone = memoryStore(
      joinLocker(freshDevice('phone-device-id-000000'), secret),
    )
    for (let index = 1; index <= COMPACT_AFTER_BATCHES; index++) {
      await addOps(phone, [
        follow(
          'phone-device-id-000000',
          `https://site${index}.example`,
          `Site ${index}`,
          index,
        ),
      ])
      await sync(phone, relay)
    }
    const tablet = memoryStore(
      joinLocker(freshDevice('tablet-device-id-00000'), secret),
    )
    await sync(tablet, relay)
    const batches = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM batches',
    ).first<{ count: number }>()
    expect(batches?.count).toBe(0)

    const fresh = memoryStore(
      joinLocker(freshDevice('fresh-device-id-000000'), secret),
    )
    const result = await sync(fresh, relay)
    expect(names(result.state)).toHaveLength(COMPACT_AFTER_BATCHES)
  })

  it('says plainly when the relay is out of reach', async () => {
    const phone = memoryStore(
      joinLocker(freshDevice('phone-device-id-000000'), secret),
    )
    const offline: RelayFetch = () =>
      Promise.reject(new TypeError('Failed to fetch'))
    await expect(sync(phone, offline)).rejects.toThrow(SyncError)
    await expect(sync(phone, offline)).rejects.toThrow('offline')
  })
})
