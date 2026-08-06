/**
 * End-to-end tests against a running server (npm run dev).
 * These make real AI calls, so they are slower and cost a few cents.
 *   npm run test:api
 */
import { test, before } from 'node:test'
import assert from 'node:assert/strict'

const BASE = process.env.TEST_API_URL || 'http://localhost:8787'
const NOW = 'Wednesday 2026-07-29 06:00'

async function organize(text) {
  const res = await fetch(`${BASE}/api/organize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, now: NOW }),
  })
  assert.equal(res.status, 200, `organize returned ${res.status}`)
  return res.json()
}

before(async () => {
  const res = await fetch(`${BASE}/api/health`)
  const h = await res.json()
  assert.equal(h.ok, true, 'server must be running — start it with `npm run dev`')
  if (!h.ai) throw new Error('server has no ANTHROPIC_API_KEY; AI assertions would be meaningless')
})

test('health reports ai and model names', async () => {
  const h = await (await fetch(`${BASE}/api/health`)).json()
  assert.equal(h.ok, true)
  assert.equal(h.ai, true)
  assert.ok(h.models.fast, 'exposes a fast model name')
})

test('organize: returns the full schema shape including recurrence', async () => {
  const r = await organize('buy milk')
  for (const key of ['title', 'type', 'category', 'emoji', 'dueDate', 'priority', 'isTrip', 'recurrence']) {
    assert.ok(key in r, `missing key: ${key}`)
  }
  assert.equal(r.ai, true)
  assert.equal(r.recurrence, null, 'a one-off must not be marked recurring')
})

test('organize: weekly recurrence from "every Tuesday"', async () => {
  const r = await organize('gym every tuesday at 7am')
  assert.ok(r.recurrence, 'recurrence must be set')
  assert.equal(r.recurrence.freq, 'weekly')
  assert.equal(r.recurrence.interval, 1)
  assert.deepEqual(r.recurrence.weekdays, [2], 'Tuesday is 2')
  // 2026-07-29 is a Wednesday, so the first Tuesday on/after is Aug 4.
  assert.equal(r.dueDate?.slice(0, 10), '2026-08-04')
})

test('organize: "every weekday" keeps all five days', async () => {
  const r = await organize('standup every weekday at 9am')
  assert.ok(r.recurrence, 'recurrence must be set')
  assert.equal(r.recurrence.freq, 'weekly')
  assert.deepEqual(r.recurrence.weekdays, [1, 2, 3, 4, 5], 'Mon-Fri, not a single day')
  // 2026-07-29 is a Wednesday, so the first occurrence is that same day.
  assert.equal(r.dueDate?.slice(0, 10), '2026-07-29')
})

test('organize: "every weekend" keeps Sat and Sun', async () => {
  const r = await organize('long run every weekend')
  assert.ok(r.recurrence)
  assert.equal(r.recurrence.freq, 'weekly')
  assert.deepEqual(r.recurrence.weekdays, [0, 6])
})

test('organize: daily recurrence', async () => {
  const r = await organize('take vitamins every day')
  assert.ok(r.recurrence)
  assert.equal(r.recurrence.freq, 'daily')
})

test('organize: monthly recurrence', async () => {
  const r = await organize('pay rent on the 1st of every month')
  assert.ok(r.recurrence)
  assert.equal(r.recurrence.freq, 'monthly')
})

test('organize: "every other week" becomes interval 2', async () => {
  const r = await organize('team retro every other week')
  assert.ok(r.recurrence)
  assert.equal(r.recurrence.freq, 'weekly')
  assert.equal(r.recurrence.interval, 2)
})

test('organize: resolves a relative date to a concrete one', async () => {
  const r = await organize('dentist appointment next tuesday at 3pm')
  assert.equal(r.dueDate?.slice(0, 10), '2026-08-04')
  assert.match(r.dueDate, /T15:00/)
  assert.equal(r.recurrence, null, 'one-off appointment is not recurring')
})

test('organize: categorises and flags a trip', async () => {
  const r = await organize('plan a weekend trip to Lisbon in September')
  assert.equal(r.category, 'Travel')
  assert.equal(r.isTrip, true)
})

test('organize: rejects empty text', async () => {
  const res = await fetch(`${BASE}/api/organize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '   ', now: NOW }),
  })
  assert.equal(res.status, 400)
})

test('plan: returns steps, estimate and tip', async () => {
  const res = await fetch(`${BASE}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { title: 'file my taxes', category: 'Finance' }, now: NOW }),
  })
  assert.equal(res.status, 200)
  const r = await res.json()
  assert.ok(Array.isArray(r.steps) && r.steps.length >= 3, 'at least 3 steps')
  assert.ok(r.estimate)
  assert.ok(r.tip)
})

test('CORS allows the native app origin', async () => {
  const res = await fetch(`${BASE}/api/health`, { headers: { Origin: 'https://localhost' } })
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://localhost')
})
