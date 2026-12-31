import { useEffect, useMemo, useRef, useState } from 'react'
import { CATALOG } from '../../shared/catalog.ts'
import { areasOf3d, budget3d } from '../../shared/areas3d.ts'
import { LOOSE, letterOf, SAMPLE_WIDTH, type Finish, type Finishes, type Patch } from '../../shared/maquette.ts'
import { PAINTS } from '../../shared/paints.ts'
import { costText, missingText, totalOf } from '../../shared/prices.ts'
import { OUTSIDE, roundArea, surfaceOf, ZONE_INFO, type Project, type Zone } from '../../shared/types.ts'
import { src, type Act } from './api.ts'
import { type Source } from './skin.ts'
import { ToPhotos } from './ToPhotos.tsx'
import { Viewer, type Hit, type Skin, type Slot } from './viewer.ts'

const PARTS: Zone[] = OUTSIDE.filter((z) => z !== 'soubassement')
/** « Partout » : le même choix sur tous les bâtiments. */
const ALL = ''
const sample = (id: string): Source => ({ url: `/catalogue/${id}.jpg`, w: SAMPLE_WIDTH[id] ?? 1, loose: LOOSE.has(id) })

/** La photo de l'utilisateur n'a pas d'échelle : une largeur plausible, en mètres. */
const OWN_WIDTH: Record<string, number> = { mur: 4, toit: 3, menuiserie: 1, sol: 3 }

interface Choice {
  from: string
  name: string
  image: string
  source: Source
  /** Cadres de fenêtres compris. */
  whole: boolean
}

/** Tout ce qu'on peut poser sur une partie : les matériaux du projet, puis ceux du catalogue qu'il n'a pas encore. */
function choicesOf(p: Project, zone: Zone): Choice[] {
  const surface = surfaceOf(zone)
  const whole = (notes: string) => /cadres de fenêtres compris/.test(notes)
  const mine = p.materials.filter((m) => m.surface === surface && m.photos.length).map((m): Choice => {
    const known = CATALOG.find((x) => x.surface === surface && x.name === m.name)
    return {
      from: `m:${m.id}`, name: m.name, image: src(p.id, m.photos[0]), whole: whole(m.notes),
      source: known ? sample(known.id) : { url: src(p.id, m.photos[0], 'full'), w: OWN_WIDTH[surface], crop: true, loose: surface === 'mur' || surface === 'sol' },
    }
  })
  const rest = CATALOG.filter((x) => x.surface === surface && !p.materials.some((m) => m.surface === surface && m.name === x.name))
  return [...mine, ...rest.map((x): Choice => ({ from: `c:${x.id}`, name: x.name, image: `/catalogue/${x.id}.jpg`, whole: whole(x.notes), source: sample(x.id) }))]
}

/** Un matériau du catalogue essayé ici a pu rejoindre ceux du projet depuis : c'est le même. */
const chosenOf = (choices: Choice[] | undefined, from?: string) => {
  const item = from?.startsWith('c:') && CATALOG.find((x) => x.id === from.slice(2))
  return choices?.find((x) => x.from === from) ?? (item ? choices?.find((x) => x.name === item.name) : undefined)
}

/** La maison en 3D : on tourne autour, on touche une partie, on change son aspect. Rien ne passe par Codex. */
export default function Model({ project: p, act }: { project: Project; act: Act }) {
  const m = p.maquette!
  const box = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const panel = useRef<HTMLElement>(null)
  const [looks, setLooks] = useState<Finishes>(m.looks)
  const [zone, setZone] = useState<Zone>('mur')
  const [part, setPart] = useState(ALL)
  const [before, setBefore] = useState(false)
  const [plants, setPlants] = useState(true)
  const [over, setOver] = useState<Hit | null>(null)
  const [sharing, setSharing] = useState(false)
  const [state, setState] = useState<'loading' | 'ready' | 'partial' | 'none'>('loading')

  const spots = zone === 'sol' ? m.floors.filter((f) => !f.fixed) : m.parts
  const targets = part === ALL ? spots.map((x) => x.id) : [part]
  const choices = useMemo(() => new Map(PARTS.map((z) => [z, choicesOf(p, z)])), [p.materials])
  const spotName = (h: Hit) => [...m.parts, ...m.floors].find((x) => x.id === h.target)?.name ?? ''

  useEffect(() => {
    try {
      const photo = (x: Patch) => {
        const pic = x.picture ?? p.photos.find((y) => y.id === x.photo)
        return pic ? src(p.id, pic, 'full') : ''
      }
      viewer.current = new Viewer(box.current!, m, photo, sample, {
        hover: setOver,
        pick: (h) => {
          setZone(h.zone)
          setPart(h.target)
          viewer.current?.flash((x) => x.target === h.target && x.zone === h.zone)
          // Sur un téléphone, les choix sont plus bas que la maquette.
          if (matchMedia('(max-width: 860px)').matches) panel.current?.scrollIntoView({ behavior: 'smooth' })
        },
      })
    } catch (e) {
      console.error(e)
      setState('none')
    }
    return () => { viewer.current?.dispose(); viewer.current = null }
  }, [])

  useEffect(() => {
    const skinOf = ({ target, zone: z, trim }: Slot): Skin | null => {
      const f = before ? undefined : looks[target]?.[z]
      if (!f) return null
      const choice = chosenOf(choices.get(z), f.from)
      if (trim) return choice?.whole ? { source: choice.source, tint: f.tint?.to } : null
      return choice ? { source: choice.source, tint: f.tint?.to } : f.tint ? { tint: f.tint.to } : null
    }
    viewer.current?.paint((slot) => {
      const skin = skinOf(slot)
      // Une teinte seule repeint ce qui est là aujourd'hui.
      return skin && !skin.source ? { ...slot.base, ...skin } : skin
    }).then((missing) => setState(missing ? 'partial' : 'ready'), () => setState('none'))
  }, [looks, before, choices])
  useEffect(() => viewer.current?.showPlants(plants), [plants])

  const put = (change: (f: Finish) => Finish | undefined) => {
    const next = { ...looks }
    for (const id of targets) {
      const { [zone]: old, ...rest } = next[id] ?? {}
      const f = change(old ?? {})
      next[id] = f?.from || f?.tint ? { ...rest, [zone]: f } : rest
    }
    setBefore(false)
    setLooks(next)
    act('PATCH', '/maquette', { looks: next })
  }
  const now = targets.map((id) => looks[id]?.[zone])
  /** Ce que portent toutes les parties visées, ou null si elles diffèrent. */
  const shared = <T,>(get: (f?: Finish) => T): T | null => (now.every((f) => get(f) === get(now[0])) ? get(now[0]) : null)
  const from = shared((f) => (f?.from ? chosenOf(choices.get(zone), f.from)?.from ?? f.from : ''))
  const tint = shared((f) => f?.tint?.to ?? '')
  const changed = Object.values(looks).some((x) => Object.keys(x).length > 0)
  const areas = useMemo(() => areasOf3d(m), [p.id])
  const lines = useMemo(() => budget3d(p, { ...m, looks }, areas), [p.materials, looks, areas])
  const total = totalOf(lines)
  const go = (z: Zone) => {
    if ((z === 'sol') !== (zone === 'sol')) setPart(ALL)
    setZone(z)
    viewer.current?.flash((h) => h.zone === z && !!h.target)
  }
  const aim = (id: string) => {
    setPart(id)
    viewer.current?.flash((h) => h.zone === zone && (id === ALL ? !!h.target : h.target === id))
  }

  return (
    <div className="maquette">
      <section className="stage nuit" aria-label="Maquette 3D">
        <div className="stage-head">
          <h1>La maison en 3D</h1>
          <div className="segmented" role="group" aria-label="Affichage">
            <button type="button" aria-pressed={before || !changed} onClick={() => setBefore(true)}>Aujourd'hui</button>
            <button type="button" aria-pressed={!before && changed} disabled={!changed} onClick={() => setBefore(false)}>Avec vos choix</button>
          </div>
        </div>
        <div className="scene3d" ref={box} role="img" aria-label="Maquette de la maison. Les boutons sous l'image changent de point de vue.">
          {state === 'none' && <p className="cover">Ce navigateur n'arrive pas à afficher la 3D. Essayez avec Chrome, Safari ou Firefox à jour.</p>}
          {state === 'loading' && <p className="cover">Construction de la maquette…</p>}
          {over && <p className="over">{ZONE_INFO[over.zone].name}, {spotName(over).toLowerCase()}</p>}
        </div>
        <div className="suggestions angles" role="group" aria-label="Points de vue">
          {m.cameras.map((c) => <button type="button" key={c.name} onClick={() => viewer.current?.go(c)}>{c.name}</button>)}
          <label><input type="checkbox" checked={plants} onChange={(e) => setPlants(e.target.checked)} />Montrer les plantes</label>
        </div>
        {changed && (
          <div className="budget3d">
            <div>
              <p className="total">{total ? <>Budget indicatif : {costText(total)}</> : 'Pas encore de prix pour ces choix.'}</p>
              <details>
                <summary>Le détail, mesuré sur la maquette</summary>
                <ul>{lines.map((x) => <li key={`${x.zone} ${x.name}`}><i className="swatch" style={{ background: ZONE_INFO[x.zone].color }} /><span><strong>{x.name}</strong> {x.places.length === (x.zone === 'sol' ? m.floors.filter((f) => !f.fixed) : m.parts).length ? 'partout' : x.places.join(', ')} : environ {roundArea(x.m2)} m²{x.cost && `, ${costText(x.cost)}`}</span></li>)}</ul>
                {total && total.missing.length > 0 && <p className="hint">{missingText(total.missing)}</p>}
                <p className="hint">Toutes les faces de chaque bâtiment sont comptées, ouvertures déduites. Prix courants pose comprise, hors échafaudage et dépose.</p>
              </details>
            </div>
            <button type="button" className="primary" onClick={() => setSharing(true)}>Voir sur les photos</button>
          </div>
        )}
        <p className="hint">Faites glisser pour tourner, pincez ou utilisez la molette pour zoomer. Touchez un mur, un toit, une porte ou le sol pour le changer.</p>
        <p className="hint">C'est une maquette : elle sert à choisir et à voir l'ensemble. {m.note ?? "Les volumes viennent du relevé laser de l'IGN, les ouvertures de vos photos. L'arrière des bâtiments n'a pas été photographié : ses murs sont montrés sans porte ni fenêtre."}</p>
        {state === 'partial' && <p className="hint">Certaines textures n'ont pas pu être chargées : elles sont remplacées par une couleur unie.</p>}
      </section>

      <aside className="panel" aria-label="Changer l'aspect" ref={panel}>
        <h2>Que voulez-vous changer ?</h2>
        <div className="zones" role="group" aria-label="Partie de la maison">
          {PARTS.map((z) => <button type="button" key={z} aria-pressed={z === zone} onClick={() => go(z)}><i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}</button>)}
        </div>
        <div className="where">
          <label htmlFor="ou">Où ?</label>
          <select id="ou" value={part} onChange={(e) => aim(e.target.value)}>
            <option value={ALL}>{zone === 'sol' ? 'Tous les sols' : 'Partout'}</option>
            {spots.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </div>
        <ul className="finishes" key={zone}>
          <li><button type="button" aria-pressed={from === '' && tint === ''} onClick={() => put(() => undefined)}><i className="nophoto" /><span>Comme aujourd'hui</span></button></li>
          {choices.get(zone)!.map((x) => (
            <li key={x.from}><button type="button" aria-pressed={from === x.from} onClick={() => put(() => ({ from: x.from }))}><img src={x.image} alt="" loading="lazy" width="92" height="64" /><span>{x.name}</span></button></li>
          ))}
        </ul>
        <section className="nuancier" aria-label="Couleur">
          <h2>Couleur</h2>
          <div className="tones" role="group" aria-label={`Teinte ${ZONE_INFO[zone].of}`}>
            <button type="button" className="origin" aria-pressed={tint === ''} onClick={() => put(({ from: f }) => ({ from: f }))}><i />Couleur d'origine</button>
            {PAINTS[zone].map((x) => (
              <button type="button" key={x.color} className="tone" title={x.name} aria-label={x.name} aria-pressed={tint === x.color} style={{ background: x.color }} onClick={() => put(({ from: f }) => ({ from: f, tint: { to: x.color, name: x.name } }))} />
            ))}
          </div>
        </section>
        {sharing && <ToPhotos project={p} act={act} guides={() => viewer.current!.guides((id) => letterOf(m, id))} onClose={() => setSharing(false)} onSent={(next) => { setSharing(false); setLooks(next.maquette!.looks) }} />}
        {changed && <button type="button" className="quiet" onClick={() => { setLooks({}); setBefore(false); act('PATCH', '/maquette', { looks: {} }) }}>Tout remettre comme aujourd'hui</button>}
      </aside>
    </div>
  )
}
