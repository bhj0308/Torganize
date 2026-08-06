import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import { useItems } from './store.js'
import { useSpeech } from './speech.js'
import { haptic, scheduleReminder, cancelReminder } from './native.js'
import { initApiBase, getApiBase, setApiBase } from './storage.js'
import {
  filterItems, isRecurring, describeRecurrence, expandOccurrences, micGesture,
} from './lib.js'

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36)

export const CATEGORIES = [
  'Work', 'Personal', 'Health', 'Shopping', 'Finance',
  'Home', 'Learning', 'Travel', 'Social', 'Ideas',
]

function fmtDate(d) {
  if (!d) return null
  const date = new Date(d.length === 10 ? d + 'T00:00' : d)
  if (isNaN(date)) return d
  const opts = { month: 'short', day: 'numeric' }
  if (d.length > 10) Object.assign(opts, { hour: 'numeric', minute: '2-digit' })
  return date.toLocaleString(undefined, opts)
}

function isToday(iso) {
  if (!iso) return false
  return new Date(iso).toDateString() === new Date().toDateString()
}

export default function App() {
  const { items, add, update, remove, restore, toggle } = useItems()
  const [view, setView] = useState('home') // home | timeline
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [aiOn, setAiOn] = useState(null)
  const [suggestions, setSuggestions] = useState([])
  const [forecast, setForecast] = useState(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [undo, setUndo] = useState(null) // {item, timer}
  const [showSettings, setShowSettings] = useState(false)

  const checkHealth = useCallback(() => {
    api.health()
      .then((h) => setAiOn(Boolean(h.ai)))
      .catch(() => setAiOn(false))
  }, [])

  // Resolve the saved server URL before the first health check
  useEffect(() => {
    initApiBase().then(checkHealth)
  }, [checkHealth])

  // recurring-pattern predictions
  useEffect(() => {
    if (items.length < 4) return
    api
      .suggest(items.slice().reverse())
      .then((r) => {
        const openTitles = new Set(items.filter((i) => !i.done).map((i) => i.title.toLowerCase()))
        setSuggestions((r.suggestions || []).filter((s) => !openTitles.has(s.text.toLowerCase())).slice(0, 2))
      })
      .catch(() => {})
  }, [items.length])

  // day forecast
  useEffect(() => {
    if (view !== 'timeline') return
    setForecast(null)
    api.forecast(items).then(setForecast).catch(() => {})
  }, [view])

  async function capture(raw) {
    const value = raw.trim()
    if (!value || busy) return
    setBusy(true)
    setText('')
    haptic('light')
    const id = uid()
    add({
      id, title: value, type: 'todo', category: 'Personal', emoji: '⏳',
      dueDate: null, priority: 'medium', isTrip: false, subtasks: [],
      recurrence: null, done: false, pending: true,
      createdAt: new Date().toISOString(),
    })
    try {
      const r = await api.organize(value)
      const patch = {
        title: r.title, type: r.type, category: r.category, emoji: r.emoji,
        dueDate: r.dueDate, priority: r.priority, isTrip: r.isTrip,
        recurrence: r.recurrence || null, pending: false,
      }
      update(id, patch)
      if (r.dueDate) scheduleReminder({ id, ...patch })
    } catch {
      update(id, { emoji: '📝', pending: false })
    } finally {
      setBusy(false)
    }
  }

  const speech = useSpeech({ onFinal: capture })

  // Mic supports both gestures: press-and-hold to talk (release to send),
  // or a quick tap to latch it on and tap again to stop.
  const holdStart = useRef(0)
  const wasListening = useRef(false)

  function micDown(e) {
    // Capture the pointer so pointerup still lands here if the finger slides
    // off the button mid-hold; without it the mic can be left running.
    e.currentTarget.setPointerCapture?.(e.pointerId)
    holdStart.current = Date.now()
    wasListening.current = speech.listening
    if (!speech.listening) speech.start()
  }

  function micUp() {
    const heldMs = Date.now() - holdStart.current
    if (micGesture({ heldMs, wasListening: wasListening.current }) === 'stop') {
      speech.stop()
    }
  }

  function handleToggle(id) {
    haptic('medium')
    toggle(id)
  }

  function handleDelete(id) {
    const item = items.find((i) => i.id === id)
    if (!item) return
    remove(id)
    cancelReminder(item)
    setSelectedId(null)
    if (undo?.timer) clearTimeout(undo.timer)
    const timer = setTimeout(() => setUndo(null), 5000)
    setUndo({ item, timer })
  }

  const filtered = useMemo(() => filterItems(items, query), [items, query])

  const open = filtered.filter((i) => !i.done)
  const done = filtered.filter((i) => i.done)
  const doneToday = items.filter((i) => i.done && isToday(i.completedAt)).length
  const dueTodayOpen = items.filter((i) => !i.done && (isToday(i.dueDate) || !i.dueDate)).length

  const byCategory = useMemo(() => {
    const map = new Map()
    for (const i of open) {
      if (!map.has(i.category)) map.set(i.category, [])
      map.get(i.category).push(i)
    }
    return [...map.entries()]
  }, [filtered])

  // Recurring items appear once per upcoming occurrence, so the timeline shows
  // the real shape of the next month rather than a single row.
  const dated = useMemo(() => {
    const until = new Date()
    until.setDate(until.getDate() + 30)
    const untilISO = until.toISOString().slice(0, 10)
    const rows = []
    for (const i of open) {
      if (!i.dueDate) continue
      if (isRecurring(i)) {
        for (const when of expandOccurrences(i, untilISO, 12)) {
          rows.push({ ...i, dueDate: when, rowKey: `${i.id}@${when}` })
        }
      } else {
        rows.push({ ...i, rowKey: i.id })
      }
    }
    return rows.sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1))
  }, [filtered])

  const selected = items.find((i) => i.id === selectedId)

  return (
    <div className="app">
      <header>
        <div className="brand">
          <h1>Torganize</h1>
          {doneToday > 0 && <span className="streak">🔥 {doneToday} done today</span>}
        </div>
        <div className="header-right">
          <button className="icon-btn" onClick={() => { setSearching(!searching); setQuery('') }} aria-label="Search">
            {searching ? '✕' : '⌕'}
          </button>
          <button
            className={`badge ${aiOn ? 'on' : 'off'}`}
            onClick={() => setShowSettings(true)}
            aria-label="Server settings"
          >
            {aiOn === null ? '…' : aiOn ? '✦ Claude' : 'AI off'}
          </button>
        </div>
      </header>

      {searching && (
        <input
          className="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search items…"
        />
      )}

      <nav className="tabs">
        <button className={view === 'home' ? 'active' : ''} onClick={() => setView('home')}>Lists</button>
        <button className={view === 'timeline' ? 'active' : ''} onClick={() => setView('timeline')}>Timeline</button>
      </nav>

      <main>
        {view === 'home' && (
          <>
            {open.length === 0 && done.length === 0 && (
              <div className="empty">
                <p>✨</p>
                <p>{query ? 'Nothing matches.' : <>Type or speak anything below.<br />It sorts itself.</>}</p>
              </div>
            )}
            {byCategory.map(([cat, list]) => (
              <section key={cat} className="category">
                <h2>{list[0].emoji} {cat}</h2>
                {list.map((i) => (
                  <Item key={i.id} item={i} onToggle={handleToggle} onOpen={() => setSelectedId(i.id)} />
                ))}
              </section>
            ))}
            {done.length > 0 && (
              <section className="category done-section">
                <h2>✓ Done</h2>
                {done.slice(0, 10).map((i) => (
                  <Item key={i.id} item={i} onToggle={handleToggle} onOpen={() => setSelectedId(i.id)} />
                ))}
              </section>
            )}
          </>
        )}

        {view === 'timeline' && (
          <>
            {forecast ? (
              <div className={`forecast load-${forecast.load}`}>
                <p className="summary">{forecast.summary}</p>
                {forecast.focus?.length > 0 && (
                  <ol>{forecast.focus.map((f, idx) => <li key={idx}>{f}</li>)}</ol>
                )}
              </div>
            ) : (
              <div className="forecast skeleton">Reading your day…</div>
            )}
            {dated.length === 0 && <div className="empty"><p>📅</p><p>No dated items yet.</p></div>}
            {dated.map((i) => (
              <div key={i.rowKey} className="timeline-row" onClick={() => setSelectedId(i.id)}>
                <span className="when">{fmtDate(i.dueDate)}</span>
                <span className="what">
                  {i.emoji} {i.title}
                  {isRecurring(i) && <span className="repeat">↻</span>}
                </span>
              </div>
            ))}
          </>
        )}
      </main>

      {suggestions.length > 0 && !searching && (
        <div className="suggestions">
          {suggestions.map((s, idx) => (
            <button key={idx} className="chip" title={s.reason} onClick={() => { capture(s.text); setSuggestions([]) }}>
              ＋ {s.text}
            </button>
          ))}
        </div>
      )}

      {undo && (
        <div className="snackbar">
          <span>Deleted “{undo.item.title.slice(0, 24)}{undo.item.title.length > 24 ? '…' : ''}”</span>
          <button onClick={() => { clearTimeout(undo.timer); restore(undo.item); setUndo(null) }}>Undo</button>
        </div>
      )}

      <footer className="capture">
        {speech.listening && (
          <div className="listening">
            <span className="pulse" /> {speech.interim || 'Listening… release to send'}
          </div>
        )}
        {!speech.listening && speech.error && (
          <div className="mic-error" onClick={speech.clearError}>
            ⚠ {speech.error}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); capture(text) }}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add anything…"
            enterKeyHint="done"
          />
          {speech.supported && (
            <button
              type="button"
              className={`mic ${speech.listening ? 'live' : ''}`}
              onPointerDown={micDown}
              onPointerUp={micUp}
              onPointerCancel={micUp}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Hold to speak, or tap to toggle"
            >
              {speech.listening ? '◼' : '🎙'}
            </button>
          )}
          <button type="submit" className="send" disabled={!text.trim() || busy} aria-label="Add">↑</button>
        </form>
      </footer>

      {showSettings && (
        <SettingsSheet
          onClose={() => setShowSettings(false)}
          onSaved={checkHealth}
        />
      )}

      {selected && (
        <DetailSheet
          item={selected}
          onClose={() => setSelectedId(null)}
          onDelete={handleDelete}
          onUpdate={update}
        />
      )}
    </div>
  )
}

function SettingsSheet({ onClose, onSaved }) {
  const [url, setUrl] = useState(getApiBase())
  const [status, setStatus] = useState(null) // {ok, msg}
  const [testing, setTesting] = useState(false)

  async function testAndSave() {
    setTesting(true)
    setStatus(null)
    const candidate = url.trim().replace(/\/+$/, '')
    try {
      const h = await api.health(candidate)
      await setApiBase(candidate)
      setStatus({
        ok: true,
        msg: h.ai
          ? `Connected — AI on (${h.models?.fast || 'claude'})`
          : 'Connected, but the server has no API key set',
      })
      onSaved?.()
    } catch {
      setStatus({ ok: false, msg: "Couldn't reach that address" })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <h3>⚙ Server</h3>
        <p className="sheet-meta">
          Where Torganize sends text for AI sorting. Leave empty to work offline —
          items still save, they just aren't categorized.
        </p>
        <div className="edit-form">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://your-server.example.com"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck="false"
            inputMode="url"
          />
          {status && (
            <p className={status.ok ? 'status-ok' : 'status-bad'}>
              {status.ok ? '✓' : '⚠'} {status.msg}
            </p>
          )}
          <div className="actions">
            <button onClick={testAndSave} disabled={testing}>
              {testing ? 'Testing…' : 'Test & save'}
            </button>
            <button className="ghost" onClick={onClose}>Done</button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Item({ item, onToggle, onOpen }) {
  const subDone = item.subtasks?.filter((s) => s.done).length || 0
  const subTotal = item.subtasks?.length || 0
  return (
    <div className={`item ${item.done ? 'checked' : ''} ${item.pending ? 'pending' : ''}`}>
      <button className="check" onClick={() => onToggle(item.id)} aria-label="Toggle done">
        {item.done ? '✓' : ''}
      </button>
      <div className="body" onClick={onOpen}>
        <span className="title">{item.title}</span>
        <span className="meta">
          {item.type === 'note' && '📝 note'}
          {item.dueDate && <em>{fmtDate(item.dueDate)}</em>}
          {isRecurring(item) && <span className="repeat">↻ {describeRecurrence(item.recurrence)}</span>}
          {subTotal > 0 && <span className="subcount">☑ {subDone}/{subTotal}</span>}
          {item.priority === 'high' && <b className="hot">!</b>}
          {item.isTrip && '✈️'}
        </span>
      </div>
    </div>
  )
}

function DetailSheet({ item, onClose, onDelete, onUpdate }) {
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({
    title: item.title,
    dueDate: item.dueDate || '',
    category: item.category,
    type: item.type,
    freq: item.recurrence?.freq || '',
  })
  const plan = item.plan
  const trip = item.tripPlan

  async function makePlan() {
    setLoading(true)
    try {
      const r = await api.plan(item)
      onUpdate(item.id, { plan: r })
    } catch {}
    setLoading(false)
  }

  async function makeTrip() {
    setLoading(true)
    try {
      const r = await api.trip(item)
      onUpdate(item.id, { tripPlan: r })
    } catch {}
    setLoading(false)
  }

  function planToChecklist() {
    const subtasks = plan.steps.map((s) => ({ id: uid(), text: s, done: false }))
    onUpdate(item.id, { subtasks })
    haptic('light')
  }

  function toggleSub(subId) {
    haptic('light')
    onUpdate(item.id, {
      subtasks: item.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s)),
    })
  }

  function saveEdit() {
    const patch = {
      title: draft.title.trim() || item.title,
      dueDate: draft.dueDate || null,
      category: draft.category,
      type: draft.type,
      // Preserve interval/weekday when the frequency is unchanged.
      recurrence: draft.freq
        ? item.recurrence?.freq === draft.freq
          ? item.recurrence
          : { freq: draft.freq, interval: 1, weekdays: [] }
        : null,
    }
    onUpdate(item.id, patch)
    if (patch.dueDate && patch.dueDate !== item.dueDate) scheduleReminder({ ...item, ...patch })
    setEditing(false)
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />

        {!editing ? (
          <>
            <h3>{item.emoji} {item.title}</h3>
            <p className="sheet-meta">
              {item.category} · {item.type}
              {item.dueDate ? ` · ${fmtDate(item.dueDate)}` : ''} · {item.priority} priority
              {isRecurring(item) && ` · ↻ ${describeRecurrence(item.recurrence)}`}
            </p>
            {isRecurring(item) && item.completions?.length > 0 && (
              <p className="fine">✓ completed {item.completions.length}× — next on {fmtDate(item.dueDate)}</p>
            )}
          </>
        ) : (
          <div className="edit-form">
            <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            <div className="edit-row">
              <input
                type="datetime-local"
                value={draft.dueDate}
                onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
              />
            </div>
            <div className="edit-row">
              <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
              <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
                <option value="todo">todo</option>
                <option value="event">event</option>
                <option value="note">note</option>
              </select>
            </div>
            <div className="edit-row">
              <select
                value={draft.freq}
                onChange={(e) => setDraft({ ...draft, freq: e.target.value })}
                aria-label="Repeat"
              >
                <option value="">↻ no repeat</option>
                <option value="daily">↻ daily</option>
                <option value="weekly">↻ weekly</option>
                <option value="monthly">↻ monthly</option>
              </select>
            </div>
            <div className="actions">
              <button onClick={saveEdit}>Save</button>
              <button className="ghost" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </div>
        )}

        {!editing && (
          <div className="actions">
            {item.isTrip ? (
              <button onClick={makeTrip} disabled={loading}>
                {loading ? 'Thinking…' : trip ? '✦ Re-plan trip' : '✦ Trip adviser'}
              </button>
            ) : (
              <button onClick={makePlan} disabled={loading}>
                {loading ? 'Thinking…' : plan ? '✦ Re-plan' : '✦ Plan it out'}
              </button>
            )}
            <button className="ghost" onClick={() => setEditing(true)}>Edit</button>
            <button className="danger" onClick={() => onDelete(item.id)}>Delete</button>
          </div>
        )}

        {item.subtasks?.length > 0 && (
          <div className="plan checklist">
            {item.subtasks.map((s) => (
              <label key={s.id} className={s.done ? 'sub done' : 'sub'}>
                <input type="checkbox" checked={s.done} onChange={() => toggleSub(s.id)} />
                <span>{s.text}</span>
              </label>
            ))}
          </div>
        )}

        {plan && !item.isTrip && (!item.subtasks || item.subtasks.length === 0) && (
          <div className="plan">
            <ol>{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            {plan.estimate && <p className="fine">⏱ {plan.estimate}</p>}
            {plan.tip && <p className="fine">💡 {plan.tip}</p>}
            <button className="linkish" onClick={planToChecklist}>☑ Turn into checklist</button>
          </div>
        )}

        {trip && item.isTrip && (
          <div className="plan">
            <h4>✈️ {trip.destination}</h4>
            {trip.days.map((d, i) => (
              <div key={i} className="trip-day">
                <strong>{d.label}</strong>
                <ul>{d.activities.map((a, j) => <li key={j}>{a}</li>)}</ul>
              </div>
            ))}
            {trip.packing?.length > 0 && <p className="fine">🎒 {trip.packing.join(' · ')}</p>}
            {trip.tip && <p className="fine">💡 {trip.tip}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
