import { useEffect, useState, type ReactNode } from 'react'
import { KEPT_DAYS, type Project, type ProjectCopy, type ProjectSummary, type TrashedProject } from '../../shared/types.ts'
import { call } from './api.ts'
import { Dialog, plural, Remove } from './ui.tsx'

const day = (t: number) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
const moment = (t: number) => {
  const text = new Date(t).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
  return text[0].toUpperCase() + text.slice(1)
}

function Line({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return <li><p><strong>{title}</strong><small>{text}</small></p><div className="row">{children}</div></li>
}

/** Les projets supprimés, qu'on peut encore reprendre. */
export function Trash({ list, onChange, onError, onClose }: { list: TrashedProject[]; onChange: () => void; onError: (m: string) => void; onClose: () => void }) {
  const act = (method: string, path: string) => call(method, `/trash/${path}`).then(() => {
    if (list.length === 1) onClose()
    onChange()
  }, (e: Error) => onError(e.message))
  return (
    <Dialog title="Corbeille" onClose={onClose} footer={<button type="button" onClick={onClose}>Fermer</button>}>
      <p>Un projet supprimé reste ici {KEPT_DAYS} jours, puis il s'efface pour de bon.</p>
      <ul className="kept">
        {list.map((x) => (
          <Line key={x.at} title={x.name} text={`${x.photos ? plural(x.photos, 'photo') : 'Aucune photo'}. Supprimé le ${day(x.at)}, effacé le ${day(x.at + KEPT_DAYS * 24 * 3600_000)}.`}>
            <button type="button" onClick={() => act('POST', `${x.id}/restore`)}>Reprendre</button>
            <Remove onConfirm={() => act('DELETE', x.id)} />
          </Line>
        ))}
      </ul>
    </Dialog>
  )
}

/** Le projet tel qu'il était un autre jour. */
export function Copies({ project: p, onChange, onError, onClose }: { project: ProjectSummary; onChange: () => void; onError: (m: string) => void; onClose: () => void }) {
  const [list, setList] = useState<ProjectCopy[] | null>(null)
  useEffect(() => { call<ProjectCopy[]>('GET', `/projects/${p.id}/copies`).then(setList, (e: Error) => onError(e.message)) }, [p.id])
  const restore = (at: number) => call<Project>('POST', `/projects/${p.id}/copies/${at}/restore`).then(() => { onClose(); onChange() }, (e: Error) => onError(e.message))
  return (
    <Dialog title={`Sauvegardes de «\u00a0${p.name}\u00a0»`} onClose={onClose} footer={<button type="button" onClick={onClose}>Fermer</button>}>
      <p>Aplomb garde une copie du projet chaque jour où il a changé, pendant {KEPT_DAYS} jours. Revenir à l'une d'elles remplace tout le projet. Son état actuel est d'abord ajouté à cette liste : vous pourrez le retrouver.</p>
      {list && !list.length && <p className="hint">Pas encore de copie. La première se fait dans l'heure qui suit l'ajout d'une photo.</p>}
      <ul className="kept">
        {list?.map((x) => (
          <Line key={x.at} title={moment(x.at)} text={[plural(x.photos, 'photo'), x.renders > 0 && plural(x.renders, 'image créée', 'images créées'), x.scenes > 0 && plural(x.scenes, 'version retenue', 'versions retenues')].filter(Boolean).join(', ')}>
            <Remove question="Remplacer le projet" onConfirm={() => restore(x.at)}>Revenir à cette copie</Remove>
          </Line>
        ))}
      </ul>
    </Dialog>
  )
}
