import { useState } from 'react'
import type { Finish, Maquette } from '../../shared/maquette.ts'
import { anglesOf, isDated, isMisread, layerOf, rootOf, type Angle, type Project, type Zone } from '../../shared/types.ts'
import type { Act } from './api.ts'
import { Cost, Pick } from './Same.tsx'
import { Dialog, plural } from './ui.tsx'

/** Les images que Codex aurait à créer sur cette photo, au plus : on ne sait pas encore quels bâtiments elle montre. */
function mostImages(p: Project, m: Maquette, { root, view, base }: Angle): number {
  const layer = layerOf(view, base)
  const wanted = new Map(Object.values(m.looks).flatMap((x) => Object.entries(x) as [Zone, Finish][]).flatMap(([zone, f]) => (f.from && layer?.shares[zone] ? [[`${zone} ${f.from}`, { zone, from: f.from }] as const] : [])))
  return [...wanted.values()].filter(({ zone, from }) => !p.renders.some((r) => r.zone === zone && `m:${r.materialId}` === from && r.status === 'done' && rootOf(r.base) === root && !isDated(p.materials.find((x) => x.id === r.materialId), r))).length
}

/** Reporter sur les vraies photos les choix faits sur la maquette. */
export function ToPhotos({ project: p, act, guides, onClose, onSent }: {
  project: Project
  act: Act
  /** Les vues de la maquette où chaque bâtiment porte sa lettre. */
  guides: () => Promise<Blob[]>
  onClose: () => void
  onSent: (p: Project) => void
}) {
  const m = p.maquette!
  const all = p.views.filter((v) => !v.inside).flatMap((v) => anglesOf(p, v))
  const ready = all.filter((a) => { const l = layerOf(a.view, a.base); return l?.file && !isMisread(a.view, l) })
  const [chosen, setChosen] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const send = async () => {
    setSending(true)
    const form = new FormData()
    form.append('to', JSON.stringify(chosen))
    for (const [i, blob] of (await guides().catch(() => [])).entries()) form.append('vue', new File([blob], `vue-${i}.jpg`, { type: 'image/jpeg' }))
    const next = await act('POST', '/maquette/photos', form)
    setSending(false)
    if (!next) return
    onSent(next)
    location.hash = `#/${p.id}/rendus/${chosen[0]}`
  }
  return (
    <Dialog title="Voir ces choix sur les photos" onClose={onClose} footer={
      <>
        <button type="button" onClick={onClose}>Annuler</button>
        <button type="button" className="primary" disabled={!chosen.length || sending} onClick={send}>{chosen.length ? `Reporter sur ${plural(chosen.length, 'photo')}` : 'Reporter'}</button>
      </>
    }>
      <p>Aplomb reconnaît les bâtiments de la maquette sur chaque photo, puis y pose les mêmes matériaux et les mêmes couleurs. Ce que vous n'avez pas changé en 3D reste comme sur la photo, et vous pourrez revenir en arrière.</p>
      <div className="row between">
        <h3>Sur quelles photos ?</h3>
        {ready.length > 1 && <button type="button" className="quiet" onClick={() => setChosen(chosen.length === ready.length ? [] : ready.map((a) => a.root))}>{chosen.length === ready.length ? 'Aucune' : 'Toutes'}</button>}
      </div>
      {/* Au-dessus des photos : elles sont souvent plus nombreuses que ce que la fenêtre peut montrer. */}
      {chosen.length > 0 && <Cost most images={ready.filter((a) => chosen.includes(a.root)).reduce((n, a) => n + mostImages(p, m, a), 0)} />}
      <Pick project={p} angles={ready} chosen={chosen} onToggle={(root) => setChosen((s) => (s.includes(root) ? s.filter((x) => x !== root) : [...s, root]))} note={(a) => a.view.name} />
      {ready.length < all.length && <p className="hint">{plural(all.length - ready.length, 'photo')} sans zones : ouvrez-{all.length - ready.length > 1 ? 'les' : 'la'} dans « Modifier » et détectez d'abord les zones.</p>}
    </Dialog>
  )
}
