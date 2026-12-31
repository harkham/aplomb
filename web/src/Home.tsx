import { useEffect, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react'
import type { Project, ProjectSummary, TrashedProject } from '../../shared/types.ts'
import { call, useCodex } from './api.ts'
import { Band, Duo, type Tile } from './Band.tsx'
import { Copies, Trash } from './Kept.tsx'
import { Logo, Mark } from './Logo.tsx'
import { Dialog, plural, Remove } from './ui.tsx'

/** Avant le premier projet, une ferme du domaine public montre ce que fait l'appli : voir les crédits du README. */
const EXAMPLE: Tile[] = ([
  ['chaux-tuiles', 'Chaux et tuiles', 'Enduit à la chaux taloché, sable', 'Tuile plate, rouge nuancé'],
  ['bois-ardoises', 'Bois et ardoises', 'Bardage bois vertical, mélèze', 'Ardoise naturelle'],
  ['chaux-ardoises', 'Chaux et ardoises', 'Enduit à la chaux taloché, sable', 'Ardoise naturelle'],
] as const).map(([file, name, wall, roof]) => ({
  root: file, name, example: true, ratio: 1030 / 687, thumb: '/decor/ferme.webp', today: '/decor/ferme.webp', project: `/decor/ferme-${file}.webp`,
  parts: [{ zone: 'mur', name: wall }, { zone: 'toit', name: roof }],
}))

const tilesOf = (p: ProjectSummary): Tile[] => p.sides.map((s) => ({ ...s, href: `#/${p.id}/rendus/${s.root}` }))
const linkTo = (p: ProjectSummary) => `#/${p.id}/${p.sides.length ? 'rendus' : 'maison'}`

export function Home({ onError }: { onError: (m: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [trash, setTrash] = useState<TrashedProject[]>([])
  const [creating, setCreating] = useState(false)
  const [emptying, setEmptying] = useState(false)
  const [copies, setCopies] = useState<ProjectSummary>()
  const { openSettings } = useCodex()
  const load = () => {
    call<ProjectSummary[]>('GET', '/projects').then(setProjects, (e: Error) => onError(e.message))
    call<TrashedProject[]>('GET', '/trash').then(setTrash, () => {})
  }
  useEffect(() => { load() }, [])
  const remove = (id: string) => call('DELETE', `/projects/${id}`).then(load, (e: Error) => onError(e.message))

  return (
    <>
      <header className="topbar nuit">
        <a className="brand" href="#/"><Logo /></a>
        <button type="button" className="quiet" onClick={openSettings}>Réglages</button>
        {!!projects?.length && <button type="button" onClick={() => setCreating(true)}>Nouveau projet</button>}
      </header>
      {projects ? (
        <Projects projects={projects} onRemove={remove} onCopies={setCopies} start={<Create onError={onError} />}>
          {trash.length > 0 && <p className="to-trash"><button type="button" className="quiet" onClick={() => setEmptying(true)}>Corbeille : {plural(trash.length, 'projet supprimé', 'projets supprimés')}</button></p>}
        </Projects>
      ) : <main className="home" />}
      {creating && (
        <Dialog title="Nouveau projet" onClose={() => setCreating(false)} footer={<><button type="button" onClick={() => setCreating(false)}>Annuler</button><button type="submit" form="create" className="primary">Créer le projet</button></>}>
          <Create onError={onError} id="create" />
        </Dialog>
      )}
      {emptying && <Trash list={trash} onChange={load} onError={onError} onClose={() => setEmptying(false)} />}
      {copies && <Copies project={copies} onChange={load} onError={onError} onClose={() => setCopies(undefined)} />}
    </>
  )
}

/** Avec un `id`, le bouton est ailleurs, au bas de la fenêtre. */
function Create({ onError, id }: { onError: (m: string) => void; id?: string }) {
  const [name, setName] = useState('')
  const create = async (e: FormEvent) => {
    e.preventDefault()
    try {
      const p = await call<Project>('POST', '/projects', { name })
      location.hash = `#/${p.id}/maison`
    } catch (err) {
      onError((err as Error).message)
    }
  }
  return (
    <form id={id} className="new-project" onSubmit={create}>
      <label htmlFor="name">Nom du projet</label>
      <div className="row">
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Maison de maman" maxLength={120} required />
        {!id && <button type="submit" className="primary">Créer le projet</button>}
      </div>
    </form>
  )
}

interface Manage {
  onRemove: (id: string) => void
  /** Revenir à une copie du projet. */
  onCopies: (p: ProjectSummary) => void
}

/** Le projet en cours en grand, les autres dessous. */
export function Projects({ projects: [latest, ...others], start, children, ...manage }: Manage & { projects: ProjectSummary[]; start: ReactNode; children?: ReactNode }) {
  if (!latest) {
    return (
      <main className="home">
        <div className="latest">
          <div className="latest-head">
            <h1>Voir sa maison après les travaux, avant de les commencer</h1>
            {start}
          </div>
          <Band tiles={EXAMPLE} label="Exemple : la même ferme, trois projets" />
        </div>
        {children}
      </main>
    )
  }
  return (
    <main className={others.length ? 'home many' : 'home'}>
      <h1 className="sr">Vos projets</h1>
      <section className="latest" aria-label={latest.name}>
        <div className="latest-head">
          <div>
            <h2>{latest.name}</h2>
            <Facts project={latest} {...manage} />
          </div>
          {latest.photos > 0 && <a className="button primary" href={linkTo(latest)}>Ouvrir le projet</a>}
        </div>
        <Band key={latest.id} tiles={tilesOf(latest)} label="Les côtés de la maison et les pièces">
          {latest.sides.length < 3 && (
            <a className="add-photos" href={`#/${latest.id}/maison`}>
              <Mark />
              <strong>{latest.photos ? 'Ajouter des photos' : 'Ajoutez les premières photos'}</strong>
              <span>Une par côté de la maison, prise de face si possible.</span>
            </a>
          )}
        </Band>
      </section>
      {others.length > 0 && (
        <section className="others">
          <h2>Autres projets</h2>
          <ul>{others.map((p) => <Card key={p.id} project={p} {...manage} />)}</ul>
        </section>
      )}
      {children}
    </main>
  )
}

function Facts({ project: p, onRemove, onCopies }: Manage & { project: ProjectSummary }) {
  return (
    <div className="facts">
      <span>{p.photos ? plural(p.photos, 'photo') : 'Aucune photo'}{p.scenes > 0 && `, ${plural(p.scenes, 'version retenue', 'versions retenues')}`}</span>
      {p.news > 0 && <mark>{plural(p.news, 'nouvel avis', 'nouveaux avis')}</mark>}
      <span className="row">
        <button type="button" className="quiet" onClick={() => onCopies(p)}>Sauvegardes</button>
        <Remove question="Mettre à la corbeille" onConfirm={() => onRemove(p.id)} />
      </span>
    </div>
  )
}

function Card({ project: p, ...manage }: Manage & { project: ProjectSummary }) {
  const [tile] = tilesOf(p)
  // Le fil suit la souris, puis revient au milieu.
  const follow = (e: PointerEvent<HTMLElement>) => {
    const duo = e.currentTarget.querySelector<HTMLElement>('.duo')
    if (duo && e.pointerType === 'mouse') duo.style.setProperty('--x', `${e.clientX - duo.getBoundingClientRect().left}px`)
  }
  const leave = (e: PointerEvent<HTMLElement>) => e.currentTarget.querySelector<HTMLElement>('.duo')?.style.removeProperty('--x')
  return (
    <li>
      <a href={linkTo(p)} onPointerMove={follow} onPointerLeave={leave}>
        {tile ? <Duo tile={tile} sizes="(max-width: 860px) 92vw, 440px">{tile.project && <i className="split-line" />}</Duo> : <span className="nocover"><Mark /></span>}
        <strong>{p.name}</strong>
      </a>
      <Facts project={p} {...manage} />
    </li>
  )
}
