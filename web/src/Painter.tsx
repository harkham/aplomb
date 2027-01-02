import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { codeOf, copyPans, crossed, emptyPans, encircle, freeId, insidePolygon, remember, snap, split, upright, type Pans, type Photo } from '../../shared/pans.ts'
import { nearestPoint, type Box, type Point } from '../../shared/plan.ts'
import { fit, lay, zoneUnder, type Aim } from '../../shared/touch.ts'
import type { Scale } from '../../shared/types.ts'
import { useCamera, Zoom } from './camera.tsx'
import { Icon, type IconName } from './icons.tsx'
import { loadPans, panAt, stroke, tint, toPng, veil } from './mask.ts'
import { useTouch, type Readiness } from './touch.ts'

export interface Paint {
  code: number
  name: string
  color: string
}
export type Tool = 'pan' | 'toucher' | 'couper' | 'pinceau' | 'contour' | 'mesure' | 'main'

const TOOLS: Record<Tool, { name: string; icon: IconName; help: string }> = {
  pan: { name: 'Choisir', icon: 'choisir', help: 'Touchez une partie de la maison, puis dites ce que c’est, ou laissez-la telle quelle.' },
  toucher: { name: 'Toucher', icon: 'toucher', help: 'Touchez un toit, un sol ou une porte : Aplomb en trouve le contour. Pour un mur en pierre, tirez plutôt un cadre autour.' },
  couper: { name: 'Séparer', icon: 'separer', help: 'Touchez l’endroit où deux murs ou deux toits se rejoignent, ou tirez un trait dessus même à peu près : la coupe se cale sur l’arête. Vous pouvez aussi entourer la partie à détacher.' },
  pinceau: { name: 'Pinceau', icon: 'pinceau', help: 'Peignez sur la photo. Zoomez pour être précis : le pinceau garde la même taille à l’écran.' },
  contour: { name: 'Contour', icon: 'contour', help: 'Posez des points autour de la partie voulue, puis touchez le premier, en jaune, pour fermer. Pour corriger, faites glisser un point, ou touchez-le puis supprimez-le.' },
  mesure: { name: 'Mesurer', icon: 'mesurer', help: 'Tirez un trait sur une longueur connue, par exemple la hauteur d’une porte, puis indiquez sa vraie dimension.' },
  main: { name: 'Déplacer', icon: 'deplacer', help: 'Faites glisser la photo. La molette, ou deux doigts, servent à zoomer.' },
}
const HISTORY = 40
const [SHORTCUT, DELETE] = /Mac|iPhone|iPad/.test(navigator.platform) ? ['⌘Z', '⌫'] : ['Ctrl+Z', 'Suppr']
/** Largeur de la photo où l'on cherche les arêtes : assez pour un angle de mur, sans suivre chaque joint. */
const SIGHT = 1200
/** De combien une coupe peut se décaler pour trouver l'arête, en pixels d'écran : zoomer rend donc plus précis. */
const [NEAR, NEAR_TAP] = [26, 14]
/** Pour saisir un point du contour, en pixels d'écran : à quelle distance, et de combien bouger avant qu'il ne suive. */
const gripOf = (e: PointerEvent) => (e.pointerType === 'touch' ? { reach: 20, slip: 8 } : { reach: 14, slip: 3 })

/** Rien de montré du doigt. Toujours le même objet : il n'y a alors rien à rechercher. */
const NOWHERE: Aim = { points: [] }

/** Tout ce que « Revenir en arrière » peut défaire. Une fois ici, un dessin n'est plus jamais modifié. */
interface Step {
  pans: Pans
  line?: Scale
  /** Le contour en cours. */
  points: Point[]
  /** Ce qu'on a montré avec « Toucher ». */
  aim: Aim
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
  const gesture = useRef<{ kind: 'paint' | 'pan' | 'measure' | 'cut' | 'point' | 'aim'; last: Point; before?: Step; id?: number; moved?: boolean } | null>(null)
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
  const [aim, setAim] = useState(NOWHERE)
  /** Le cadre en train d'être tiré, avec « Toucher ». */
  const [frame, setFrame] = useState<Box | null>(null)
  /** Vrai quand toucher enlève de la sélection au lieu d'y ajouter. */
  const [out, setOut] = useState(false)
  /** La taille choisie parmi celles qu'Aplomb propose. */
  const [rank, setRank] = useState(0)
  const veiled = useRef<HTMLCanvasElement>(null)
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

  const touch = useTouch(tool === 'toucher', src, width, height, aim)
  const aimed = aim !== NOWHERE
  /** Ce que la sélection changera vraiment : ce que l'on voit est ce que l'on garde. */
  const selection = useMemo(() => {
    const choice = aimed && touch.found?.choices[rank]
    return choice ? fit(pans.current, choice.mask, code, aim.points) : null
  }, [touch.found, rank, code, aimed])
  useLayoutEffect(() => { if (veiled.current) veil(veiled.current, selection, { width, height }, paints.find((p) => p.code === code)?.color) }, [selection])
  /** Une nouvelle surface vient avec sa zone, si la photo la connaît déjà. Ce que l'utilisateur a choisi passe avant. */
  const guess = useRef(true)
  useLayoutEffect(() => {
    if (!touch.found) return
    setRank(touch.found.best)
    const zone = guess.current && touch.found.choices.length ? zoneUnder(pans.current, touch.found.choices[touch.found.best].mask) : 0
    if (paints.some((p) => p.code === zone)) setCode(zone)
    guess.current = false
  }, [touch.found])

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

  const now = (): Step => ({ pans: pans.current, line, points, aim })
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
    setAim(step.aim)
    setNote('')
    if (step.aim !== NOWHERE) { setTool('toucher'); setChosen(0) }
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
  /** Montre une surface, ou précise celle qu'on a montrée. Chaque geste se défait à part. */
  const point = (next: Aim) => {
    if (!aimed) guess.current = true
    commit(now())
    setAim(next)
    setNote('')
  }
  const forget = () => { point(NOWHERE); setOut(false) }
  /** Garde la sélection. Revenir en arrière la rend, avec ce qu'on avait touché. */
  const keep = () => {
    if (!selection || touch.searching) return
    const before = now()
    pans.current = lay(pans.current, selection, code).pans
    draw()
    commit(before)
    setAim(NOWHERE)
    setOut(false)
    setNote(code ? `C’est gardé : ${paints.find((p) => p.code === code)!.name.toLowerCase()}. Touchez une autre partie, ou enregistrez.` : 'C’est enlevé. Touchez une autre partie, ou enregistrez.')
  }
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
  const dirty = painted || scaleChanged || !!selection
  const leave = () => {
    if (dirty && !asking) setAsking(true)
    else onClose()
  }
  /** La touche Échap lâche d'abord ce qu'on tient, puis ferme. */
  const escape = () => {
    if (gesture.current) return
    if (picked >= 0) setPicked(-1)
    else if (points.length) plot([])
    else if (aimed) forget()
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
      // Sur un bouton, Entrée sert à l'actionner.
      if (e.key === 'Enter' && selection && !gesture.current && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); keep() }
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
      setFrame(null)
      return
    }
    const i = toImage(s)
    if (tool === 'main' || space || e.button === 1) gesture.current = { kind: 'pan', last: s }
    else if (tool === 'pinceau') {
      const before = fresh()
      const id = target(i)
      gesture.current = { kind: 'paint', last: i, before, id }
      draw(stroke(pans.current, i, i, radius, id))
    } else if (tool === 'toucher') {
      gesture.current = { kind: 'aim', last: i }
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
    } else if (g?.kind === 'aim') {
      const [a, b] = [inside(g.last), inside(toImage(s))]
      if (!g.moved && Math.hypot(b.x - a.x, b.y - a.y) * cam.z < gripOf(e).slip) return
      g.moved = true
      setFrame({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) })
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
    if (g?.kind === 'aim') {
      setFrame(null)
      const { x, y } = g.last
      if (e.type === 'pointercancel') return
      // Un cadre commence une nouvelle sélection. Trop étroit, c'est un doigt qui a glissé.
      if (g.moved && frame && Math.min(frame.x1 - frame.x0, frame.y1 - frame.y0) * cam.z > 12) point({ points: [], box: frame })
      else if (x >= 0 && y >= 0 && x < width && y < height) point({ ...aim, points: [...aim.points, { x, y, ...(out && aimed && { out }) }] })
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
    // Une sélection encore à l'écran compte : elle a l'air faite.
    if (selection) keep()
    const ok = await onSave(await toPng(pans.current), fullScale, pans.current !== opened.current)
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
  const change = (t: Tool) => { if (points.length) plot([]); if (aimed) forget(); setTool(t); setTrace([]); setChosen(0); setPointed(0); setNote('') }

  return (
    <dialog ref={dialog} className="painter" aria-label={title} onCancel={(e) => { e.preventDefault(); escape() }}>
      <header className="nuit">
        <h2>{title}</h2>
      </header>

      <div className={`port ${space ? 'main' : tool}${overPoint ? ' on-move' : ''}`} ref={camera.port} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => { setCursor(null); setPointed(0) }}>
        <div className="world" style={camera.world}>
          <img src={src} width={width} height={height} alt="" draggable={false} />
          <canvas ref={canvas} width={width} height={height} style={{ opacity: opacity / 100 }} />
          <canvas ref={veiled} />
        </div>
        <svg className="guides" aria-hidden="true">
          {points.length > 0 && <polygon points={points.map(at).map((p) => `${p.x},${p.y}`).join(' ')} style={{ '--c': paint?.color ?? '#fff' } as React.CSSProperties} />}
          {points.map((p, i) => <circle key={i} className={`dot${i ? '' : ' first'}${i === picked ? ' picked' : ''}`} cx={at(p).x} cy={at(p).y} r={i === picked ? 8 : i ? 5 : 7} />)}
          {trace.length > 0 && <polyline className="cut" points={trace.map(at).map((p) => `${p.x},${p.y}`).join(' ')} />}
          {(frame ?? aim.box) && <Frame box={(frame ?? aim.box)!} at={at} />}
          {aim.points.map((p, i) => <Spot key={i} at={at(p)} out={p.out} />)}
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
          {tools.map((t) => <button type="button" key={t} aria-pressed={tool === t} onClick={() => change(t)}><Icon name={TOOLS[t].icon} />{TOOLS[t].name}</button>)}
        </div>
        {note ? <p role="status"><strong>{note}</strong></p> : !aimed && <p className="hint">{TOOLS[tool].help}</p>}
        {tool === 'pan' && <Paints paints={paints} erase={erase} disabled={!chosen} value={chosen ? codeOf(pans.current, chosen) : undefined} onPick={choose} />}
        {tool === 'pan' && chosen > 0 && tools.includes('couper') && <button type="button" className="quiet" onClick={() => change('couper')}>Il y en a deux ici : les séparer</button>}
        {tool === 'toucher' && <Getting state={touch.state} onRetry={touch.retry} />}
        {tool === 'toucher' && aimed && touch.state.at === 'ready' && (
          <div className="aim">
            {touch.found && !touch.found.choices.length && <p role="status">Rien trouvé à cet endroit. Touchez à côté, ou tirez un cadre autour.</p>}
            <div className="pair">
              <button type="button" disabled={!touch.found || rank === 0} onClick={() => setRank(rank - 1)}><Icon name="reduire" />Plus petit</button>
              <button type="button" disabled={!touch.found || rank >= touch.found.choices.length - 1} onClick={() => setRank(rank + 1)}><Icon name="agrandir" />Plus grand</button>
            </div>
            <div className="segmented" role="group" aria-label="Toucher la photo sert à">
              <button type="button" aria-pressed={!out} onClick={() => setOut(false)}><Icon name="plus" />Ajouter</button>
              <button type="button" aria-pressed={out} onClick={() => setOut(true)}><Icon name="moins" />Enlever</button>
            </div>
            <p className="hint">{out ? 'Touchez ce qui est en trop.' : 'Il en manque ? Touchez encore.'}</p>
          </div>
        )}
        {(tool === 'pinceau' || tool === 'contour' || (tool === 'toucher' && aimed)) && <Paints paints={paints} erase={erase} value={code} onPick={(c) => { guess.current = false; setCode(c) }} />}
        {tool === 'toucher' && aimed && (
          <>
            <button type="button" className="quiet" onClick={forget}>Recommencer</button>
            <button type="button" className="primary keep" disabled={!selection || touch.searching} onClick={keep}><Icon name={code ? 'garder' : 'moins'} />{code ? 'Garder cette partie' : 'Enlever cette partie'}</button>
          </>
        )}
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
          : <><button type="button" onClick={leave}>Fermer</button><button type="button" className="primary" disabled={!ready || !dirty || saving || touch.searching} onClick={save}>{saving ? 'Enregistrement' : submit}</button></>}
      </footer>
    </dialog>
  )
}

/** Le cadre tiré autour d'une surface. */
function Frame({ box: { x0, y0, x1, y1 }, at }: { box: Box; at: (p: Point) => Point }) {
  const [a, b] = [at({ x: x0, y: y0 }), at({ x: x1, y: y1 })]
  return <rect className="band" x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} />
}

/** Un endroit touché : un plus pour ajouter, un moins pour enlever. */
const Spot = ({ at: { x, y }, out }: { at: Point; out?: boolean }) => (
  <g className={out ? 'spot out' : 'spot'} transform={`translate(${x} ${y})`}>
    <circle r="9" />
    <path d={out ? 'M-4 0h8' : 'M-4 0h8M0-4v8'} />
  </g>
)

/** Où en est la préparation de « Toucher ». */
function Getting({ state, onRetry }: { state: Readiness; onRetry: () => void }) {
  if (state.at === 'loading') return (
    <div className="getting" role="status">
      <label>Préparation de l’outil<progress max="1" value={state.share} /></label>
      <p className="hint">La première fois, il se télécharge sur cet appareil (environ 60 Mo). Ensuite, il y reste.</p>
    </div>
  )
  if (state.at === 'reading') return <div className="getting" role="status"><label>Aplomb regarde la photo<progress /></label></div>
  if (state.at === 'failed') return (
    <div className="getting">
      <p role="alert">L’outil n’a pas pu se préparer. « Contour » et « Pinceau » marchent toujours.</p>
      <button type="button" onClick={onRetry}>Réessayer</button>
    </div>
  )
  return null
}

const Arrow = ({ forth }: { forth?: boolean }) => (
  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" style={forth ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M7.5 3.5 3.5 7.5l4 4M4 7.5h7.5a4.5 4.5 0 0 1 0 9H7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
