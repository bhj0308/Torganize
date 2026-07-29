import express from 'express'
import Anthropic from '@anthropic-ai/sdk'

const app = express()
app.use(express.json({ limit: '1mb' }))

const PORT = process.env.API_PORT || 8787

// --- Models -------------------------------------------------------------
// Haiku 4.5 ($1/$5 per million tokens) keeps every call well under 1¢.
// Override per tier via env to trade cost for quality, e.g.
//   MODEL_SMART=claude-sonnet-5   (better plans/itineraries, ~3x the cost)
const MODEL_FAST = process.env.MODEL_FAST || 'claude-haiku-4-5'
const MODEL_SMART = process.env.MODEL_SMART || 'claude-haiku-4-5'

// USD per million tokens, for the running cost meter below.
const PRICING = {
  'claude-haiku-4-5': { in: 1, out: 5 },
  'claude-sonnet-5': { in: 2, out: 10 }, // intro pricing through 2026-08-31
  'claude-opus-4-8': { in: 5, out: 25 },
  'claude-fable-5': { in: 10, out: 50 },
}

let spentUSD = 0
let callCount = 0

function meter(model, usage, label) {
  const p = PRICING[model]
  if (!p || !usage) return
  const cost = (usage.input_tokens * p.in + usage.output_tokens * p.out) / 1e6
  spentUSD += cost
  callCount += 1
  console.log(
    `[${label}] ${model} ${usage.input_tokens}in/${usage.output_tokens}out ` +
      `= ${(cost * 100).toFixed(3)}¢ | session total ${(spentUSD * 100).toFixed(1)}¢ over ${callCount} calls`
  )
}

const hasKey = Boolean(process.env.ANTHROPIC_API_KEY)
const client = hasKey ? new Anthropic() : null

// --- CORS ---------------------------------------------------------------
// Native builds call this server from the webview's own origin, not from a
// browser page: iOS uses capacitor://localhost, Android https://localhost.
// Without these headers every request from the phone fails.
const ALLOWED_ORIGINS = new Set([
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
  'http://localhost:5173',
  ...(process.env.ALLOWED_ORIGINS?.split(',').map((s) => s.trim()) || []),
])

app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

// --- Rate limit ---------------------------------------------------------
// A public URL with your API key behind it is a spend risk. 60 calls per IP
// per 10 minutes is generous for one user and caps runaway cost.
const WINDOW_MS = 10 * 60 * 1000
const MAX_CALLS = 60
const hits = new Map()

app.use('/api', (req, res, next) => {
  if (req.method === 'GET') return next()
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
  const now = Date.now()
  const record = hits.get(ip)
  if (!record || now > record.reset) {
    hits.set(ip, { count: 1, reset: now + WINDOW_MS })
    return next()
  }
  if (record.count >= MAX_CALLS) {
    return res.status(429).json({ error: 'rate limited, try again shortly' })
  }
  record.count += 1
  next()
})

const CATEGORIES = [
  'Work', 'Personal', 'Health', 'Shopping', 'Finance',
  'Home', 'Learning', 'Travel', 'Social', 'Ideas',
]

// ---------- Claude helpers ----------

async function askJson({ system, user, schema, maxTokens = 1500, model = MODEL_FAST, label = 'ai' }) {
  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { format: { type: 'json_schema', schema } },
  })
  meter(model, response.usage, label)
  if (response.stop_reason === 'refusal') {
    throw new Error('refused')
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error('truncated — raise maxTokens for this route')
  }
  const text = response.content.find((b) => b.type === 'text')?.text
  return JSON.parse(text)
}

// ---------- Schemas ----------

const organizeSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short cleaned-up title for the item' },
    type: { type: 'string', enum: ['todo', 'event', 'note'] },
    category: { type: 'string', enum: CATEGORIES },
    emoji: { type: 'string', description: 'Single emoji that fits the item' },
    dueDate: {
      type: ['string', 'null'],
      description: 'ISO date (YYYY-MM-DD) or datetime (YYYY-MM-DDTHH:mm) if the text implies one, else null',
    },
    priority: { type: 'string', enum: ['low', 'medium', 'high'] },
    isTrip: { type: 'boolean', description: 'True if this is about planning a trip or travel' },
  },
  required: ['title', 'type', 'category', 'emoji', 'dueDate', 'priority', 'isTrip'],
  additionalProperties: false,
}

const planSchema = {
  type: 'object',
  properties: {
    steps: { type: 'array', items: { type: 'string' }, description: '3-7 concrete action steps' },
    estimate: { type: 'string', description: 'Rough time estimate, e.g. "about 2 hours"' },
    tip: { type: 'string', description: 'One practical tip' },
  },
  required: ['steps', 'estimate', 'tip'],
  additionalProperties: false,
}

const tripSchema = {
  type: 'object',
  properties: {
    destination: { type: 'string' },
    days: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'e.g. "Day 1 — Arrival"' },
          activities: { type: 'array', items: { type: 'string' } },
        },
        required: ['label', 'activities'],
        additionalProperties: false,
      },
    },
    packing: { type: 'array', items: { type: 'string' }, description: '5-8 packing essentials' },
    tip: { type: 'string' },
  },
  required: ['destination', 'days', 'packing', 'tip'],
  additionalProperties: false,
}

const forecastSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One friendly sentence describing the day/week ahead' },
    focus: { type: 'array', items: { type: 'string' }, description: 'Up to 3 item titles to tackle first, in order' },
    load: { type: 'string', enum: ['light', 'balanced', 'heavy'] },
  },
  required: ['summary', 'focus', 'load'],
  additionalProperties: false,
}

const suggestSchema = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The suggested todo/event text, ready to add' },
          reason: { type: 'string', description: 'Short reason, e.g. "you add this weekly"' },
        },
        required: ['text', 'reason'],
        additionalProperties: false,
      },
      description: '0-3 predicted items based on recurring patterns. Empty if no clear pattern.',
    },
  },
  required: ['suggestions'],
  additionalProperties: false,
}

// ---------- Heuristic fallbacks (no API key) ----------

const KEYWORDS = {
  Work: ['meeting', 'deadline', 'report', 'email', 'boss', 'client', 'project', 'presentation', 'work'],
  Health: ['gym', 'run', 'doctor', 'dentist', 'workout', 'yoga', 'medicine', 'vitamins', 'sleep'],
  Shopping: ['buy', 'groceries', 'shop', 'order', 'amazon', 'pick up', 'milk', 'store'],
  Finance: ['pay', 'bill', 'rent', 'bank', 'tax', 'invoice', 'budget', 'insurance'],
  Home: ['clean', 'laundry', 'fix', 'repair', 'dishes', 'trash', 'plants', 'vacuum'],
  Learning: ['study', 'read', 'course', 'learn', 'practice', 'book', 'tutorial'],
  Travel: ['trip', 'flight', 'hotel', 'travel', 'vacation', 'visit', 'passport', 'itinerary'],
  Social: ['call', 'birthday', 'dinner', 'party', 'meet', 'hang out', 'gift', 'mom', 'dad', 'friend'],
  Ideas: ['idea', 'maybe', 'someday', 'what if', 'concept'],
}

function heuristicOrganize(text) {
  const lower = text.toLowerCase()
  let category = 'Personal'
  for (const [cat, words] of Object.entries(KEYWORDS)) {
    if (words.some((w) => lower.includes(w))) { category = cat; break }
  }
  const hasDateWord = /\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(am|pm)|\d{1,2}[:/]\d{2})\b/i.test(text)
  const isNote = /\b(idea|note|remember that|thought)\b/i.test(lower)
  const emojiMap = {
    Work: '💼', Personal: '🌱', Health: '💪', Shopping: '🛒', Finance: '💸',
    Home: '🏠', Learning: '📚', Travel: '✈️', Social: '🎉', Ideas: '💡',
  }
  return {
    title: text.length > 60 ? text.slice(0, 57) + '…' : text,
    type: isNote ? 'note' : hasDateWord ? 'event' : 'todo',
    category,
    emoji: emojiMap[category],
    dueDate: null,
    priority: /\b(urgent|asap|important|must)\b/i.test(lower) ? 'high' : 'medium',
    isTrip: category === 'Travel',
  }
}

// ---------- Routes ----------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    ai: hasKey,
    models: { fast: MODEL_FAST, smart: MODEL_SMART },
    session: { calls: callCount, spentUSD: Number(spentUSD.toFixed(5)) },
  })
})

app.post('/api/organize', async (req, res) => {
  const { text, now } = req.body
  if (!text?.trim()) return res.status(400).json({ error: 'text required' })
  if (!client) return res.json({ ...heuristicOrganize(text), ai: false })
  try {
    const result = await askJson({
      system:
        'You organize a personal todo app. Given raw text the user typed or spoke, classify it. ' +
        `Current local datetime: ${now}. Resolve relative dates ("tomorrow", "friday 3pm") to concrete dates. ` +
        'Keep the title short and natural. Pick the single best category.',
      user: text,
      schema: organizeSchema,
      maxTokens: 600,
      model: MODEL_FAST,
      label: 'organize',
    })
    res.json({ ...result, ai: true })
  } catch (err) {
    console.error('organize failed:', err.message)
    res.json({ ...heuristicOrganize(text), ai: false })
  }
})

app.post('/api/plan', async (req, res) => {
  const { item, now } = req.body
  if (!client) {
    return res.json({
      steps: ['Break this into smaller pieces', 'Pick the first small step', 'Schedule 25 minutes for it'],
      estimate: 'unknown',
      tip: 'Add an ANTHROPIC_API_KEY to get real AI planning.',
      ai: false,
    })
  }
  try {
    const result = await askJson({
      system:
        'You help plan out todo items with concrete, realistic steps. ' +
        `Current local datetime: ${now}. Be practical and brief — steps a real person can follow.`,
      user: `Plan this out: "${item.title}" (category: ${item.category}${item.dueDate ? `, due ${item.dueDate}` : ''})`,
      schema: planSchema,
      maxTokens: 1200,
      model: MODEL_SMART,
      label: 'plan',
    })
    res.json({ ...result, ai: true })
  } catch (err) {
    console.error('plan failed:', err.message)
    res.status(502).json({ error: 'planning failed' })
  }
})

app.post('/api/trip', async (req, res) => {
  const { item, now } = req.body
  if (!client) {
    return res.json({
      destination: item.title,
      days: [{ label: 'Day 1', activities: ['Add an ANTHROPIC_API_KEY to get a real AI itinerary'] }],
      packing: ['Passport/ID', 'Phone charger', 'Comfortable shoes'],
      tip: 'Book accommodation early.',
      ai: false,
    })
  }
  try {
    const result = await askJson({
      system:
        'You are a concise trip adviser inside a todo app. Build a short, realistic itinerary. ' +
        `Current local datetime: ${now}. Default to 3 days unless the text implies otherwise. ` +
        'Activities should be specific to the destination when it is known.',
      user: `Trip: "${item.title}"${item.dueDate ? ` around ${item.dueDate}` : ''}`,
      schema: tripSchema,
      maxTokens: 2000,
      model: MODEL_SMART,
      label: 'trip',
    })
    res.json({ ...result, ai: true })
  } catch (err) {
    console.error('trip failed:', err.message)
    res.status(502).json({ error: 'trip planning failed' })
  }
})

app.post('/api/forecast', async (req, res) => {
  const { items, now } = req.body
  const open = (items || []).filter((i) => !i.done)
  if (!client || open.length === 0) {
    const load = open.length > 6 ? 'heavy' : open.length > 2 ? 'balanced' : 'light'
    return res.json({
      summary: open.length === 0
        ? 'Nothing on your plate — enjoy the calm.'
        : `You have ${open.length} open item${open.length === 1 ? '' : 's'}.`,
      focus: open.slice(0, 3).map((i) => i.title),
      load,
      ai: false,
    })
  }
  try {
    const list = open
      .map((i) => `- [${i.type}] ${i.title} (${i.category}${i.dueDate ? `, due ${i.dueDate}` : ''}, ${i.priority})`)
      .join('\n')
    const result = await askJson({
      system:
        'You forecast the user\'s day from their open todos and events. ' +
        `Current local datetime: ${now}. Prioritize by due date and priority. Be encouraging but honest about overload.`,
      user: `Open items:\n${list}`,
      schema: forecastSchema,
      maxTokens: 700,
      model: MODEL_FAST,
      label: 'forecast',
    })
    res.json({ ...result, ai: true })
  } catch (err) {
    console.error('forecast failed:', err.message)
    res.status(502).json({ error: 'forecast failed' })
  }
})

app.post('/api/suggest', async (req, res) => {
  const { history, now } = req.body
  if (!client || !history || history.length < 4) {
    return res.json({ suggestions: [], ai: false })
  }
  try {
    const list = history
      .slice(-40)
      .map((i) => `- ${i.title} (${i.category}, added ${i.createdAt?.slice(0, 10)})`)
      .join('\n')
    const result = await askJson({
      system:
        'You detect recurring patterns in a user\'s todo history and predict what they will likely need next. ' +
        `Current local datetime: ${now}. Only suggest items with a genuine repeating pattern (weekly groceries, monthly bills, regular workouts). ` +
        'Never suggest something already open. If no clear pattern, return an empty list.',
      user: `Recent history (oldest first):\n${list}`,
      schema: suggestSchema,
      maxTokens: 700,
      model: MODEL_FAST,
      label: 'suggest',
    })
    res.json({ ...result, ai: true })
  } catch (err) {
    console.error('suggest failed:', err.message)
    res.json({ suggestions: [], ai: false })
  }
})

app.listen(PORT, () => {
  console.log(`Torganize server on :${PORT}`)
  if (hasKey) {
    console.log(`  AI enabled — fast: ${MODEL_FAST}, smart: ${MODEL_SMART}`)
    console.log('  Per-call cost is printed below as you use the app.')
  } else {
    console.log('  AI DISABLED (no ANTHROPIC_API_KEY) — using keyword fallback, $0.00')
  }
})
