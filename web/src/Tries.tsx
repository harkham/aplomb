import type { CSSProperties } from 'react'
import { paint } from '../../shared/looks.ts'
import { partsOf, type Layer, type Look, type Picture, type Project, type Tint, type View, type Zone } from '../../shared/types.ts'
import { LiveTint, type Source } from './live.tsx'

/** Au-delà, les images deviennent trop petites pour se comparer. */
export const MOST_TRIES = 4

/** Ajoute une couleur à comparer, ou l'enlève. Une couleur libre remplace la précédente : le sélecteur en envoie une à chaque geste. */
export function toggled(tries: Tint[], tint: Tint): Tint[] {
  if (tries.some((x) => x.to === tint.to)) return tries.filter((x) => x.to !== tint.to)
  const free = (x: Tint) => x.name === x.to
  const rest = free(tint) ? tries.filter((x) => !free(x)) : tries
  return rest.length < MOST_TRIES ? [...rest, tint] : rest
}

/** La même photo dans plusieurs couleurs, calculées dans le navigateur : rien ne passe par Codex, et rien n'est encore choisi. */
export function Tries({ project: p, view, base, layer, source, look, zone, pan, tries, from, onChoose }: {
  project: Project
  view: View
  base: Picture
  layer: Layer | undefined
  source: Source
  look: Look
  zone: Zone
  pan?: number
  tries: Tint[]
  /** La couleur à changer, quand il y en a plusieurs. */
  from?: string
  onChoose: (t: Tint) => void
}) {
  return (
    <>
      <p className="hint grid-hint">{tries.length < 2 ? `Touchez ${tries.length ? 'une autre couleur' : 'des couleurs'} du nuancier : elles s'affichent ici côte à côte, jusqu'à ${MOST_TRIES}.` : 'Touchez celle que vous préférez pour la garder.'}</p>
      <ul className="grid tries">
        {tries.map((t) => (
          <li key={t.to}>
            <button type="button" onClick={() => onChoose({ ...t, from })} aria-label={`Garder ${t.name}`}>
              <span style={{ '--ratio': base.width / base.height } as CSSProperties}>
                <img src={source.image} alt="" />
                <LiveTint source={source} parts={partsOf(p, view, base, paint(look, layer, zone, pan, { ...t, from }))} />
              </span>
            </button>
            <p><i style={{ background: t.to }} /><strong>{t.name}</strong></p>
          </li>
        ))}
      </ul>
    </>
  )
}
