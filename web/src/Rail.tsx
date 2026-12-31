import { useEffect, useRef, useState } from 'react'
import { anglesOf, isBusy, mainAngle, type Angle, type Project } from '../../shared/types.ts'
import { gatherName } from './Assemble.tsx'
import { Mini, stateOf } from './Same.tsx'
import { plural } from './ui.tsx'

/** Dans l'adresse, à la place d'une photo : la page qui compare des projets entiers. */
export const WHOLE = 'ensemble'
/** Dans la liste du téléphone : toutes les photos à la suite. */
const ALL = 'toutes'

/** Les choix gardés sur cet appareil. Une fenêtre privée peut refuser de les lire ou de les écrire : le tiroir marche quand même. */
const [FOLDED, FLAT] = ['aplomb-photos-repliees', 'aplomb-photos-sans-dossier']
const recall = (key: string) => { try { return localStorage.getItem(key) === 'oui' } catch { return false } }
const keep = (key: string, on: boolean) => { try { localStorage.setItem(key, on ? 'oui' : 'non') } catch {} }

/** Assez de place pour laisser les photos ouvertes à côté du reste (même limite que dans styles.css). */
const roomy = () => matchMedia('(min-width: 1241px)').matches

/** Le tiroir des photos : replié ou non, avec ou sans dossiers. Sur un petit écran, il se referme après chaque photo. */
export function useDrawer(photo?: string) {
  const [folded, setFolded] = useState(() => !roomy() || recall(FOLDED))
  const [flat, setFlat] = useState(() => recall(FLAT))
  useEffect(() => { if (!roomy()) setFolded(true) }, [photo])
  return {
    folded,
    fold: (on: boolean) => { setFolded(on); if (roomy()) keep(FOLDED, on) },
    flat,
    flatten: (on: boolean) => { setFlat(on); keep(FLAT, on) },
  }
}

/**
 * Les dossiers, toujours tous sous les yeux, et dessous les photos de celui qui est ouvert. Ou, sans dossiers (`flat`), toutes
 * les photos à la suite. Replié, il ne reste que les photos, en tout petit.
 */
export function Rail({ project: p, here, whole, folded, flat, onFold, onFlat, onGather }: {
  project: Project
  here: Angle
  whole: boolean
  folded: boolean
  flat: boolean
  onFold: (on: boolean) => void
  onFlat: (on: boolean) => void
  /** Réunir les photos du dossier ouvert en une seule. */
  onGather: () => void
}) {
  const nav = useRef<HTMLElement>(null)
  const link = (to: string) => `#/${p.id}/rendus/${to}`
  // Un projet complet ne concerne que le dehors.
  const entire = whole || p.views.some((v) => !v.inside && anglesOf(p, v).length)
  // Le dossier et la photo ouverts restent visibles dans leur liste, sans faire bouger la page.
  useEffect(() => {
    for (const on of nav.current?.querySelectorAll<HTMLElement>('ul [aria-current]') ?? []) {
      const box = on.closest('ul')!
      const [a, b] = [on.getBoundingClientRect(), box.getBoundingClientRect()]
      if (a.left < b.left || a.right > b.right) box.scrollLeft += a.left - b.left - (b.width - a.width) / 2
      if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - (b.height - a.height) / 2
    }
  }, [here.root, whole, folded, flat])

  const folders = p.views.flatMap((view) => {
    const angles = anglesOf(p, view)
    const open = !whole && view.id === here.view.id
    const first = open ? here : mainAngle(p, view)
    return first ? [{ view, angles, open, first }] : []
  })
  const shown = folders.filter((f) => flat || f.open).flatMap((f) => f.angles.map((angle, i) => ({ angle, name: flat ? `${f.view.name}, photo ${i + 1}` : `Photo ${i + 1}` })))
  /** Les vues demandées, pas encore prêtes. */
  const coming = flat || whole ? [] : here.view.assemblies.filter((a) => !a.picture)
  const gather = !flat && !whole && here.view.photoIds.length > 1 && !here.view.assemblies.length
  const choose = (value: string) => {
    if (value !== WHOLE) onFlat(value === ALL)
    location.hash = link(value === ALL ? here.root : folders.find((f) => f.view.id === value)?.first.root ?? WHOLE)
  }

  return (
    <nav className="rail nuit" aria-label="Dossiers et photos" ref={nav}>
      <div className="rail-head">
        {!folded && (
          <div className="segmented" role="group" aria-label="Montrer">
            <button type="button" aria-pressed={!flat} title="Les photos, dossier par dossier" onClick={() => onFlat(false)}>Dossiers</button>
            <button type="button" aria-pressed={flat} title="Toutes les photos à la suite, sans dossier" onClick={() => onFlat(true)}>Photos</button>
          </div>
        )}
        <button type="button" className="fold" aria-expanded={!folded} aria-label={folded ? undefined : 'Replier'} title={folded ? 'Montrer les dossiers et les photos' : 'Replier'} onClick={() => onFold(!folded)}>
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d={folded ? 'M7.500 4l6 6-6 6' : 'M12.500 4l-6 6 6 6'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {folded && <span>Photos</span>}
        </button>
      </div>
      {/* Sur un téléphone, à la place des boutons et des dossiers. */}
      <select aria-label="Dossier" value={whole ? WHOLE : flat ? ALL : here.view.id} onChange={(e) => choose(e.target.value)}>
        {entire && <option value={WHOLE}>Toute la maison : comparer des projets</option>}
        <option value={ALL}>Toutes les photos</option>
        {folders.map(({ view }) => <option key={view.id} value={view.id}>{view.name}</option>)}
      </select>
      {entire && <a className="all" href={link(WHOLE)} aria-current={whole ? 'page' : undefined}><span>Toute la maison</span><small>{p.variants?.length ? plural(p.variants.length, 'projet complet', 'projets complets') : 'Comparer des projets'}</small></a>}
      {!flat && (
        <ul className="rail-folders" aria-label="Dossiers">
          {folders.map(({ view, angles, open, first }) => (
            <li key={view.id}>
              <a href={link(first.root)} aria-current={open ? 'true' : undefined} title={view.name}><span>{view.name}</span><small aria-label={plural(angles.length, 'photo')}>{angles.length}</small></a>
            </li>
          ))}
        </ul>
      )}
      {/* Un autre dossier repart du haut. */}
      {shown.length > 0 && (
        <ul className="rail-photos" aria-label={flat ? 'Toutes les photos' : here.view.name} key={flat ? ALL : here.view.id}>
          {shown.map(({ angle: a, name }) => {
            const state = stateOf(p, a)
            return (
              <li key={a.root}>
                <a href={link(a.root)} aria-current={!whole && a.root === here.root ? 'page' : undefined} title={[flat ? a.view.name : a.photo.name, state].filter(Boolean).join(' : ')}>
                  <Mini project={p} angle={a} alt={name} />
                  {state && <small className={state === 'Modifiée' ? '' : 'alert'}><span>{state}</span></small>}
                </a>
              </li>
            )
          })}
          {/* L'avancement et « Relancer » sont dans « Photos ». */}
          {coming.map((a) => <li key={a.id}><a className="gather" href={`#/${p.id}/maison`}><span>{here.view.inside ? 'Toute la pièce' : 'Vue assemblée'}</span><small className="alert"><span>{isBusy(a.status) ? 'En cours' : 'À relancer'}</span></small></a></li>)}
          {gather && <li><button type="button" className="gather" onClick={onGather}>{gatherName(here.view)}</button></li>}
        </ul>
      )}
    </nav>
  )
}
