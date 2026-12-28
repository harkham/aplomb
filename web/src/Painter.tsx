import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { Box, Point } from '../../shared/plan.ts'
import type { Scale } from '../../shared/types.ts'
import { useCamera, Zoom } from './camera.tsx'
import { fillBlock, fillPolygon, loadCodes, stroke, tint, toPng, type Codes } from './mask.ts'

export interface Paint {
  code: number
  name: string
  color: string
}
export type Tool = 'pinceau' | 'contour' | 'pan' | 'couper' | 'mesure' | 'main'

const TOOLS: Record<Tool, { name: string; help: string }> = {
  pinceau: { name: 'Pinceau', help: 'Peignez sur la photo. Zoomez pour être précis : le pinceau garde la même taille à l’écran.' },
  contour: { name: 'Contour', help: 'Posez des points autour de la partie voulue, puis cliquez sur le premier point pour fermer.' },
  pan: { name: 'Pan entier', help: 'Cliquez sur une partie déjà colorée : tout le pan prend la couleur choisie, ou s’efface avec « Ne pas toucher ».' },
  couper: { name: 'Couper', help: 'Tirez un trait à l’angle de deux murs pour les séparer. Ensuite, « Pan entier » n’en prendra qu’un.' },
  mesure: { name: 'Mesurer', help: 'Tirez un trait sur une longueur connue, par exemple la hauteur d’une porte, puis indiquez sa vraie dimension.' },
  main: { name: 'Déplacer', help: 'Faites glisser la photo. La molette, ou deux doigts, servent à zoomer.' },
}
const HISTORY = 40
const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z'

/** Tout ce que « Revenir en arrière » peut défaire. Une fois ici, un dessin n'est plus jamais modifié. */
interface Step {
  codes: Codes
  cuts: [Point, Point][]
  line?: Scale
}

/** Dessin d'un calque par-dessus une photo : pinceau, contour point par point, pan entier, mesure. */
export function Painter({ title, src, width, height, paints, layerUrl, tools, firstTool, erase = 'Ne pas toucher', submit = 'Enregistrer', scale, measured, extra, onSave, onClose }: {
  title: string
  src: string
  width: number
  height: number
  paints: Paint[]
  layerUrl?: string
  tools: Tool[]
  firstTool?: Tool
  erase?: string
  submit?: string
  scale?: Scale
  /** Résumé des surfaces, à partir de la part de l'image occupée par chaque code. */
  measured?: (shares: number[], scale: Scale) => ReactNode
  extra?: ReactNode
  onSave: (png: Blob, scale: Scale | undefined, painted: boolean) => Promise<boolean>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  const camera = useCamera(width, height)
  const { cam, toImage, toScreen: at } = camera
  const canvas = useRef<HTMLCanvasElement>(null)
  const codes = useRef<Codes>(new Uint8Array(width * height))
  /** Le calque tel qu'à l'ouverture. */
  const opened = useRef(codes.current)
  const undo = useRef<Step[]>([])
  const redo = useRef<Step[]>([])
  const gesture = useRef<{ kind: 'paint' | 'pan' | 'measure' | 'cut'; last: Point; before?: Step } | null>(null)

  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tool, setTool] = useState<Tool>(firstTool ?? tools[0])
  const [code, setCode] = useState(paints[0].code)
  const [size, setSize] = useState(36)
  const [opacity, setOpacity] = useState(55)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [points, setPoints] = useState<Point[]>([])
  const [cuts, setCuts] = useState<[Point, Point][]>([])
  const [line, setLine] = useState<Scale | undefined>(scale)
  const [meters, setMeters] = useState(scale ? String(scale.meters).replace('.', ',') : '')
  const [space, setSpace] = useState(false)
  const [version, setVersion] = useState(0)
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)

  const colors = Object.fromEntries(paints.map((p) => [p.code, p.color]))
  const draw = useCallback((box?: Box) => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) tint(ctx, codes.current, colors, box)
  }, [JSON.stringify(colors)])

  useEffect(() => {
    if (!layerUrl) return setReady(true)
    let alive = true
    loadCodes(layerUrl, width, height).then((c) => {
      if (!alive) return
      codes.current = opened.current = c
      draw()
      setReady(true)
      setVersion((v) => v + 1)
    }, () => alive && setFailed(true))
    return () => { alive = false }
  }, [layerUrl, width, height, draw])

  const now = (): Step => ({ codes: codes.current, cuts, line })
  /** À appeler avant de dessiner : le dessin d'avant reste intact dans l'historique. */
  const fresh = () => {
    const before = now()
    codes.current = codes.current.slice()
    return before
  }
  const show = (step: Step) => {
    codes.current = step.codes
    setCuts(step.cuts)
    setLine(step.line)
    draw()
    setVersion((v) => v + 1)
  }
  const commit = (before: Step) => {
    undo.current = [...undo.current.slice(1 - HISTORY), before]
    redo.current = []
    setVersion((v) => v + 1)
  }
  const travel = (from: typeof undo, to: typeof undo) => {
    if (gesture.current) return
    const next = from.current.pop()
    if (!next) return
    to.current.push(now())
    show(next)
  }
  // Un contour en cours se défait point par point.
  const back = () => (points.length ? setPoints(points.slice(0, -1)) : travel(undo, redo))
  const forth = () => { if (!points.length) travel(redo, undo) }
  const closeContour = (list = points) => {
    if (list.length >= 3) {
      const before = fresh()
      fillPolygon(codes.current, width, height, list, code)
      draw()
      commit(before)
    }
    setPoints([])
  }

  const measuredMeters = Number(meters.replace(',', '.'))
  const fullScale = line && measuredMeters > 0 ? { ...line, meters: measuredMeters } : undefined
  const scaleChanged = JSON.stringify(fullScale) !== JSON.stringify(scale)
  const painted = codes.current !== opened.current
  const dirty = painted || scaleChanged
  const leave = () => {
    if (points.length) setPoints([])
    else if (dirty && !asking) setAsking(true)
    else onClose()
  }

  // Raccourcis clavier, sans gêner la saisie d'une longueur.
  useEffect(() => {
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement && e.target.type !== 'range'
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return
      if (e.key === ' ') { e.preventDefault(); setSpace(true) }
      if (e.key === 'Enter' && points.length) { e.preventDefault(); closeContour() }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? forth() : back() }
    }
    const up = (e: KeyboardEvent) => e.key === ' ' && setSpace(false)
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up) }
  })

  const inside = (i: Point) => i.x >= 0 && i.y >= 0 && i.x < width && i.y < height
  const ratio = (i: Point) => ({ x: Math.min(1, Math.max(0, i.x / width)), y: Math.min(1, Math.max(0, i.y / height)) })
  const radius = size / 2 / cam.z

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!ready || (e.pointerType === 'mouse' && e.button > 1)) return
    const s = camera.local(e)
    if (camera.down(e)) {
      // Un deuxième doigt : c'était un zoom, pas un coup de pinceau.
      const g = gesture.current
      if (g?.before) show(g.before)
      gesture.current = null
      return
    }
    const i = toImage(s)
    if (tool === 'main' || space || e.button === 1) gesture.current = { kind: 'pan', last: s }
    else if (tool === 'pinceau') {
      gesture.current = { kind: 'paint', last: i, before: fresh() }
      draw(stroke(codes.current, width, height, i, i, radius, code))
    } else if (tool === 'couper') {
      gesture.current = { kind: 'cut', last: i, before: now() }
      setCuts([...cuts, [i, i]])
    } else if (tool === 'mesure') {
      const r = ratio(i)
      gesture.current = { kind: 'measure', last: i, before: now() }
      setLine({ x1: r.x, y1: r.y, x2: r.x, y2: r.y, meters: 0, pitch: line?.pitch ?? 45 })
    }
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = camera.local(e)
    setCursor(e.pointerType === 'touch' ? null : s)
    if (camera.move(e)) return
    const g = gesture.current
    if (g?.kind === 'pan') {
      camera.pan(s.x - g.last.x, s.y - g.last.y)
      g.last = s
    } else if (g?.kind === 'paint') {
      const i = toImage(s)
      draw(stroke(codes.current, width, height, g.last, i, radius, code))
      g.last = i
    } else if (g?.kind === 'cut') {
      const end = toImage(s)
      setCuts((all) => [...all.slice(0, -1), [g.last, end]])
    } else if (g?.kind === 'measure') {
      const r = ratio(toImage(s))
      setLine((l) => l && { ...l, x2: r.x, y2: r.y })
    }
  }
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (camera.up(e)) return
    const g = gesture.current
    gesture.current = null
    if (g?.kind === 'paint' || g?.kind === 'measure') commit(g.before!)
    if (g?.kind === 'cut') {
      const [a, b] = cuts.at(-1)!
      // Un simple clic n'est pas un trait.
      if (Math.hypot(a.x - b.x, a.y - b.y) * cam.z < 8) setCuts(cuts.slice(0, -1))
      else { commit(g.before!); setTool('pan') }
    }
    if (g || e.type === 'pointercancel') return
    const i = toImage(camera.local(e))
    if (tool === 'contour') {
      const first = points[0]
      const closes = first && points.length >= 3 && Math.hypot(first.x - i.x, first.y - i.y) * cam.z < 14
      if (closes) closeContour()
      else setPoints([...points, { x: Math.min(width, Math.max(0, i.x)), y: Math.min(height, Math.max(0, i.y)) }])
    } else if (tool === 'pan' && inside(i)) {
      const before = fresh()
      if (fillBlock(codes.current, width, height, i, code, cuts)) { draw(); commit(before) }
      else codes.current = before.codes
    }
  }

  const save = async () => {
    setSaving(true)
    const ok = await onSave(await toPng(codes.current, width, height), fullScale, painted)
    setSaving(false)
    if (ok) onClose()
  }

  const shares = () => {
    const n = new Array<number>(16).fill(0)
    for (const c of codes.current) n[c]++
    return n.map((x) => x / codes.current.length)
  }
  const [summary, setSummary] = useState<ReactNode>(null)
  const scaleKey = JSON.stringify(fullScale)
  useEffect(() => { setSummary(measured && fullScale ? measured(shares(), fullScale) : null) }, [version, scaleKey])

  const ends = line && [at({ x: line.x1 * width, y: line.y1 * height }), at({ x: line.x2 * width, y: line.y2 * height })]
  const paint = paints.find((p) => p.code === code)
  const paints0 = [...paints, { code: 0, name: erase, color: '' }]

  return (
    <dialog ref={dialog} className="painter" aria-label={title} onCancel={(e) => { e.preventDefault(); leave() }}>
      <header className="nuit">
        <h2>{title}</h2>
      </header>

      <div className={`port ${space ? 'main' : tool}`} ref={camera.port} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setCursor(null)}>
        <div className="world" style={camera.world}>
          <img src={src} width={width} height={height} alt="" draggable={false} />
          <canvas ref={canvas} width={width} height={height} style={{ opacity: opacity / 100 }} />
        </div>
        <svg className="guides" aria-hidden="true">
          {points.length > 0 && <polygon points={points.map(at).map((p) => `${p.x},${p.y}`).join(' ')} style={{ '--c': paint?.color ?? '#fff' } as React.CSSProperties} />}
          {points.map((p, i) => <circle key={i} className={i ? 'dot' : 'dot first'} cx={at(p).x} cy={at(p).y} r={i ? 4 : 7} />)}
          {cuts.map(([a, b], i) => <line key={i} className="cut" x1={at(a).x} y1={at(a).y} x2={at(b).x} y2={at(b).y} />)}
          {tool === 'mesure' && ends && <><line className="ruler" x1={ends[0].x} y1={ends[0].y} x2={ends[1].x} y2={ends[1].y} />{ends.map((p, i) => <circle key={i} className="dot" cx={p.x} cy={p.y} r="6" />)}</>}
          {tool === 'pinceau' && cursor && !space && <circle className="brush" cx={cursor.x} cy={cursor.y} r={size / 2} />}
        </svg>
        {!ready && <p className="port-note" role="status">{failed ? 'Les zones ne se chargent pas. Fermez, puis réessayez.' : 'Chargement des zones'}</p>}
        <div className="history" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          {(points.length > 0 || undo.current.length > 0) && <button type="button" onClick={back}><Arrow />{points.length > 0 ? 'Enlever le dernier point' : 'Revenir en arrière'} <kbd>{SHORTCUT}</kbd></button>}
          {!points.length && redo.current.length > 0 && <button type="button" onClick={forth}><Arrow forth />Rétablir</button>}
        </div>
        <Zoom camera={camera} />
      </div>

      <div className="tools">
        <div className="tool-list" role="group" aria-label="Outil">
          {tools.map((t) => <button type="button" key={t} aria-pressed={tool === t} onClick={() => { setTool(t); setPoints([]) }}>{TOOLS[t].name}</button>)}
        </div>
        <p className="hint">{TOOLS[tool].help}</p>
        {tool !== 'mesure' && tool !== 'main' && tool !== 'couper' && (
          <div className="paints" role="group" aria-label="Partie de la maison">
            {paints0.map((p) => (
              <button type="button" key={p.code} aria-pressed={code === p.code} onClick={() => setCode(p.code)}>
                <i className={p.code ? 'swatch' : 'swatch none'} style={{ background: p.color || undefined }} />{p.name}
              </button>
            ))}
          </div>
        )}
        {cuts.length > 0 && <button type="button" className="quiet" onClick={() => { commit(now()); setCuts([]) }}>{cuts.length > 1 ? 'Effacer les traits de coupe' : 'Effacer le trait de coupe'}</button>}
        {tool === 'pinceau' && <label className="slide">Taille du pinceau<input type="range" min="6" max="160" value={size} onChange={(e) => setSize(+e.target.value)} /></label>}
        {points.length > 0 && <button type="button" className="primary" disabled={points.length < 3} onClick={() => closeContour()}>Fermer le contour</button>}
        {tool === 'mesure' && (
          <div className="measure">
            <label>Longueur du trait, en mètres
              <input value={meters} inputMode="decimal" placeholder="2,05" disabled={!line} onChange={(e) => setMeters(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))} />
            </label>
            {line && (
              <label className="slide">Pente du toit : {line.pitch}°
                <input type="range" min="10" max="70" value={line.pitch} onChange={(e) => setLine({ ...line, pitch: +e.target.value })} />
              </label>
            )}
            {summary ?? <p className="hint">Une porte d'entrée fait en général 2,05 m de haut. La photo doit être prise à peu près de face.</p>}
          </div>
        )}
        <label className="slide">Couleurs plus ou moins visibles<input type="range" min="0" max="90" value={opacity} onChange={(e) => setOpacity(+e.target.value)} /></label>
        {extra}
      </div>

      <footer>
        {asking
          ? <><p>Quitter sans enregistrer ?</p><button type="button" onClick={() => setAsking(false)}>Continuer</button><button type="button" className="danger" onClick={onClose}>Quitter</button></>
          : <><button type="button" onClick={leave}>Fermer</button><button type="button" className="primary" disabled={!ready || !dirty || saving} onClick={save}>{saving ? 'Enregistrement' : submit}</button></>}
      </footer>
    </dialog>
  )
}

const Arrow = ({ forth }: { forth?: boolean }) => (
  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" style={forth ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M7.5 3.5 3.5 7.5l4 4M4 7.5h7.5a4.5 4.5 0 0 1 0 9H7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
