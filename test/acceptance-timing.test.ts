import assert from 'node:assert/strict'
import { test } from 'node:test'
import { measureMilliseconds } from '../scripts/time-index.mjs'

test('elapsed benchmark time stays nonnegative when the wall clock goes backwards', t => {
  let wallClock = 2000
  t.mock.method(Date, 'now', () => wallClock)
  const wallStart = Date.now()
  const elapsed = measureMilliseconds(() => { wallClock = 1000 })
  assert.ok(Date.now() - wallStart < 0)
  assert.ok(Number.isSafeInteger(elapsed) && elapsed >= 0)
})

test('elapsed benchmark time includes the work and allows zero milliseconds', () => {
  let tick = 10.25
  assert.equal(measureMilliseconds(() => { tick += 2.75 }, () => tick), 3)
  assert.equal(measureMilliseconds(() => {}, () => tick), 0)
})

test('invalid elapsed durations and failed commands are rejected instead of reported as passes', () => {
  for (const end of [9.99, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE]) {
    let tick = 10
    assert.throws(() => measureMilliseconds(() => { tick = end }, () => tick), RangeError)
  }
  assert.throws(() => measureMilliseconds(() => { throw new Error('fixture command failed') }), /fixture command failed/)
})
