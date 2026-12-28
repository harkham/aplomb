import { useEffect, useRef, useState } from 'react'
import type { Project, Reach, Remark } from '../../shared/types.ts'
import { call, type Act } from './api.ts'
import { Remove } from './ui.tsx'

const HOW: Record<Reach['from'], string> = {
  partout: "Il s'ouvre de partout, sans mot de passe : ne l'envoyez qu'aux personnes concernées.",
  wifi: "Il s'ouvre sur les appareils connectés au même wifi que cet ordinateur, tant qu'Aplomb reste ouvert.",
  ici: "Pour l'instant, il ne s'ouvre que sur cet ordinateur. Pour un téléphone sur le même wifi, relancez Aplomb avec « npm run partage ».",
}

/** Le lien à envoyer à la famille ou à un artisan : on y regarde, on y donne son avis, on n'y change rien. */
export function ShareLink({ project: p, act }: { project: Project; act: Act }) {
  const [reach, setReach] = useState<Reach | null>(null)
  const [copied, setCopied] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { call<Reach>('GET', '/reach').then(setReach, () => {}) }, [])
  // Ouvrir cette fenêtre, c'est lire les avis.
  useEffect(() => { if (p.remarks?.some((r) => !r.read)) act('POST', '/remarks/read') }, [p.remarks?.length])
  const url = p.share && reach ? `${reach.origin}/voir/${p.share.token}` : ''
  const copy = async () => {
    // En wifi, sans HTTPS, le navigateur ne donne pas accès au presse-papiers : on copie à l'ancienne.
    if (navigator.clipboard) await navigator.clipboard.writeText(url)
    else {
      field.current?.select()
      document.execCommand('copy')
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }
  return (
    <section className="share">
      <h3>Demander un avis</h3>
      {!p.share ? (
        <>
          <p>Un lien vers une page simple : on y compare avant et après, et on laisse un avis. Rien ne peut y être modifié.</p>
          <button type="button" className="primary" onClick={() => act('POST', '/share')}>Créer le lien</button>
        </>
      ) : (
        <>
          <div className="row link">
            <input ref={field} readOnly value={url} aria-label="Lien à envoyer" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="primary" onClick={copy} disabled={!url}>{copied ? 'Copié' : 'Copier'}</button>
          </div>
          {reach && <p className="hint">{HOW[reach.from]}</p>}
          <label className="check"><input type="checkbox" checked={p.share.figures} onChange={(e) => act('PATCH', '/share', { figures: e.target.checked })} />Y montrer les surfaces et le budget</label>
          <div className="row">
            <a href={`/voir/${p.share.token}`} target="_blank" rel="noreferrer">Voir la page</a>
            <Remove question="Le lien ne marchera plus" onConfirm={() => act('DELETE', '/share')}>Arrêter le partage</Remove>
          </div>
        </>
      )}
      {!!p.remarks?.length && (
        <>
          <h3>Avis reçus</h3>
          <Remarks project={p} act={act} remarks={p.remarks.toReversed()} named />
        </>
      )}
    </section>
  )
}

const day = (at: number) => new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })

/** Des avis reçus. `named` : préciser de quel projet ils parlent. */
export function Remarks({ project: p, remarks, act, named }: { project: Project; remarks: Remark[]; act?: Act; named?: boolean }) {
  if (!remarks.length) return null
  const about = (r: Remark) => [...(p.variants ?? []), ...p.scenes].find((x) => x.id === r.about)?.name ?? 'une version retirée depuis'
  return (
    <ul className="remarks">
      {remarks.map((r) => (
        <li key={r.id}>
          <p><strong>{r.name}</strong>{r.liked && <mark>Préféré</mark>}{named && <span>{about(r)}, {day(r.at)}</span>}</p>
          {r.text && <blockquote>{r.text}</blockquote>}
          {act && <Remove question="Effacer cet avis" onConfirm={() => act('DELETE', `/remarks/${r.id}`)}>Effacer</Remove>}
        </li>
      ))}
    </ul>
  )
}
export const remarksOn = (p: Project, id: string) => (p.remarks ?? []).filter((r) => r.about === id)
