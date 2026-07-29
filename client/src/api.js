import { getApiBase } from './storage.js'

function nowISO() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const day = d.toLocaleDateString('en-US', { weekday: 'long' })
  return `${day} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function post(path, body, { timeoutMs = 30000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(getApiBase() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, now: nowISO() }),
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Error(`${path} failed (${res.status})`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  organize: (text) => post('/api/organize', { text }),
  plan: (item) => post('/api/plan', { item }, { timeoutMs: 60000 }),
  trip: (item) => post('/api/trip', { item }, { timeoutMs: 90000 }),
  forecast: (items) => post('/api/forecast', { items }),
  suggest: (history) => post('/api/suggest', { history }),
  health: async (base) => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    try {
      const res = await fetch((base ?? getApiBase()) + '/api/health', { signal: ctrl.signal })
      if (!res.ok) throw new Error(String(res.status))
      return await res.json()
    } finally {
      clearTimeout(timer)
    }
  },
}
