import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { countResults, projectIsBusy, type CodexInfo, type Project } from '../../shared/types.ts'
import { call, Codex, useCodex, useProject } from './api.ts'
import { Export } from './Export.tsx'
import { Filing } from './Filing.tsx'
import { Home } from './Home.tsx'
import { House } from './House.tsx'
import { Logo } from './Logo.tsx'
import { Materials } from './Materials.tsx'
import { Renders } from './Renders.tsx'
import { Settings } from './Settings.tsx'
import { EditableTitle } from './ui.tsx'

/** La 3D pèse lourd : elle ne se charge qu'à l'ouverture de son onglet. */
const Model = lazy(() => import('./Model.tsx'))

const TABS = [
  ['maison', 'Photos', ''],
  ['rendus', 'Modifier', ''],
  ['maquette', 'Vue 3D', ''],
  ['materiaux', 'Matériaux', ' et consignes'],
  ['mairie', 'Mairie', ''],
] as const
type Tab = (typeof TABS)[number][0]

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/')
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => setRoute((old) => {
      const next = read()
      // D'une photo à l'autre dans la même page, on ne bouge pas.
      if (next[0] !== old[0] || next[1] !== old[1]) scrollTo(0, 0)
      return next
    })
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  return route
}

export function App() {
  const [id, tab, photo] = useRoute()
  const [error, setError] = useState('')
  const [info, setInfo] = useState<CodexInfo | null>(null)
  const [settings, setSettings] = useState(false)
  const refresh = useCallback(() => { call<CodexInfo>('GET', '/codex').then(setInfo, () => {}) }, [])
  const codex = useMemo(() => ({ info, refresh, openSettings: () => setSettings(true) }), [info, refresh])
  const onError = useCallback((m: string) => setError(m), [])

  useEffect(refresh, [refresh])
  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(''), 9000)
    return () => clearTimeout(t)
  }, [error])

  return (
    <Codex value={codex}>
      {info?.message && <p className="banner" role="alert">{info.message}</p>}
      {id ? <ProjectPage key={id} id={id} tab={(TABS.find(([t]) => t === tab)?.[0] ?? 'maison')} photo={photo} onError={onError} /> : <Home onError={onError} />}
      {error && (
        // En « popover », le message passe devant une fenêtre ouverte.
        <div className="toast" role="alert" popover="manual" ref={(el) => el?.showPopover()}>
          <p>{error}</p>
          <button type="button" onClick={() => setError('')}>Fermer</button>
        </div>
      )}
      {settings && <Settings onError={onError} onClose={() => { setSettings(false); refresh() }} />}
    </Codex>
  )
}

function ProjectPage({ id, tab, photo, onError }: { id: string; tab: Tab; photo?: string; onError: (m: string) => void }) {
  const { project, missing, act } = useProject(id, onError)
  const [exporting, setExporting] = useState(false)
  const { refresh, openSettings } = useCodex()
  const busy = project ? projectIsBusy(project) : false
  /** En revenant dans « Modifier », on retrouve la photo qu'on y avait laissée. */
  const last = useRef('')
  if (tab === 'rendus' && photo) last.current = photo
  // Le quota n'a bougé que si Codex vient de travailler.
  const worked = useRef(false)
  useEffect(() => {
    if (worked.current && !busy) refresh()
    worked.current = busy
  }, [busy, refresh])

  useEffect(() => {
    if (project) document.title = `${project.name} | Aplomb`
    return () => { document.title = 'Aplomb' }
  }, [project?.name])

  if (missing) return <main className="empty"><h1>Ce projet n'existe plus</h1><p><a href="#/">Voir tous les projets</a></p></main>
  if (!project) return null
  const done = countResults(project) + project.scenes.length + (project.variants?.length ?? 0)
  const news = project.remarks?.filter((r) => !r.read).length ?? 0

  return (
    <>
      <header className="topbar nuit">
        <a className="brand" href="#/" title="Tous les projets"><Logo /></a>
        <EditableTitle label="Nom du projet" value={project.name} onSave={(name) => act('PATCH', '', { name })} />
        <nav aria-label="Étapes du projet">
          {TABS.filter(([t]) => t !== 'maquette' || project.maquette).map(([t, name, more]) => (
            <a key={t} href={`#/${id}/${t}${t === 'rendus' && last.current ? `/${last.current}` : ''}`} aria-current={t === tab ? 'page' : undefined}><span>{name}{more && <span className="more">{more}</span>}</span>{badge(project, t)}</a>
          ))}
        </nav>
        <button type="button" className="quiet" onClick={openSettings}>Réglages</button>
        <button type="button" className="export" disabled={!done} title={done ? undefined : "Modifiez d'abord une photo"} onClick={() => setExporting(true)}>Partager{news > 0 && <span className="count" title={news > 1 ? `${news} nouveaux avis` : 'Un nouvel avis'}>{news}</span>}</button>
      </header>
      <main>
        {tab === 'maquette' && (project.maquette
          ? <Suspense fallback={<p className="empty">Ouverture de la vue 3D…</p>}><Model project={project} act={act} /></Suspense>
          : <div className="empty"><h1>Pas encore de vue 3D</h1><p>La maquette de cette maison n'a pas été faite.</p></div>)}
        {tab === 'maison' && <House project={project} act={act} />}
        {tab === 'materiaux' && <Materials project={project} act={act} />}
        {tab === 'rendus' && <Renders project={project} root={photo} act={act} />}
        {tab === 'mairie' && <Filing project={project} act={act} />}
      </main>
      {exporting && <Export project={project} act={act} onClose={() => setExporting(false)} />}
    </>
  )
}

function badge(p: Project, tab: Tab) {
  const n = { maison: p.photos.length, rendus: 0, maquette: 0, materiaux: p.materials.length, mairie: 0 }[tab]
  return n ? <span className="count">{n}</span> : null
}
