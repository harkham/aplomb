import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { codeOf, type Pans } from '../../shared/pans.ts'
import { anglesOf, areaOf, isBusy, isMisread, lacksRest, layerOf, roundArea, ZONE_INFO, zoneCode, ZONES, zonesIn, type Angle, type Layer, type Picture, type Project, type Scale, type View, type Zone } from '../../shared/types.ts'
import { src, type Act } from './api.ts'
import { Still } from './Compare.tsx'
import { loadPans, panAt, tint, toPng } from './mask.ts'
import { Painter, Paints, withZone, type Tool } from './Painter.tsx'
import { Remove } from './ui.tsx'

const COLORS = Object.fromEntries(ZONES.map((z) => [zoneCode(z), ZONE_INFO[z].color]))
/** Ce qu'une partie de la photo peut être : un mur de la pièce, ou ce qu'on voit du dehors. */
const paintsIn = (v: View) => zonesIn(v).map((z) => ({ code: zoneCode(z), name: ZONE_INFO[z].name, color: ZONE_INFO[z].color }))

const LEAVE = 'Laisser tel quel'

/**
 * Les zones en couleurs sur la photo. On touche un mur, un toit ou une porte, et on dit ce qu'il faut en faire. Chaque choix
 * est enregistré aussitôt : rien à ouvrir, rien à valider.
 */
export function ZoneMap({ project: p, angle, act, corner, side, onEdit, onDone, onMaterial }: {
  project: Project
  angle: Angle
  act: Act
  corner?: ReactNode
  /** Où vont les choix : dans l'onglet, ou sous la photo en plein écran. Absent : l'onglet n'est pas encore là. */
  side: HTMLElement | 'under' | null
  onEdit: (tool: Tool) => void
  onDone: () => void
  /** Aller choisir le matériau de cette partie-là. */
  onMaterial: (zone: Zone, pan: number) => void
}) {
  const { view, root, base } = angle
  const layer = layerOf(view, base)!
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pans, setPans] = useState<Pans | null>(null)
  const [failed, setFailed] = useState(false)
  const [chosen, setChosen] = useState(0)
  const [pointed, setPointed] = useState(0)
  const [missed, setMissed] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  /** Le dernier état à envoyer. Un choix fait pendant un envoi part juste après. */
  const next = useRef<Pans | null>(null)
  const sending = useRef(false)

  const url = `/files/${p.id}/${layer.file}`
  const load = () => loadPans(url, base.width, base.height)
  useEffect(() => {
    let alive = true
    load().then((found) => {
      // Un choix plus récent est déjà à l'écran.
      if (!alive || sending.current) return
      setFailed(false)
      setPans(found)
    }, () => alive && setFailed(true))
    return () => { alive = false }
  }, [url, base.width, base.height])
  useEffect(() => { setChosen(0) }, [base.id])
  // Sur un téléphone, les choix sont sous l'écran quand on touche la photo.
  useEffect(() => { if (chosen) bar.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [chosen])
  const edit = (tool: Tool) => { setChosen(0); onEdit(tool) }
  useEffect(() => {
    const ctx = pans && canvas.current?.getContext('2d')
    if (ctx) tint(ctx, pans, COLORS, chosen || pointed)
  }, [pans, chosen, pointed])

  const choose = async (code: number) => {
    if (!pans || !chosen) return
    const changed = withZone(pans, chosen, code)
    setPans(changed)
    next.current = changed
    if (sending.current) return
    sending.current = true
    let ok = true
    while (ok && next.current) {
      const form = new FormData()
      const png = await toPng(next.current)
      next.current = null
      form.append('calque', new File([png], 'calque.png', { type: 'image/png' }))
      ok = !!(await act('PUT', `/photos/${root}/layer`, form))
    }
    sending.current = false
    next.current = null
    // L'envoi a échoué : l'écran revient à ce qui est vraiment enregistré.
    if (!ok) load().then(setPans, () => setFailed(true))
  }
  const under = (e: PointerEvent, slack: number) => {
    if (!pans) return 0
    const r = canvas.current!.getBoundingClientRect()
    const k = base.width / r.width
    return panAt(pans, { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }, slack * k)
  }
  const now = pans && chosen ? codeOf(pans, chosen) : undefined

  const choices = (
    <div className="pan-bar">
      <div className="pan-choice" ref={bar} aria-live="polite">{now === undefined
        ? <p>{missed ? 'Aplomb ne connaît rien à cet endroit. Pour l’ajouter, utilisez « Dessiner ».' : `${view.inside ? 'Touchez un mur, le plafond, le sol ou une porte pour dire ce que c’est, ou pour le laisser tel quel.' : 'Touchez un mur, un toit ou une porte pour dire ce que c’est, ou pour le laisser tel quel.'} Ce qui est hachuré ne changera pas.`}</p>
        : <><p><strong>{now ? ZONE_INFO[ZONES[now - 1]].name : 'Laissé tel quel'}</strong>{!now ? 'Cette partie gardera son aspect d’aujourd’hui.' : view.inside ? 'Cette partie recevra la couleur ou le matériau choisi.' : 'Cette partie recevra le matériau choisi.'}</p><Paints paints={paintsIn(view)} erase={LEAVE} value={now} onPick={choose} />{!!now && <button type="button" className="quiet" onClick={() => onMaterial(ZONES[now - 1], chosen)}>{view.inside ? 'Choisir sa couleur' : 'Choisir son matériau'}</button>}</>}</div>
      <button type="button" className="primary" onClick={onDone}>C'est bon</button>
      {lacksRest(view, layer) && <FindRest angle={angle} act={act} />}
      <div className="row">
        <button type="button" onClick={() => edit('couper')}>Séparer en deux</button>
        <button type="button" onClick={() => edit('contour')}>Dessiner</button>
        <button type="button" onClick={() => edit('mesure')}>Mesurer</button>
        <Remove question="Remplacer ces zones" onConfirm={() => act('POST', `/photos/${root}/layer/detect`)}>Refaire la détection</Remove>
        <IsRoom angle={angle} project={p} act={act} />
      </div>
      <Legend layer={layer} pic={base} />
    </div>
  )

  return (
    <>
      <Still
        id={base.id} url={src(p.id, base, 'full')} ratio={base.width / base.height} alt="La photo d'aujourd'hui, avec ses zones en couleurs" corner={corner}
        onTap={(e) => { const id = under(e, 10); setMissed(!!pans && !id); setChosen(id === chosen ? 0 : id) }} onHover={(e) => setPointed(e ? under(e, 0) : 0)}
        over={<canvas ref={canvas} className="tint" width={base.width} height={base.height} aria-hidden="true" />}
      >
        <span className="tag left">{failed ? 'Les zones ne se chargent pas' : !pans ? 'Chargement des zones' : view.inside ? 'Touchez une partie de la pièce' : 'Touchez une partie de la maison'}</span>
      </Still>
      {side === 'under' ? choices : side && createPortal(choices, side)}
    </>
  )
}

const areas = (layer: Layer, base: Picture) =>
  ZONES.flatMap((z) => {
    const m2 = areaOf(layer, base, z)
    return m2 ? [<li key={z}><i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}<b>environ {roundArea(m2)} m²</b></li>] : []
  })

export function Legend({ layer, pic }: { layer: Layer; pic: Picture }) {
  return (
    <ul className="legend">
      {ZONES.filter((z) => layer.shares[z]).map((z) => {
        const m2 = areaOf(layer, pic, z)
        return <li key={z}><i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}{m2 ? `, environ ${roundArea(m2)} m²` : ''}</li>
      })}
    </ul>
  )
}

export function LayerEditor({ project: p, angle, act, tool, onClose }: { project: Project; angle: Angle; act: Act; tool?: Tool; onClose: () => void }) {
  // L'image et ses zones restent celles de l'ouverture, même si Codex avance pendant ce temps.
  const [{ base, layer }] = useState(() => ({ base: angle.base, layer: layerOf(angle.view, angle.base) }))
  const path = `/photos/${angle.root}/layer`
  const save = async (png: Blob, scale: Scale | undefined, painted: boolean) => {
    if (painted) {
      const form = new FormData()
      form.append('calque', new File([png], 'calque.png', { type: 'image/png' }))
      if (!(await act('PUT', path, form))) return false
    }
    if (JSON.stringify(scale) !== JSON.stringify(layer?.scale)) return !!(await act('PATCH', path, { scale: scale ?? null }))
    return true
  }
  return (
    <Painter
      title="Les zones de cette photo" src={src(p.id, base, 'full')} width={base.width} height={base.height} paints={paintsIn(angle.view)}
      layerUrl={layer?.file && `/files/${p.id}/${layer.file}`} tools={['pan', 'toucher', 'couper', 'pinceau', 'contour', 'mesure', 'main']} erase={LEAVE} firstTool={tool ?? (layer?.file ? 'pan' : 'contour')}
      scale={layer?.scale} submit="Enregistrer les zones"
      measured={(shares, scale) => (
        <>
          <ul className="legend">{areas({ ...(layer ?? { id: '', pictureId: base.id, status: 'done' }), scale, shares: Object.fromEntries(ZONES.map((z) => [z, shares[zoneCode(z)]])) }, base)}</ul>
          <p className="hint">Estimation pour une photo prise de face, ouvertures déduites. À vérifier sur place.</p>
        </>
      )}
      extra={layer?.file && <Remove question="Remplacer ces zones" onConfirm={() => { act('POST', `${path}/detect`); onClose() }}>Refaire la détection</Remove>}
      onSave={save} onClose={onClose}
    />
  )
}

/** La photo est prise du dedans : son dossier devient une pièce. Une photo pas encore rangée en reçoit une à elle. */
function IsRoom({ project: p, angle: { view, root }, act }: { project: Project; angle: Angle; act: Act }) {
  if (view.inside) return null
  const change = async () => {
    // L'adresse peut ne pas nommer la photo : sans cela, on se retrouverait sur une autre.
    if (await (view.loose ? act('POST', '/views', { photoIds: [root], inside: true }) : act('PATCH', `/views/${view.id}`, { inside: true }))) location.hash = `#/${p.id}/rendus/${root}`
  }
  return <button type="button" className="quiet" onClick={change}>{view.loose || view.photoIds.length < 2 ? "C'est une photo d'intérieur" : "Ce sont des photos d'intérieur"}</button>
}

/** Une pièce d'avant la 0.10 : ses murs sont connus, et peut-être corrigés à la main. On n'y ajoute que ce qui manque. */
export function FindRest({ angle, act }: { angle: Angle; act: Act }) {
  return (
    <div className="notice">
      <p>Seuls les murs ont été repérés sur cette photo. Aplomb peut y ajouter le plafond, le sol, les portes et les plinthes. Il faut une image, et vos murs ne bougent pas.</p>
      <button type="button" onClick={() => act('POST', `/photos/${angle.root}/layer/detect?reste=1`)}>Repérer le reste de la pièce</button>
    </div>
  )
}

/** Avant de changer quoi que ce soit : dire où sont les murs, le toit, les ouvertures et le sol. */
export function DetectCard({ project: p, angle, act, main, onDraw }: { project: Project; angle: Angle; act: Act; main: boolean; onDraw: () => void }) {
  const layer = layerOf(angle.view, angle.base)
  const guided = anglesOf(p, angle.view).some((a) => a.root !== angle.root && layerOf(a.view, a.base)?.checked)
  const detect = () => act('POST', `/photos/${angle.root}/layer/detect`)
  const { inside } = angle.view
  /** Le dossier a changé de sorte depuis : ces zones ne servent plus à rien. */
  const misread = isMisread(angle.view, layer)
  // Pendant la détection, c'est la photo qui montre l'avancement.
  if ((layer?.file && !misread) || isBusy(layer?.status)) return null
  // Reprendre les changements d'une autre photo détecte déjà les zones : le faire à part devient l'exception.
  if (!main) return <p className="hint">Pour y faire autre chose, commencez par <button type="button" className="quiet" onClick={detect}>détecter les zones</button></p>
  return (
    <section className="card">
      <h2>Détecter les zones</h2>
      {layer?.status === 'error' ? <p className="error">{layer.error}</p> : <p>{misread && `Cette photo a été regardée comme si elle était prise ${inside ? 'du dehors' : 'dans une pièce'} : c'est à refaire. `}{inside ? 'Aplomb repère chaque mur, le plafond, le sol, les portes et les plinthes, et laisse les fenêtres, les meubles et les cadres.' : 'Aplomb repère chaque mur, chaque toit, les portes et volets, et le sol.'} {guided ? 'Il suivra vos choix sur les autres photos de ce dossier : ce que vous y avez laissé tel quel le restera ici.' : 'Vous direz ensuite lesquels changent, en les touchant.'}</p>}
      <div className="row">
        <button type="button" className="primary" onClick={detect}>{layer?.status === 'error' ? 'Relancer' : 'Détecter les zones'}</button>
        <button type="button" className="quiet" onClick={onDraw}>Les dessiner moi-même</button>
        <IsRoom project={p} angle={angle} act={act} />
      </div>
    </section>
  )
}
