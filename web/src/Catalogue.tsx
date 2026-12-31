import { useState, type FormEvent } from 'react'
import { CATALOG, KINDS } from '../../shared/catalog.ts'
import { sizeText, SURFACES, ZONE_INFO, type Material, type Project, type Surface } from '../../shared/types.ts'
import { useUpload, type Act } from './api.ts'
import { Dialog, Dropzone } from './ui.tsx'

/** Choix d'un matériau ou d'un élément prêt à essayer, ou création du sien. */
export function Catalogue({ project: p, surface: first, act, onAdded, onClose }: { project: Project; surface: Surface; act: Act; onAdded?: (material: Material) => void; onClose: () => void }) {
  const [surface, setSurface] = useState(first)
  const [name, setName] = useState('')
  const [kind, setKind] = useState(KINDS[0].name)
  const [adding, setAdding] = useState('')
  const { uploading, upload } = useUpload(act)
  const has = (n: string) => p.materials.some((m) => m.surface === surface && m.name === n)

  const add = async (data: { catalogId: string } | { name: string; surface: Surface }) => {
    setAdding('catalogId' in data ? data.catalogId : 'own')
    const next = await act('POST', '/materials', data)
    setAdding('')
    if (!next) return
    onClose()
    onAdded?.(next.materials.at(-1)!)
  }

  /** La première photo crée le matériau, les autres le complètent. */
  const drop = async (files: File[]) => {
    const next = await upload('/materials', files, { surface, ...(surface === 'element' && { name: kind }) }, (p) => `/materials/${p.materials.at(-1)!.id}/photos`)
    if (!next) return
    onClose()
    onAdded?.(next.materials.at(-1)!)
  }

  const element = surface === 'element'
  return (
    <Dialog title={element ? 'Ajouter un élément' : 'Ajouter un matériau'} onClose={onClose} footer={<button type="button" onClick={onClose}>Fermer</button>}>
      <div className="zones" role="group" aria-label="Partie de la maison">
        {SURFACES.map((s) => <button type="button" key={s} aria-pressed={s === surface} onClick={() => setSurface(s)}><i className="swatch" style={{ background: ZONE_INFO[s].color }} />{ZONE_INFO[s].name}</button>)}
      </div>
      {element && (
        <div className="kinds" role="group" aria-label="Ce que montre votre photo">
          {KINDS.map((k) => <button type="button" key={k.name} aria-pressed={k.name === kind} onClick={() => setKind(k.name)}>{k.name}</button>)}
        </div>
      )}
      <Dropzone uploading={uploading} onFiles={drop}>
        <strong>{element ? `Déposez la photo de votre ${kind.toLowerCase()}` : surface === 'interieur' ? 'Déposez la photo de votre papier peint ou de votre peinture' : 'Déposez la photo de votre matériau'}</strong>
        <small>{element ? 'Même prise de biais, ou sur une autre maison.' : surface === 'interieur' ? 'Un rouleau, la page du magasin ou une autre pièce. Aplomb reprend ses motifs et ses couleurs, rien à écrire.' : 'Un échantillon, un gros plan ou une autre maison. Aplomb reprend sa texture et sa couleur, rien à écrire.'}</small>
      </Dropzone>
      <h3>{element ? 'Ou un modèle courant' : 'Ou un matériau courant'}</h3>
      <ul className={element ? 'catalogue whole' : 'catalogue'}>
        {CATALOG.filter((x) => x.surface === surface).map((x) => (
          <li key={x.id}>
            <button type="button" disabled={!!adding || has(x.name)} onClick={() => add({ catalogId: x.id })}>
              <img src={`/catalogue/${x.id}.jpg`} alt="" loading="lazy" width="365" height="486" />
              <span>{x.name}{(has(x.name) || x.size) && <small>{has(x.name) ? 'Déjà ajouté' : sizeText(x.size!)}</small>}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">Échantillons en images de synthèse. Pour un produit précis, déposez sa vraie photo.</p>
      <details>
        <summary>Pas de photo ? Décrivez-le</summary>
        <form className="add" onSubmit={(e: FormEvent) => { e.preventDefault(); add({ name, surface }) }}>
          <div className="row">
            <input aria-label="Description" value={name} onChange={(e) => setName(e.target.value)} placeholder={element ? 'Ex. : porte de garage en bois, deux vantaux' : surface === 'interieur' ? 'Ex. : papier peint à petits pois blancs sur fond bleu gris' : 'Ex. : zinc à joint debout, gris foncé'} maxLength={80} required />
            <button type="submit" disabled={!!adding}>Ajouter</button>
          </div>
        </form>
      </details>
    </Dialog>
  )
}
