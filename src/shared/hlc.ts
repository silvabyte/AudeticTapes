// Hybrid logical clock: wall time in milliseconds plus a counter, written as
// a fixed-width string so plain string comparison orders stamps. A device
// whose clock runs behind still stamps its edits after everything it has
// seen, so a skewed phone never loses an edit to an older one.

import { Order } from 'effect'

const MS_WIDTH = 13
const COUNTER_WIDTH = 6

export type Hlc = string

export const ZERO: Hlc = format(0, 0)

function format(ms: number, counter: number): Hlc {
  return `${String(ms).padStart(MS_WIDTH, '0')}.${String(counter).padStart(COUNTER_WIDTH, '0')}`
}

const HLC_PATTERN = /^(\d{13})\.(\d{6})$/

export const isHlc = (text: string): boolean => HLC_PATTERN.test(text)

const parts = (hlc: Hlc): readonly [number, number] => {
  const match = HLC_PATTERN.exec(hlc)
  return match === null ? [0, 0] : [Number(match[1]), Number(match[2])]
}

export const wallMs = (hlc: Hlc): number => parts(hlc)[0]

export const order: Order.Order<Hlc> = Order.String

// The stamp for a local edit at `nowMs`, given the latest stamp this device
// has issued or seen.
export const tick = (latest: Hlc, nowMs: number): Hlc => {
  const [latestMs, latestCounter] = parts(latest)
  return nowMs > latestMs
    ? format(nowMs, 0)
    : format(latestMs, latestCounter + 1)
}

export const max = (a: Hlc, b: Hlc): Hlc => (a >= b ? a : b)
