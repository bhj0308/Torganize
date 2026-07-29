import { Preferences } from '@capacitor/preferences'
import { isNative } from './native.js'

const ITEMS_KEY = 'torganize.items.v1'
const SETTINGS_KEY = 'torganize.settings.v1'

async function readKey(key, fallback) {
  try {
    if (isNative) {
      const { value } = await Preferences.get({ key })
      return value ? JSON.parse(value) : fallback
    }
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

async function writeKey(key, data) {
  try {
    const value = JSON.stringify(data)
    if (isNative) await Preferences.set({ key, value })
    else localStorage.setItem(key, value)
  } catch {}
}

export const storage = {
  load: () => readKey(ITEMS_KEY, []),
  save: (items) => writeKey(ITEMS_KEY, items),
  loadSettings: () => readKey(SETTINGS_KEY, {}),
  saveSettings: (s) => writeKey(SETTINGS_KEY, s),
}

// The API base URL is resolved once at startup and cached in module scope so
// every api.* call is synchronous. Native builds have no dev-server proxy, so
// without a configured URL they run offline (items still save, AI is skipped).
let apiBase = import.meta.env.VITE_API_URL || ''

export async function initApiBase() {
  const s = await storage.loadSettings()
  if (s.apiUrl) apiBase = s.apiUrl.replace(/\/+$/, '')
  return apiBase
}

export function getApiBase() {
  return apiBase
}

export async function setApiBase(url) {
  apiBase = (url || '').replace(/\/+$/, '')
  const s = await storage.loadSettings()
  await storage.saveSettings({ ...s, apiUrl: apiBase })
  return apiBase
}
