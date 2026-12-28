import { useState } from 'react'
import { countResults, type Project } from '../../shared/types.ts'
import type { Act } from './api.ts'
import { ShareLink } from './Share.tsx'
import { Dialog, plural } from './ui.tsx'

export function Export({ project: p, act, onClose }: { project: Project; act: Act; onClose: () => void }) {
  const done = countResults(p)
  const kept = p.scenes.length
  const [scope, setScope] = useState<'kept' | 'all'>(kept ? 'kept' : 'all')
  const [figures, setFigures] = useState(true)
  const measured = p.views.some((v) => v.layers.some((l) => l.scale || l.auto))
  const url = (format: string) => `/api/projects/${p.id}/export/${format}?scope=${scope}${figures ? '' : '&chiffres=non'}`

  return (
    <Dialog title="Partager et exporter" onClose={onClose} footer={<button type="button" onClick={onClose}>Fermer</button>}>
      <ShareLink project={p} act={act} />
      <h3>Exporter des fichiers</h3>
      <fieldset>
        <legend>Images à inclure</legend>
        <label><input type="radio" name="scope" checked={scope === 'kept'} disabled={!kept} onChange={() => setScope('kept')} />
          {kept ? `Seulement les versions retenues (${kept})` : "Seulement les versions retenues : aucune pour l'instant"}</label>
        <label><input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} />Tout : {kept ? `${plural(kept, 'version')} et ` : ''}{plural(done, 'rendu')}</label>
      </fieldset>
      {measured && (
        <fieldset>
          <legend>Chiffres</legend>
          <label><input type="checkbox" checked={figures} onChange={(e) => setFigures(e.target.checked)} />Montrer les surfaces estimées et le budget</label>
          <p className="hint">Sans prix de votre part, le budget donne une fourchette courante. Vos prix se remplissent dans Matériaux.</p>
        </fieldset>
      )}
      <div className="exports">
        <a className="button primary" href={url('html')} download>Présentation pour le client</a>
        <p>Un seul fichier à envoyer par e-mail ou messagerie. Il s'ouvre sur téléphone ou ordinateur, et on y compare avant et après du doigt.</p>
        <a className="button" href={url('pdf')} download>Planches PDF</a>
        <p>Format A3 paysage : un sommaire, puis une planche par image avec l'état actuel, les matériaux, les consignes et un cartouche.</p>
        <a className="button" href={url('zip')} download>Toutes les images</a>
        <p>Un fichier ZIP rangé comme vos dossiers, avec les photos d'origine, le PDF et la présentation.</p>
        <a className="button" href={`#/${p.id}/mairie`} onClick={onClose}>Dossier pour la mairie</a>
        <p>Les pièces de la déclaration préalable : plan de situation, façades cotées, photos et notice.</p>
      </div>
    </Dialog>
  )
}
