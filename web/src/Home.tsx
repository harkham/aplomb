import { useEffect, useState, type FormEvent } from 'react'
import type { Project, ProjectSummary } from '../../shared/types.ts'
import { call, useCodex } from './api.ts'
import { Logo, Mark } from './Logo.tsx'
import { plural, Remove } from './ui.tsx'

export function Home({ onError }: { onError: (m: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [name, setName] = useState('')
  const { openSettings } = useCodex()
  const load = () => call<ProjectSummary[]>('GET', '/projects').then(setProjects, (e: Error) => onError(e.message))
  useEffect(() => { load() }, [])

  const create = async (e: FormEvent) => {
    e.preventDefault()
    try {
      const p = await call<Project>('POST', '/projects', { name })
      location.hash = `#/${p.id}/maison`
    } catch (err) {
      onError((err as Error).message)
    }
  }
  const remove = (id: string) => call('DELETE', `/projects/${id}`).then(load, (e: Error) => onError(e.message))

  return (
    <main className={projects?.length === 0 ? 'home alone' : 'home'}>
      <div className="home-intro nuit">
        <p className="brand"><Logo /></p>
        <h1>Voir sa maison après les travaux, avant de les commencer</h1>
        <p>Façade, toiture, volets, sol : essayez les matériaux sur vos propres photos, puis combinez-les.</p>
        <form onSubmit={create}>
          <label htmlFor="name">Nom du nouveau projet</label>
          <div className="row">
            <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Maison de maman" maxLength={120} required />
            <button type="submit" className="primary">Créer le projet</button>
          </div>
        </form>
        <button type="button" className="quiet" onClick={openSettings}>Réglages : modèle Codex, votre entreprise</button>
      </div>
      {projects && projects.length > 0 && (
        <ul className="projects" aria-label="Projets">
          {projects.map((p) => (
            <li key={p.id}>
              <a href={`#/${p.id}/${p.cover ? 'rendus' : 'maison'}`}>
                {p.cover ? <img src={`/files/${p.id}/${p.cover}`} alt="" /> : <span className="nocover"><Mark /></span>}
                <strong>{p.name}</strong>
              </a>
              <div className="meta">
                <span>{plural(p.photos, 'photo')}, {plural(p.scenes, 'version retenue', 'versions retenues')}</span>
                <Remove question="Tout supprimer" onConfirm={() => remove(p.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
