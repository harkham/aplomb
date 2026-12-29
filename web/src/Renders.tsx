import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { amountOf, costOf, costText, missingText, priceOf, totalOf } from '../../shared/prices.ts'
import {
  angleOf, anglesOf, isBusy, isChanged, isDated, layerOf, mainAngle, partsOf, rootOf, roundArea, sameTint, sizeText, surfaceOf, todayOf, ZONE_INFO, ZONES,
  type Angle, type Look, type Material, type Part, type Picks, type Project, type Render, type Retouch, type Scene, type Tint, type Tints, type Zone,
} from '../../shared/types.ts'
import { AskChange, RETOUCH } from './AskChange.tsx'
import { montage, src, useCodex, useUpload, type Act } from './api.ts'
import { Catalogue } from './Catalogue.tsx'
import { Compare, Still } from './Compare.tsx'
import { DetectCard, LayerEditor, ZoneMap } from './Layer.tsx'
import { colorAt, LiveTint, type Source } from './live.tsx'
import { FullButton, useFull } from './loupe.tsx'
import { Nuancier } from './Nuancier.tsx'
import type { Tool } from './Painter.tsx'
import { CutOut, Placer } from './Placer.tsx'
import { CopyNote, copyStep, GiveSame, Mini, sourcesFor, stateOf, TakeSame } from './Same.tsx'
import { Remarks, remarksOn } from './Share.tsx'
import { SpotStage, useSpot, type Spot } from './Spot.tsx'
import { WholeHouse } from './WholeHouse.tsx'
import { AutoText, Dialog, Dropzone, EditableTitle, Photo, plural, Remove, sideBySide, Working } from './ui.tsx'

/** Dans l'adresse, à la place d'une photo : la page qui compare des projets entiers. */
const WHOLE = 'ensemble'

/** Une partie de la maison, ou les éléments qu'on y ajoute. */
type Tab = Zone | 'element'

/** Ce qu'on fait sur la photo ouverte : un onglet pour chaque chose. */
const TASKS = [['zones', 'Zones'], ['materiaux', 'Matériaux'], ['retoucher', 'Retoucher'], ['versions', 'Versions']] as const
type Task = (typeof TASKS)[number][0]

const COUNTS = [1, 2, 3]
const same = (a: Look, b: Look) => ZONES.every((z) => a.picks[z] === b.picks[z] && sameTint(a.tints?.[z], b.tints?.[z]))
/** Ce qu'on voit vraiment : sans les rendus inachevés ni les teintes sans effet. */
const lookOf = (parts: Part[]): Required<Look> => ({
  picks: Object.fromEntries(parts.flatMap((x) => (x.render ? [[x.zone, x.render.id]] : []))),
  tints: Object.fromEntries(parts.flatMap((x) => (x.tint ? [[x.zone, x.tint]] : []))),
})
const without = (tints: Tints | undefined, zone: Tab): Tints => Object.fromEntries(Object.entries(tints ?? {}).filter(([z]) => z !== zone))

/** Les teintes en cours de choix : montrées tout de suite, enregistrées après une courte pause. */
interface Draft {
  root: string
  tints: Tints
}
function useDraft(act: Act) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const waiting = useRef<Draft | null>(null)
  waiting.current = draft
  const send = (d: Draft) => act('PATCH', `/photos/${d.root}`, { tints: d.tints })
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
  return [draft, setDraft] as const
}

/** Ce qu'Aplomb est en train de faire sur une photo. */
function jobOf(p: Project, { view, root, base, work }: Angle) {
  const copying = isBusy(work.copy?.status)
  const waiting = ZONES.flatMap((z) => p.renders.find((r) => r.id === work.picks[z]) ?? []).find((r) => isBusy(r.status))
  const retouching = view.retouches.find((r) => rootOf(r.from) === root && isBusy(r.status))
  const detecting = isBusy(layerOf(view, base)?.status)
  return { copying, waiting, retouching, doing: copying ? 'reprise' : waiting ? 'rendu' : retouching ? 'retouche' : detecting ? 'zones' : '' } as const
}

/** Assez de place pour laisser les photos ouvertes à côté du reste (même limite que dans styles.css). */
const roomy = () => matchMedia('(min-width: 1241px)').matches
const FOLDED = 'aplomb-photos-repliees'
/** Le tiroir des photos. Le choix est gardé sur cet appareil ; sur un petit écran, il se referme après chaque photo. */
function useDrawer(photo?: string) {
  const [folded, setFolded] = useState(() => {
    try { return !roomy() || localStorage.getItem(FOLDED) === 'oui' } catch { return !roomy() }
  })
  useEffect(() => { if (!roomy()) setFolded(true) }, [photo])
  const fold = (on: boolean) => {
    setFolded(on)
    // Une fenêtre privée peut refuser d'enregistrer : le tiroir marche quand même.
    try { if (roomy()) localStorage.setItem(FOLDED, on ? 'oui' : 'non') } catch {}
  }
  return [folded, fold] as const
}

export function Renders({ project: p, root, act }: { project: Project; root?: string; act: Act }) {
  const [zone, setZone] = useState<Tab>('mur')
  const [task, setTask] = useState<Task>('materiaux')
  const [mode, setMode] = useState<'slide' | 'grid'>('slide')
  const [editing, setEditing] = useState<Tool | null>(null)
  const [giving, setGiving] = useState(false)
  const [draft, setDraft] = useDraft(act)
  const [folded, fold] = useDrawer(root)
  /** « Repeindre plutôt une autre couleur » : on attend un clic sur la photo, puis une teinte. */
  const [picking, setPicking] = useState(false)
  const [from, setFrom] = useState<string>()
  /** Dans l'onglet « Zones » : là où la photo met ses choix. */
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const all = p.views.flatMap((v) => anglesOf(p, v))
  const angle = angleOf(p, root) ?? all.find((a) => isChanged(p, a)) ?? all[0]
  const spot = useSpot(angle?.base.id)
  useEffect(() => { setPicking(false); setFrom(undefined) }, [angle?.root])

  if (!angle) {
    return (
      <section className="empty">
        <h1>Il manque les photos</h1>
        <p>Ajoutez-en une, et vous pourrez y changer les murs, la toiture, les volets ou le sol.</p>
        <p><a className="button primary" href={`#/${p.id}/maison`}>Ajouter des photos</a></p>
      </section>
    )
  }

  const { view, work } = angle
  const whole = root === WHOLE
  const siblings = anglesOf(p, view)
  const path = `/photos/${angle.root}`
  const layer = layerOf(view, angle.base)
  const { doing } = jobOf(p, angle)
  /** Les zones se montrent dès qu'elles existent, sauf pendant qu'Aplomb les refait ou reprend une autre photo. */
  const mapped = !!layer?.file && !isBusy(layer.status) && !isBusy(work.copy?.status)
  const zoning = task === 'zones' && mapped
  const live = draft?.root === angle.root
  const look: Look = live ? { picks: work.picks, tints: draft.tints } : work
  /** Revient au résultat, d'où qu'on soit. */
  const see = (next: typeof mode = 'slide') => { setMode(next); spot.setDrawing(false) }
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
  const pick = (picks: Picks) => { see(); return act('PATCH', path, { picks }) }
  const paint = (z: Zone, tint?: Tint) => {
    see()
    setDraft({ root: angle.root, tints: { ...without(look.tints, z), ...(tint && { [z]: tint }) } })
  }
  const go = (z: Tab) => { setZone(z); setPicking(false); setFrom(undefined) }
  /** Ouvre une photo avec un aspect donné. */
  const show = (to: string, next: Look, shown?: string) => {
    see()
    act('PATCH', `/photos/${to}`, { picks: next.picks, tints: next.tints ?? {}, shown })
    location.hash = `#/${p.id}/rendus/${to}`
    scrollTo({ top: 0, behavior: 'smooth' })
  }
  const showScene = (s: Scene) => show(rootOf(s.base), s, s.base.id)

  return (
    <div className={`renders${folded ? ' folded' : ''}`}>
      <Rail project={p} here={angle} whole={whole} folded={folded} onFold={fold} />
      {!folded && <button type="button" className="veil" aria-label="Refermer les photos" onClick={() => fold(true)} />}

      {whole ? <WholeHouse project={p} act={act} onOpen={(f) => show(f.root, f.look)} /> : (<>
      <section className="stage nuit" aria-label={view.name}>
        <div className="stage-head">
          <div>
            <h1 title={view.name}>{view.name}</h1>
            {siblings.length > 1 && <p className="hint">Photo {siblings.findIndex((a) => a.root === angle.root) + 1} sur {siblings.length}</p>}
          </div>
          <div className="segmented" role="group" aria-label="Affichage">
            {([['slide', 'Avant / après'], ['grid', 'Côte à côte']] as const).map(([m, name]) => (
              <button type="button" key={m} aria-pressed={mode === m && !zoning && !spot.drawing} onClick={() => { see(m); if (task === 'zones') open('materiaux') }}>{name}</button>
            ))}
          </div>
        </div>
        {zoning
          ? <ZoneFrame key={angle.root} project={p} angle={angle} act={act} slot={slot} onEdit={setEditing} onDone={() => { open('materiaux'); see() }} />
          : mode === 'grid'
          ? <Grid project={p} angle={angle} zone={zone} onPick={pick} onShow={showScene} onBase={(shown) => { see(); act('PATCH', path, { shown }) }} />
          : <Stage key={angle.root} project={p} angle={angle} zone={zone} look={look} live={live} act={act} spot={spot} onZones={() => open('zones')}
              onColor={picking && zone !== 'element' ? (color) => { setPicking(false); setFrom(color); if (look.tints?.[zone]) paint(zone, { ...look.tints[zone], from: color }) } : undefined} />}
        {(zoning || mode !== 'grid') && <Result project={p} angle={angle} look={look} live={live} act={act} onPart={(z) => { open('materiaux'); go(z); see() }} onGive={all.length > 1 ? () => setGiving(true) : undefined} />}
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
          {task === 'materiaux' && <Panel project={p} angle={angle} zone={zone} spot={spot} onZone={go} onPick={pick} onEdit={setEditing} act={act}
            onZones={() => { open('zones'); toPhoto() }} onCreate={() => see()} onDraw={draw}
            nuancier={zone !== 'element' && (
              <NuancierBox project={p} angle={angle} zone={zone} look={look} from={from} picking={picking} onPick={(on) => { see(); setPicking(on) }} onTint={(t) => { if (!t) setFrom(undefined); paint(zone, t) }} />
            )} />}
          {task === 'retoucher' && <Retouching project={p} angle={angle} act={act} spot={spot} onDraw={draw} />}
          {task === 'versions' && <Versions project={p} angle={angle} look={look} act={act} onShow={showScene} />}
        </div>
      </aside>
      </>)}
      {editing && <LayerEditor project={p} angle={angle} act={act} tool={editing} onClose={() => setEditing(null)} />}
      {giving && <GiveSame project={p} from={angle} act={act} onClose={() => setGiving(false)} />}
    </div>
  )
}

/** Les zones, dans le même cadre que la photo : elles s'agrandissent comme elle, et leurs choix les suivent en plein écran. */
function ZoneFrame({ slot, ...props }: Omit<Parameters<typeof ZoneMap>[0], 'corner' | 'side'> & { slot: HTMLElement | null }) {
  const { frame, full, toggle } = useFull()
  return <div className={`frame${full ? ' full' : ''}`} ref={frame}><ZoneMap {...props} side={full ? 'under' : slot} corner={<FullButton full={full} toggle={toggle} />} /></div>
}

/** Les dossiers, et les photos de celui qui est ouvert. Replié, il ne reste que ces photos, en tout petit. */
function Rail({ project: p, here, whole, folded, onFold }: { project: Project; here: Angle; whole: boolean; folded: boolean; onFold: (on: boolean) => void }) {
  const list = useRef<HTMLDivElement>(null)
  const link = (to: string) => `#/${p.id}/rendus/${to}`
  // La photo ouverte reste visible dans la bande, sans faire bouger la page.
  useEffect(() => {
    const on = list.current?.querySelector<HTMLElement>('ul [aria-current]')
    if (!on) return
    for (const box of [list.current!, on.closest('ul')!]) {
      const [a, b] = [on.getBoundingClientRect(), box.getBoundingClientRect()]
      if (a.left < b.left || a.right > b.right) box.scrollLeft += a.left - b.left - (b.width - a.width) / 2
      if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - (b.height - a.height) / 2
    }
  }, [here.root, whole, folded])
  return (
    <nav className="rail nuit" aria-label="Dossiers et photos">
      <button type="button" className="fold" aria-expanded={!folded} title={folded ? 'Montrer les dossiers et les photos' : 'Replier les photos'} onClick={() => onFold(!folded)}>
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d={folded ? 'M7.500 4l6 6-6 6' : 'M12.500 4l-6 6 6 6'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span>{folded ? 'Photos' : 'Replier'}</span>
      </button>
      <div className="rail-list" ref={list}>
        {/* Sur un téléphone, à la place des dossiers. */}
        <select aria-label="Dossier" value={whole ? WHOLE : here.view.id} onChange={(e) => { const v = p.views.find((x) => x.id === e.target.value); location.hash = link((v && mainAngle(p, v)?.root) ?? WHOLE) }}>
          <option value={WHOLE}>Toute la maison</option>
          {p.views.filter((v) => mainAngle(p, v)).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <a className="all" href={link(WHOLE)} aria-current={whole ? 'page' : undefined}><span>Toute la maison</span><small>{p.variants?.length ? plural(p.variants.length, 'projet complet', 'projets complets') : 'Comparer des projets'}</small></a>
        {p.views.map((v) => {
          const angles = anglesOf(p, v)
          const open = !whole && v.id === here.view.id
          const first = open ? here : mainAngle(p, v)
          if (!first) return null
          return (
            <section key={v.id}>
              <a className="folder" href={link(first.root)} aria-current={open ? 'true' : undefined}><span>{v.name}</span><small>{plural(angles.length, 'photo')}</small></a>
              {open && (
                <ul>
                  {angles.map((a, i) => {
                    const state = stateOf(p, a)
                    return (
                      <li key={a.root}>
                        <a href={link(a.root)} aria-current={a.root === here.root ? 'page' : undefined} title={[a.photo.name, state].filter(Boolean).join(' : ')}>
                          <Mini project={p} angle={a} alt={`Photo ${i + 1}`} />
                          {state && <small className={state === 'Modifiée' ? '' : 'alert'}><span>{state}</span></small>}
                        </a>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </nav>
  )
}

/** De quoi repeindre dans le navigateur : la photo sans aucune teinte, et ses zones. */
function sourceOf(p: Project, { view, base, work }: Angle): Source | null {
  const layer = layerOf(view, base)?.file
  return layer ? { image: montage(p, view, base, { picks: work.picks }), layer: `/files/${p.id}/${layer}`, pic: base } : null
}

function NuancierBox({ project: p, angle, zone, look, from, picking, onPick, onTint }: {
  project: Project
  angle: Angle
  zone: Zone
  look: Look
  from?: string
  picking: boolean
  onPick: (on: boolean) => void
  onTint: (t: Tint | undefined) => void
}) {
  const { view, base } = angle
  const source = sourceOf(p, angle)
  if (!source || !layerOf(view, base)?.shares[zone]) return null
  const part = partsOf(p, view, base, look).find((x) => x.zone === zone)
  return (
    <Nuancier key={`${zone} ${part?.material?.id}`} zone={zone} tint={part?.tint} from={part?.tint ? part.tint.from : from} source={source} bare={!part?.render} picking={picking} onPick={onPick} onTint={onTint}>
      <div className="mini-view" style={{ '--ratio': base.width / base.height } as CSSProperties} aria-hidden="true">
        <img src={source.image} alt="" />
        <LiveTint source={source} tints={lookOf(partsOf(p, view, base, look)).tints} />
      </div>
    </Nuancier>
  )
}

function Stage({ project: p, angle, zone, look, live, act, spot, onZones, onColor }: {
  project: Project
  angle: Angle
  zone: Tab
  look: Look
  /** Une teinte est en cours de choix : l'image se repeint dans le navigateur. */
  live: boolean
  act: Act
  /** L'endroit à retoucher, qu'on entoure sur la photo. */
  spot: Spot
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
  const failed = ZONES.flatMap((z) => p.renders.find((r) => r.id === work.picks[z] && r.status === 'error') ?? [])
  const badRetouches = view.retouches.filter((r) => rootOf(r.from) === root && r.status === 'error')
  const path = `/photos/${root}`
  const times = p.renders.flatMap((r) => r.seconds ?? []).slice(-8)
  const expected = times.length ? Math.round(times.reduce((a, b) => a + b) / times.length) : 60

  const url = montage(p, view, base, work)
  const added = base.elements ?? []
  const changed = used.length + added.length > 0
  const label = [...used.map((u) => `${ZONE_INFO[u.zone].name} : ${u.name}`), ...added.map((e) => e.name)].join(', ')
  const ratio = base.width / base.height
  const picture = used.length ? url : src(p.id, base, 'full')
  const alt = changed ? label : "La photo d'aujourd'hui"
  const touch = async (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const color = source && zone !== 'element' && (await colorAt(source, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, zone))
    if (color) onColor?.(color)
    else setMissed(true)
  }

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
    : { startedAt: layer?.startedAt, label: 'Aplomb repère les murs, la toiture, les ouvertures et le sol' }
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
          ? <Compare projectId={p.id} before={todayOf(base)} after={url} label={label} corner={expand}>{live && source && <LiveTint source={source} tints={lookOf(used).tints} />}</Compare>
          : <Still id={base.id} url={picture} ratio={ratio} alt={alt} corner={expand}><span className="tag left">Aujourd'hui</span></Still>}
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
function Result({ project: p, angle, look, live, act, onPart, onGive }: {
  project: Project
  angle: Angle
  look: Look
  live: boolean
  act: Act
  /** Ouvrir les matériaux de cette partie de la maison. */
  onPart: (z: Tab) => void
  /** Reprendre ces changements sur d'autres photos. */
  onGive?: () => void
}) {
  const { view, root, base } = angle
  const { used, added, total } = summaryOf(p, angle, look)
  const { copying, retouching, doing } = jobOf(p, angle)
  const kept = p.scenes.some((s) => s.viewId === view.id && s.base.id === base.id && same(s, lookOf(used)))
  const parts = [...added.map((e) => ({ zone: 'element' as const, name: e.name })), ...used]
  return (
    <div className="result">
      <div className="result-what">
        {doing
          ? <p className="hint">{doing === 'retouche' && retouching?.target ? "Si le cadre n'est pas au bon endroit, annulez, puis entourez l'endroit sur la photo." : doing === 'reprise' ? 'Il faut deux ou trois minutes. Vous pouvez ouvrir une autre photo en attendant.' : 'Vous pouvez continuer ailleurs, le résultat apparaîtra ici.'}</p>
          : parts.length
          ? <ul>{parts.map((x, i) => <li key={i}><button type="button" className="quiet" title={`Changer ${ZONE_INFO[x.zone].the}`} onClick={() => onPart(x.zone)}><i className="swatch" style={{ background: ZONE_INFO[x.zone].color }} />{x.name}</button></li>)}</ul>
          : <p className="hint">Rien n'est encore changé sur cette photo. Choisissez une partie de la maison, puis un matériau.</p>}
        {total && !doing && <p className="total">Budget indicatif : {costText(total)}</p>}
      </div>
      {parts.length > 0 && (
        <div className="row">
          <button type="button" className={`keep${kept ? ' on' : ''}`} disabled={kept || live} onClick={() => act('POST', '/scenes', { photoId: root })}>{kept ? 'Version retenue' : 'Retenir cette version'}</button>
          {!copying && onGive && <button type="button" className="primary" onClick={onGive}>Appliquer aux autres photos</button>}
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
      <AskChange key={base.id} {...RETOUCH} size={base} spot={spot} busy={!!jobOf(p, angle).doing} onDraw={onDraw}
        hint={partsOf(p, view, base, work).some((x) => x.render) ? 'La photo d’origine est conservée, et les matériaux posés aussi. Pour changer un matériau, passez par « Matériaux », puis « Corriger ».' : "La photo d'origine est conservée."}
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
            {used.map((u) => <li key={u.zone}><i className="swatch" style={{ background: ZONE_INFO[u.zone].color }} /><span><strong>{u.name}</strong>{u.render?.label}{u.render?.correction && <em>Correction demandée : {u.render.correction}</em>}</span></li>)}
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
function Panel({ project: p, angle, zone, spot, onZone, onPick, onEdit, onZones, onCreate, onDraw, act, nuancier }: {
  project: Project
  angle: Angle
  zone: Tab
  spot: Spot
  onZone: (z: Tab) => void
  onPick: (picks: Picks) => Promise<Project | null>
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
  /** La photo est encore intacte alors qu'une autre du dossier est déjà faite : c'est sûrement ce qu'on vient chercher. */
  const offer = !copying && near.length > 0 && !isChanged(p, angle)
  // Le bas de mur ne se repère pas tout seul : il n'apparaît que s'il a été dessiné.
  const zones = ZONES.filter((z) => z !== 'soubassement' || layerOf(view, base)?.shares.soubassement || work.picks.soubassement)
  return (
    <>
      {offer && (
        <section className="card">
          <h2>Appliquer les mêmes changements</h2>
          <TakeSame project={p} to={angle} act={act} />
        </section>
      )}
      {!copying && work.copy?.status !== 'error' && <DetectCard project={p} angle={angle} act={act} main={!offer} onDraw={() => onEdit('contour')} />}
      <div className="zones" role="group" aria-label="Partie de la maison">
        {[...zones, 'element' as const].map((z) => (
          <button type="button" key={z} aria-pressed={z === zone} onClick={() => onZone(z)}>
            <i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}
          </button>
        ))}
      </div>
      {zone === 'element'
        ? <Elements project={p} angle={angle} act={act} />
        : <Finishes key={zone} project={p} angle={angle} zone={zone} spot={spot} onPick={onPick} onEdit={onEdit} onZones={onZones} onCreate={onCreate} onDraw={onDraw} act={act} nuancier={nuancier} />}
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
}

/** Une demande qui concerne la photo, pas le matériau. */
const PHOTO_CHANGE = /(^|[^\p{L}])(ouvr|ferm|enl[eè]v|supprim|retir|effac)/iu

function Finishes({ project: p, angle, zone, spot, onPick, onEdit, onZones, onCreate, onDraw, act, nuancier }: {
  project: Project
  angle: Angle
  zone: Zone
  spot: Spot
  onPick: (picks: Picks) => Promise<Project | null>
  onEdit: (tool: Tool) => void
  onZones: () => void
  /** Une image vient d'être demandée : on montre la photo, avec son avancement. */
  onCreate: () => void
  /** Entourer un endroit sur la photo. */
  onDraw: () => void
  act: Act
  nuancier: ReactNode
}) {
  const { view, root, base, work } = angle
  const [openId, setOpenId] = useState<string | null>(null)
  const [count, setCount] = useState(1)
  const [adding, setAdding] = useState(false)
  /** La proposition qu'on est en train de corriger. */
  const [fixing, setFixing] = useState('')

  const layer = layerOf(view, base)
  const { name, the } = ZONE_INFO[zone]
  const materials = p.materials.filter((m) => m.surface === surfaceOf(zone))
  const options = p.renders.filter((r) => r.viewId === view.id && r.zone === zone && rootOf(r.base) === root)
  const current = options.find((r) => r.id === work.picks[zone])
  const open = materials.find((m) => m.id === openId) ?? materials.find((m) => m.id === current?.materialId)
  const absent = !!layer?.file && !layer.shares[zone]
  const part = partsOf(p, view, base, work).find((x) => x.zone === zone)
  const m2 = amountOf(layer, base, part ?? { zone, name: '' })
  const cost = part ? costOf(m2, part) : null

  const put = (id: string | null) => {
    const { [zone]: _, ...rest } = work.picks
    if (!id && work.tints?.[zone]) return act('PATCH', `/photos/${root}`, { picks: rest, tints: without(work.tints, zone) })
    return onPick(id ? { ...rest, [zone]: id } : rest)
  }
  const choose = (m: Material) => {
    setOpenId(m.id)
    const mine = options.filter((r) => r.materialId === m.id)
    const best = mine.find((r) => r.status === 'done' && !isDated(m, r)) ?? mine[0]
    if (best && current?.materialId !== m.id) put(best.id)
  }
  const fix = (id: string) => { setFixing(id); spot.reset() }
  const create = (m: Material) => { onCreate(); act('POST', '/renders', { wanted: [{ photoId: root, materialId: m.id, zone }], count }) }

  return (
    <>
      {layer?.file && !absent && (
        <section className="layer-box">
          {zone !== 'sol' && !!m2 && <p>{part?.name.startsWith('Peinture') ? 'À peindre' : name} : environ {roundArea(m2)} m²{cost && <>, {costText(cost)}</>}</p>}
          <button type="button" onClick={onZones}><i className="swatch" style={{ background: ZONE_INFO[zone].color }} />{WHERE[zone]}</button>
          {zone !== 'sol' && (!m2
            ? <button type="button" className="quiet" onClick={() => onEdit('mesure')}>Estimer les m²</button>
            : layer.auto?.guess && !layer.scale && <p className="hint">Surface estimée d'après une porte, supposée haute de 2,05 m. <button type="button" className="quiet" onClick={() => onEdit('mesure')}>Donner une vraie mesure</button></p>)}
        </section>
      )}
      {absent ? (
        layer.left?.includes(zone)
          ? <div className="notice"><p>Sur cette photo, vous gardez {the} d'aujourd'hui.</p><button type="button" onClick={onZones}>{WHERE[zone]}</button></div>
          : <div className="notice"><p>Aplomb n'a pas trouvé {the} sur cette photo.</p><button type="button" onClick={() => onEdit('contour')}>Dessiner cette zone</button></div>
      ) : (
        <>
          <ul className="choices">
            <li><button type="button" className="as-is" aria-pressed={!work.picks[zone] && !work.tints?.[zone]} onClick={() => put(null)}><Photo projectId={p.id} pic={base} alt="" /><span>Comme aujourd'hui</span></button></li>
            {materials.map((m) => {
              const list = options.filter((r) => r.materialId === m.id)
              const busy = list.some((r) => isBusy(r.status))
              return (
                <li key={m.id} className={m === open ? 'open' : ''}>
                  <button type="button" aria-pressed={current?.materialId === m.id} aria-expanded={m === open} onClick={() => choose(m)}>
                    {m.photos[0] ? <Photo projectId={p.id} pic={m.photos[0]} alt="" /> : <span className="nophoto" />}
                    <span>{m.name}<small>{busy ? 'En cours' : list.length ? plural(list.length, 'proposition') : 'À essayer'}</small></span>
                  </button>
                  {m === open && (
                    <div className="open-box">
                      {!m.photos.length && <SamplePhoto material={m} act={act} />}
                      {list.length > 0 && <Options project={p} angle={angle} zone={zone} list={list} fixing={fixing} onPut={put} onFix={fix} act={act} />}
                      {current?.materialId === m.id && current.base.id !== base.id && !base.elements?.length && <p className="hint">Fait avant la retouche de la photo : s'il manque un morceau, créez une nouvelle proposition.</p>}
                      {fixing && fixing === current?.id ? (
                        <AskChange
                          label="Que faut-il corriger ?" placeholder="Ex. : les joints sont trop jaunes, et les pierres trop petites"
                          where="Conseillé pour un petit détail : Aplomb le regarde de près." hint="La proposition actuelle est conservée." submit="Créer la version corrigée"
                          size={base} spot={spot} busy={!!jobOf(p, angle).doing} onDraw={onDraw}
                          onSubmit={async (form) => {
                            const ok = !!(await act('POST', `/renders/${fixing}/correct`, form))
                            if (ok) { setFixing(''); onCreate() }
                            return ok
                          }}
                        />
                      ) : (<>
                        <AutoText
                          key={view.id} label="Précisions, pour toutes les photos du dossier" value={view.instructions} rows={2}
                          placeholder="Ex. : garder les pierres d'angle"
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
          <button type="button" onClick={() => setAdding(true)}>Ajouter un matériau</button>
        </>
      )}
      {!absent && nuancier}

      {adding && <Catalogue project={p} surface={surfaceOf(zone)} act={act} onAdded={(m) => setOpenId(m.id)} onClose={() => setAdding(false)} />}
    </>
  )
}

function Options({ project: p, angle: { view, base, work }, zone, list, fixing, onPut, onFix, act }: {
  project: Project
  angle: Angle
  zone: Zone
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
        const on = work.picks[zone] === r.id
        const done = r.status === 'done'
        return (
          <li key={r.id}>
            <button type="button" aria-pressed={on} onClick={() => onPut(r.id)}>
              <img src={done ? montage(p, view, base, { picks: { [zone]: r.id } }, 'mini') : src(p.id, r.base)} width={base.width} height={base.height} alt="" className={done ? '' : 'pending'} />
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
function Grid({ project: p, angle: { view, root, base, work }, zone, onPick, onBase, onShow }: { project: Project; angle: Angle; zone: Tab; onPick: (picks: Picks) => void; onBase: (shown: string) => void; onShow: (s: Scene) => void }) {
  const list = p.renders.filter((r) => r.viewId === view.id && r.zone === zone && r.status === 'done' && rootOf(r.base) === root)
  const scenes = p.scenes.filter((s) => s.viewId === view.id)
  const mine = zone === 'element' ? undefined : p.renders.find((r) => r.id === work.picks[zone])?.materialId
  const placed = zone === 'element' ? view.retouches.filter((r) => r.element && r.picture && rootOf(r.from) === root) : []
  return (
    <>
      <p className="hint grid-hint">Les propositions pour {ZONE_INFO[zone].the}, avec le reste de votre choix actuel. Cliquez pour en poser une.</p>
      <ul className="grid">
        <li><Photo projectId={p.id} pic={todayOf(base)} full alt="" /><p><strong>Aujourd'hui</strong></p></li>
        {placed.map((r) => (
          <li key={r.id} className={r.picture!.id === base.id ? 'kept' : ''}>
            <button type="button" onClick={() => onBase(r.picture!.id)}><img src={montage(p, view, r.picture!, work)} width={base.width} height={base.height} alt="" loading="lazy" /></button>
            <p><strong>{r.picture!.elements!.map((e) => e.name).join(' + ')}</strong>{sizeText(r.element!)}</p>
          </li>
        ))}
        {list.map((r) => {
          const picks = { ...work.picks, [zone]: r.id }
          return (
            <li key={r.id} className={zone !== 'element' && work.picks[zone] === r.id ? 'kept' : ''}>
              <button type="button" onClick={() => onPick(picks)}><img src={montage(p, view, base, { picks, tints: r.materialId === mine ? work.tints : without(work.tints, zone) })} width={base.width} height={base.height} alt="" loading="lazy" /></button>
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
