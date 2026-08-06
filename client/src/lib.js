/**
 * Pure logic, deliberately free of React and browser APIs so it can be
 * unit tested with `node --test`.
 */

/** Case-insensitive match across title, category, and subtask text. */
export function filterItems(items, query) {
  const q = (query || '').trim().toLowerCase()
  if (!q) return items
  return items.filter((i) => {
    if (i.title?.toLowerCase().includes(q)) return true
    if (i.category?.toLowerCase().includes(q)) return true
    return Boolean(i.subtasks?.some((s) => s.text?.toLowerCase().includes(q)))
  })
}

/**
 * Tracks whether a speech session is idle, awaiting permission, or live.
 * Exists as its own unit because the bug it fixes — a stop() arriving while
 * start() is still awaiting the permission prompt — is otherwise unreachable
 * from a test.
 */
export function createPhaseMachine() {
  let phase = 'idle'
  let stopRequested = false
  return {
    phase: () => phase,
    canStart: () => phase === 'idle',
    /** Entering the async permission round-trip. */
    beginStart() {
      phase = 'starting'
      stopRequested = false
    },
    /**
     * Permission granted; about to open a session.
     * Returns false when a stop already arrived, meaning we must not start.
     */
    confirmListening() {
      if (stopRequested) {
        phase = 'idle'
        return false
      }
      phase = 'listening'
      return true
    },
    /** 'stop' — tell the plugin. 'deferred' — remember it. 'ignored' — no-op. */
    requestStop() {
      if (phase === 'starting') {
        stopRequested = true
        return 'deferred'
      }
      if (phase !== 'listening') return 'ignored'
      phase = 'idle'
      return 'stop'
    },
    reset() {
      phase = 'idle'
      stopRequested = false
    },
  }
}

/** Press longer than this and the mic is treated as hold-to-talk. */
export const HOLD_MS = 400

/**
 * What releasing the mic button should do.
 * 'stop'  — end the session (a deliberate hold, or a tap while already live)
 * 'latch' — a quick tap that leaves it listening until the next tap
 */
export function micGesture({ heldMs, wasListening }) {
  if (wasListening) return 'stop'
  return heldMs >= HOLD_MS ? 'stop' : 'latch'
}

/** Newest first. */
export function addItem(items, item) {
  return [item, ...items]
}

/** Merge a patch into one item by id; unknown ids leave the list untouched. */
export function updateItem(items, id, patch) {
  return items.map((i) => (i.id === id ? { ...i, ...patch } : i))
}

export function removeItem(items, id) {
  return items.filter((i) => i.id !== id)
}

/** Flip done state, stamping completedAt only on the transition to done. */
export function toggleDone(item, nowISO) {
  const done = !item.done
  return { ...item, done, completedAt: done ? nowISO : null }
}

export const DAYS = [
  'sunday', 'monday', 'tuesday', 'wednesday',
  'thursday', 'friday', 'saturday',
]

/**
 * Recurrence is stored as {freq, interval, weekday?} where freq is
 * daily | weekly | monthly and weekday is 0-6 (Sunday = 0).
 */
export function isRecurring(item) {
  return Boolean(item?.recurrence?.freq)
}

/**
 * Normalised weekday list for a weekly recurrence.
 * Accepts the `weekdays` array and the older single `weekday` field, so items
 * saved before multi-day support keep working.
 */
export function recurrenceWeekdays(rec) {
  const raw = Array.isArray(rec?.weekdays) && rec.weekdays.length
    ? rec.weekdays
    : typeof rec?.weekday === 'number' ? [rec.weekday] : []
  return [...new Set(raw)].filter((n) => Number.isInteger(n) && n >= 0 && n <= 6).sort((a, b) => a - b)
}

const cap = (s) => s[0].toUpperCase() + s.slice(1)
const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function describeRecurrence(rec) {
  if (!rec?.freq) return ''
  const n = rec.interval > 1 ? `${rec.interval} ` : ''
  if (rec.freq === 'daily') return rec.interval > 1 ? `every ${n}days` : 'daily'
  if (rec.freq === 'weekly') {
    const days = recurrenceWeekdays(rec)
    const every = rec.interval > 1 ? `every ${n}weeks` : 'weekly'
    if (days.length === 0) return every
    if (days.length === 1) return `${every} on ${cap(DAYS[days[0]])}`
    if (days.join() === '1,2,3,4,5') return 'every weekday'
    if (days.join() === '0,6') return 'every weekend'
    return `${every} on ${days.map((d) => SHORT[d]).join(', ')}`
  }
  if (rec.freq === 'monthly') return rec.interval > 1 ? `every ${n}months` : 'monthly'
  return ''
}

/** Add n days to an ISO date-or-datetime string, preserving its shape. */
function addDays(iso, n) {
  const hasTime = iso.length > 10
  const d = new Date(hasTime ? iso : iso + 'T00:00')
  d.setDate(d.getDate() + n)
  return formatLocal(d, hasTime)
}

function addMonths(iso, n) {
  const hasTime = iso.length > 10
  const d = new Date(hasTime ? iso : iso + 'T00:00')
  const targetDay = d.getDate()
  d.setMonth(d.getMonth() + n)
  // Clamp Jan 31 + 1 month to Feb 28/29 rather than spilling into March.
  if (d.getDate() !== targetDay) d.setDate(0)
  return formatLocal(d, hasTime)
}

/** Local-time ISO string; avoids the UTC shift that toISOString() introduces. */
function formatLocal(d, withTime) {
  const p = (n) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return withTime ? `${date}T${p(d.getHours())}:${p(d.getMinutes())}` : date
}

/** The occurrence strictly after `from`. Returns null when not recurring. */
export function nextOccurrence(item, from) {
  const rec = item?.recurrence
  const base = from || item?.dueDate
  if (!rec?.freq || !base) return null
  const step = Math.max(1, rec.interval || 1)
  if (rec.freq === 'daily') return addDays(base, step)
  if (rec.freq === 'monthly') return addMonths(base, step)
  if (rec.freq === 'weekly') {
    const days = recurrenceWeekdays(rec)
    if (days.length <= 1) return addDays(base, 7 * step)
    // Multi-day weeks: take the next selected day still ahead this week,
    // otherwise jump to the first selected day `step` weeks on.
    const current = new Date(base.length > 10 ? base : base + 'T00:00').getDay()
    const later = days.find((d) => d > current)
    if (later !== undefined) return addDays(base, later - current)
    return addDays(base, (7 - current) + (step - 1) * 7 + days[0])
  }
  return null
}

/**
 * Occurrence dates from the item's dueDate up to and including `untilISO`.
 * Capped to keep a pathological interval from looping unbounded.
 */
export function expandOccurrences(item, untilISO, cap = 50) {
  if (!isRecurring(item) || !item.dueDate) return []
  const out = [item.dueDate]
  let cursor = item.dueDate
  while (out.length < cap) {
    const next = nextOccurrence(item, cursor)
    if (!next || next.slice(0, 10) > untilISO.slice(0, 10)) break
    out.push(next)
    cursor = next
  }
  return out
}

/**
 * Completing a recurring item rolls it forward instead of closing it out,
 * so the series keeps going.
 */
export function completeRecurring(item, nowISO) {
  const next = nextOccurrence(item, item.dueDate)
  if (!next) return toggleDone(item, nowISO)
  return {
    ...item,
    dueDate: next,
    done: false,
    completedAt: null,
    completions: [...(item.completions || []), item.dueDate],
  }
}
