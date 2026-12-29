import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { projectIsBusy, type CodexInfo, type Picture, type Project } from '../../shared/types.ts'

export { montage } from '../../shared/montage.ts'

export async function call<T>(method: string, url: string, data?: unknown): Promise<T> {
  const form = data instanceof FormData
  const res = await fetch(`/api${url}`, {
    method,
    headers: data && !form ? { 'Content-Type': 'application/json' } : undefined,
    body: form ? data : data ? JSON.stringify(data) : undefined,
  }).catch(() => {
    throw new Error("L'application ne répond plus. Vérifiez qu'elle est toujours lancée.")
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error ?? `Erreur ${res.status}`)
  return json as T
}

export const src = (projectId: string, pic: Picture, size: 'full' | 'thumb' = 'thumb') =>
  `/files/${projectId}/${size === 'full' ? pic.file : pic.thumb}`

/** État de Codex (modèle, quota), partagé par toutes les pages. */
export const Codex = createContext<{ info: CodexInfo | null; refresh: () => void; openSettings: () => void }>({ info: null, refresh() {}, openSettings() {} })
export const useCodex = () => useContext(Codex)

export type Act = (method: string, path: string, data?: unknown) => Promise<Project | null>

/** Charge un projet, le suit tant que Codex travaille, et applique les actions. */
export function useProject(id: string, onError: (message: string) => void) {
  const [project, setProject] = useState<Project | null>(null)
  const [missing, setMissing] = useState(false)
  const report = useRef(onError)
  report.current = onError

  const accept = useCallback((next: Project) => {
    setProject((cur) => (cur && cur.id === next.id && cur.rev > next.rev ? cur : next))
  }, [])

  useEffect(() => {
    call<Project>('GET', `/projects/${id}`).then(accept, () => setMissing(true))
  }, [id, accept])

  const busy = project ? projectIsBusy(project) : false
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => call<Project>('GET', `/projects/${id}`).then(accept, () => {}), 2000)
    return () => clearInterval(timer)
  }, [busy, id, accept])

  // Un avis peut arriver à tout moment par le lien de partage.
  const shared = !!project?.share
  useEffect(() => {
    if (!shared || busy) return
    const timer = setInterval(() => { if (!document.hidden) call<Project>('GET', `/projects/${id}`).then(accept, () => {}) }, 30_000)
    return () => clearInterval(timer)
  }, [shared, busy, id, accept])

  const act: Act = useCallback(
    async (method, path, data) => {
      try {
        const next = await call<Project>(method, `/projects/${id}${path}`, data)
        accept(next)
        return next
      } catch (e) {
        report.current((e as Error).message)
        return null
      }
    },
    [id, accept],
  )

  return { project, missing, act }
}

export interface Uploading {
  done: number
  total: number
}

/** Envoie les photos une par une, pour garder leur ordre et montrer l'avancement. */
export function useUpload(act: Act) {
  const [state, setState] = useState<Uploading | null>(null)
  /** `more` accompagne la première photo ; `rest` dit où envoyer les suivantes quand la première a créé quelque chose. */
  const upload = async (path: string, files: File[], more: Record<string, string> = {}, rest?: (p: Project) => string) => {
    let last: Project | null = null
    setState({ done: 0, total: files.length })
    for (const [i, file] of files.entries()) {
      const form = new FormData()
      if (!last || !rest) for (const [k, v] of Object.entries(more)) form.append(k, v)
      form.append('photo', file)
      last = (await act('POST', last && rest ? rest(last) : path, form)) ?? last
      setState({ done: i + 1, total: files.length })
    }
    setState(null)
    return last
  }
  return { uploading: state, upload }
}
