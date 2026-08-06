import { useEffect, useRef, useState } from 'react'
import { storage } from './storage.js'
import {
  addItem, updateItem, removeItem,
  toggleDone, isRecurring, completeRecurring,
} from './lib.js'

export function useItems() {
  const [items, setItems] = useState([])
  const loaded = useRef(false)

  useEffect(() => {
    storage.load().then((saved) => {
      setItems(saved)
      loaded.current = true
    })
  }, [])

  useEffect(() => {
    if (loaded.current) storage.save(items)
  }, [items])

  const add = (item) => setItems((prev) => addItem(prev, item))
  const update = (id, patch) => setItems((prev) => updateItem(prev, id, patch))
  const remove = (id) => setItems((prev) => removeItem(prev, id))
  const restore = (item) => setItems((prev) => addItem(prev, item))
  // Completing a recurring item advances it to the next occurrence rather
  // than closing it, so the series continues.
  const toggle = (id) =>
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i
        const now = new Date().toISOString()
        return !i.done && isRecurring(i) ? completeRecurring(i, now) : toggleDone(i, now)
      })
    )

  return { items, add, update, remove, restore, toggle }
}
