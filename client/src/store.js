import { useEffect, useRef, useState } from 'react'
import { storage } from './storage.js'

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

  const add = (item) => setItems((prev) => [item, ...prev])
  const update = (id, patch) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  const remove = (id) => setItems((prev) => prev.filter((i) => i.id !== id))
  const restore = (item) => setItems((prev) => [item, ...prev])
  const toggle = (id) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, done: !i.done, completedAt: !i.done ? new Date().toISOString() : null } : i)))

  return { items, add, update, remove, restore, toggle }
}
