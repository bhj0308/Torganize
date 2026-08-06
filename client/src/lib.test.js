import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  filterItems,
  createPhaseMachine,
  micGesture,
  addItem,
  updateItem,
  removeItem,
  toggleDone,
  isRecurring,
  describeRecurrence,
  recurrenceWeekdays,
  nextOccurrence,
  expandOccurrences,
  completeRecurring,
} from './lib.js'

const items = [
  { id: '1', title: 'Book flights to Lisbon', category: 'Travel', subtasks: [] },
  { id: '2', title: 'Dentist appointment', category: 'Health', subtasks: [{ id: 's1', text: 'Call to confirm', done: false }] },
  { id: '3', title: 'Buy MILK', category: 'Shopping' },
]

test('filterItems: empty query returns everything', () => {
  assert.equal(filterItems(items, '').length, 3)
  assert.equal(filterItems(items, '   ').length, 3)
  assert.equal(filterItems(items, null).length, 3)
})

test('filterItems: matches title, case-insensitively', () => {
  assert.deepEqual(filterItems(items, 'lisbon').map((i) => i.id), ['1'])
  assert.deepEqual(filterItems(items, 'milk').map((i) => i.id), ['3'])
  assert.deepEqual(filterItems(items, 'MILK').map((i) => i.id), ['3'])
})

test('filterItems: matches category', () => {
  assert.deepEqual(filterItems(items, 'health').map((i) => i.id), ['2'])
})

test('filterItems: matches subtask text', () => {
  assert.deepEqual(filterItems(items, 'confirm').map((i) => i.id), ['2'])
})

test('filterItems: no match returns empty, never throws on missing fields', () => {
  assert.deepEqual(filterItems(items, 'zzzz'), [])
  assert.doesNotThrow(() => filterItems([{ id: 'x' }], 'a'))
})

test('phase machine: normal start then stop', () => {
  const m = createPhaseMachine()
  assert.equal(m.canStart(), true)
  m.beginStart()
  assert.equal(m.phase(), 'starting')
  assert.equal(m.confirmListening(), true)
  assert.equal(m.phase(), 'listening')
  assert.equal(m.requestStop(), 'stop')
  assert.equal(m.phase(), 'idle')
})

test('phase machine: a stop during startup defers and cancels the session', () => {
  // The original bug: release the button while start() is still awaiting the
  // permission prompt. stop() hit the plugin with no session (throwing an
  // error to the UI) and start() then opened one nothing would close.
  const m = createPhaseMachine()
  m.beginStart()
  assert.equal(m.requestStop(), 'deferred', 'must not reach the plugin')
  assert.equal(m.confirmListening(), false, 'session must not open')
  assert.equal(m.phase(), 'idle')
})

test('phase machine: stop while idle is ignored, never sent to the plugin', () => {
  const m = createPhaseMachine()
  assert.equal(m.requestStop(), 'ignored')
  assert.equal(m.phase(), 'idle')
})

test('phase machine: cannot double-start', () => {
  const m = createPhaseMachine()
  m.beginStart()
  assert.equal(m.canStart(), false)
  m.confirmListening()
  assert.equal(m.canStart(), false)
})

test('phase machine: reusable after a cancelled start', () => {
  const m = createPhaseMachine()
  m.beginStart()
  m.requestStop()
  m.confirmListening()
  // A stale stopRequested must not poison the next attempt.
  assert.equal(m.canStart(), true)
  m.beginStart()
  assert.equal(m.confirmListening(), true)
  assert.equal(m.phase(), 'listening')
})

test('phase machine: reset recovers from an error mid-session', () => {
  const m = createPhaseMachine()
  m.beginStart()
  m.confirmListening()
  m.reset()
  assert.equal(m.phase(), 'idle')
  assert.equal(m.canStart(), true)
})

test('micGesture: a deliberate hold stops on release', () => {
  assert.equal(micGesture({ heldMs: 1200, wasListening: false }), 'stop')
  assert.equal(micGesture({ heldMs: 400, wasListening: false }), 'stop', 'threshold is inclusive')
})

test('micGesture: a quick tap latches listening on', () => {
  assert.equal(micGesture({ heldMs: 80, wasListening: false }), 'latch')
  assert.equal(micGesture({ heldMs: 399, wasListening: false }), 'latch')
})

test('micGesture: pressing while already latched always stops', () => {
  assert.equal(micGesture({ heldMs: 50, wasListening: true }), 'stop')
  assert.equal(micGesture({ heldMs: 5000, wasListening: true }), 'stop')
})

test('addItem: prepends, leaving the original list untouched', () => {
  const list = [{ id: '1' }]
  const out = addItem(list, { id: '2' })
  assert.deepEqual(out.map((i) => i.id), ['2', '1'])
  assert.equal(list.length, 1)
})

test('updateItem: merges a patch into the matching item only', () => {
  const list = [{ id: '1', title: 'a', done: false }, { id: '2', title: 'b' }]
  const out = updateItem(list, '1', { title: 'changed', category: 'Work' })
  assert.equal(out[0].title, 'changed')
  assert.equal(out[0].category, 'Work')
  assert.equal(out[0].done, false, 'untouched fields survive')
  assert.equal(out[1].title, 'b', 'other items unaffected')
})

test('updateItem: unknown id is a no-op', () => {
  const list = [{ id: '1', title: 'a' }]
  assert.deepEqual(updateItem(list, 'nope', { title: 'x' }), list)
})

test('updateItem: does not mutate the input', () => {
  const list = [{ id: '1', title: 'a' }]
  updateItem(list, '1', { title: 'changed' })
  assert.equal(list[0].title, 'a')
})

test('removeItem: drops by id, leaves the rest', () => {
  const list = [{ id: '1' }, { id: '2' }, { id: '3' }]
  assert.deepEqual(removeItem(list, '2').map((i) => i.id), ['1', '3'])
  assert.deepEqual(removeItem(list, 'nope').map((i) => i.id), ['1', '2', '3'])
  assert.equal(list.length, 3, 'input untouched')
})

test('delete then restore round-trips the item', () => {
  const item = { id: '2', title: 'Dentist' }
  const list = [{ id: '1' }, item, { id: '3' }]
  const afterDelete = removeItem(list, '2')
  assert.equal(afterDelete.length, 2)
  const afterUndo = addItem(afterDelete, item)
  assert.equal(afterUndo.find((i) => i.id === '2').title, 'Dentist')
})

test('toggleDone: stamps completedAt going done, clears it coming back', () => {
  const now = '2026-07-29T10:00:00.000Z'
  const done = toggleDone({ id: '1', done: false }, now)
  assert.equal(done.done, true)
  assert.equal(done.completedAt, now)

  const undone = toggleDone(done, now)
  assert.equal(undone.done, false)
  assert.equal(undone.completedAt, null)
})

test('toggleDone: does not mutate its input', () => {
  const original = { id: '1', done: false }
  toggleDone(original, '2026-07-29T10:00:00.000Z')
  assert.equal(original.done, false)
  assert.equal(original.completedAt, undefined)
})

test('isRecurring', () => {
  assert.equal(isRecurring({ recurrence: { freq: 'weekly' } }), true)
  assert.equal(isRecurring({ recurrence: null }), false)
  assert.equal(isRecurring({}), false)
  assert.equal(isRecurring(null), false)
})

test('describeRecurrence: human-readable strings', () => {
  assert.equal(describeRecurrence({ freq: 'daily', interval: 1 }), 'daily')
  assert.equal(describeRecurrence({ freq: 'daily', interval: 3 }), 'every 3 days')
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, weekdays: [2] }), 'weekly on Tuesday')
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 2, weekdays: [] }), 'every 2 weeks')
  assert.equal(describeRecurrence({ freq: 'monthly', interval: 1 }), 'monthly')
  assert.equal(describeRecurrence(null), '')
})

test('describeRecurrence: multi-day weeks read naturally', () => {
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] }), 'every weekday')
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, weekdays: [0, 6] }), 'every weekend')
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, weekdays: [1, 3] }), 'weekly on Mon, Wed')
})

test('recurrenceWeekdays: accepts arrays and the legacy single weekday', () => {
  assert.deepEqual(recurrenceWeekdays({ weekdays: [3, 1, 1] }), [1, 3], 'dedupes and sorts')
  assert.deepEqual(recurrenceWeekdays({ weekday: 2 }), [2], 'legacy field still works')
  assert.deepEqual(recurrenceWeekdays({ weekdays: [] }), [])
  assert.deepEqual(recurrenceWeekdays({}), [])
  assert.deepEqual(recurrenceWeekdays({ weekdays: [9, -1, 'x', 4] }), [4], 'drops invalid entries')
})

test('describeRecurrence: legacy weekday items still render', () => {
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, weekday: 2 }), 'weekly on Tuesday')
})

test('nextOccurrence: every weekday walks Mon-Fri then skips the weekend', () => {
  const rec = { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] }
  // 2026-07-29 is a Wednesday.
  assert.equal(nextOccurrence({ dueDate: '2026-07-29', recurrence: rec }), '2026-07-30', 'Wed -> Thu')
  assert.equal(nextOccurrence({ dueDate: '2026-07-30', recurrence: rec }), '2026-07-31', 'Thu -> Fri')
  assert.equal(nextOccurrence({ dueDate: '2026-07-31', recurrence: rec }), '2026-08-03', 'Fri -> Mon, skipping the weekend')
})

test('nextOccurrence: every weekend alternates Sat and Sun', () => {
  const rec = { freq: 'weekly', interval: 1, weekdays: [0, 6] }
  assert.equal(nextOccurrence({ dueDate: '2026-08-01', recurrence: rec }), '2026-08-02', 'Sat -> Sun')
  assert.equal(nextOccurrence({ dueDate: '2026-08-02', recurrence: rec }), '2026-08-08', 'Sun -> next Sat')
})

test('nextOccurrence: multi-day with interval 2 jumps a fortnight on wrap', () => {
  const rec = { freq: 'weekly', interval: 2, weekdays: [1, 3] }
  // Mon -> Wed stays inside the week.
  assert.equal(nextOccurrence({ dueDate: '2026-08-03', recurrence: rec }), '2026-08-05')
  // Wed wraps: skip a week, land on Monday.
  assert.equal(nextOccurrence({ dueDate: '2026-08-05', recurrence: rec }), '2026-08-17')
})

test('expandOccurrences: every weekday yields only weekdays', () => {
  const item = { dueDate: '2026-07-29', recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] } }
  const out = expandOccurrences(item, '2026-08-07')
  assert.deepEqual(out, [
    '2026-07-29', '2026-07-30', '2026-07-31',
    '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07',
  ])
  for (const d of out) {
    const day = new Date(d + 'T00:00').getDay()
    assert.ok(day >= 1 && day <= 5, `${d} must be a weekday`)
  }
})

test('nextOccurrence: daily / weekly / monthly', () => {
  const daily = { dueDate: '2026-07-29', recurrence: { freq: 'daily', interval: 1 } }
  assert.equal(nextOccurrence(daily), '2026-07-30')

  const weekly = { dueDate: '2026-07-29', recurrence: { freq: 'weekly', interval: 1 } }
  assert.equal(nextOccurrence(weekly), '2026-08-05')

  const biweekly = { dueDate: '2026-07-29', recurrence: { freq: 'weekly', interval: 2 } }
  assert.equal(nextOccurrence(biweekly), '2026-08-12')

  const monthly = { dueDate: '2026-07-29', recurrence: { freq: 'monthly', interval: 1 } }
  assert.equal(nextOccurrence(monthly), '2026-08-29')
})

test('nextOccurrence: preserves time component', () => {
  const item = { dueDate: '2026-07-29T18:30', recurrence: { freq: 'weekly', interval: 1 } }
  assert.equal(nextOccurrence(item), '2026-08-05T18:30')
})

test('nextOccurrence: crosses month and year boundaries', () => {
  const endOfMonth = { dueDate: '2026-07-31', recurrence: { freq: 'daily', interval: 1 } }
  assert.equal(nextOccurrence(endOfMonth), '2026-08-01')

  const endOfYear = { dueDate: '2026-12-31', recurrence: { freq: 'daily', interval: 1 } }
  assert.equal(nextOccurrence(endOfYear), '2027-01-01')
})

test('nextOccurrence: monthly clamps short months instead of spilling over', () => {
  // Jan 31 + 1 month must land in February, not March 3.
  const jan31 = { dueDate: '2027-01-31', recurrence: { freq: 'monthly', interval: 1 } }
  assert.equal(nextOccurrence(jan31), '2027-02-28')
})

test('nextOccurrence: returns null without recurrence or date', () => {
  assert.equal(nextOccurrence({ dueDate: '2026-07-29' }), null)
  assert.equal(nextOccurrence({ recurrence: { freq: 'daily' } }), null)
  assert.equal(nextOccurrence(null), null)
})

test('expandOccurrences: inclusive of start, bounded by until', () => {
  const item = { dueDate: '2026-07-29', recurrence: { freq: 'weekly', interval: 1 } }
  assert.deepEqual(expandOccurrences(item, '2026-08-19'), [
    '2026-07-29', '2026-08-05', '2026-08-12', '2026-08-19',
  ])
})

test('expandOccurrences: respects the cap', () => {
  const item = { dueDate: '2026-01-01', recurrence: { freq: 'daily', interval: 1 } }
  assert.equal(expandOccurrences(item, '2030-01-01', 10).length, 10)
})

test('expandOccurrences: empty for non-recurring or undated', () => {
  assert.deepEqual(expandOccurrences({ dueDate: '2026-07-29' }, '2026-12-31'), [])
  assert.deepEqual(expandOccurrences({ recurrence: { freq: 'daily' } }, '2026-12-31'), [])
})

test('completeRecurring: rolls forward and records the completion', () => {
  const item = {
    id: '1', dueDate: '2026-07-29', done: false,
    recurrence: { freq: 'weekly', interval: 1 },
  }
  const rolled = completeRecurring(item, '2026-07-29T10:00:00.000Z')
  assert.equal(rolled.dueDate, '2026-08-05')
  assert.equal(rolled.done, false, 'series stays open')
  assert.deepEqual(rolled.completions, ['2026-07-29'])
})

test('completeRecurring: accumulates across completions', () => {
  let item = {
    id: '1', dueDate: '2026-07-29', done: false,
    recurrence: { freq: 'weekly', interval: 1 },
  }
  item = completeRecurring(item, 'x')
  item = completeRecurring(item, 'x')
  assert.deepEqual(item.completions, ['2026-07-29', '2026-08-05'])
  assert.equal(item.dueDate, '2026-08-12')
})

test('completeRecurring: falls back to plain toggle when not recurring', () => {
  const plain = { id: '1', dueDate: '2026-07-29', done: false }
  const out = completeRecurring(plain, '2026-07-29T10:00:00.000Z')
  assert.equal(out.done, true)
  assert.equal(out.completedAt, '2026-07-29T10:00:00.000Z')
})
