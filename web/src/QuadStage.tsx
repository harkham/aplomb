import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { apply, box, invert, isClean, plane, project, widen, type Point, type Quad } from '../../shared/plan.ts'
import { meters, type Size } from '../../shared/types.ts'
import { useCamera, Zoom } from './camera.tsx'

const GRAB = 20
/** En dessous de cette largeur à l'écran, on ouvre l'image zoomée sur l'objet. */
const COMFORT = 130
/** Les tailles s'arrondissent à 5 cm quand on tire un côté. */
const STEP = 0.05
const MIN = 0.2

type Grip = { kind: 'corner' | 'side'; n: number } | { kind: 'move' | 'pan' | 'sketch' }

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const css = (points: Point[]) => points.map((p) => `${p.x},${p.y}`).join(' ')

/** Un rectangle posé en perspective sur une photo, qu'on déplace et qu'on déforme à la main. Positions en pixels de l'image. */
export function QuadStage({ title, src, width, height, quad, size, model, band, frame, onChange, onSketch, children, footer, onClose }: {
  title: string
  src: string
  width: number
  height: number
  quad: Quad | null
  /** Taille réelle en mètres : affichée, et modifiable en tirant les côtés. */
  size?: Size
  /** Image de l'objet, déformée pour remplir le rectangle. */
  model?: { src: string; width: number; height: number }
  /** Largeur en mètres de l'encadrement à dessiner autour. */
  band?: number
  /** Un second cadre, celui du repère. */
  frame?: Quad
  onChange: (quad: Quad, size?: Size) => void
  /** S'il est donné, on trace un cadre au lieu de déplacer l'objet. Un simple clic donne deux points égaux. */
  onSketch?: (a: Point, b: Point) => void
  children: ReactNode
  footer: ReactNode
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  const camera = useCamera(width, height)
  const { toImage, toScreen } = camera
  const gesture = useRef<{ grip: Grip; from: Point; last: Point; quad: Quad | null; size?: Size } | null>(null)
  const [sketch, setSketch] = useState<[Point, Point] | null>(null)
  const [over, setOver] = useState<Grip['kind']>('pan')

  const screen = quad?.map(toScreen) as Quad | undefined
  const sides = screen?.map((p, i) => mid(p, screen[(i + 1) % 4]))
  // Sur un petit écran, les poignées rétrécissent avec l'objet : il reste toujours de quoi le saisir au milieu.
  const least = screen ? Math.min(...screen.map((p, i) => Math.hypot(p.x - screen[(i + 1) % 4].x, p.y - screen[(i + 1) % 4].y))) : 0
  const [grab, dot] = [Math.min(GRAB, least / 3.5), Math.min(8, Math.max(4, least / 9))]

  /** Ce que la main attrape : un coin, un côté, l'objet lui-même, ou la photo. */
  const gripAt = (s: Point): Grip => {
    if (onSketch) return { kind: 'sketch' }
    if (!quad || !screen) return { kind: 'pan' }
    const near = (points: Point[]) => {
      const d = points.map((p) => Math.hypot(p.x - s.x, p.y - s.y))
      const n = d.indexOf(Math.min(...d))
      return d[n] < grab ? n : -1
    }
    const corner = near(screen)
    if (corner >= 0) return { kind: 'corner', n: corner }
    const side = size ? near(sides!) : -1
    if (side >= 0) return { kind: 'side', n: side }
    const p = apply(invert(plane(quad, 1, 1)), toImage(s))
    return { kind: p.x > 0 && p.y > 0 && p.x < 1 && p.y < 1 ? 'move' : 'pan' }
  }

  /** Refuse une position impossible : coins croisés, ou objet passé derrière l'horizon. */
  const put = (next: Quad, nextSize?: Size) => {
    const inFrame = next.every((p) => p.x > -0.4 * width && p.x < 1.4 * width && p.y > -0.4 * height && p.y < 1.4 * height)
    if (inFrame && isClean(next)) onChange(next, nextSize)
  }
  const slide = (q: Quad, from: Point, to: Point) => {
    const { w, h } = size ?? { w: 1, h: 1 }
    const m = plane(q, w, h)
    const [a, b] = [from, to].map((p) => apply(invert(m), p))
    put(project(m, box(b.x - a.x, b.y - a.y, b.x - a.x + w, b.y - a.y + h)))
  }

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button > 1) return
    const s = camera.local(e)
    if (camera.down(e)) {
      if (gesture.current?.quad) onChange(gesture.current.quad, gesture.current.size)
      gesture.current = null
      return setSketch(null)
    }
    const grip: Grip = e.button === 1 ? { kind: 'pan' } : gripAt(s)
    gesture.current = { grip, from: toImage(s), last: s, quad, size }
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = camera.local(e)
    if (!gesture.current) setOver(gripAt(s).kind)
    if (camera.move(e)) return
    const g = gesture.current
    if (!g) return
    const p = toImage(s)
    if (g.grip.kind === 'pan') camera.pan(s.x - g.last.x, s.y - g.last.y)
    else if (g.grip.kind === 'sketch') setSketch([g.from, p])
    else if (g.quad && g.grip.kind === 'move') slide(g.quad, g.from, p)
    else if (g.quad && g.grip.kind === 'corner') {
      const { n } = g.grip
      put(g.quad.map((c, i) => (i === n ? { x: c.x + p.x - g.from.x, y: c.y + p.y - g.from.y } : c)) as Quad)
    } else if (g.quad && g.size && g.grip.kind === 'side') {
      const { w, h } = g.size
      const m = plane(g.quad, w, h)
      const q = apply(invert(m), p)
      const fit = (x: number) => Math.max(MIN, Math.round(x / STEP) * STEP)
      const [x0, y0, x1, y1] = [
        [0, h - fit(h - q.y), w, h], [0, 0, fit(q.x), h], [0, 0, w, fit(q.y)], [w - fit(w - q.x), 0, w, h],
      ][g.grip.n]
      if (Number.isFinite(q.x + q.y)) put(project(m, box(x0, y0, x1, y1)), { w: +(x1 - x0).toFixed(2), h: +(y1 - y0).toFixed(2) })
    }
    g.last = s
  }
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (camera.up(e)) return
    const g = gesture.current
    gesture.current = null
    setSketch(null)
    if (g?.grip.kind !== 'sketch' || e.type === 'pointercancel') return
    const end = toImage(camera.local(e))
    onSketch?.(g.from, Math.hypot(end.x - g.from.x, end.y - g.from.y) * camera.cam.z < 8 ? g.from : end)
  }
  /** Au clavier : un centimètre à la fois, dix avec Majuscule. */
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!to || !quad || e.target !== camera.port.current) return
    e.preventDefault()
    const d = e.shiftKey ? 0.1 : 0.01
    const { w, h } = size ?? { w: 1, h: 1 }
    put(project(plane(quad, w, h), box(to[0] * d, to[1] * d, w + to[0] * d, h + to[1] * d)))
  }

  // Un fil qui change de taille à l'écran sous un simple zoom gênerait : tout ce qui guide est dessiné hors de l'image.
  const outline = quad && size && band ? widen(quad, size.w, size.h, band).map(toScreen) : null
  const [a, b, c, d, e, f, g, h] = quad && model ? plane(quad, model.width, model.height) : []
  const sketched = sketch && box(sketch[0].x, sketch[0].y, sketch[1].x, sketch[1].y).map(toScreen)

  useEffect(() => camera.port.current?.focus(), [])
  const placed = !!quad && camera.fitted
  useEffect(() => {
    if (!placed || least >= COMFORT * 0.7) return
    const { clientWidth, clientHeight } = camera.port.current!
    const [xs, ys] = [screen!.map((p) => p.x), screen!.map((p) => p.y)]
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // Les quatre coins restent toujours à l'écran.
    const factor = Math.min(COMFORT / least, (clientWidth * 0.85) / (x1 - x0), (clientHeight * 0.85) / (y1 - y0))
    if (factor <= 1) return
    camera.pan(clientWidth / 2 - (x0 + x1) / 2, clientHeight / 2 - (y0 + y1) / 2)
    camera.zoomAt({ x: clientWidth / 2, y: clientHeight / 2 }, factor)
  }, [placed])

  return (
    <dialog ref={dialog} className="painter" aria-label={title} onCancel={(ev) => { ev.preventDefault(); onClose() }}>
      <header className="nuit"><h2>{title}</h2></header>
      <div className={`port on-${onSketch ? 'sketch' : over}`} ref={camera.port} tabIndex={0} role="application" aria-label="Photo : les flèches du clavier déplacent l'élément d'un centimètre"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}>
        <div className="world" style={camera.world}>
          <img src={src} width={width} height={height} alt="" draggable={false} />
          {quad && model && (
            <img className="model" src={model.src} alt="" draggable={false}
              style={{ width: model.width, height: model.height, transform: `matrix3d(${[a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, 1].join()})` }} />
          )}
        </div>
        <svg className="guides" aria-hidden="true">
          {frame && <polygon className="gauge" points={css(frame.map(toScreen))} />}
          {sketched && <polygon className="gauge" points={css(sketched)} />}
          {outline && <polygon className="band" points={css(outline)} />}
          {screen && !onSketch && (
            <>
              <polygon className={model ? 'object' : 'object plain'} points={css(screen)} />
              {size && sides!.map((p, i) => <rect key={i} className="grip" x={p.x - dot * 0.75} y={p.y - dot * 0.75} width={dot * 1.5} height={dot * 1.5} rx="2" />)}
              {screen.map((p, i) => <circle key={i} className="grip" cx={p.x} cy={p.y} r={dot} />)}
              {size && <text x={sides![0].x} y={sides![0].y - 16} textAnchor="middle">{meters(size.w)} m</text>}
              {size && <text x={sides![3].x - 14} y={sides![3].y + 5} textAnchor="end">{meters(size.h)} m</text>}
            </>
          )}
        </svg>
        <Zoom camera={camera} />
      </div>
      <div className="tools">{children}</div>
      <footer>{footer}</footer>
    </dialog>
  )
}
