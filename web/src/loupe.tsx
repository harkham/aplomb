import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react'

const MOST = 8
/** L'agrandissement, et le décalage en fractions du cadre : il tient quand la fenêtre change de taille. */
interface Lens {
  k: number
  x: number
  y: number
}
const WHOLE: Lens = { k: 1, x: 0, y: 0 }
/** L'image couvre toujours tout son cadre. */
const held = ({ k, x, y }: Lens): Lens => ({ k, x: Math.min(0, Math.max(1 - k, x)), y: Math.min(0, Math.max(1 - k, y)) })

/** Regarder de près une image posée dans une page qui défile : pincement, double-clic, boutons, puis glisser. */
export function useLoupe(imageId: string) {
  const box = useRef<HTMLDivElement>(null)
  const [lens, setLens] = useState(WHOLE)
  const now = useRef(lens)
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const pinching = useRef(false)

  const set = (next: Lens) => setLens((now.current = held(next)))
  useEffect(() => set(WHOLE), [imageId])

  const spot = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const zoomAt = (at: { x: number; y: number }, factor: number) => {
    const c = now.current
    const k = Math.min(MOST, Math.max(1, c.k * factor))
    set({ k, x: at.x - ((at.x - c.x) * k) / c.k, y: at.y - ((at.y - c.y) * k) / c.k })
  }
  /** Renvoie faux quand l'image est déjà au bord. */
  const pan = (dx: number, dy: number) => {
    const c = now.current
    set({ ...c, x: c.x + dx, y: c.y + dy })
    return now.current.x !== c.x || now.current.y !== c.y
  }

  useEffect(() => {
    const el = box.current!
    // Molette seule : elle fait défiler la page, sauf en plein écran où il n'y a rien à faire défiler.
    const wheel = (e: WheelEvent) => {
      const { width, height } = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) zoomAt(spot(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.003)))
      else if (now.current.k > 1) { if (!pan(-e.deltaX / width, -e.deltaY / height)) return }
      else if (el.closest('.full')) zoomAt(spot(e), Math.exp(-e.deltaY * 0.003))
      else return
      e.preventDefault()
    }
    // Safari signale le pincement du pavé tactile à sa façon.
    let scale = 1
    const gesture = (e: Event) => {
      e.preventDefault()
      const g = e as Event & { scale: number; clientX: number; clientY: number }
      if (e.type === 'gesturechange' && !fingers.current.size) zoomAt(spot(g), g.scale / scale)
      scale = e.type === 'gesturestart' ? 1 : g.scale
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('gesturestart', gesture)
    el.addEventListener('gesturechange', gesture)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('gesturestart', gesture)
      el.removeEventListener('gesturechange', gesture)
    }
  }, [])

  const pair = () => {
    const [a, b] = [...fingers.current.values()]
    const { width: w, height: h } = box.current!.getBoundingClientRect()
    return { gap: Math.max(1, Math.hypot((a.x - b.x) * w, (a.y - b.y) * h)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }

  return {
    /** L'endroit touché, de 0 à 1 sur l'image entière, même agrandie. */
    onImage(e: PointerEvent) {
      const [at, c] = [spot(e), now.current]
      return { x: (at.x - c.x) / c.k, y: (at.y - c.y) / c.k }
    },
    /** Deux doigts sont ou étaient posés : ce n'est pas un simple toucher. */
    pinched: () => pinching.current,
    box, k: lens.k, zoomed: lens.k > 1, zoomAt, whole: () => set(WHOLE), full: lens.k >= MOST,
    style: lens.k > 1 ? ({ transform: `translate(${lens.x * 100}%, ${lens.y * 100}%) scale(${lens.k})` } as CSSProperties) : undefined,
    down(e: PointerEvent<HTMLElement>) {
      e.currentTarget.setPointerCapture(e.pointerId)
      fingers.current.set(e.pointerId, spot(e))
      if (fingers.current.size === 2) pinching.current = true
    },
    /** Renvoie vrai quand le geste est pris : pincement, ou déplacement si `drag`. */
    move(e: PointerEvent, drag: boolean) {
      const old = fingers.current.get(e.pointerId)
      if (!old) return true
      const from = fingers.current.size === 2 ? pair() : null
      const to = spot(e)
      fingers.current.set(e.pointerId, to)
      if (from) {
        const next = pair()
        pan(next.x - from.x, next.y - from.y)
        zoomAt(next, next.gap / from.gap)
      } else if (drag && !pinching.current) pan(to.x - old.x, to.y - old.y)
      return drag || pinching.current
    },
    up(e: PointerEvent) {
      fingers.current.delete(e.pointerId)
      if (!fingers.current.size) pinching.current = false
    },
    twice: (e: MouseEvent) => (now.current.k > 1 ? set(WHOLE) : zoomAt(spot(e), 2.5)),
  }
}

/** Le plein écran d'un cadre. Safari sur iPhone ne le propose pas : le cadre recouvre alors toute la page. */
export function useFull() {
  const frame = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(!!frame.current && document.fullscreenElement === frame.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  useEffect(() => {
    if (!full) return
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && !document.fullscreenElement && setFull(false)
    addEventListener('keydown', escape)
    document.body.style.overflow = 'hidden'
    return () => { removeEventListener('keydown', escape); document.body.style.overflow = '' }
  }, [full])
  const toggle = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else if (full) setFull(false)
    else if (document.fullscreenEnabled) frame.current!.requestFullscreen().catch(() => setFull(true))
    else setFull(true)
  }
  return { frame, full, toggle }
}

export const FullButton = ({ full, toggle }: Pick<ReturnType<typeof useFull>, 'full' | 'toggle'>) => (
  <div className="zoom expand" {...quiet}>
    <button type="button" aria-label={full ? 'Quitter le plein écran' : 'Plein écran'} title={full ? 'Quitter le plein écran (Échap)' : 'Plein écran'} onClick={toggle}>
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <path d={full ? 'M8 3v5H3M12 3v5h5M8 17v-5H3M12 17v-5h5' : 'M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{full ? 'Quitter' : 'Plein écran'}</span>
    </button>
  </div>
)

/** Un bouton posé sur l'image ne la fait ni glisser, ni zoomer. */
const quiet = { onPointerDown: (e: PointerEvent) => e.stopPropagation(), onDoubleClick: (e: MouseEvent) => e.stopPropagation() }

/** `corner` : ce qui va dans l'autre coin de l'image. */
export function LoupeButtons({ loupe, corner }: { loupe: ReturnType<typeof useLoupe>; corner?: ReactNode }) {
  const zoom = (factor: number) => loupe.zoomAt({ x: 0.5, y: 0.5 }, factor)
  return (<>
    <div className="zoom" {...quiet}>
      <button type="button" aria-label="Agrandir" title="Agrandir (ou pincer, ou double-clic)" disabled={loupe.full} onClick={() => zoom(1.6)}>+</button>
      <button type="button" aria-label="Réduire" title="Réduire" disabled={!loupe.zoomed} onClick={() => zoom(1 / 1.6)}>−</button>
      {loupe.zoomed && <button type="button" onClick={loupe.whole}>Tout voir</button>}
    </div>
    {corner}
  </>)
}
