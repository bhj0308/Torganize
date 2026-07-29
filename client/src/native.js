import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { LocalNotifications } from '@capacitor/local-notifications'

export const isNative = Capacitor.isNativePlatform()

export function haptic(style = 'light') {
  if (!isNative) return
  const map = { light: ImpactStyle.Light, medium: ImpactStyle.Medium, heavy: ImpactStyle.Heavy }
  Haptics.impact({ style: map[style] || ImpactStyle.Light }).catch(() => {})
}

let notifPermission = null

export async function ensureNotifPermission() {
  if (!isNative) {
    if (!('Notification' in window)) return false
    if (Notification.permission === 'granted') return true
    if (Notification.permission === 'denied') return false
    const p = await Notification.requestPermission()
    return p === 'granted'
  }
  if (notifPermission === null) {
    const status = await LocalNotifications.checkPermissions()
    if (status.display !== 'granted') {
      const req = await LocalNotifications.requestPermissions()
      notifPermission = req.display === 'granted'
    } else {
      notifPermission = true
    }
  }
  return notifPermission
}

// Stable numeric id derived from the item's string id (native notifications need ints)
function numericId(id) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return Math.abs(h) % 2147483647
}

export async function scheduleReminder(item) {
  if (!item.dueDate) return
  const when = new Date(item.dueDate.length === 10 ? item.dueDate + 'T09:00' : item.dueDate)
  if (isNaN(when) || when <= new Date()) return
  const ok = await ensureNotifPermission()
  if (!ok) return
  if (isNative) {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: numericId(item.id),
          title: `${item.emoji} ${item.title}`,
          body: item.category,
          schedule: { at: when },
        },
      ],
    }).catch(() => {})
  }
  // Web: notifications only fire while the app is open via SW push — skipped here.
}

export async function cancelReminder(item) {
  if (!isNative) return
  await LocalNotifications.cancel({ notifications: [{ id: numericId(item.id) }] }).catch(() => {})
}
