import { useEffect, useRef, useState } from 'react'
import { apply, box, isClean, plane, project, scaled, type Point, type Quad } from '../../shared/plan.ts'
import {
  layerOf, meters, zoneCode, ZONE_INFO,
  type Angle, type Layer, type Material, type Picture, type Project, type Retouch, type Size,
} from '../../shared/types.ts'
import { blobs, DOOR, findDoor, opening } from '../../shared/wall.ts'
import { src, useCodex, type Act } from './api.ts'
import { freeSpot, loadCodes, type Codes } from './mask.ts'
import { QuadStage } from './QuadStage.tsx'

/** Largeur de l'encadrement, en mètres. */
const BAND = 0.2
/** Le calque se lit en plus petit : c'est bien assez précis pour trouver une porte. */
const SMALL = 1000

/** L'ouverture qui sert de repère, en pixels de l'image, avec les tailles telles qu'elles sont saisies. */
interface Ruler {
  x: number
  y: number
  width: number
  height: number
  w: string
  h: string
}
/** Pixels par mètre, en largeur et en hauteur. */
interface Ratio {
  x: number
  y: number
}
/** Le calque en mémoire. */
interface Surfaces {
  codes: Codes
  width: number
  height: number
  /** Taille du calque lu par rapport à l'image. */
  k: number
}

const read = (s: string) => {
  const n = Number(s.replace(',', '.'))
  return n > 0 ? n : null
}
const clean = (s: string) => s.replace(/[^\d.,]/g, '').slice(0, 5)
const show = (n: number | null) => (n ? meters(n) : '')

function ratioOf(r: Ruler): Ratio | null {
  const [w, h] = [read(r.w), read(r.h)]
  return h ? { x: w ? r.width / w : r.height / h, y: r.height / h } : null
}

const inPixels = (o: { x: number; y: number; width: number; height: number }, pic: Picture) => ({ x: o.x * pic.width, y: o.y * pic.height, width: o.width * pic.width, height: o.height * pic.height })
const openings = (m: Surfaces) => blobs(m, zoneCode('menuiserie'))

/** La porte qui servira de repère, avec une hauteur courante à corriger. */
function doorRuler(m: Surfaces, pic: Picture): Ruler | null {
  const door = findDoor(m)
  return door && { ...inPixels(door, pic), w: '', h: meters(DOOR) }
}

async function readMap(projectId: string, layer: Layer | undefined, pic: Picture): Promise<Surfaces | null> {
  if (!layer?.file) return null
  const k = Math.min(1, SMALL / pic.width)
  const [width, height] = [Math.round(pic.width * k), Math.round(pic.height * k)]
  return { codes: await loadCodes(`/files/${projectId}/${layer.file}`, width, height), width, height, k }
}

/** Au pied d'un pan de mur libre (ou sur le toit), sinon au milieu de la photo. */
function firstPlace(m: Surfaces | null, pic: Picture, size: Size, ratio: Ratio, onRoof: boolean): Quad {
  const [w, h] = [size.w * ratio.x, size.h * ratio.y]
  // On cherche avec la place de l'encadrement, pour rester à distance des autres ouvertures.
  const [side, top] = onRoof ? [0, 0] : [BAND * ratio.x, BAND * ratio.y]
  const spot = m && freeSpot(m.codes, m.width, m.height, zoneCode(onRoof ? 'toit' : 'mur'), Math.round((w + 2 * side) * m.k), Math.round((h + top) * m.k), !onRoof && size.h > 1.8)
  const [x, y] = spot ? [spot.x / m!.k + side, spot.y / m!.k + top] : [(pic.width - w) / 2, (pic.height - h) / 2]
  return box(x, y, x + w, y + h)
}

/** Agrandit à l'écran sans bouger le pied de l'élément. */
function stretch(q: Quad, x: number, y: number): Quad {
  const foot = { x: (q[2].x + q[3].x) / 2, y: (q[2].y + q[3].y) / 2 }
  return q.map((c) => ({ x: foot.x + (c.x - foot.x) * x, y: foot.y + (c.y - foot.y) * y })) as Quad
}

/** Pose un élément à sa vraie taille sur la photo, avant que Codex ne l'intègre. */
export function Placer({ project: p, angle: { view, root, base, work }, material: m, replaces, act, onClose }: {
  project: Project
  angle: Angle
  material: Material
  /** Élément déjà posé, à reprendre à une autre place. */
  replaces?: Retouch
  act: Act
  onClose: () => void
}) {
  const { info } = useCodex()
  // La photo reste celle de l'ouverture, même si Codex avance pendant ce temps.
  const [pic] = useState(() => replaces?.from ?? base)
  const [layer] = useState(() => layerOf(view, pic))
  const { width: W, height: H } = pic
  const old = replaces?.element

  const [size, setSize] = useState<Size>(old ? { w: old.w, h: old.h } : (m.size ?? { w: 0.9, h: 2.15 }))
  const [typed, setTyped] = useState({ w: meters(size.w), h: meters(size.h) })
  const [quad, setQuad] = useState<Quad | null>(old ? scaled(old.quad, W, H) : null)
  const [ruler, setRuler] = useState<Ruler | null>(null)
  const [ratio, setRatio] = useState<Ratio>({ x: H / 6, y: H / 6 })
  const [source, setSource] = useState<'repere' | 'calque' | 'porte' | 'inconnue' | null>(null)
  const [picking, setPicking] = useState(false)
  const [surround, setSurround] = useState(old?.surround ?? m.surround ?? true)
  const [text, setText] = useState(replaces?.text ?? '')
  const [sending, setSending] = useState(false)
  const unmeasured = !!ruler && !read(ruler.h)
  const map = useRef<Surfaces | null>(null)
  const known = useRef<HTMLInputElement>(null)
  const model = m.photos.find((x) => x.cutout)

  // L'échelle de départ vient du dernier repère, sinon de la mesure du calque, sinon d'une porte de la photo.
  useEffect(() => {
    let alive = true
    readMap(p.id, layer, pic).catch(() => null).then((found) => {
      if (!alive) return
      map.current = found
      const g = work.gauge
      const s = layer?.scale
      const door = !g && !s && found ? doorRuler(found, pic) : null
      const start = g ? { x: g.x * W, y: g.y * H, width: g.width * W, height: g.height * H, w: show(g.w), h: show(g.h) } : door
      const pixels = s ? Math.hypot((s.x2 - s.x1) * W, (s.y2 - s.y1) * H) / s.meters : ratio.x
      const next = (start && ratioOf(start)) ?? { x: pixels, y: pixels }
      setRuler(start)
      setRatio(next)
      setSource(g ? 'repere' : s ? 'calque' : door ? 'porte' : 'inconnue')
      setQuad((q) => q ?? firstPlace(found, pic, size, next, m.surround === false))
    })
    return () => { alive = false }
  }, [])

  const type = (side: 'w' | 'h', value: string) => {
    setTyped({ ...typed, [side]: value })
    const n = read(value)
    if (!n || n < 0.1 || n > 20) return
    const next = { ...size, [side]: n }
    // Le pied de l'élément reste où il est.
    const q = quad && project(plane(quad, size.w, size.h), box((size.w - next.w) / 2, size.h - next.h, (size.w + next.w) / 2, size.h))
    if (q && isClean(q)) setQuad(q)
    setSize(next)
  }
  const change = (q: Quad, next?: Size) => {
    setQuad(q)
    if (!next) return
    setSize(next)
    setTyped({ w: meters(next.w), h: meters(next.h) })
  }

  /** Avec un nouveau repère, l'élément garde sa taille réelle et change donc de taille à l'écran. */
  const measure = (next: Ruler) => {
    setRuler(next)
    setSource('repere')
    const r = ratioOf(next)
    if (!r) return
    if (quad) setQuad(stretch(quad, r.x / ratio.x, r.y / ratio.y))
    setRatio(r)
  }
  const pick = (a: Point, b: Point) => {
    const c = map.current
    const hit = a === b && c ? openings(c).find((o) => a.x * c.k >= o.x0 && a.x * c.k <= o.x1 && a.y * c.k >= o.y0 && a.y * c.k <= o.y1) : undefined
    const frame = hit ? inPixels(opening(c!, hit), pic) : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
    if (frame.width < 6 || frame.height < 6) return
    // Les dimensions de l'ancien repère ne valent pas pour celui-ci.
    measure({ ...frame, w: '', h: '' })
    setPicking(false)
  }
  // Une ouverture vient d'être montrée : il reste à dire sa hauteur.
  useEffect(() => { if (unmeasured && !picking) known.current?.focus() }, [picking])

  const straight = quad && (() => {
    const [w, h] = [size.w * ratio.x, size.h * ratio.y]
    const foot = { x: (quad[2].x + quad[3].x) / 2, y: (quad[2].y + quad[3].y) / 2 }
    return box(foot.x - w / 2, foot.y - h, foot.x + w / 2, foot.y)
  })()
  const bent = !!quad && !!straight && quad.some((c, i) => Math.hypot(c.x - straight[i].x, c.y - straight[i].y) > 1.5)
  // L'encadrement mord-il sur une porte ou une fenêtre voisine ? On suit son contour sur le calque.
  const crowded = !!quad && surround && !!map.current && (() => {
    const { codes, width, k } = map.current!
    const m = plane(quad, size.w, size.h)
    const [x0, x1, y0, y1] = [-BAND, size.w + BAND, -BAND, size.h]
    const outline = Array.from({ length: 21 }, (_, i) => i / 20).flatMap((t) => [{ x: x0, y: y0 + t * (y1 - y0) }, { x: x1, y: y0 + t * (y1 - y0) }, { x: x0 + t * (x1 - x0), y: y0 }])
    return outline.map((o) => apply(m, o)).filter((o) => o.x >= 0 && o.x < W && codes[Math.floor(o.y * k) * width + Math.floor(o.x * k)] === zoneCode('menuiserie')).length > 2
  })()

  const send = async () => {
    const h = ruler && read(ruler.h)
    const gauge = ruler && h ? { x: ruler.x / W, y: ruler.y / H, width: ruler.width / W, height: ruler.height / H, w: read(ruler.w), h } : undefined
    setSending(true)
    const ok = await act('POST', `/photos/${root}/elements`, { materialId: m.id, quad: scaled(quad!, 1 / W, 1 / H), ...size, surround, text, gauge, replaces: replaces?.id })
    setSending(false)
    if (ok) onClose()
  }

  return (
    <QuadStage
      title={`${m.name} sur « ${view.name} »`} src={src(p.id, pic, 'full')} width={W} height={H}
      quad={quad} size={size} model={model && { src: src(p.id, model, 'full'), width: model.width, height: model.height }} band={surround ? BAND : undefined}
      frame={ruler ? box(ruler.x, ruler.y, ruler.x + ruler.width, ruler.y + ruler.height) : undefined}
      onChange={change} onSketch={picking ? pick : undefined} onClose={onClose}
      footer={
        <>
          <p className="hint">{info?.quota?.[0] ? `Quota ChatGPT utilisé à ${info.quota[0].used} %.` : ''}</p>
          <button type="button" onClick={onClose}>Fermer</button>
          <button type="button" className="primary" disabled={!quad || unmeasured || sending} onClick={send}>Intégrer à la photo</button>
        </>
      }
    >
      <section className="step">
        <h3>Taille réelle</h3>
        <div className="pair">
          <label>Largeur, en m<input value={typed.w} inputMode="decimal" onFocus={(e) => e.target.select()} onChange={(e) => type('w', clean(e.target.value))} onBlur={() => setTyped({ w: meters(size.w), h: meters(size.h) })} /></label>
          <label>Hauteur, en m<input value={typed.h} inputMode="decimal" onFocus={(e) => e.target.select()} onChange={(e) => type('h', clean(e.target.value))} onBlur={() => setTyped({ w: meters(size.w), h: meters(size.h) })} /></label>
        </div>
        <p className="hint">Glissez l'élément à sa place. Les carrés, sur les côtés, changent sa taille. Les ronds, aux coins, suivent la perspective d'un mur vu de biais.</p>
        {crowded && <p className="notice">Trop près d'une autre ouverture : il manque de la place pour l'encadrement, l'élément risque d'être rétréci.</p>}
        {bent && !old && <button type="button" className="quiet" onClick={() => setQuad(straight)}>Remettre d'équerre</button>}
      </section>

      <section className="step">
        <h3><i className="swatch" style={{ background: 'var(--lichen)' }} />Repère</h3>
        {picking
          ? <p className="notice">Cliquez sur une porte ou une fenêtre dont vous connaissez la taille, si possible sur le même mur. Vous pouvez aussi tracer un cadre autour.</p>
          : (
            <p className="hint">{{
              repere: 'Cette ouverture donne l’échelle du mur.',
              porte: `L'échelle suppose que la porte encadrée en jaune fait ${meters(DOOR)} m de haut. Corrigez si vous connaissez sa vraie taille.`,
              calque: "L'échelle vient de la longueur que vous avez mesurée.",
              inconnue: "L'échelle de cette photo est inconnue : montrez une ouverture dont vous connaissez la taille.",
            }[source ?? 'repere']}</p>
          )}
        {ruler && !picking && (
          <div className="pair">
            <label>Hauteur, en m<input ref={known} value={ruler.h} inputMode="decimal" onFocus={(e) => e.target.select()} placeholder="2,05" onChange={(e) => measure({ ...ruler, h: clean(e.target.value) })} /></label>
            <label>Largeur, en m<input value={ruler.w} inputMode="decimal" onFocus={(e) => e.target.select()} placeholder="Facultatif" onChange={(e) => measure({ ...ruler, w: clean(e.target.value) })} /></label>
          </div>
        )}
        <button type="button" className={source === 'inconnue' && !picking ? '' : 'quiet'} onClick={() => setPicking(!picking)}>{picking ? 'Annuler' : ruler ? 'Prendre une autre ouverture' : 'Montrer une ouverture'}</button>
      </section>

      <section className="step">
        <h3>Finition</h3>
        <label className="check"><input type="checkbox" checked={surround} onChange={(e) => setSurround(e.target.checked)} />Créer un encadrement assorti aux autres ouvertures</label>
        <label className="field">Précisions
          <textarea rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex. : linteau en chêne, seuil en béton" />
        </label>
        {!model && <p className="hint">Aplomb s'appuiera sur {m.photos.length ? 'vos photos d’exemple' : 'le nom de l’élément, faute de photo'}. {m.photos.length > 0 && <>Pour voir le modèle ici, détourez-le dans la page <a href={`#/${p.id}/materiaux`}>Matériaux</a>.</>}</p>}
      </section>
    </QuadStage>
  )
}

/** Extrait un objet d'une photo d'exemple : on pose les quatre coins dessus. */
export function CutOut({ projectId, material: m, photo, act, onClose }: { projectId: string; material: Material; photo: Picture; act: Act; onClose: () => void }) {
  const { width: W, height: H } = photo
  const [quad, setQuad] = useState<Quad>(box(W * 0.25, H * 0.25, W * 0.75, H * 0.75))
  const [sending, setSending] = useState(false)
  const send = async () => {
    setSending(true)
    const ok = await act('POST', `/materials/${m.id}/photos/${photo.id}/cutout`, { quad: scaled(quad, 1 / W, 1 / H) })
    setSending(false)
    if (ok) onClose()
  }
  return (
    <QuadStage title={`Détourer « ${m.name} »`} src={src(projectId, photo, 'full')} width={W} height={H} quad={quad} onChange={setQuad} onClose={onClose}
      footer={<><button type="button" onClick={onClose}>Fermer</button><button type="button" className="primary" disabled={sending} onClick={send}>Garder ce modèle</button></>}>
      <section className="step">
        <h3>Placez les quatre coins</h3>
        <p className="hint">Mettez chaque rond sur un coin de l'élément, au ras de son cadre. La photo peut être prise de biais : le modèle sera redressé.</p>
        <p className="hint"><i className="swatch" style={{ background: ZONE_INFO.element.color }} />Seul l'intérieur du cadre sera gardé. La photo d'origine reste dans la liste.</p>
      </section>
    </QuadStage>
  )
}
