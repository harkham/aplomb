import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import type { Point } from '../../shared/plan.ts'
import { BAND, markOf, type Mark } from '../../shared/spot.ts'
import { LoupeButtons, useLoupe } from './loupe.tsx'

/** L'endroit montré sur la photo, pour une retouche ou une correction. Il ne vaut que pour cette image. */
export function useSpot(imageId?: string) {
  const [marks, setMarks] = useState<Mark[]>([])
  /** La photo attend qu'on trace dessus. */
  const [drawing, setDrawing] = useState(false)
  const reset = () => { setMarks([]); setDrawing(false) }
  useEffect(reset, [imageId])
  return { marks, setMarks, drawing, setDrawing, reset }
}
export type Spot = ReturnType<typeof useSpot>

/** L'endroit en blanc sur noir, à la taille de la photo : c'est ce que le serveur attend. */
export function spotPng(marks: Mark[], { width, height }: { width: number; height: number }): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')!
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = ctx.strokeStyle = '#fff'
  ctx.lineWidth = BAND * width
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const { path, closed } of marks) {
    ctx.beginPath()
    for (const p of path) ctx.lineTo(p.x * width, p.y * height)
    if (closed) { ctx.closePath(); ctx.fill() }
    ctx.stroke()
  }
  return canvas.convertToBlob({ type: 'image/png' })
}

/** La photo, sur laquelle on entoure ce qui doit changer. Deux doigts, ou les boutons, servent à zoomer. */
export function SpotStage({ id, url, ratio, alt, spot, corner }: { id: string; url: string; ratio: number; alt: string; spot: Spot; corner?: ReactNode }) {
  const loupe = useLoupe(id)
  const mask = useId()
  const image = useRef<SVGSVGElement>(null)
  /** Le tracé en cours. Vide dès qu'un deuxième doigt se pose : c'était un zoom. */
  const [trace, setTrace] = useState<Point[]>([])
  const [missed, setMissed] = useState(false)
  const { marks, setMarks } = spot

  const at = (e: PointerEvent): Point => {
    const r = image.current!.getBoundingClientRect()
    const share = (v: number) => Math.min(1, Math.max(0, v))
    return { x: share((e.clientX - r.left) / r.width), y: share((e.clientY - r.top) / r.height) }
  }
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button) return
    loupe.down(e)
    setTrace(e.isPrimary ? [at(e)] : [])
  }
  const move = (e: PointerEvent) => {
    if (loupe.move(e, false) || !trace.length) return
    const next = at(e)
    setTrace((path) => [...path, next])
  }
  const up = (e: PointerEvent) => {
    loupe.up(e)
    if (!trace.length) return
    const mark = e.type === 'pointerup' ? markOf(trace, ratio) : null
    setTrace([])
    setMissed(!mark)
    if (mark) setMarks([...marks, mark])
  }

  // Mille unités de haut : le trait garde la même épaisseur dans les deux sens.
  const [w, h] = [1000 * ratio, 1000]
  const line = (path: Point[], closed: boolean) => `M${path.map((p) => `${(p.x * w).toFixed(1)} ${(p.y * h).toFixed(1)}`).join('L')}${closed ? 'Z' : ''}`
  return (
    <div className={`compare idle circling${loupe.zoomed ? ' zoomed' : ''}`} ref={loupe.box} style={{ '--ratio': ratio } as CSSProperties} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div className="scene">
        <div className="lens" style={loupe.style}>
          <img src={url} alt={alt} draggable={false} />
          <svg ref={image} className="spots" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ '--trait-fin': `${2.5 / loupe.k}px` } as CSSProperties} aria-hidden="true">
            <mask id={mask}>
              <rect width={w} height={h} fill="#fff" />
              {marks.map((m, i) => <path key={i} d={line(m.path, m.closed)} fill={m.closed ? '#000' : 'none'} stroke="#000" strokeWidth={BAND * w} strokeLinejoin="round" strokeLinecap="round" />)}
            </mask>
            {marks.length > 0 && <rect className="rest" width={w} height={h} mask={`url(#${mask})`} />}
            {marks.map((m, i) => <path key={i} className="mark-line" d={line(m.path, m.closed)} />)}
            {trace.length > 1 && <path className="mark-line" d={line(trace, false)} />}
          </svg>
        </div>
      </div>
      <span className="tag left">{missed ? 'Gardez appuyé, et faites le tour' : marks.length ? 'Seul cet endroit changera' : "Entourez l'endroit à changer"}</span>
      <LoupeButtons loupe={loupe} corner={corner} />
    </div>
  )
}
