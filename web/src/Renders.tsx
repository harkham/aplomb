import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { finishOf, isMixed, paint as painted, picksIn, put as posed, untinted } from '../../shared/looks.ts'
import type { Point } from '../../shared/plan.ts'
import { amountOf, costOf, costText, missingText, priceOf, totalOf } from '../../shared/prices.ts'
import { hasOthers, imagesFor, isSame } from '../../shared/same.ts'
import { isLaid } from '../../shared/tint.ts'
import {
  angleOf, anglesOf, isBusy, isChanged, isDated, isFlat, isMisread, lacksRest, layerOf, pansOf, partsOf, placeName, rootOf, roundArea, sizeText, surfaceOf, todayOf, whereOf, ZONE_INFO, zonesIn,
  type Angle, type Look, type Material, type Part, type Project, type Render, type Retouch, type Scene, type Tint, type Zone,
} from '../../shared/types.ts'
import { AskChange, retouchIn } from './AskChange.tsx'
import { Assemble } from './Assemble.tsx'
import { montage, src, useCodex, useUpload, type Act } from './api.ts'
import { Catalogue } from './Catalogue.tsx'
import { Compare, Still } from './Compare.tsx'
import { DetectCard, FindRest, LayerEditor, ZoneMap } from './Layer.tsx'
import { colorAt, LiveTint, type Source } from './live.tsx'
import { FullButton, useFull } from './loupe.tsx'
import { Nuancier } from './Nuancier.tsx'
import type { Tool } from './Painter.tsx'
import { CutOut, Placer } from './Placer.tsx'
import { Rail, useDrawer, WHOLE } from './Rail.tsx'
import { CopyNote, copyStep, GiveSame, sourcesFor, TakeSame } from './Same.tsx'
import { Remarks, remarksOn } from './Share.tsx'
import { SpotStage, useSpot, type Spot } from './Spot.tsx'
import { aimed, Glow, placesOf, spotName, touched, Where, type Lit } from './Where.tsx'
import { Tries } from './Tries.tsx'
import { WholeHouse } from './WholeHouse.tsx'
import { AutoText, Dialog, Dropzone, EditableTitle, Photo, plural, Remove, sideBySide, Working } from './ui.tsx'

/** Une partie de la maison, ou les éléments qu'on y ajoute. */
type Tab = Zone | 'element'

/** Ce qu'on fait sur la photo ouverte : un onglet pour chaque chose. */
const TASKS = [['zones', 'Zones'], ['materiaux', 'Matériaux'], ['retoucher', 'Retoucher'], ['versions', 'Versions']] as const
type Task = (typeof TASKS)[number][0]

/** Les onglets d'une photo. Le bas de mur ne se repère pas tout seul : il n'apparaît que s'il a été dessiné. */
function tabsOf({ view, root, base, work }: Angle): Tab[] {
  const zones = zonesIn(view).filter((z) => z !== 'soubassement' || layerOf(view, base)?.shares.soubassement || work.picks.soubassement)
  // Dans une pièce, rien ne s'ajoute. L'onglet reste pour ce qui a été ajouté quand la photo était classée ailleurs.
  return !view.inside || view.retouches.some((r) => r.element && rootOf(r.from) === root) ? [...zones, 'element'] : zones
}

const COUNTS = [1, 2, 3]
/** Ce que porte le pan visé, ou toute la zone. Rien si elle ne porte pas partout la même chose. */
const partAt = (parts: Part[], zone: Zone, pan?: number) => parts.find((x) => x.zone === zone && (!x.pans || (pan !== undefined && x.pans.includes(pan))))
/** Pose une proposition là où l'on vise. Un autre matériau vient avec sa propre couleur. */
function withRender(p: Project, look: Look, angle: Angle, zone: Zone, pan: number | undefined, id: string | null): Look {
  const material = (x?: string | null) => p.renders.find((r) => r.id === x)?.materialId
  const now = finishOf(look, zone, pan)
  return posed(look, layerOf(angle.view, angle.base), zone, pan, id ? { pick: id, tint: material(now.pick) === material(id) ? now.tint : undefined } : {})
}

/** Les teintes en cours de choix : montrées tout de suite, enregistrées après une courte pause. */
interface Draft {
  root: string
  look: Look
}
function useDraft(act: Act) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const waiting = useRef<Draft | null>(null)
  waiting.current = draft
  const send = ({ root, look: { tints, own } }: Draft) => act('PATCH', `/photos/${root}`, { tints, own })
  useEffect(() => {
    if (!draft) return
    let alive = true
    const timer = setTimeout(async () => {
      waiting.current = null
      const next = await send(draft)
      const a = next && angleOf(next, draft.root)
      if (a) {
        // L'aperçu reste en place jusqu'à l'arrivée de l'image du serveur : rien ne clignote.
        const img = new Image()
        img.src = montage(next, a.view, a.base, a.work)
        await img.decode().catch(() => {})
      }
      if (alive) setDraft(null)
    }, 450)
    return () => { alive = false; clearTimeout(timer) }
  }, [draft])
  useEffect(() => () => { if (waiting.current) send(waiting.current) }, [])
  /** Une autre action part : la teinte est enregistrée d'abord (`true`), ou remplacée par ce qui suit. */
  const settle = async (keep: boolean) => {
    const last = waiting.current
    waiting.current = null
    setDraft(null)
    if (keep && last) await send(last)
  }
  return { draft, setDraft, settle }
}

/** Ce qu'Aplomb est en train de faire sur une photo. */
function jobOf(p: Project, { view, root, base, work }: Angle) {
  const copying = isBusy(work.copy?.status)
  const waiting = picksIn(work).flatMap((id) => p.renders.find((r) => r.id === id) ?? []).find((r) => isBusy(r.status))
  const retouching = view.retouches.find((r) => rootOf(r.from) === root && isBusy(r.status))
  const detecting = isBusy(layerOf(view, base)?.status)
  return { copying, waiting, retouching, doing: copying ? 'reprise' : waiting ? 'rendu' : retouching ? 'retouche' : detecting ? 'zones' : '' } as const
}

export function Renders({ project: p, root, act: ask }: { project: Project; root?: string; act: Act }) {
  const [chosen, setZone] = useState<Tab>('mur')
  const [task, setTask] = useState<Task>('materiaux')
  const [mode, setMode] = useState<'slide' | 'grid'>('slide')
  const [editing, setEditing] = useState<Tool | null>(null)
  const [giving, setGiving] = useState(false)
  const [gathering, setGathering] = useState(false)
  /** La vue d'ensemble demandée d'ici : elle s'ouvre dès qu'elle est prête, si l'on est resté dans son dossier. */
  const gathered = useRef('')
  const { draft, setDraft, settle } = useDraft(ask)
  // Le serveur doit connaître la teinte choisie juste avant : un nouveau matériau s'appuie dessus.
  const act: Act = async (...request) => {
    await settle(true)
    return ask(...request)
  }
  /** Le bâtiment visé dans la partie choisie, sur cette photo. Absent : celui que propose `aimed`. */
  const [wanted, setWanted] = useState<{ root: string; zone: Tab; pan: number | 'partout' }>()
  const [lit, setLit] = useState<Lit & { root: string }>()
  const { folded, fold, flat, flatten } = useDrawer(root)
  /** « Repeindre plutôt une autre couleur » : on attend un clic sur la photo, puis une teinte. */
  const [picking, setPicking] = useState(false)
  const [from, setFrom] = useState<string>()
  /** Les couleurs qu'on compare, pour une partie d'une photo. */
  const [trying, setTrying] = useState<{ on: string; tints: Tint[] }>()
  /** Dans l'onglet « Zones » : là où la photo met ses choix. */
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const all = p.views.flatMap((v) => anglesOf(p, v))
  const angle = angleOf(p, root) ?? all.find((a) => isChanged(p, a)) ?? all[0]
  const spot = useSpot(angle?.base.id)
  useEffect(() => { setPicking(false); setFrom(undefined) }, [angle?.root])
  useEffect(() => {
    const found = p.views.flatMap((v) => v.assemblies.map((a) => ({ v, a }))).find((x) => x.a.id === gathered.current)
    if (!found?.a.picture) return
    gathered.current = ''
    if (root !== WHOLE && angle?.view === found.v && !editing && !spot.drawing) location.hash = `#/${p.id}/rendus/${found.a.picture.id}`
  }, [p])

  if (!angle) {
    return (
      <section className="empty">
        <h1>Il manque les photos</h1>
        <p>Ajoutez-en une, et vous pourrez y changer les murs, dehors ou dans une pièce, la toiture, les volets ou le sol.</p>
        <p><a className="button primary" href={`#/${p.id}/maison`}>Ajouter des photos</a></p>
      </section>
    )
  }

  const { view, work } = angle
  const tabs = tabsOf(angle)
  /** Une façade et une pièce n'ont aucune partie en commun : en passant de l'une à l'autre, on repart de la première. */
  const zone = tabs.includes(chosen) ? chosen : tabs[0]
  const whole = root === WHOLE
  const siblings = anglesOf(p, view)
  const path = `/photos/${angle.root}`
  const layer = layerOf(view, angle.base)
  const { doing } = jobOf(p, angle)
  /** Les zones se montrent dès qu'elles existent, sauf pendant qu'Aplomb les refait ou reprend une autre photo. */
  const mapped = !!layer?.file && !isBusy(layer.status) && !isBusy(work.copy?.status)
  const zoning = task === 'zones' && mapped
  const live = draft?.root === angle.root
  const look: Look = live ? draft.look : work
  const pan = zone === 'element' ? undefined : aimed(look, layer, zone, wanted?.root === angle.root && wanted.zone === zone ? wanted.pan : undefined)
  const tryingOn = `${angle.root} ${zone} ${pan ?? ''}`
  const tries = task === 'materiaux' && trying?.on === tryingOn ? trying.tints : undefined
  const source = tries && sourceOf(p, angle)
  /** Dans une pièce, les autres photos qui ne montrent pas encore la même chose. */
  const unlike = view.inside ? siblings.filter((a) => a.root !== angle.root && !isBusy(a.work.copy?.status) && !isSame(p, angle, a)) : []
  /** Les mettre d'accord ne coûte rien : pas besoin de demander lesquelles. */
  const free = unlike.length > 0 && unlike.every((a) => layerOf(view, todayOf(a.base))?.file && !imagesFor(p, angle, a))
  /** Revient au résultat, d'où qu'on soit. */
  const see = (next: typeof mode = 'slide') => { setMode(next); setTrying(undefined); spot.setDrawing(false) }
  /** Sur un téléphone, la photo est au-dessus du bouton qu'on vient de toucher. */
  const toPhoto = () => document.querySelector('.stage')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  const draw = () => { setMode('slide'); setPicking(false); spot.setDrawing(true); toPhoto() }
  const open = (t: Task) => {
    if (t !== task) spot.reset()
    setTask(t)
    setPicking(false)
    // La photo est juste à côté : autant pouvoir l'entourer tout de suite.
    if (t === 'retoucher' && sideBySide() && !doing) draw()
  }
  /** Montre un instant de quoi on parle, sur la photo. */
  const light = (ids: number[], text: string) => {
    const now = { ids, text, at: Date.now(), root: angle.root }
    setLit(now)
    setTimeout(() => setLit((x) => (x === now ? undefined : x)), 2200)
  }
  const go = (z: Tab, to?: number | 'partout') => {
    setZone(z)
    setPicking(false)
    setFrom(undefined)
    setWanted(to === undefined ? undefined : { root: angle.root, zone: z, pan: to })
  }
  const aim = (z: Zone, to: number | 'partout') => {
    go(z, to)
    if (layer) light(to === 'partout' ? pansOf(layer, z).map((x) => x.id) : [to], spotName(layer, z, to === 'partout' ? undefined : to))
  }
  const touch = async (at: Point) => {
    const id = layer?.file ? await touched(`/files/${p.id}/${layer.file}`, angle.base, at).catch(() => 0) : 0
    const x = layer?.pans?.find((y) => y.id === id)
    if (!layer || !x) return
    if (x.off) light([id], `${placeName(x)} : laissé tel quel. Pour le changer, ouvrez « Zones ».`)
    else {
      // Seul de sa sorte, il n'y a pas à viser.
      go(x.zone, pansOf(layer, x.zone).length > 1 ? id : undefined)
      light([id], sideBySide() ? spotName(layer, x.zone, id) : `${spotName(layer, x.zone, id)} : choisissez plus bas`)
    }
  }
  const pick = async (next: Look) => {
    see()
    await settle(false)
    return ask('PATCH', path, { picks: next.picks, tints: next.tints ?? {}, own: next.own ?? {} })
  }
  const paint = (z: Zone, tint?: Tint) => {
    see()
    setDraft({ root: angle.root, look: painted(look, layer, z, pan, tint) })
  }
  /** Ouvre une photo avec un aspect donné. */
  const show = (to: string, next: Look, shown?: string) => {
    see()
    act('PATCH', `/photos/${to}`, { picks: next.picks, tints: next.tints ?? {}, own: next.own ?? {}, shown })
    location.hash = `#/${p.id}/rendus/${to}`
    scrollTo({ top: 0, behavior: 'smooth' })
  }
  const showScene = (s: Scene) => show(rootOf(s.base), s, s.base.id)

  return (
    <div className={`renders${folded ? ' folded' : ''}`}>
      <Rail project={p} here={angle} whole={whole} folded={folded} flat={flat} onFold={fold} onFlat={flatten} onGather={() => setGathering(true)} />
      {!folded && <button type="button" className="veil" aria-label="Refermer les photos" onClick={() => fold(true)} />}

      {whole ? <WholeHouse project={p} act={act} onOpen={(f) => show(f.root, f.look)} /> : (<>
      <section className="stage nuit" aria-label={view.name}>
        <div className="stage-head">
          <div>
            <h1 title={view.name}>{view.name}</h1>
            {view.assemblies.some((a) => a.picture?.id === angle.root)
              ? <p className="hint">Réunie par Aplomb : un détail peut avoir bougé</p>
              : siblings.length > 1 && <p className="hint">Photo {siblings.findIndex((a) => a.root === angle.root) + 1} sur {siblings.length}</p>}
          </div>
          <div className="segmented" role="group" aria-label="Affichage">
            {([['slide', 'Avant / après'], ['grid', 'Côte à côte']] as const).map(([m, name]) => (
              <button type="button" key={m} aria-pressed={mode === m && !zoning && !spot.drawing} onClick={() => { see(m); if (task === 'zones') open('materiaux') }}>{name}</button>
            ))}
          </div>
        </div>
        {zoning
          ? <ZoneFrame key={angle.root} project={p} angle={angle} act={act} slot={slot} onEdit={setEditing} onDone={() => { open('materiaux'); see() }} onMaterial={(z, id) => { open('materiaux'); see(); aim(z, id) }} />
          : tries && source && zone !== 'element'
          ? <Tries project={p} view={view} base={angle.base} layer={layer} source={source} look={look} zone={zone} pan={pan} tries={tries} from={finishOf(look, zone, pan).tint?.from ?? from} onChoose={(t) => paint(zone, t)} />
          : mode === 'grid'
          ? <Grid project={p} angle={angle} zone={zone} pan={pan} look={look} onPick={pick} onShow={showScene} onBase={(shown) => { see(); act('PATCH', path, { shown }) }} />
          : <Stage key={angle.root} project={p} angle={angle} zone={zone} pan={pan} look={look} live={live} act={act} spot={spot} onZones={() => open('zones')} lit={lit?.root === angle.root ? lit : undefined}
              onTouch={task === 'materiaux' ? touch : undefined}
              onColor={picking && zone !== 'element' ? (color) => { setPicking(false); setFrom(color); const { tint } = finishOf(look, zone, pan); if (tint) paint(zone, { ...tint, from: color }) } : undefined} />}
        {(zoning || (mode !== 'grid' && !tries)) && <Result project={p} angle={angle} look={look} live={live} act={act} onPart={(z, to) => { open('materiaux'); see(); if (to !== undefined && z !== 'element') aim(z, to); else go(z) }} onGive={view.inside ? (unlike.length ? () => (free ? act('POST', `${path}/copy`, { to: unlike.map((a) => a.root) }) : setGiving(true)) : undefined) : hasOthers(p, angle) ? () => setGiving(true) : undefined} give={view.inside && free ? 'Mettre toute la pièce pareil' : undefined} />}
      </section>

      <aside className="panel tabbed" aria-label="Changer la photo" inert={isBusy(work.copy?.status)}>
        <div className="tasks" role="group" aria-label="Que voulez-vous faire ?">
          {TASKS.map(([t, name]) => {
            const n = t === 'versions' ? p.scenes.filter((s) => s.viewId === view.id).length : 0
            return <button type="button" key={t} aria-pressed={t === task} onClick={() => open(t)}>{name}{n > 0 && <span className="count">{n}</span>}</button>
          })}
        </div>
        {/* Un autre onglet, une autre photo : on repart du haut. */}
        <div className="panel-body" key={`${task} ${angle.root}`}>
          {task === 'zones' && (mapped ? <div ref={setSlot} /> : isBusy(layer?.status)
            ? <p className="hint">Aplomb cherche les zones. Vous pourrez les vérifier ici.</p>
            : <DetectCard project={p} angle={angle} act={act} main onDraw={() => setEditing('contour')} />)}
          {task === 'materiaux' && <Panel project={p} angle={angle} tabs={tabs} zone={zone} pan={pan} look={look} spot={spot} onZone={(z) => go(z)} onAim={(to) => zone !== 'element' && aim(zone, to)} onPick={pick} onEdit={setEditing} act={act}
            onZones={() => { open('zones'); toPhoto() }} onCreate={() => see()} onDraw={draw}
            nuancier={zone !== 'element' && (
              <NuancierBox project={p} angle={angle} zone={zone} pan={pan} look={look} from={from} picking={picking} tries={tries} onTries={(tints) => { see(); setTrying(tints && { on: tryingOn, tints }) }} onPick={(on) => { see(); setPicking(on) }} onTint={(t) => { if (!t) setFrom(undefined); paint(zone, t) }} />
            )} />}
          {task === 'retoucher' && <Retouching project={p} angle={angle} act={act} spot={spot} onDraw={draw} />}
          {task === 'versions' && <Versions project={p} angle={angle} look={look} act={act} onShow={showScene} />}
        </div>
      </aside>
      </>)}
      {editing && <LayerEditor project={p} angle={angle} act={act} tool={editing} onClose={() => setEditing(null)} />}
      {gathering && <Assemble project={p} view={view} onClose={() => setGathering(false)} onSubmit={async (photoIds) => {
        const next = await act('POST', `/views/${view.id}/assemblies`, { photoIds })
        gathered.current = next?.views.find((v) => v.id === view.id)?.assemblies.at(-1)?.id ?? ''
      }} />}
      {giving && <GiveSame project={p} from={angle} act={act} onClose={() => setGiving(false)} />}
    </div>
  )
}

/** Les zones, dans le même cadre que la photo : elles s'agrandissent comme elle, et leurs choix les suivent en plein écran. */
function ZoneFrame({ slot, ...props }: Omit<Parameters<typeof ZoneMap>[0], 'corner' | 'side'> & { slot: HTMLElement | null }) {
  const { frame, full, toggle } = useFull()
  return <div className={`frame${full ? ' full' : ''}`} ref={frame}><ZoneMap {...props} side={full ? 'under' : slot} corner={<FullButton full={full} toggle={toggle} />} /></div>
}

/** De quoi repeindre dans le navigateur : la photo sans aucune teinte, et ses zones. */
function sourceOf(p: Project, { view, base, work }: Angle): Source | null {
  const layer = layerOf(view, base)?.file
  return layer ? { image: montage(p, view, base, untinted(work)), layer: `/files/${p.id}/${layer}`, pic: base } : null
}

function NuancierBox({ project: p, angle, zone, pan, look, from, picking, tries, onTries, onPick, onTint }: {
  project: Project
  angle: Angle
  zone: Zone
  pan?: number
  look: Look
  from?: string
  picking: boolean
  tries?: Tint[]
  onTries: (t: Tint[] | undefined) => void
  onPick: (on: boolean) => void
  onTint: (t: Tint | undefined) => void
}) {
  const { view, base } = angle
  const source = sourceOf(p, angle)
  if (!source || !layerOf(view, base)?.shares[zone]) return null
  const parts = partsOf(p, view, base, look)
  const part = partAt(parts, zone, pan)
  const worn = (part ? [part] : pan === undefined ? parts.filter((x) => x.zone === zone) : []).filter((x) => x.render)
  return (
    <Nuancier key={`${zone} ${pan} ${part?.material?.id}`} zone={zone} pan={pan} tint={part?.tint} from={part?.tint ? part.tint.from : from} source={source} bare={!worn.length} laid={worn.some(isLaid)} picking={picking} tries={tries} onTries={onTries} onPick={onPick} onTint={onTint}>
      <div className="mini-view" style={{ '--ratio': base.width / base.height } as CSSProperties} aria-hidden="true">
        <img src={source.image} alt="" />
        <LiveTint source={source} parts={parts} />
      </div>
    </Nuancier>
  )
}

function Stage({ project: p, angle, zone, pan, look, live, act, spot, lit, onZones, onTouch, onColor }: {
  project: Project
  angle: Angle
  zone: Tab
  pan?: number
  look: Look
  /** Une teinte est en cours de choix : l'image se repeint dans le navigateur. */
  live: boolean
  act: Act
  /** L'endroit à retoucher, qu'on entoure sur la photo. */
  spot: Spot
  /** Le bâtiment qu'on vient de choisir. */
  lit?: Lit
  /** Toucher un bâtiment pour le choisir. */
  onTouch?: (at: Point) => void
  /** Montrer les zones, pour les vérifier ou les changer. */
  onZones: () => void
  /** On attend que l'utilisateur touche une couleur sur la photo. */
  onColor?: (color: string) => void
}) {
  const { view, root, base, work } = angle
  const { frame, full, toggle } = useFull()
  const expand = <FullButton full={full} toggle={toggle} />

  const [missed, setMissed] = useState(false)
  useEffect(() => {
    setMissed(false)
    if (onColor) frame.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [!!onColor])

  const used = partsOf(p, view, base, look)
  const source = sourceOf(p, angle)
  const layer = layerOf(view, base)
  const { copying, waiting, retouching, doing } = jobOf(p, angle)
  const failed = [...new Set(picksIn(work))].flatMap((id) => p.renders.find((r) => r.id === id && r.status === 'error') ?? [])
  const badRetouches = view.retouches.filter((r) => rootOf(r.from) === root && r.status === 'error')
  const path = `/photos/${root}`
  const times = p.renders.flatMap((r) => r.seconds ?? []).slice(-8)
  const expected = times.length ? Math.round(times.reduce((a, b) => a + b) / times.length) : 60

  const url = montage(p, view, base, work)
  const added = base.elements ?? []
  const changed = used.length + added.length > 0
  const label = [...used.map((u) => `${placeName(u)} : ${u.name}`), ...added.map((e) => e.name)].join(', ')
  const ratio = base.width / base.height
  const picture = used.length ? url : src(p.id, base, 'full')
  const alt = changed ? label : "La photo d'aujourd'hui"
  const touch = async (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const color = source && zone !== 'element' && (await colorAt(source, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, zone, pan))
    if (color) onColor?.(color)
    else setMissed(true)
  }

  const shine = lit && layer?.file && <Glow key={lit.at} url={`/files/${p.id}/${layer.file}`} pic={base} lit={lit} />
  const corner = <>{expand}{lit && <p className="lit" key={lit.at} role="status">{lit.text}</p>}</>

  const worked = useRef('')
  useEffect(() => {
    // Les zones viennent d'être trouvées : on les montre, pour vérifier.
    if (worked.current === 'zones' && !doing && layer?.file && layer.status === 'done') onZones()
    // Sur un téléphone, la photo est loin au-dessus du bouton qu'on vient de toucher.
    if (!worked.current && doing) frame.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    worked.current = doing
  }, [doing])

  const step: { label: string; startedAt?: number; expected?: number } = copying ? copyStep(p, angle)
    : waiting ? { startedAt: waiting.startedAt, label: waiting.correction ? 'Aplomb corrige le rendu' : `Aplomb refait ${ZONE_INFO[waiting.zone].the}` }
    : retouching ? { startedAt: retouching.startedAt, label: retouching.element ? `Aplomb intègre : ${retouching.element.name}` : retouching.target ? "Aplomb retouche l'endroit encadré" : 'Aplomb retouche la photo' }
    : { startedAt: layer?.startedAt, label: view.inside ? 'Aplomb repère les murs, le plafond, le sol et les portes' : 'Aplomb repère les murs, la toiture, les ouvertures et le sol' }
  const stop = copying ? `${path}/copy` : waiting ? `/renders/${waiting.id}` : retouching ? `${path}/retouches/${retouching.id}` : `${path}/layer/detect`

  return (
    <>
      <div className={`frame${full ? ' full' : ''}`} ref={frame}>
        {onColor && source
          ? (
            <div className="compare idle picking" style={{ '--ratio': ratio } as CSSProperties} onPointerUp={touch}>
              <img src={source.image} alt="La photo, sans changement de teinte" draggable={false} />
              <span className="tag left">{missed ? 'Pas ici : touchez une porte, un volet ou un cadre' : 'Touchez la couleur à changer'}</span>
            </div>
          )
          : doing
          ? (
            <div className="compare idle" style={{ '--ratio': ratio } as CSSProperties}>
              <img src={picture} alt={alt} />
              {doing === 'retouche' && retouching?.from.id === base.id && retouching.target?.map((b, i) => (
                <i key={i} className="target" style={{ left: `${b.x0 * 100}%`, top: `${b.y0 * 100}%`, width: `${(b.x1 - b.x0) * 100}%`, height: `${(b.y1 - b.y0) * 100}%` }} />
              ))}
              <Working startedAt={step.startedAt} expected={step.expected ?? expected} label={step.label} onStop={() => act('DELETE', stop)} />
              {expand}
            </div>
          )
          : spot.drawing
          ? <SpotStage id={base.id} url={picture} ratio={ratio} alt={alt} spot={spot} corner={expand} />
          : changed
          ? (
            <Compare projectId={p.id} before={todayOf(base)} after={url} label={label} corner={corner} onTouch={onTouch}>
              {live && source && <LiveTint source={source} parts={used} />}{shine}
            </Compare>
          )
          : <Still id={base.id} url={picture} ratio={ratio} alt={alt} corner={corner} over={shine} onTouch={onTouch}><span className="tag left">Aujourd'hui</span></Still>}
      </div>

      <CopyNote project={p} angle={angle} act={act} />
      {failed.map((r) => (
        <div className="error" key={r.id}>
          <p>{ZONE_INFO[r.zone].name} : {r.error}</p>
          <button type="button" onClick={() => act('POST', `/renders/${r.id}/retry`)}>Relancer</button>
          <button type="button" className="quiet" onClick={() => act('DELETE', `/renders/${r.id}`)}>Retirer</button>
        </div>
      ))}
      {badRetouches.map((r) => (
        <div className="error" key={r.id}>
          <p>{r.element ? r.element.name : `Retouche « ${r.text} »`} : {r.error}</p>
          <button type="button" onClick={() => act('POST', `${path}/retouches/${r.id}/retry`)}>Relancer</button>
          <button type="button" className="quiet" onClick={() => act('DELETE', `${path}/retouches/${r.id}`)}>Retirer</button>
        </div>
      ))}
    </>
  )
}

/** Ce qui est posé sur la photo, et ce que cela coûterait. */
function summaryOf(p: Project, { view, base }: Angle, look: Look) {
  const layer = layerOf(view, base)
  const used = partsOf(p, view, base, look)
  const added = base.elements ?? []
  const total = totalOf([
    ...used.map((u) => ({ name: u.name, cost: costOf(amountOf(layer, base, u), u) })),
    ...added.map((e) => {
      const m = p.materials.find((x) => x.id === e.materialId)
      return { name: e.name, cost: m ? priceOf(m) : null }
    }),
  ])
  return { used, added, total }
}

/** Une ligne sous la photo, toujours visible : ce qui est posé, le budget, et quoi faire du résultat. */
function Result({ project: p, angle, look, live, act, onPart, onGive, give = 'Appliquer aux autres photos' }: {
  project: Project
  angle: Angle
  look: Look
  live: boolean
  act: Act
  /** Ouvrir les matériaux de cette partie de la maison, sur ce bâtiment-là. */
  onPart: (z: Tab, pan?: number) => void
  /** Reprendre ces changements sur d'autres photos. */
  onGive?: () => void
  give?: string
}) {
  const { view, root, base } = angle
  const { used, added, total } = summaryOf(p, angle, look)
  const { copying, retouching, doing } = jobOf(p, angle)
  const seen = montage(p, view, base, look)
  const kept = p.scenes.some((s) => s.viewId === view.id && montage(p, view, s.base, s) === seen)
  const parts: (Pick<Part, 'name' | 'where' | 'pans'> & { zone: Tab })[] = [...added.map((e) => ({ zone: 'element' as const, name: e.name })), ...used]
  return (
    <div className="result">
      <div className="result-what">
        {doing
          ? <p className="hint">{doing === 'retouche' && retouching?.target ? "Si le cadre n'est pas au bon endroit, annulez, puis entourez l'endroit sur la photo." : doing === 'reprise' ? 'Il faut deux ou trois minutes. Vous pouvez ouvrir une autre photo en attendant.' : 'Vous pouvez continuer ailleurs, le résultat apparaîtra ici.'}</p>
          : parts.length
          ? <ul>{parts.map((x, i) => <li key={i}><button type="button" className="quiet" title={`Changer ${ZONE_INFO[x.zone].the}`} onClick={() => onPart(x.zone, x.pans?.[0])}><i className="swatch" style={{ background: ZONE_INFO[x.zone].color }} />{x.name}{x.where && <small>, {x.where}</small>}</button></li>)}</ul>
          : <p className="hint">Rien n'est encore changé sur cette photo. Choisissez {view.inside ? 'une partie de la pièce, puis une couleur ou un matériau' : 'une partie de la maison, puis un matériau'}.</p>}
        {total && !doing && <p className="total">Budget indicatif : {costText(total)}</p>}
      </div>
      {parts.length > 0 && (
        <div className="row">
          <button type="button" className={`keep${kept ? ' on' : ''}`} disabled={kept || live} onClick={() => act('POST', '/scenes', { photoId: root })}>{kept ? 'Version retenue' : 'Retenir cette version'}</button>
          {!copying && onGive && <button type="button" className="primary" onClick={onGive}>{give}</button>}
        </div>
      )}
    </div>
  )
}

/** L'onglet « Retoucher » : une phrase, l'endroit entouré sur la photo, et de quoi revenir en arrière. */
function Retouching({ project: p, angle, act, spot, onDraw }: { project: Project; angle: Angle; act: Act; spot: Spot; onDraw: () => void }) {
  const { view, root, base, work } = angle
  const path = `/photos/${root}`
  const mine = view.retouches.filter((r) => rootOf(r.from) === root && !r.element && r.picture)
  const edit = mine.find((r) => r.picture!.id === base.id)
  const undone = mine.findLast((r) => r.from.id === base.id)
  return (
    <>
      {edit && (
        <div className="last">
          <p title={edit.text}>Dernière retouche : « {edit.text} »</p>
          <button type="button" className="quiet" onClick={() => act('PATCH', path, { shown: edit.from.id })}>Annuler cette retouche</button>
        </div>
      )}
      {undone && (
        <div className="last">
          <p title={undone.text}>Retouche annulée : « {undone.text} »</p>
          <div className="row">
            <button type="button" className="quiet" onClick={() => act('PATCH', path, { shown: undone.picture!.id })}>La remettre</button>
            <Remove onConfirm={() => act('DELETE', `${path}/retouches/${undone.id}`)} />
          </div>
        </div>
      )}
      <AskChange key={base.id} {...retouchIn(view)} size={base} spot={spot} busy={!!jobOf(p, angle).doing} onDraw={onDraw}
        hint={partsOf(p, view, base, work).some((x) => x.render) ? `La photo d’origine est conservée, et les matériaux posés aussi. Pour changer un matériau, passez par « Matériaux », puis « Corriger ».` : "La photo d'origine est conservée."}
        onSubmit={async (form) => !!(await act('POST', `${path}/retouches`, form))} />
      <QuotaLine />
    </>
  )
}

/** L'onglet « Versions » : le détail de ce qu'on voit, de quoi l'emporter, et les choix retenus, qu'on repose d'un clic. */
function Versions({ project: p, angle, look, act, onShow }: { project: Project; angle: Angle; look: Look; act: Act; onShow: (s: Scene) => void }) {
  const { view, root, base, work } = angle
  const { used, added, total } = summaryOf(p, angle, look)
  const list = p.scenes.filter((s) => s.viewId === view.id)
  const names = [...used, ...added].map((x) => x.name)
  return (
    <>
      <h2>Sur la photo</h2>
      {names.length ? (
        <>
          <ul className="chosen">
            {added.map((e, i) => <li key={i}><i className="swatch" style={{ background: ZONE_INFO.element.color }} /><span><strong>{e.name}</strong>{sizeText(e)}</span></li>)}
            {used.map((u, i) => <li key={i}><i className="swatch" style={{ background: ZONE_INFO[u.zone].color }} /><span><strong>{u.name}</strong>{u.where && `${placeName(u)}. `}{u.render?.label}{u.render?.correction && <em>Correction demandée : {u.render.correction}</em>}</span></li>)}
          </ul>
          {total && <p className="total">Budget indicatif : {costText(total)}{total.missing.length > 0 && <small>{missingText(total.missing)}</small>}</p>}
          <div className="row links">
            <a download href={`${montage(p, view, base, work)}&nom=${encodeURIComponent(`${view.name}, ${names.join(' + ')}`)}`}>Télécharger l'image</a>
            <a download href={`/api/projects/${p.id}/export/pdf?photo=${root}`}>Planche PDF</a>
          </div>
        </>
      ) : <p className="hint">Rien n'est encore changé.</p>}

      <h2>Versions retenues</h2>
      {list.length ? (
        <ul className="scenes">
          {list.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onShow(s)} aria-label={`Montrer « ${s.name} »`}><img src={montage(p, view, s.base, s, 'mini')} width={s.base.width} height={s.base.height} alt="" loading="lazy" /></button>
              <div>
                <EditableTitle label="Nom de la version" value={s.name} onSave={(name) => act('PATCH', `/scenes/${s.id}`, { name })} />
                <Remove question="Ne plus retenir" onConfirm={() => act('DELETE', `/scenes/${s.id}`)}>Retirer</Remove>
              </div>
              <Remarks project={p} remarks={remarksOn(p, s.id)} />
            </li>
          ))}
        </ul>
      ) : <p className="hint">Aucune dans ce dossier. « Retenir cette version », sous la photo, garde une combinaison pour la comparer, la partager ou la mettre dans le dossier pour la mairie.</p>}
    </>
  )
}

/** L'onglet « Matériaux ». */
function Panel({ project: p, angle, tabs, zone, pan, look, spot, onZone, onAim, onPick, onEdit, onZones, onCreate, onDraw, act, nuancier }: {
  project: Project
  angle: Angle
  tabs: Tab[]
  zone: Tab
  pan?: number
  look: Look
  spot: Spot
  onZone: (z: Tab) => void
  onAim: (pan: number | 'partout') => void
  onPick: (look: Look) => Promise<Project | null>
  onEdit: (tool: Tool) => void
  onZones: () => void
  onCreate: () => void
  onDraw: () => void
  act: Act
  nuancier: ReactNode
}) {
  const { view, base, work } = angle
  const [taking, setTaking] = useState(false)
  const { near, far } = sourcesFor(p, angle)
  const copying = isBusy(work.copy?.status)
  /** Des zones cherchées comme si la photo était prise du dehors ne disent rien des murs d'une pièce : à refaire d'abord. */
  const misread = isMisread(view, layerOf(view, base))
  /** La photo est encore intacte alors qu'une autre du dossier est déjà faite : c'est sûrement ce qu'on vient chercher. */
  const offer = !copying && near.length > 0 && !isChanged(p, angle)
  return (
    <>
      {offer && (
        <section className="card">
          <h2>Appliquer les mêmes changements</h2>
          <TakeSame project={p} to={angle} act={act} />
        </section>
      )}
      {!copying && work.copy?.status !== 'error' && <DetectCard project={p} angle={angle} act={act} main={!offer} onDraw={() => onEdit('contour')} />}
      {tabs.length > 1 && !misread && (
        <div className="zones" role="group" aria-label="Partie de la maison">
          {tabs.map((z) => (
            <button type="button" key={z} aria-pressed={z === zone} onClick={() => onZone(z)}>
              <i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}
            </button>
          ))}
        </div>
      )}
      {!misread && (zone === 'element'
        ? <Elements project={p} angle={angle} act={act} />
        : <Finishes key={`${zone} ${pan}`} project={p} angle={angle} zone={zone} pan={pan} look={look} spot={spot} onAim={onAim} onPick={onPick} onEdit={onEdit} onZones={onZones} onCreate={onCreate} onDraw={onDraw} act={act} nuancier={nuancier} />)}
      {!offer && !copying && near.length + far.length > 0 && <button type="button" className="quiet" onClick={() => setTaking(true)}>Reprendre les changements d'une autre photo</button>}
      <QuotaLine />
      {taking && (
        <Dialog title="Reprendre les changements d'une autre photo" onClose={() => setTaking(false)} footer={<button type="button" onClick={() => setTaking(false)}>Fermer</button>}>
          {isChanged(p, angle) && <p>Ils remplaceront ce qui est posé sur cette photo. Vous pourrez revenir en arrière.</p>}
          <TakeSame project={p} to={angle} act={act} onDone={() => setTaking(false)} />
        </Dialog>
      )}
    </>
  )
}

/** Vignette centrée sur l'élément : vue en entier, une photo avec deux portes différentes se ressemble trop. */
function peek(projectId: string, r: Retouch): CSSProperties {
  const pic = r.picture ?? r.from
  const xs = r.element!.quad.map((c) => c.x)
  const ys = r.element!.quad.map((c) => c.y)
  const middle = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2
  const [bw, bh] = [76, 60]
  const w = Math.max(bw, (bh * pic.width) / pic.height, (0.5 * bw) / (Math.max(...xs) - Math.min(...xs)))
  const h = (w * pic.height) / pic.width
  const at = (center: number, whole: number, part: number) => Math.min(0, Math.max(part - whole, part / 2 - center * whole))
  return { backgroundImage: `url(${src(projectId, pic, 'full')})`, backgroundSize: `${w}px ${h}px`, backgroundPosition: `${at(middle(xs), w, bw)}px ${at(middle(ys), h, bh)}px` }
}

/** Portes, fenêtres et autres objets placés à leur vraie taille sur la photo. */
function Elements({ project: p, angle, act }: { project: Project; angle: Angle; act: Act }) {
  const { view, root, base } = angle
  const [adding, setAdding] = useState(false)
  const [placing, setPlacing] = useState<{ material: Material; replaces?: Retouch } | null>(null)
  const materials = p.materials.filter((m) => m.surface === 'element')
  const placed = view.retouches.filter((r) => r.element && rootOf(r.from) === root)
  const bare = todayOf(base)
  const path = `/photos/${root}`

  return (
    <>
      <ul className="choices">
        {placed.length > 0 && (
          <li><button type="button" className="as-is" aria-pressed={!base.elements?.length} onClick={() => act('PATCH', path, { shown: bare.id })}><Photo projectId={p.id} pic={bare} alt="" /><span>Sans élément ajouté</span></button></li>
        )}
        {placed.map((r) => {
          const e = r.element!
          const on = !!r.picture && r.picture.id === base.id
          const others = r.from.elements?.map((x) => x.name).join(', ')
          const material = p.materials.find((m) => m.id === e.materialId)
          return (
            <li key={r.id} className={on ? 'open' : ''}>
              <button type="button" aria-pressed={on} disabled={!r.picture} onClick={() => act('PATCH', path, { shown: r.picture!.id })}>
                <span className={r.picture ? 'peek' : 'peek pending'} style={peek(p.id, r)} />
                <span>{e.name}<small>{sizeText(e)}{r.status === 'error' ? ', à relancer' : isBusy(r.status) ? ', en cours' : others ? `, avec ${others}` : ''}</small></span>
              </button>
              {on && (
                <div className="open-box row">
                  {r.moved && <p className="hint">Aplomb a un peu déplacé ou redimensionné cet élément par rapport à votre demande. Vérifiez sur l'image.</p>}
                  {material && <button type="button" onClick={() => setPlacing({ material, replaces: r })}>Changer la place ou la taille</button>}
                  <Remove question="Supprimer cette image" onConfirm={() => act('DELETE', `${path}/retouches/${r.id}`)} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {base.elements && <p className="hint">Un détail à reprendre ? Utilisez l'onglet « Retoucher ».</p>}

      <h2>{base.elements ? 'Ajouter encore' : 'À placer sur la photo'}</h2>
      {!materials.length && <p className="hint">Porte de garage, fenêtre, porte d'entrée, fenêtre de toit… Choisissez un modèle ou partez de vos photos, donnez sa taille, posez-le sur la photo : Aplomb l'intègre au mur.</p>}
      <ul className="choices">
        {materials.map((m) => (
          <li key={m.id}>
            <button type="button" className="object-choice" onClick={() => setPlacing({ material: m })}>
              {m.photos[0] ? <Photo projectId={p.id} pic={m.photos[0]} alt="" /> : <span className="nophoto" />}
              <span>{m.name}<small>{m.size && sizeText(m.size)}</small></span>
            </button>
            {!m.photos.some((x) => x.cutout) && <OwnModel project={p} material={m} act={act} onPlace={() => setPlacing({ material: m })} />}
          </li>
        ))}
      </ul>
      <button type="button" className={materials.length ? '' : 'primary'} onClick={() => setAdding(true)}>Choisir un élément</button>

      {adding && <Catalogue project={p} surface="element" act={act} onAdded={(m) => m.photos.some((x) => x.cutout) && setPlacing({ material: m })} onClose={() => setAdding(false)} />}
      {placing && <Placer project={p} angle={angle} material={placing.material} replaces={placing.replaces} act={act} onClose={() => setPlacing(null)} />}
    </>
  )
}

/** Un élément qui n'a pas de modèle détouré : on part des photos de l'utilisateur. */
function OwnModel({ project: p, material: m, act, onPlace }: { project: Project; material: Material; act: Act; onPlace: () => void }) {
  const { uploading, upload } = useUpload(act)
  const [cutting, setCutting] = useState(false)
  return (
    <div className="open-box">
      {m.photos.length
        ? <div className="row"><button type="button" onClick={() => setCutting(true)}>Détourer sur la photo</button><button type="button" className="quiet" onClick={onPlace}>Placer sans détourer</button></div>
        : <Dropzone compact uploading={uploading} onFiles={(f) => upload(`/materials/${m.id}/photos`, f)}><strong>Ajouter une photo du modèle</strong></Dropzone>}
      {cutting && <CutOut projectId={p.id} material={m} photo={m.photos[0]} act={act} onClose={() => setCutting(false)} />}
    </div>
  )
}

/** Sans photo, Aplomb n'a que le nom du matériau pour deviner sa texture. */
function SamplePhoto({ material: m, act }: { material: Material; act: Act }) {
  const { uploading, upload } = useUpload(act)
  return <Dropzone compact uploading={uploading} onFiles={(f) => upload(`/materials/${m.id}/photos`, f)}><strong>Déposez la photo de ce matériau</strong><small>Sans elle, Aplomb devine d'après le nom.</small></Dropzone>
}

function QuotaLine() {
  const { info, openSettings } = useCodex()
  const window5h = info?.quota?.[0]
  return window5h ? (
    <p className={`hint quota-line${window5h.used >= 80 ? ' high' : ''}`}>
      Quota ChatGPT utilisé à {window5h.used} %. <button type="button" className="quiet" onClick={openSettings}>Changer de modèle</button>
    </p>
  ) : null
}

/** Le bouton qui mène aux zones, selon ce qu'on est en train de changer. */
const WHERE: Record<Zone, string> = {
  mur: 'Choisir les murs à changer', soubassement: 'Choisir les bas de mur à changer', toit: 'Choisir les toits à changer', menuiserie: 'Choisir les portes et volets à changer', sol: 'Choisir le sol à changer',
  interieur: 'Choisir les murs à changer', plafond: 'Choisir le plafond à changer', plancher: 'Choisir le sol à changer', boiserie: 'Choisir les portes et plinthes à changer',
}
/** Dans une pièce, ce qu'on peut poser d'autre qu'une couleur. */
const LAY: Partial<Record<Zone, [title: string, add: string]>> = {
  interieur: ['Papier peint et autres revêtements', 'Ajouter un papier peint, un lambris…'],
  plafond: ['Lambris et autres revêtements', 'Ajouter un lambris, une peinture…'],
  plancher: ['Parquet, carrelage et autres sols', 'Ajouter un parquet, un carrelage…'],
  boiserie: ['Autres finitions', 'Ajouter une finition'],
}

/** Une demande qui concerne la photo, pas le matériau. */
const PHOTO_CHANGE = /(^|[^\p{L}])(ouvr|ferm|enl[eè]v|supprim|retir|effac)/iu

function Finishes({ project: p, angle, zone, pan, look, spot, onAim, onPick, onEdit, onZones, onCreate, onDraw, act, nuancier }: {
  project: Project
  angle: Angle
  zone: Zone
  /** Le seul bâtiment à changer. Absent : partout. */
  pan?: number
  look: Look
  spot: Spot
  onAim: (pan: number | 'partout') => void
  onPick: (look: Look) => Promise<Project | null>
  onEdit: (tool: Tool) => void
  onZones: () => void
  /** Une image vient d'être demandée : on montre la photo, avec son avancement. */
  onCreate: () => void
  /** Entourer un endroit sur la photo. */
  onDraw: () => void
  act: Act
  nuancier: ReactNode
}) {
  const { view, root, base } = angle
  const [openId, setOpenId] = useState<string | null>(null)
  const [count, setCount] = useState(1)
  const [adding, setAdding] = useState(false)
  /** La proposition qu'on est en train de corriger. */
  const [fixing, setFixing] = useState('')

  const layer = layerOf(view, base)
  const { name, the } = ZONE_INFO[zone]
  const materials = p.materials.filter((m) => m.surface === surfaceOf(zone))
  const options = p.renders.filter((r) => r.viewId === view.id && r.zone === zone && rootOf(r.base) === root)
  const mixed = pan === undefined && isMixed(look, layer, zone)
  /** Ce qui est posé là où l'on vise. Rien si les bâtiments visés diffèrent. */
  const now = mixed ? null : finishOf(look, zone, pan)
  const current = options.find((r) => r.id === now?.pick)
  const open = materials.find((m) => m.id === openId) ?? materials.find((m) => m.id === current?.materialId)
  const absent = !!layer?.file && !layer.shares[zone]
  const part = mixed ? undefined : partAt(partsOf(p, view, base, look), zone, pan)
  const m2 = amountOf(layer, base, { zone, name: '', ...part, pans: pan === undefined ? undefined : [pan] })
  const cost = part ? costOf(m2, part) : null

  /** Un sol se change d'abord de matière. Le reste d'une pièce, d'abord de couleur. */
  const paintFirst = !!view.inside && zone !== 'plancher'

  const put = (id: string | null) => onPick(withRender(p, look, angle, zone, pan, id))
  const choose = (m: Material) => {
    setOpenId(m.id)
    const mine = options.filter((r) => r.materialId === m.id)
    const best = mine.find((r) => r.status === 'done' && !isDated(m, r)) ?? mine[0]
    if (best && current?.materialId !== m.id) put(best.id)
  }
  const fix = (id: string) => { setFixing(id); spot.reset() }
  const create = (m: Material) => { onCreate(); act('POST', '/renders', { wanted: [{ photoId: root, materialId: m.id, zone, pan }], count }) }

  return (
    <>
      {layer?.file && !absent && (
        <section className="layer-box">
          <Where layer={layer} zone={zone} pan={pan} look={look} onAim={onAim}>
            {sideBySide() && pan === undefined && !mixed && <p className="hint">Pour un seul, touchez-le sur la photo.</p>}
          </Where>
          {isFlat(zone) && !!m2 && <p>{part?.name.startsWith('Peinture') ? 'À peindre' : pan === undefined ? name : 'Ici'} : environ {roundArea(m2)} m²{cost && <>, {costText(cost)}</>}</p>}
          <button type="button" onClick={onZones}><i className="swatch" style={{ background: ZONE_INFO[zone].color }} />{WHERE[zone]}</button>
          {isFlat(zone) && (!m2
            ? <button type="button" className="quiet" onClick={() => onEdit('mesure')}>Estimer les m²</button>
            : layer.auto?.guess && !layer.scale && <p className="hint">Surface estimée d'après une porte, supposée haute de 2,05 m. <button type="button" className="quiet" onClick={() => onEdit('mesure')}>Donner une vraie mesure</button></p>)}
        </section>
      )}
      {absent ? (
        layer.left?.includes(zone)
          ? <div className="notice"><p>Sur cette photo, vous gardez {the} d'aujourd'hui.</p><button type="button" onClick={onZones}>{WHERE[zone]}</button></div>
          : lacksRest(view, layer)
          ? <FindRest angle={angle} act={act} />
          : <div className="notice"><p>Aplomb n'a pas trouvé {the} sur cette photo.</p><button type="button" onClick={() => onEdit('contour')}>Dessiner cette zone</button></div>
      ) : (
        <>
          {/* Dans une pièce, on vient d'abord pour une couleur, et elle ne coûte rien. */}
          {paintFirst && nuancier}
          {view.inside && <h2>{LAY[zone]?.[0]}</h2>}
          <ul className="choices">
            <li><button type="button" className="as-is" aria-pressed={!!now && !now.pick && !now.tint} onClick={() => put(null)}><Photo projectId={p.id} pic={base} alt="" /><span>Comme aujourd'hui</span></button></li>
            {materials.map((m) => {
              const list = options.filter((r) => r.materialId === m.id)
              const busy = list.some((r) => isBusy(r.status))
              const places = placesOf(look, layer, zone, list.map((r) => r.id))
              return (
                <li key={m.id} className={m === open ? 'open' : ''}>
                  <button type="button" aria-pressed={current?.materialId === m.id} aria-expanded={m === open} onClick={() => choose(m)}>
                    {m.photos[0] ? <Photo projectId={p.id} pic={m.photos[0]} alt="" /> : <span className="nophoto" />}
                    <span>{m.name}<small>{busy ? 'En cours' : places ? `Posé : ${places}` : list.length ? plural(list.length, 'proposition') : 'À essayer'}</small></span>
                  </button>
                  {m === open && (
                    <div className="open-box">
                      {!m.photos.length && <SamplePhoto material={m} act={act} />}
                      {list.length > 0 && <Options project={p} angle={angle} zone={zone} pan={pan} on={current?.id} list={list} fixing={fixing} onPut={put} onFix={fix} act={act} />}
                      {current?.materialId === m.id && current.base.id !== base.id && !base.elements?.length && <p className="hint">Fait avant la retouche de la photo : s'il manque un morceau, créez une nouvelle proposition.</p>}
                      {fixing && fixing === current?.id ? (
                        <AskChange
                          label="Que faut-il corriger ?" placeholder={zone === 'interieur' ? "Ex. : les fleurs sont trop grandes, et il reste l'ancien papier au-dessus de la porte" : view.inside ? 'Ex. : les lames sont trop larges et trop foncées' : 'Ex. : les joints sont trop jaunes, et les pierres trop petites'}
                          where="Conseillé pour un petit détail : Aplomb le regarde de près." hint="La proposition actuelle est conservée." submit="Créer la version corrigée"
                          size={base} spot={spot} busy={!!jobOf(p, angle).doing} onDraw={onDraw}
                          onSubmit={async (form) => {
                            if (pan !== undefined) form.append('pan', String(pan))
                            const ok = !!(await act('POST', `/renders/${fixing}/correct`, form))
                            if (ok) { setFixing(''); onCreate() }
                            return ok
                          }}
                        />
                      ) : (<>
                        <AutoText
                          key={view.id} label="Précisions, pour toutes les photos du dossier" value={view.instructions} rows={2}
                          placeholder={zone === 'plancher' ? 'Ex. : les lames vont de la porte vers la fenêtre' : view.inside ? 'Ex. : le papier peint commence au-dessus du lambris' : "Ex. : garder les pierres d'angle"}
                          hint={PHOTO_CHANGE.test(view.instructions) ? 'Pour enlever, ouvrir ou fermer quelque chose, utilisez plutôt l’onglet « Retoucher » : ces précisions ne servent qu’au matériau.' : undefined}
                          onSave={(instructions) => act('PATCH', `/views/${view.id}`, { instructions })}
                        />
                        <div className="row create">
                          <div className="segmented" role="group" aria-label="Nombre de propositions">
                            {COUNTS.map((n) => <button type="button" key={n} aria-pressed={count === n} onClick={() => setCount(n)}>{n}</button>)}
                          </div>
                          <button type="button" className={list.some((r) => !isDated(m, r)) ? '' : 'primary'} onClick={() => create(m)}>{list.some((r) => !isDated(m, r)) ? 'Créer encore' : 'Créer'} {plural(count, 'proposition')}</button>
                        </div>
                        {count > 1 && <p className="hint">{count === 2 ? 'Une fidèle, une plus claire et plus sobre.' : 'Une fidèle, une plus sobre, une plus marquée.'}</p>}
                      </>)}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          <button type="button" onClick={() => setAdding(true)}>{LAY[zone]?.[1] ?? 'Ajouter un matériau'}</button>
        </>
      )}
      {!absent && !paintFirst && nuancier}

      {adding && <Catalogue project={p} surface={surfaceOf(zone)} act={act} onAdded={(m) => setOpenId(m.id)} onClose={() => setAdding(false)} />}
    </>
  )
}

function Options({ project: p, angle: { view, base }, zone, pan, on: posedId, list, fixing, onPut, onFix, act }: {
  project: Project
  angle: Angle
  zone: Zone
  pan?: number
  /** Celle qui est posée là où l'on vise. */
  on?: string
  list: Render[]
  /** Celle qu'on corrige. */
  fixing: string
  onPut: (id: string) => void
  onFix: (id: string) => void
  act: Act
}) {
  return (
    <ol className="options">
      {list.map((r) => {
        const on = posedId === r.id
        const done = r.status === 'done'
        return (
          <li key={r.id}>
            <button type="button" aria-pressed={on} onClick={() => onPut(r.id)}>
              <img src={done ? montage(p, view, base, posed({ picks: {} }, layerOf(view, base), zone, pan, { pick: r.id }), 'mini') : src(p.id, r.base)} width={base.width} height={base.height} alt="" className={done ? '' : 'pending'} />
              <span>{r.label}{!done && <small>{r.status === 'error' ? 'À relancer' : r.startedAt ? 'En cours' : 'En attente'}</small>}{done && isDated(p.materials.find((m) => m.id === r.materialId), r) && <small>Avec l'ancienne photo</small>}</span>
            </button>
            {on && (
              <div className="row">
                {done && <button type="button" className="quiet" aria-expanded={fixing === r.id} onClick={() => onFix(fixing === r.id ? '' : r.id)}>{fixing === r.id ? 'Ne pas corriger' : 'Corriger'}</button>}
                <Remove question="Supprimer cette proposition" onConfirm={() => act('DELETE', `/renders/${r.id}`)} />
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** Toutes les propositions de la partie choisie, avec ce qui est déjà posé sur les autres. */
function Grid({ project: p, angle, zone, pan, look, onPick, onBase, onShow }: { project: Project; angle: Angle; zone: Tab; pan?: number; look: Look; onPick: (look: Look) => void; onBase: (shown: string) => void; onShow: (s: Scene) => void }) {
  const { view, root, base, work } = angle
  const layer = layerOf(view, base)
  const list = p.renders.filter((r) => r.viewId === view.id && r.zone === zone && r.status === 'done' && rootOf(r.base) === root)
  const scenes = p.scenes.filter((s) => s.viewId === view.id)
  const placed = zone === 'element' ? view.retouches.filter((r) => r.element && r.picture && rootOf(r.from) === root) : []
  return (
    <>
      <p className="hint grid-hint">Les propositions pour {ZONE_INFO[zone].the}{zone !== 'element' && layer && pan !== undefined && ` (${whereOf(layer, zone, [pan])})`}, avec le reste de votre choix actuel. Cliquez pour en poser une.</p>
      <ul className="grid">
        <li><Photo projectId={p.id} pic={todayOf(base)} full alt="" /><p><strong>Aujourd'hui</strong></p></li>
        {placed.map((r) => (
          <li key={r.id} className={r.picture!.id === base.id ? 'kept' : ''}>
            <button type="button" onClick={() => onBase(r.picture!.id)}><img src={montage(p, view, r.picture!, work)} width={base.width} height={base.height} alt="" loading="lazy" /></button>
            <p><strong>{r.picture!.elements!.map((e) => e.name).join(' + ')}</strong>{sizeText(r.element!)}</p>
          </li>
        ))}
        {list.map((r) => {
          const next = withRender(p, look, angle, r.zone, pan, r.id)
          return (
            <li key={r.id} className={finishOf(look, r.zone, pan).pick === r.id && (pan !== undefined || !isMixed(look, layer, r.zone)) ? 'kept' : ''}>
              <button type="button" onClick={() => onPick(next)}><img src={montage(p, view, base, next)} width={base.width} height={base.height} alt="" loading="lazy" /></button>
              <p><strong>{p.materials.find((m) => m.id === r.materialId)?.name}</strong>{r.label}</p>
            </li>
          )
        })}
        {scenes.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => onShow(s)}><img src={montage(p, view, s.base, s)} width={s.base.width} height={s.base.height} alt="" loading="lazy" /></button>
            <p><strong>{s.name}</strong><mark>Retenue</mark></p>
          </li>
        ))}
      </ul>
    </>
  )
}
