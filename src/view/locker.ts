// Locker: end-to-end encrypted sync of the shelf across a fan's devices.
// The relay only ever sees sealed bytes; the key never leaves the devices,
// a passkey, a pairing QR or the printed Locker card.

import { Option, Redacted } from 'effect'
import { Html, HtmlBuilder } from 'foldkit/html'

import { formatBytes, formatDateTime, plural } from '../format'
import { Message } from '../message'
import { type LockerFlow, LockerStatus, SyncState } from '../model'
import { MAX_LOCKER_BYTES } from '../shared/locker'
import { deckView, dockView, qrView, sectionTitle } from '../ui'
import { type PageModel, viewContext } from './context'

type H = HtmlBuilder<Message>

const shortId = (lockerId: string): string =>
  `${lockerId.slice(0, 4)}…${lockerId.slice(-4)}`

const key = (label: string, message: Message, h: H, className = 'key'): Html =>
  h.button([h.Type('button'), h.Class(className), h.OnClick(message)], [label])

// FLOW: what the screen is in the middle of.

const flowBanner = (flow: LockerFlow, h: H): Html => {
  if (flow._tag === 'Working') {
    return h.p(
      [h.Class('panel mt-4 px-3 py-2 text-sm'), h.AriaLive('polite')],
      [`◌ ${flow.label}`],
    )
  }
  if (flow._tag === 'Failed') {
    return h.p(
      [h.Role('alert'), h.Class('panel mt-4 px-3 py-2 text-sm text-signal')],
      [flow.reason],
    )
  }
  return h.empty
}

const confirmPairing = (model: PageModel, h: H): Html =>
  h.section(
    [h.Class('panel mt-4 flex flex-col gap-3 p-4')],
    [
      h.h2([h.Class('marker text-2xl')], ['Join this Locker?']),
      h.p(
        [h.Class('text-sm text-ink-soft')],
        [
          model.locker._tag === 'Linked'
            ? 'You opened a pairing code. This device will leave its current Locker and join the new one. Its shelf merges in; nothing is lost.'
            : 'You opened a pairing code from another of your devices. Your shelf here merges with the Locker’s, and they stay in sync from now on.',
        ],
      ),
      h.div(
        [h.Class('flex gap-2')],
        [
          key('Cancel', Message.ClickedCancelPairing(), h, 'key flex-1'),
          key(
            'Join Locker',
            Message.ClickedJoinPairing(),
            h,
            'key key-signal flex-1',
          ),
        ],
      ),
    ],
  )

// LOCKER CARD: the pairing QR and the recovery code. Printable.

const lockerCard = (pairingUrl: string, recoveryCode: string, h: H): Html =>
  h.section(
    [
      h.Class(
        'locker-card mt-4 flex flex-col gap-4 p-4 sm:flex-row sm:items-start',
      ),
    ],
    [
      h.div(
        [h.Class('mx-auto w-44 shrink-0 sm:mx-0')],
        [qrView(pairingUrl, 'Pairing code: scan with another device', h)],
      ),
      h.div(
        [h.Class('min-w-0 flex-1')],
        [
          h.p([h.Class('label')], ['Audetic Tapes · Locker card']),
          h.p(
            [h.Class('mt-2 text-sm')],
            [
              'Scan the code with a phone camera to add a device. Or open tapes.audetic.link/locker and type the recovery code.',
            ],
          ),
          h.p(
            [
              h.Class(
                'mt-3 font-mono text-base leading-relaxed tracking-wider break-words select-all',
              ),
            ],
            [recoveryCode],
          ),
          h.p(
            [h.Class('mt-3 text-xs text-ink-soft')],
            [
              'Anyone holding this card can read and change your shelf. Keep it with your passport, not on your fridge.',
            ],
          ),
        ],
      ),
    ],
  )

const revealed = (pairingUrl: string, recoveryCode: string, h: H): Html =>
  h.div(
    [],
    [
      lockerCard(pairingUrl, recoveryCode, h),
      h.div(
        [h.Class('no-print mt-3 flex gap-2')],
        [
          key('Hide', Message.ClickedHideSecret(), h, 'key flex-1'),
          key(
            '⎙ Print card',
            Message.ClickedPrintCard(),
            h,
            'key key-signal flex-1',
          ),
        ],
      ),
    ],
  )

// OFF: this device keeps its shelf to itself.

const offView = (model: PageModel, codeInput: string, h: H): Html =>
  h.div(
    [h.Class('flex flex-col')],
    [
      sectionTitle('Start a Locker', h),
      h.div(
        [h.Class('panel flex flex-col gap-2 p-4 text-sm text-ink-soft')],
        [
          h.p(
            [],
            [
              'A Locker keeps your shelf in step across your phone, laptop and tablet. It is encrypted on this device with a key only your devices hold. The Tapes relay stores sealed bytes it can’t read.',
            ],
          ),
          h.p(
            [],
            [
              'No account, no email, no password. If you lose every device, your passkey and your Locker card are the only ways back in.',
            ],
          ),
        ],
      ),
      sectionTitle('Already have one?', h),
      h.div(
        [h.Class('panel flex flex-col gap-3 p-4')],
        [
          key(
            '⚿ Unlock with a passkey',
            Message.ClickedUnlockWithPasskey(),
            h,
            'key w-full',
          ),
          h.form(
            [
              h.Class('flex flex-col gap-1'),
              h.OnSubmit(Message.SubmittedRecoveryCode()),
            ],
            [
              h.label(
                [h.For('recovery-code'), h.Class('label')],
                ['Or type the code from your Locker card'],
              ),
              h.div(
                [h.Class('flex gap-2')],
                [
                  h.input([
                    h.Id('recovery-code'),
                    h.Type('text'),
                    h.Class('field min-w-0 flex-1 font-mono uppercase'),
                    h.Placeholder('XXXX XXXX XXXX …'),
                    h.Autocomplete('off'),
                    h.Spellcheck(false),
                    h.Value(codeInput),
                    h.OnInput(value => Message.UpdatedRecoveryInput({ value })),
                  ]),
                  h.button([h.Type('submit'), h.Class('key')], ['Open']),
                ],
              ),
            ],
          ),
          h.p(
            [h.Class('text-xs text-ink-faint')],
            [
              'On another device? Show its pairing code and scan it with this one.',
            ],
          ),
        ],
      ),
      model.isStorageDurable
        ? h.empty
        : h.p(
            [h.Class('mt-4 text-xs text-signal')],
            [
              'This browser may clear your shelf when space runs low. A Locker keeps a copy safe.',
            ],
          ),
    ],
  )

// LINKED

const syncLine = (
  sync: SyncState,
  maybeLastSyncedAt: Option.Option<number>,
): string =>
  SyncState.match(sync, {
    Idle: () =>
      Option.match(maybeLastSyncedAt, {
        onNone: () => 'Not synced yet this session',
        onSome: at => `Synced ${formatDateTime(at)}`,
      }),
    Syncing: () => 'Syncing…',
    Failed: ({ reason }) => `Sync failed: ${reason}`,
  })

const linkedView = (
  model: PageModel,
  locker: Extract<LockerStatus, { _tag: 'Linked' }>,
  flow: LockerFlow,
  h: H,
): Html =>
  h.div(
    [h.Class('flex flex-col')],
    [
      sectionTitle('This Locker', h),
      h.dl(
        [
          h.Class(
            'panel grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 p-4 text-sm',
          ),
        ],
        [
          h.dt([h.Class('label')], ['Locker']),
          h.dd([h.Class('font-mono')], [shortId(locker.lockerId)]),
          h.dt([h.Class('label')], ['Waiting']),
          h.dd([], [plural(locker.pendingCount, 'change', 'changes')]),
          h.dt([h.Class('label')], ['Stored']),
          h.dd(
            [],
            [
              `${formatBytes(locker.usedBytes)} of ${formatBytes(MAX_LOCKER_BYTES)}, sealed`,
            ],
          ),
        ],
      ),
      sectionTitle('Add a device', h),
      flow._tag === 'Revealed'
        ? revealed(
            Redacted.value(flow.pairingUrl),
            Redacted.value(flow.recoveryCode),
            h,
          )
        : h.div(
            [h.Class('panel flex flex-col gap-3 p-4')],
            [
              h.p(
                [h.Class('text-sm text-ink-soft')],
                [
                  'Show a pairing code and scan it with your other device, or print the Locker card and keep it somewhere safe.',
                ],
              ),
              key(
                'Show pairing code & Locker card',
                Message.ClickedShowPairing(),
                h,
                'key w-full',
              ),
              key(
                '⚿ Save to a passkey',
                Message.ClickedAddPasskey(),
                h,
                'key w-full',
              ),
              h.p(
                [h.Class('text-xs text-ink-faint')],
                [
                  'A passkey (Face ID, Touch ID, fingerprint or your password manager) unlocks this Locker on any device signed in to the same passkey provider.',
                ],
              ),
            ],
          ),
      h.details(
        [h.Class('no-print panel mt-6 p-4')],
        [
          h.summary([h.Class('label cursor-pointer')], ['Leave or delete']),
          h.div(
            [h.Class('mt-3 flex flex-col gap-3 text-sm text-ink-soft')],
            [
              h.p(
                [],
                [
                  'Leaving keeps your shelf on this device and stops syncing it. Your other devices keep the Locker.',
                ],
              ),
              key(
                'Leave on this device',
                Message.ClickedLeaveLocker(),
                h,
                'key w-full',
              ),
              h.p(
                [],
                [
                  'Deleting wipes the sealed copy from the relay for every device. Each device keeps the shelf it has now.',
                ],
              ),
              key(
                'Delete Locker everywhere',
                Message.ClickedDeleteLocker(),
                h,
                'key w-full text-signal',
              ),
            ],
          ),
        ],
      ),
    ],
  )

// PAGE

export const lockerView = (
  model: PageModel,
  flow: LockerFlow,
  codeInput: string,
  h: H,
): Html => {
  const { isPlayerActive } = viewContext(model)
  const isWorking = flow._tag === 'Working'
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        LockerStatus.match(model.locker, {
          Unknown: () => [
            h.p([h.Class('label')], ['Locker']),
            h.p(
              [h.Class('mt-1 text-lg text-deck-ink')],
              ['Checking this device…'],
            ),
          ],
          Off: () => [
            h.p([h.Class('label')], ['Locker · off']),
            h.p(
              [h.Class('mt-1 text-lg text-deck-ink')],
              ['Only on this device'],
            ),
            h.p(
              [h.Class('text-xs text-deck-dim')],
              ['Your shelf lives here and nowhere else.'],
            ),
          ],
          Linked: locker => [
            h.p(
              [h.Class('label text-go!')],
              ['● Locker · end-to-end encrypted'],
            ),
            h.p(
              [h.Class('mt-1 text-lg text-deck-ink')],
              [syncLine(locker.sync, locker.maybeLastSyncedAt)],
            ),
            h.p(
              [h.Class('text-xs text-deck-dim')],
              ['The relay holds sealed bytes. Only your devices hold the key.'],
            ),
          ],
        }),
        h,
      ),
      flowBanner(flow, h),
      flow._tag === 'ConfirmPairing'
        ? confirmPairing(model, h)
        : LockerStatus.match(model.locker, {
            Unknown: () => h.empty,
            Off: () => offView(model, codeInput, h),
            Linked: locker => linkedView(model, locker, flow, h),
          }),
      LockerStatus.match(model.locker, {
        Unknown: () => h.empty,
        Off: () =>
          dockView(
            isPlayerActive,
            [
              h.button(
                [
                  h.Type('button'),
                  h.Class('key key-signal flex-1'),
                  h.Disabled(isWorking),
                  h.OnClick(Message.ClickedCreateLocker()),
                ],
                ['+ Start a Locker'],
              ),
            ],
            h,
          ),
        Linked: locker =>
          dockView(
            isPlayerActive,
            [
              h.button(
                [
                  h.Type('button'),
                  h.Class('key key-signal flex-1'),
                  h.Disabled(isWorking || locker.sync._tag === 'Syncing'),
                  h.OnClick(Message.ClickedSyncNow()),
                ],
                ['↻ Sync now'],
              ),
            ],
            h,
          ),
      }),
    ],
  )
}
