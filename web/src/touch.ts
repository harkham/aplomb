import { useEffect, useRef, useState } from 'react'
import type { Aim, Found } from '../../shared/touch.ts'
import type { Answer, Ask } from './touch.worker.ts'

export type Readiness = { at: 'idle' } | { at: 'loading'; share: number } | { at: 'reading' } | { at: 'ready' } | { at: 'failed' }

/**
 * Ce que l'outil « Toucher » trouve à l'endroit montré. Il ne se prépare qu'à son premier usage (`on`), puis reste prêt tant que la
 * photo est ouverte. Ce qu'on a touché avant qu'il ne soit prêt n'est pas perdu.
 */
export function useTouch(on: boolean, src: string, width: number, height: number, aim: Aim) {
  const [state, setState] = useState<Readiness>({ at: 'idle' })
  const [found, setFound] = useState<Found | null>(null)
  const [searching, setSearching] = useState(false)
  const worker = useRef<Worker | null>(null)
  const last = useRef(0)

  const start = () => {
    worker.current?.terminate()
    const w = (worker.current = new Worker(new URL('./touch.worker.ts', import.meta.url), { type: 'module' }))
    const ask = (a: Ask) => w.postMessage(a)
    setState({ at: 'loading', share: 0 })
    w.onmessage = ({ data }: MessageEvent<Answer>) => {
      if (data.kind === 'found') {
        if (data.n !== last.current) return
        setFound(data.found)
        setSearching(false)
      } else {
        setState(data.kind === 'loading' ? { at: 'loading', share: data.share } : { at: data.kind })
        if (data.kind === 'failed') setSearching(false)
      }
    }
    // Le fichier du calcul lui-même n'a pas pu se charger.
    w.onerror = () => { setState({ at: 'failed' }); setSearching(false) }
    ask({ kind: 'open', src, width, height })
  }
  useEffect(() => { if (on && !worker.current) start() }, [on])
  useEffect(() => () => worker.current?.terminate(), [])

  const empty = !aim.points.length && !aim.box
  useEffect(() => {
    last.current++
    if (empty) {
      setFound(null)
      setSearching(false)
    } else if (state.at === 'ready') {
      setSearching(true)
      worker.current?.postMessage({ kind: 'aim', n: last.current, aim } satisfies Ask)
    }
  }, [aim, state.at])

  return { state, found, searching, retry: start }
}
