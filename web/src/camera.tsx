import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { Point } from '../../shared/plan.ts'

/** Zoom et déplacement d'une image dans son cadre, à la molette, à deux doigts ou en glissant. */
export function useCamera(width: number, height: number) {
  const port = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const pinch = useRef<{ gap: number; mid: Point } | null>(null)
  const [cam, setCam] = useState({ z: 0.1, x: 0, y: 0 })
  const [fitted, setFitted] = useState(false)

  const fit = useCallback(() => {
    const r = port.current!.getBoundingClientRect()
    const z = Math.min(r.width / width, r.height / height)
    setCam({ z, x: (r.width - width * z) / 2, y: (r.height - height * z) / 2 })
    setFitted(true)
  }, [width, height])
  useLayoutEffect(() => {
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [fit])

  const pan = (dx: number, dy: number) => setCam((c) => ({ ...c, x: c.x + dx, y: c.y + dy }))
  const zoomAt = (at: Point, factor: number) => setCam((c) => {
    const z = Math.min(12, Math.max(0.05, c.z * factor))
    return { z, x: at.x - ((at.x - c.x) * z) / c.z, y: at.y - ((at.y - c.y) * z) / c.z }
  })
  useEffect(() => {
    const el = port.current!
    // React écoute la molette en mode passif : impossible d'y bloquer le défilement de la page.
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const local = (e: PointerEvent): Point => {
    const r = port.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const fingers = () => {
    const [a, b] = [...pointers.current.values()]
    return { gap: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  }

  return {
    port, cam, fitted, fit, pan, zoomAt, local,
    toImage: (s: Point): Point => ({ x: (s.x - cam.x) / cam.z, y: (s.y - cam.y) / cam.z }),
    toScreen: (p: Point): Point => ({ x: p.x * cam.z + cam.x, y: p.y * cam.z + cam.y }),
    world: { width, height, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})` },
    // Ces trois fonctions renvoient vrai quand le geste est un zoom à deux doigts, ou n'est pas à traiter.
    down(e: PointerEvent<HTMLDivElement>) {
      e.currentTarget.setPointerCapture(e.pointerId)
      pointers.current.set(e.pointerId, local(e))
      if (pointers.current.size === 2) pinch.current = fingers()
      return !!pinch.current
    },
    move(e: PointerEvent) {
      if (!pointers.current.has(e.pointerId)) return true
      pointers.current.set(e.pointerId, local(e))
      const old = pinch.current
      if (!old) return false
      if (pointers.current.size === 2) {
        const next = fingers()
        pinch.current = next
        pan(next.mid.x - old.mid.x, next.mid.y - old.mid.y)
        zoomAt(next.mid, next.gap / Math.max(1, old.gap))
      }
      return true
    },
    up(e: PointerEvent) {
      if (!pointers.current.delete(e.pointerId)) return true
      if (!pinch.current) return false
      if (!pointers.current.size) pinch.current = null
      return true
    },
  }
}

export function Zoom({ camera: { port, zoomAt, fit } }: { camera: ReturnType<typeof useCamera> }) {
  const zoom = (factor: number) => zoomAt({ x: port.current!.clientWidth / 2, y: port.current!.clientHeight / 2 }, factor)
  return (
    <div className="zoom" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" aria-label="Zoomer" onClick={() => zoom(1.5)}>+</button>
      <button type="button" aria-label="Dézoomer" onClick={() => zoom(1 / 1.5)}>−</button>
      <button type="button" onClick={fit}>Tout voir</button>
    </div>
  )
}
