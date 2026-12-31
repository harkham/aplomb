import { useState, type DragEvent } from 'react'
import { anglesOf, isBusy, isChanged, type Angle, type Assembly, type Project, type View } from '../../shared/types.ts'
import { useUpload, type Act } from './api.ts'
import { Mark } from './Logo.tsx'
import { Mini } from './Same.tsx'
import { Dialog, Dropzone, EditableTitle, FileButton, Photo, picturesIn, plural, Remove, Working } from './ui.tsx'

/** Ce qu'on glisse d'un dossier à l'autre, à ne pas confondre avec un fichier venu de l'ordinateur. */
const PHOTO = 'application/x-aplomb-photo'
const isPhoto = (e: DragEvent) => e.dataTransfer.types.includes(PHOTO)
const isFile = (e: DragEvent) => e.dataTransfer.types.includes('Files')

/** Range la photo dans un dossier, juste avant une autre ou à la fin. Sans dossier : elle redevient à ranger. */
type Move = (root: string, viewId: string, before?: string) => void
type Create = (photoIds?: string[], inside?: boolean) => void

export function House({ project: p, act }: { project: Project; act: Act }) {
  const { uploading, upload } = useUpload(act)
  /** Le dossier qui vient d'être créé attend son nom. */
  const [fresh, setFresh] = useState('')
  const create: Create = async (photoIds = [], inside = false) => {
    const next = await act('POST', '/views', { photoIds, inside })
    setFresh(next?.views.findLast((v) => !v.loose)?.id ?? '')
  }
  const move: Move = (root, viewId, before) => { if (root !== before) act('PATCH', `/photos/${root}`, { viewId, before }) }
  const add = (files: File[]) => upload('/photos', files)

  if (!p.photos.length && !p.views.length) {
    return (
      <section className="start">
        <h1>Commencez par les photos</h1>
        <p>Faites un dossier par côté de la maison, ou un par pièce, et mettez-y les photos prises sous différents angles. Ce que vous changerez sur l'une pourra être repris sur les autres.</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => create()}>Commencer par la façade</button>
          <button type="button" onClick={() => create([], true)}>Commencer par une pièce</button>
        </div>
        <Dropzone uploading={uploading} onFiles={add}>
          <Mark built={0} /><strong>Ou déposez toutes les photos ici</strong>, vous les rangerez ensuite. Les meilleures sont prises de face, d'assez loin et par temps couvert.
        </Dropzone>
      </section>
    )
  }

  const loose = p.views.filter((v) => v.loose)
  const folders = p.views.filter((v) => !v.loose)
  return (
    <div className="folders">
      <div className="section-head">
        <h1>Les photos</h1>
        <p>{folders.length
          ? 'Un dossier par côté de la maison ou par pièce, avec les photos prises sous différents angles. Glissez une photo pour la changer de place, cliquez dessus pour la modifier.'
          : 'Créez un dossier par côté de la maison ou par pièce, puis glissez-y les photos une à une.'}</p>
        <div className="row">
          <button type="button" className={folders.length ? '' : 'primary'} onClick={() => create()}>Nouveau dossier</button>
          <button type="button" onClick={() => create([], true)}>Nouvelle pièce</button>
          <FileButton uploading={uploading} onFiles={add}>Ajouter des photos</FileButton>
        </div>
      </div>

      {[...loose, ...folders].map((v) => <Tray key={v.id} project={p} view={v} act={act} fresh={v.id === fresh} move={move} create={create} />)}

      <div className="new-trays">
        <NewTray name="Nouveau dossier" hint="Un côté de la maison. Vous pouvez y glisser une photo" onCreate={(ids) => create(ids)} />
        <NewTray name="Nouvelle pièce" hint="Pour ses murs intérieurs. Vous pouvez y glisser une photo" onCreate={(ids) => create(ids, true)} />
      </div>
    </div>
  )
}

function NewTray({ name, hint, onCreate }: { name: string; hint: string; onCreate: (photoIds?: string[]) => void }) {
  const [over, setOver] = useState(false)
  return (
    <button
      type="button" className={`tray new${over ? ' over' : ''}`} onClick={() => onCreate()}
      onDragOver={(e) => { if (isPhoto(e)) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (isPhoto(e)) { e.preventDefault(); setOver(false); onCreate([e.dataTransfer.getData(PHOTO)]) } }}
    >
      <strong>{name}</strong><span>{hint}</span>
    </button>
  )
}

/** Un dossier ouvert, avec ses photos. */
function Tray({ project: p, view: v, act, fresh, move, create }: { project: Project; view: View; act: Act; fresh: boolean; move: Move; create: Create }) {
  const { uploading, upload } = useUpload(act)
  /** Une photo ou un fichier passe au-dessus : la photo devant laquelle il se poserait, ou rien pour la fin. */
  const [over, setOver] = useState<{ before?: string } | null>(null)
  const [assembling, setAssembling] = useState(false)
  const angles = anglesOf(p, v)
  const path = `/views/${v.id}`
  const add = (files: File[]) => upload('/photos', files, { viewId: v.id })

  return (
    <section
      className={`tray${v.loose ? ' loose' : ''}${over ? ' over' : ''}`} aria-label={v.name}
      onDragOver={(e) => {
        if (!isPhoto(e) && !isFile(e)) return
        e.preventDefault()
        const before = isPhoto(e) ? (e.target as Element).closest<HTMLElement>('[data-root]')?.dataset.root : undefined
        if (!over || over.before !== before) setOver({ before })
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
      onDrop={(e) => {
        setOver(null)
        if (isPhoto(e)) { e.preventDefault(); move(e.dataTransfer.getData(PHOTO), v.loose ? '' : v.id, over?.before) }
        // La case « Ajouter » s'est peut-être déjà occupée des fichiers.
        else if (isFile(e) && !e.defaultPrevented) {
          e.preventDefault()
          const files = picturesIn(e.dataTransfer.files)
          if (files.length && !uploading) add(files)
        }
      }}
    >
      <div className="tray-head">
        {v.loose ? <h2>{v.name}</h2> : <EditableTitle key={v.id} label="Nom du dossier" value={v.name} focus={fresh} onSave={(name) => act('PATCH', path, { name })} />}
        <span className="hint">{v.loose ? 'À glisser dans un dossier' : angles.length ? plural(angles.length, 'photo') : 'Vide'}</span>
        {!v.loose && (
          <div className="row">
            <label className="move"><span>{v.inside ? 'Montre une pièce' : 'Montre un côté de la maison'}</span>
              <select aria-label={`Ce que montre « ${v.name} »`} value={v.inside ? 'piece' : 'dehors'} onChange={(e) => act('PATCH', path, { inside: e.target.value === 'piece' })}>
                <option value="dehors">Un côté de la maison</option>
                <option value="piece">Une pièce</option>
              </select>
            </label>
            {v.photoIds.length > 1 && <button type="button" className="quiet" onClick={() => setAssembling(true)}>Assembler plusieurs photos</button>}
            {angles.length
              ? <Remove question="Supprimer, garder les photos" onConfirm={() => act('DELETE', path)}>Supprimer le dossier</Remove>
              : <button type="button" className="quiet" onClick={() => act('DELETE', path)}>Supprimer le dossier</button>}
          </div>
        )}
      </div>
      <ul className="tray-photos">
        {angles.map((a) => <Shot key={a.root} project={p} angle={a} act={act} before={over?.before === a.root} move={move} create={create} />)}
        {v.assemblies.filter((a) => !a.picture).map((a) => <Pending key={a.id} assembly={a} act={act} path={`${path}/assemblies/${a.id}`} />)}
        <li><Dropzone compact uploading={uploading} onFiles={add}><strong>Ajouter des photos</strong></Dropzone></li>
      </ul>
      {assembling && <Assemble project={p} view={v} onClose={() => setAssembling(false)} onSubmit={(photoIds) => act('POST', `${path}/assemblies`, { photoIds })} />}
    </section>
  )
}

function Shot({ project: p, angle: a, act, before, move, create }: { project: Project; angle: Angle; act: Act; before: boolean; move: Move; create: Create }) {
  const changed = isChanged(p, a)
  const others = p.views.filter((v) => !v.loose && v !== a.view)
  const assembled = a.view.assemblies.some((x) => x.picture?.id === a.root)
  const send = (to: string) => {
    if (to === 'nouveau' || to === 'piece') create([a.root], to === 'piece')
    else move(a.root, to === 'sortir' ? '' : to)
  }
  return (
    <li
      data-root={a.root} className={before ? 'before' : ''} draggable
      onDragStart={(e) => { e.dataTransfer.setData(PHOTO, a.root); e.dataTransfer.effectAllowed = 'move' }}
    >
      <a href={`#/${p.id}/rendus/${a.root}`} draggable={false} title={`Modifier ${a.photo.name}`}>
        <Mini project={p} angle={a} alt={a.photo.name} />
        {changed && <span className="tag left">Modifiée</span>}
      </a>
      <div className="row">
        <label className="move"><span>Déplacer</span>
          <select aria-label={`Déplacer ${a.photo.name}`} value="" onChange={(e) => send(e.target.value)}>
            <option value="" disabled hidden>Déplacer vers</option>
            {others.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            <option value="nouveau">Nouveau dossier</option>
            <option value="piece">Nouvelle pièce</option>
            {!a.view.loose && <option value="sortir">Sortir du dossier</option>}
          </select>
        </label>
        <Remove question={changed ? 'Supprimer avec ses changements' : 'Confirmer'} onConfirm={() => act('DELETE', `/photos/${a.root}`)} />
      </div>
      {assembled && <p className="hint">Vue assemblée par Aplomb : comparez-la aux vraies photos, un détail peut avoir bougé.</p>}
    </li>
  )
}

function Pending({ assembly: a, act, path }: { assembly: Assembly; act: Act; path: string }) {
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

/** Un mur trop long pour une seule photo : on en réunit plusieurs. */
function Assemble({ project: p, view: v, onClose, onSubmit }: { project: Project; view: View; onClose: () => void; onSubmit: (ids: string[]) => void }) {
  const [ids, setIds] = useState<string[]>([])
  const toggle = (id: string) => setIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const ok = ids.length >= 2 && ids.length <= 6
  return (
    <Dialog title="Assembler plusieurs photos" onClose={onClose} footer={
      <>
        <button type="button" onClick={onClose}>Annuler</button>
        <button type="button" className="primary" disabled={!ok} onClick={() => { onSubmit(ids); onClose() }}>Assembler{ok ? ` ${ids.length} photos` : ''}</button>
      </>
    }>
      <p>Pour un mur trop long pour une seule photo. Choisissez de 2 à 6 photos qui se chevauchent, de gauche à droite.</p>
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
