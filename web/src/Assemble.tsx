import { useState } from 'react'
import { isBusy, type Assembly, type Project, type View } from '../../shared/types.ts'
import type { Act } from './api.ts'
import { Dialog, Photo, Working } from './ui.tsx'

/** Le nom du bouton : dans une pièce, on cherche à la voir en entier, pas à « assembler ». */
export const gatherName = (v: View) => (v.inside ? 'Voir toute la pièce' : 'Assembler plusieurs photos')

export function Pending({ assembly: a, act, path }: { assembly: Assembly; act: Act; path: string }) {
  return (
    <li className="pending-photo">
      {isBusy(a.status)
        ? <Working startedAt={a.startedAt} label={`Aplomb assemble ${a.photoIds.length} photos`} onStop={() => act('DELETE', path)} />
        : (
          <div className="error">
            <p>{a.error}</p>
            <button type="button" onClick={() => act('POST', `${path}/retry`)}>Relancer</button>
            <button type="button" className="quiet" onClick={() => act('DELETE', path)}>Retirer</button>
          </div>
        )}
    </li>
  )
}

/** Un mur trop long, ou une pièce entière : on réunit plusieurs photos en une seule. */
export function Assemble({ project: p, view: v, onClose, onSubmit }: { project: Project; view: View; onClose: () => void; onSubmit: (ids: string[]) => void }) {
  const [ids, setIds] = useState<string[]>([])
  const toggle = (id: string) => setIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const ok = ids.length >= 2 && ids.length <= 6
  return (
    <Dialog title={gatherName(v)} onClose={onClose} footer={
      <>
        <button type="button" onClick={onClose}>Annuler</button>
        <button type="button" className="primary" disabled={!ok} onClick={() => { onSubmit(ids); onClose() }}>Assembler{ok ? ` ${ids.length} photos` : ''}</button>
      </>
    }>
      <p>{v.inside ? 'Aplomb réunit plusieurs photos en une seule, plus large.' : 'Pour un mur trop long pour une seule photo.'} Touchez de 2 à 6 photos, de gauche à droite. Deux photos voisines doivent montrer un même morceau {v.inside ? 'de la pièce' : 'du mur'}.</p>
      <p className="hint">Il faut une image de votre quota et environ une minute. Vos photos restent telles quelles, et la nouvelle s'ajoute au dossier.</p>
      <ul className="thumbs pick big">
        {v.photoIds.flatMap((id) => p.photos.find((x) => x.id === id) ?? []).map((x) => (
          <li key={x.id}>
            <button type="button" aria-pressed={ids.includes(x.id)} onClick={() => toggle(x.id)}>
              <Photo projectId={p.id} pic={x} alt={x.name} />
              {ids.includes(x.id) && <span className="order">{ids.indexOf(x.id) + 1}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
