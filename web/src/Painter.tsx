import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { codeOf, copyPans, crossed, emptyPans, encircle, freeId, insidePolygon, remember, snap, split, upright, type Pans, type Photo } from '../../shared/pans.ts'
import { nearestPoint, type Box, type Point } from '../../shared/plan.ts'
import type { Scale } from '../../shared/types.ts'
import { useCamera, Zoom } from './camera.tsx'
import { loadPans, panAt, stroke, tint, toPng } from './mask.ts'

export interface Paint {
  code: number
  name: string
  color: string
}
export type Tool = 'pan' | 'couper' | 'pinceau' | 'contour' | 'mesure' | 'main'

const TOOLS: Record<Tool, { name: string; help: string }> = {
  pan: { name: 'Choisir', help: 'Touchez une partie de la maison, puis dites ce que c’est, ou laissez-la telle quelle.' },
  couper: { name: 'Séparer', help: 'Touchez l’endroit où deux murs ou deux toits se rejoignent, ou tirez un trait dessus même à peu près : la coupe se cale sur l’arête. Vous pouvez aussi entourer la partie à détacher.' },
  pinceau: { name: 'Pinceau', help: 'Peignez sur la photo. Zoomez pour être précis : le pinceau garde la même taille à l’écran.' },
  contour: { name: 'Contour', help: 'Posez des points autour de la partie voulue, puis touchez le premier, en jaune, pour fermer. Pour corriger, faites glisser un point, ou touchez-le puis supprimez-le.' },
  mesure: { name: 'Mesurer', help: 'Tirez un trait sur une longueur connue, par exemple la hauteur d’une porte, puis indiquez sa vraie dimension.' },
  main: { name: 'Déplacer', help: 'Faites glisser la photo. La molette, ou deux doigts, servent à zoomer.' },
}
const HISTORY = 40
const [SHORTCUT, DELETE] = /Mac|iPhone|iPad/.test(navigator.platform) ? ['⌘Z', '⌫'] : ['Ctrl+Z', 'Suppr']
/** Largeur de la photo où l'on cherche les arêtes : assez pour un angle de mur, sans suivre chaque joint. */
const SIGHT = 1200
/** De combien une coupe peut se décaler pour trouver l'arête, en pixels d'écran : zoomer rend donc plus précis. */
const [NEAR, NEAR_TAP] = [26, 14]
/** Pour saisir un point du contour, en pixels d'écran : à quelle distance, et de combien bouger avant qu'il ne suive. */
const gripOf = (e: PointerEvent) => (e.pointerType === 'touch' ? { reach: 20, slip: 8 } : { reach: 14, slip: 3 })

/** Tout ce que « Revenir en arrière » peut défaire. Une fois ici, un dessin n'est plus jamais modifié. */
interface Step {
  pans: Pans
  line?: Scale
  /** Le contour en cours. */
  points: Point[]
}

/** Les parties de la maison, et la dernière case pour ne rien changer. */
export function Paints({ paints, erase, value, disabled, onPick }: { paints: Paint[]; erase: string; value?: number; disabled?: boolean; onPick: (code: number) => void }) {
  return (
    <div className="paints" role="group" aria-label="Partie de la maison">
      {[...paints, { code: 0, name: erase, color: '' }].map((p) => (
        <button type="button" key={p.code} aria-pressed={value === p.code} disabled={disabled} onClick={() => onPick(p.code)}>
          <i className={p.code ? 'swatch' : 'swatch none'} style={{ background: p.color || undefined }} />{p.name}
        </button>
      ))}
    </div>
  )
}

/** Le même calque, avec un pan changé de zone, ou laissé tel quel. Il reste connu : on peut toujours le reprendre. */
export function withZone(pans: Pans, id: number, code: number): Pans {
  const next = copyPans(pans, false)
  if (code) next.zones[id] = code
  next.off[id] = code ? 0 : 1
  return next
}

/** Dessin d'un calque par-dessus une photo : choisir un pan, le couper en deux, peindre, tracer un contour, mesurer. */
export function Painter({ title, src, width, height, paints, layerUrl, tools, firstTool, erase = 'Laisser tel quel', submit = 'Enregistrer', scale, measured, extra, onSave, onClose }: {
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
  const [blank] = useState(() => emptyPans({ width, height }))
  const pans = useRef(blank)
  /** Le calque tel qu'à l'ouverture. */
  const opened = useRef(blank)
  const undo = useRef<Step[]>([])
  const redo = useRef<Step[]>([])
  const gesture = useRef<{ kind: 'paint' | 'pan' | 'measure' | 'cut' | 'point'; last: Point; before?: Step; id?: number; moved?: boolean } | null>(null)
  /** La photo en petit, lue à la première coupe. */
  const sight = useRef<Promise<Photo> | null>(null)

  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tool, setTool] = useState<Tool>(firstTool ?? tools[0])
  const [code, setCode] = useState(paints[0].code)
  const [size, setSize] = useState(36)
  const [opacity, setOpacity] = useState(55)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [points, setPoints] = useState<Point[]>([])
  /** Le point du contour qu'on a choisi, ou -1. */
  const [picked, setPicked] = useState(-1)
  /** Le trait de coupe en train d'être tiré. */
  const [trace, setTrace] = useState<Point[]>([])
  /** Le pan choisi, et ce qu'il faut en dire. */
  const [chosen, setChosen] = useState(0)
  const [pointed, setPointed] = useState(0)
  const [note, setNote] = useState('')
  const [line, setLine] = useState<Scale | undefined>(scale)
  const [meters, setMeters] = useState(scale ? String(scale.meters).replace('.', ',') : '')
  const [space, setSpace] = useState(false)
  const [version, setVersion] = useState(0)
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)

  const colors = Object.fromEntries(paints.map((p) => [p.code, p.color]))
  const lit = tool === 'pan' ? chosen || pointed : 0
  const draw = useCallback((box?: Box) => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) tint(ctx, pans.current, colors, lit, box)
  }, [JSON.stringify(colors), lit])
  useEffect(() => draw(), [draw])

  useEffect(() => {
    if (!layerUrl) return setReady(true)
    let alive = true
    loadPans(layerUrl, width, height).then((found) => {
      if (!alive) return
      pans.current = opened.current = found
      setReady(true)
      setVersion((v) => v + 1)
    }, () => alive && setFailed(true))
    return () => { alive = false }
  }, [layerUrl, width, height])
  useEffect(() => { if (ready) draw() }, [ready])

  const now = (): Step => ({ pans: pans.current, line, points })
  /** À appeler avant de dessiner : le dessin d'avant reste intact dans l'historique. */
  const fresh = () => {
    const before = now()
    pans.current = copyPans(pans.current)
    return before
  }
  const show = (step: Step) => {
    pans.current = step.pans
    setLine(step.line)
    setPoints(step.points)
    setPicked(-1)
    setNote('')
    // Un contour retrouvé se reprend avec son outil.
    if (step.points.length) { setTool('contour'); setChosen(0) }
    // Le pan choisi n'existe peut-être plus.
    if (chosen && !step.pans.ids.includes(chosen)) setChosen(0)
    draw()
    setVersion((v) => v + 1)
  }
  const commit = (before: Step) => {
    undo.current = remember(undo.current, before, HISTORY)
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
  const back = () => travel(undo, redo)
  const forth = () => travel(redo, undo)
  /** Change le contour en cours. Chaque point posé, déplacé ou supprimé se défait à part. */
  const plot = (next: Point[]) => {
    commit(now())
    setPoints(next)
    setPicked(-1)
  }
  const dropPoint = () => plot(points.filter((_, k) => k !== picked))
  /** Où dessiner : à la suite d'un pan de la même zone s'il y en a un tout près, sinon dans un nouveau. */
  const target = (near?: Point) => {
    if (!code) return 0
    const p = pans.current
    const same = (id: number) => id > 0 && codeOf(p, id) === code
    if (near) for (const r of [0, radius, 2 * radius, 4 * radius]) {
      for (let k = 0; k < 12; k++) {
        const id = panAt(p, { x: near.x + r * Math.cos((k * Math.PI) / 6), y: near.y + r * Math.sin((k * Math.PI) / 6) })
        if (same(id)) return id
      }
    }
    const id = (tools.includes('pan') || !p.zones.includes(code)) && freeId(p)
    if (!id) return p.zones.findIndex((_, k) => same(k))
    p.zones[id] = code
    p.off[id] = 0
    return id
  }
  /** Revenir en arrière rend ensuite le contour avec ses points : on peut encore les corriger. */
  const closeContour = () => {
    if (points.length < 3) return
    const before = fresh()
    const id = target()
    insidePolygon(pans.current, points, (from, to) => pans.current.ids.fill(id, from, to))
    draw()
    commit(before)
    setPoints([])
    setPicked(-1)
  }

  const choose = (code: number) => {
    if (!chosen || codeOf(pans.current, chosen) === code) return
    const before = now()
    pans.current = withZone(pans.current, chosen, code)
    setNote('')
    draw()
    commit(before)
  }

  /** La photo en pixels, pour y chercher l'arête d'un mur. */
  const look = () => (sight.current ??= (async () => {
    const img = new Image()
    img.src = src
    await img.decode()
    const [w, h] = [Math.min(SIGHT, width), Math.round((height * Math.min(SIGHT, width)) / width)]
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img, 0, 0, w, h)
    return { data: ctx.getImageData(0, 0, w, h).data, channels: 4, width: w, height: h }
  })())

  /** Sépare un pan : un point touche son angle, un trait le suit, une boucle entoure ce qu'il faut détacher. */
  const cut = async (path: Point[]) => {
    const [a, b] = [path[0], path.at(-1)!]
    const gap = Math.hypot(b.x - a.x, b.y - a.y)
    const length = path.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : 0), 0)
    const tap = length * cam.z < 8
    const loop = length * cam.z > 80 && gap < 0.35 * length
    const photo = loop ? null : await look().catch(() => null)
    const before = fresh()
    const p = pans.current
    let part = 0
    if (loop) part = encircle(p, path)
    else {
      const id = tap ? panAt(p, a, 6 / cam.z) : crossed(p, a, b).id
      const line = id ? (tap ? upright(p, id, a) : crossed(p, a, b).line) : null
      if (line) {
        const k = photo ? photo.width / width : 1
        const scaled = line.map((q) => ({ x: q.x * k, y: q.y * k })) as [Point, Point]
        const found = photo ? snap(photo, scaled, ((tap ? NEAR_TAP : NEAR) / cam.z) * k, (x, y) => p.ids[Math.floor(y / k) * width + Math.floor(x / k)] === id) : scaled
        part = split(p, id, ...(found.map((q) => ({ x: q.x / k, y: q.y / k })) as [Point, Point]))
      }
    }
    setTrace([])
    if (!part) {
      pans.current = before.pans
      setNote('Rien à séparer ici. Visez l’endroit où deux murs ou deux toits de la même couleur se rejoignent, ou entourez la partie à détacher.')
      return
    }
    commit(before)
    setChosen(part)
    setTool('pan')
    setNote('C’est séparé. Que faire de cette partie ?')
  }

  const measuredMeters = Number(meters.replace(',', '.'))
  const fullScale = line && measuredMeters > 0 ? { ...line, meters: measuredMeters } : undefined
  const scaleChanged = JSON.stringify(fullScale) !== JSON.stringify(scale)
  const painted = pans.current !== opened.current
  const dirty = painted || scaleChanged
  const leave = () => {
    if (dirty && !asking) setAsking(true)
    else onClose()
  }
  /** La touche Échap lâche d'abord ce qu'on tient, puis ferme. */
  const escape = () => {
    if (gesture.current) return
    if (picked >= 0) setPicked(-1)
    else if (points.length) plot([])
    else if (chosen) { setChosen(0); setNote('') }
    else leave()
  }

  // Raccourcis clavier, sans gêner la saisie d'une longueur.
  useEffect(() => {
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement && e.target.type !== 'range'
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return
      if (e.key === ' ') { e.preventDefault(); setSpace(true) }
      if (e.key === 'Enter' && points.length && !gesture.current) { e.preventDefault(); closeContour() }
      if ((e.key === 'Delete' || e.key === 'Backspace') && picked >= 0 && !gesture.current) { e.preventDefault(); dropPoint() }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? forth() : back() }
    }
    const up = (e: KeyboardEvent) => e.key === ' ' && setSpace(false)
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up) }
  })

  const ratio = (i: Point) => ({ x: Math.min(1, Math.max(0, i.x / width)), y: Math.min(1, Math.max(0, i.y / height)) })
  const inside = (i: Point) => ({ x: Math.min(width, Math.max(0, i.x)), y: Math.min(height, Math.max(0, i.y)) })
  const radius = size / 2 / cam.z

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!ready || (e.pointerType === 'mouse' && e.button > 1)) return
    const s = camera.local(e)
    if (camera.down(e)) {
      // Un deuxième doigt : c'était un zoom, pas un coup de pinceau.
      const g = gesture.current
      if (g?.before) show(g.before)
      gesture.current = null
      setTrace([])
      return
    }
    const i = toImage(s)
    if (tool === 'main' || space || e.button === 1) gesture.current = { kind: 'pan', last: s }
    else if (tool === 'pinceau') {
      const before = fresh()
      const id = target(i)
      gesture.current = { kind: 'paint', last: i, before, id }
      draw(stroke(pans.current, i, i, radius, id))
    } else if (tool === 'couper') {
      gesture.current = { kind: 'cut', last: i }
      setNote('')
      setTrace([i])
    } else if (tool === 'contour') {
      const id = nearestPoint(points.map(at), s, gripOf(e).reach)
      if (id >= 0) gesture.current = { kind: 'point', last: i, before: now(), id }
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
    if (!g && tool === 'pan' && e.pointerType === 'mouse') setPointed(panAt(pans.current, toImage(s)))
    if (g?.kind === 'pan') {
      camera.pan(s.x - g.last.x, s.y - g.last.y)
      g.last = s
    } else if (g?.kind === 'paint') {
      const i = toImage(s)
      draw(stroke(pans.current, g.last, i, radius, g.id!))
      g.last = i
    } else if (g?.kind === 'cut') {
      const next = toImage(s)
      setTrace((path) => [...path, next])
    } else if (g?.kind === 'point') {
      const i = toImage(s)
      const [dx, dy] = [i.x - g.last.x, i.y - g.last.y]
      if (!g.moved && Math.hypot(dx, dy) * cam.z < gripOf(e).slip) return
      g.moved = true
      setPicked(g.id!)
      setPoints(g.before!.points.map((p, k) => (k === g.id ? inside({ x: p.x + dx, y: p.y + dy }) : p)))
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
      if (e.type === 'pointercancel') setTrace([])
      else cut(trace)
    }
    if (g?.kind === 'point') {
      if (e.type === 'pointercancel') setPoints(g.before!.points)
      else if (g.moved) commit(g.before!)
      else if (g.id === 0 && points.length >= 3) closeContour()
      else setPicked(g.id === picked ? -1 : g.id!)
    }
    if (g || e.type === 'pointercancel') return
    const i = toImage(camera.local(e))
    if (tool === 'contour') {
      plot([...points, inside(i)])
    } else if (tool === 'pan') {
      const id = panAt(pans.current, i, 8 / cam.z)
      setChosen(id === chosen ? 0 : id)
      setNote(id ? '' : 'Aplomb ne connaît rien ici. Pour l’ajouter, dessinez-le avec « Contour » ou « Pinceau ».')
    }
  }

  const save = async () => {
    setSaving(true)
    const ok = await onSave(await toPng(pans.current), fullScale, painted)
    setSaving(false)
    if (ok) onClose()
  }

  const shares = () => {
    const p = pans.current
    const n = new Array<number>(256).fill(0)
    for (const id of p.ids) n[id]++
    const sums = new Array<number>(16).fill(0)
    n.forEach((x, id) => { if (id) sums[codeOf(p, id)] += x / p.ids.length })
    return sums
  }
  const [summary, setSummary] = useState<ReactNode>(null)
  const scaleKey = JSON.stringify(fullScale)
  useEffect(() => { setSummary(measured && fullScale ? measured(shares(), fullScale) : null) }, [version, scaleKey])

  const ends = line && [at({ x: line.x1 * width, y: line.y1 * height }), at({ x: line.x2 * width, y: line.y2 * height })]
  const paint = paints.find((p) => p.code === code)
  const overPoint = tool === 'contour' && !space && cursor && nearestPoint(points.map(at), cursor, 14) >= 0
  const change = (t: Tool) => { if (points.length) plot([]); setTool(t); setTrace([]); setChosen(0); setPointed(0); setNote('') }

  return (
    <dialog ref={dialog} className="painter" aria-label={title} onCancel={(e) => { e.preventDefault(); escape() }}>
      <header className="nuit">
        <h2>{title}</h2>
      </header>

      <div className={`port ${space ? 'main' : tool}${overPoint ? ' on-move' : ''}`} ref={camera.port} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => { setCursor(null); setPointed(0) }}>
        <div className="world" style={camera.world}>
          <img src={src} width={width} height={height} alt="" draggable={false} />
          <canvas ref={canvas} width={width} height={height} style={{ opacity: opacity / 100 }} />
        </div>
        <svg className="guides" aria-hidden="true">
          {points.length > 0 && <polygon points={points.map(at).map((p) => `${p.x},${p.y}`).join(' ')} style={{ '--c': paint?.color ?? '#fff' } as React.CSSProperties} />}
          {points.map((p, i) => <circle key={i} className={`dot${i ? '' : ' first'}${i === picked ? ' picked' : ''}`} cx={at(p).x} cy={at(p).y} r={i === picked ? 8 : i ? 5 : 7} />)}
          {trace.length > 0 && <polyline className="cut" points={trace.map(at).map((p) => `${p.x},${p.y}`).join(' ')} />}
          {tool === 'mesure' && ends && <><line className="ruler" x1={ends[0].x} y1={ends[0].y} x2={ends[1].x} y2={ends[1].y} />{ends.map((p, i) => <circle key={i} className="dot" cx={p.x} cy={p.y} r="6" />)}</>}
          {tool === 'pinceau' && cursor && !space && <circle className="brush" cx={cursor.x} cy={cursor.y} r={size / 2} />}
        </svg>
        {!ready && <p className="port-note" role="status">{failed ? 'Les zones ne se chargent pas. Fermez, puis réessayez.' : 'Chargement des zones'}</p>}
        <div className="history" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          {undo.current.length > 0 && <button type="button" onClick={back}><Arrow />Revenir en arrière <kbd>{SHORTCUT}</kbd></button>}
          {picked >= 0 && <button type="button" onClick={dropPoint}>Supprimer ce point <kbd>{DELETE}</kbd></button>}
          {redo.current.length > 0 && <button type="button" onClick={forth}><Arrow forth />Rétablir</button>}
        </div>
        <Zoom camera={camera} />
      </div>

      <div className="tools">
        <div className="tool-list" role="group" aria-label="Outil">
          {tools.map((t) => <button type="button" key={t} aria-pressed={tool === t} onClick={() => change(t)}>{TOOLS[t].name}</button>)}
        </div>
        {note ? <p role="status"><strong>{note}</strong></p> : <p className="hint">{TOOLS[tool].help}</p>}
        {tool === 'pan' && <Paints paints={paints} erase={erase} disabled={!chosen} value={chosen ? codeOf(pans.current, chosen) : undefined} onPick={choose} />}
        {tool === 'pan' && chosen > 0 && tools.includes('couper') && <button type="button" className="quiet" onClick={() => change('couper')}>Il y en a deux ici : les séparer</button>}
        {(tool === 'pinceau' || tool === 'contour') && <Paints paints={paints} erase={erase} value={code} onPick={setCode} />}
        {tool === 'pinceau' && <label className="slide">Taille du pinceau<input type="range" min="6" max="160" value={size} onChange={(e) => setSize(+e.target.value)} /></label>}
        {points.length > 0 && <button type="button" className="primary" disabled={points.length < 3} onClick={closeContour}>Fermer le contour</button>}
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
