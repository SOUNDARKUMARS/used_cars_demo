import { useEffect, useRef, useState } from 'react'
import { getStoredTestDrives } from '../data/carStorage'
import { fetchCarInterestRows } from '../lib/supabase'

const EMPTY = { wishlists: {}, testDrives: {} }

function personKey(row) {
  const phone = String(row.phone || '').replace(/\s+/g, '')
  return phone || String(row.id || '')
}

function tallyTestDrives(rows) {
  const people = {}
  for (const row of rows) {
    const carId = row?.carId || row?.car_id
    if (!carId || row.status === 'Cancelled') continue
    const key = String(carId)
    if (!people[key]) people[key] = new Set()
    const who = personKey(row)
    if (who) people[key].add(who)
  }
  const counts = {}
  for (const [carId, set] of Object.entries(people)) counts[carId] = set.size
  return counts
}

function tallyWishlists(rows) {
  const counts = {}
  for (const row of rows) {
    if (!row?.car_id) continue
    const key = String(row.car_id)
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}

function mergeDrives(remote, local) {
  const byId = new Map()
  for (const row of local) {
    if (row?.id) byId.set(String(row.id), row)
  }
  for (const row of remote) {
    if (row?.id) byId.set(String(row.id), row)
  }
  return [...byId.values()]
}

export default function useCarInterestCounts() {
  const [interest, setInterest] = useState(EMPTY)
  const generation = useRef(0)

  useEffect(() => {
    let active = true

    const load = async () => {
      const started = ++generation.current
      let remoteDrives = null
      let saves = null
      try {
        const rows = await fetchCarInterestRows()
        remoteDrives = rows.drives
        saves = rows.saves
      } catch {
        remoteDrives = null
        saves = null
      }
      if (!active || started !== generation.current) return

      const localDrives = getStoredTestDrives()
      const drives = mergeDrives(remoteDrives || [], localDrives)
      const testDrives = tallyTestDrives(drives)

      setInterest((prev) => ({
        wishlists: saves ? tallyWishlists(saves) : prev.wishlists,
        testDrives,
      }))
    }

    const onWishlist = (event) => {
      const detail = event.detail || {}
      if (detail.refresh) {
        load()
        return
      }
      if (!detail.carId) return
      generation.current += 1
      const key = String(detail.carId)
      setInterest((prev) => {
        const current = prev.wishlists[key] || 0
        const next = Math.max(0, current + (detail.added ? 1 : -1))
        return {
          ...prev,
          wishlists: { ...prev.wishlists, [key]: next },
        }
      })
    }

    load()
    window.addEventListener('nova_test_drives_updated', load)
    window.addEventListener('nova_wishlist_updated', onWishlist)
    window.addEventListener('focus', load)
    return () => {
      active = false
      window.removeEventListener('nova_test_drives_updated', load)
      window.removeEventListener('nova_wishlist_updated', onWishlist)
      window.removeEventListener('focus', load)
    }
  }, [])

  return interest
}
