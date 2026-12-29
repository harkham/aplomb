import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { Point } from '../../shared/plan.ts'
import type { Picture } from '../../shared/types.ts'
import { src } from './api.ts'
import { PLUMB } from './Logo.tsx'
import { LoupeButtons, useLoupe } from './loupe.tsx'

/** Un simple toucher de l'image : sans glisser, ni zoomer, ni attraper le fil. Rend l'endroit, de 0 à 1. */
function useTouch(loupe: ReturnType<typeof useLoupe>, onTouch?: (at: Point) => void) {
  const from = useRef<Point | null>(null)
  return {
    down: (e: PointerEvent) => { from.current = e.isPrimary && e.button === 0 && !(e.target as Element).closest('.plumb') ? { x: e.clientX, y: e.clientY } : null },
    up: (e: PointerEvent) => {
      const start = from.current
      from.current = null
      if (start && !loupe.pinched() && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) onTouch?.(loupe.onImage(e))
    },
  }
}

/** Avant / après : le projet d'abord, en entier. Le fil à plomb se tire vers la droite pour revoir aujourd'hui. */
export function Compare({ projectId, before, after, label, corner, onTouch, children }: {
  projectId: string
  before: Picture
  after: string
  label: string
  corner?: ReactNode
  onTouch?: (at: Point) => void
  /** Un aperçu à montrer par-dessus le projet. */
  children?: ReactNode
}) {
  const [x, setX] = useState(0)
  const loupe = useLoupe(before.id)
  const { box } = loupe
  const touch = useTouch(loupe, onTouch)
  /** Image agrandie : on la fait glisser, sauf en attrapant le fil. */
  const dragging = useRef(false)
  const bob = useRef<SVGSVGElement>(null)
  const last = useRef(0)
  /** Où le doigt s'est posé, tant qu'il n'a pas vraiment bougé : un simple clic ne déplace pas le fil. */
  const start = useRef<number | null>(null)

  useEffect(() => setX(0), [before.id])

  const move = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    setX(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)))
    // Le plomb traîne un peu derrière la main, puis revient à la verticale.
    const swing = Math.max(-22, Math.min(22, (e.clientX - last.current) * 1.6))
    last.current = e.clientX
    bob.current?.style.setProperty('--swing', `${swing}deg`)
  }
  const rest = () => bob.current?.style.setProperty('--swing', '0deg')
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: x - 5, ArrowRight: x + 5, Home: 0, End: 100 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setX(Math.min(100, Math.max(0, to)))
  }

  return (
    <div
      className={`compare${loupe.zoomed ? ' zoomed' : ''}`} ref={box}
      style={{ '--x': `${x}%`, '--ratio': before.width / before.height } as CSSProperties}
      onPointerDown={(e) => {
        dragging.current = loupe.zoomed && !(e.target as Element).closest('.plumb')
        loupe.down(e)
        touch.down(e)
        last.current = start.current = e.clientX
      }}
      onPointerMove={(e) => {
        if (loupe.move(e, dragging.current) || (start.current !== null && Math.abs(e.clientX - start.current) < 4)) return
        start.current = null
        move(e)
      }}
      onPointerUp={(e) => { touch.up(e); loupe.up(e); rest() }} onPointerCancel={(e) => { loupe.up(e); rest() }} onDoubleClick={loupe.twice}
    >
      <div className="scene">
        <div className="lens" style={loupe.style}>
          <img src={after} alt={`Projet : ${label}`} draggable={false} />
          {children}
        </div>
        <div className="before">
          <div className="lens" style={loupe.style}><img src={src(projectId, before, 'full')} alt="Aujourd'hui" draggable={false} /></div>
        </div>
      </div>
      <span className="tag left" style={{ opacity: x > 14 ? 1 : 0 }}>Aujourd'hui</span>
      <span className="tag right" style={{ opacity: x < 86 ? 1 : 0 }}>Projet</span>
      <div
        className="plumb" role="slider" tabIndex={0} aria-label="Comparer aujourd'hui et le projet"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x)} aria-valuetext={`${Math.round(x)} % aujourd'hui`} onKeyDown={keys}
      >
        <svg ref={bob} viewBox="25 33.5 14 28" width="28" height="56" aria-hidden="true">{PLUMB}</svg>
        {x === 0 && !loupe.zoomed && <small aria-hidden="true">Glissez vers la droite pour revoir aujourd'hui</small>}
      </div>
      <LoupeButtons loupe={loupe} corner={corner} />
    </div>
  )
}

/** Une seule image, à regarder de près. */
export function Still({ id, url, ratio, alt, corner, over, onTap, onTouch, onHover, children }: {
  id: string
  url: string
  ratio: number
  alt: string
  corner?: ReactNode
  /** Ce qui suit l'image quand on l'agrandit. */
  over?: ReactNode
  /** Un simple toucher, sans glisser ni zoomer. */
  onTap?: (e: PointerEvent) => void
  /** La même chose, mais deux touchers rapides zooment encore. */
  onTouch?: (at: Point) => void
  onHover?: (e: PointerEvent | null) => void
  children?: ReactNode
}) {
  const loupe = useLoupe(id)
  const touch = useTouch(loupe, onTouch)
  const start = useRef<{ x: number; y: number } | null>(null)
  const still = (e: PointerEvent) => !!start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) < 8
  return (
    <div
      className={`compare idle${loupe.zoomed ? ' zoomed' : ''}${onTap || onTouch ? ' touchable' : ''}`} ref={loupe.box} style={{ '--ratio': ratio } as CSSProperties}
      onPointerDown={(e) => { loupe.down(e); touch.down(e); start.current = e.isPrimary ? { x: e.clientX, y: e.clientY } : null }}
      onPointerMove={(e) => { loupe.move(e, true); if (e.pointerType === 'mouse' && !e.buttons) onHover?.(e) }}
      onPointerUp={(e) => { touch.up(e); loupe.up(e); if (onTap && still(e)) onTap(e) }}
      onPointerCancel={loupe.up} onPointerLeave={() => onHover?.(null)}
      // Deux touchers rapides choisissent deux parties de suite : ils ne zooment pas.
      onDoubleClick={onTap ? undefined : loupe.twice}
    >
      <div className="scene"><div className="lens" style={loupe.style}><img src={url} alt={alt} draggable={false} />{over}</div></div>
      {children}
      <LoupeButtons loupe={loupe} corner={corner} />
    </div>
  )
}
