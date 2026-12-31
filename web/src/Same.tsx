import { useState } from 'react'
import { picksIn } from '../../shared/looks.ts'
import { MODEL } from '../../shared/maquette.ts'
import { canCopy, changesOf, imagesFor, isSame } from '../../shared/same.ts'
import { angleOf, anglesOf, isBusy, isChanged, isMisread, layerOf, placeName, rootOf, todayOf, ZONE_INFO, type Angle, type Project } from '../../shared/types.ts'
import { montage, useCodex, type Act } from './api.ts'
import { Dialog, plural } from './ui.tsx'

/** Faire un changement sur une photo, puis le reprendre sur les autres angles du même côté de la maison. */

/** Une photo en petit, avec ses changements. */
export function Mini({ project: p, angle: a, alt = '' }: { project: Project; angle: Angle; alt?: string }) {
  return <img src={montage(p, a.view, a.base, a.work, 'mini')} width={a.base.width} height={a.base.height} alt={alt} loading="lazy" draggable={false} />
}

/** Ce qui demande de l'attention sur une photo qu'on ne regarde pas. */
export function stateOf(p: Project, a: Angle): string {
  const { copy } = a.work
  const jobs = [
    ...(copy ? [copy] : []),
    ...p.renders.filter((r) => r.viewId === a.view.id && rootOf(r.base) === a.root),
    ...a.view.retouches.filter((r) => rootOf(r.from) === a.root),
    ...a.view.layers.filter((l) => l.pictureId === a.base.id),
  ]
  if (jobs.some((x) => isBusy(x.status))) return 'En cours'
  if (copy?.status === 'error' || p.renders.some((r) => r.status === 'error' && picksIn(a.work).includes(r.id))) return 'À relancer'
  if (copy) return 'À vérifier'
  return isChanged(p, a) ? 'Modifiée' : ''
}

const siblingsOf = (p: Project, a: Angle) => anglesOf(p, a.view).filter((x) => x.root !== a.root)
const strangersOf = (p: Project, a: Angle) => p.views.filter((v) => v.id !== a.view.id && canCopy(a.view, v)).flatMap((v) => anglesOf(p, v))

/** Les photos d'où l'on peut reprendre des changements : celles du dossier, puis les autres. */
export function sourcesFor(p: Project, to: Angle) {
  const changed = (a: Angle) => isChanged(p, a)
  return { near: siblingsOf(p, to).filter(changed), far: strangersOf(p, to).filter(changed) }
}

export function Changes({ project: p, angle }: { project: Project; angle: Angle }) {
  const { parts, elements } = changesOf(p, angle)
  return (
    <ul className="changes">
      {parts.map((x, i) => <li key={i}><i className="swatch" style={{ background: ZONE_INFO[x.zone].color }} /><span>{placeName(x)} : <strong>{x.name}</strong></span></li>)}
      {elements.map((r) => <li key={r.id}><i className="swatch" style={{ background: ZONE_INFO.element.color }} /><span>Ajouté : <strong>{r.element!.name}</strong></span></li>)}
    </ul>
  )
}

/** Trois images avancent ensemble, mais une photo jamais repérée passe d'abord par ses zones. */
export function Cost({ images, most }: { images: number; most?: boolean }) {
  const { info } = useCodex()
  const quota = info?.quota?.[0]
  if (!images) return <p className="hint">{most ? 'Aucune image à créer.' : "Rien à créer : c'est immédiat."}</p>
  return (
    <p className={`hint${quota && quota.used >= 80 ? ' high' : ''}`}>
      {most && 'Au plus '}{plural(images, 'image')} à créer, en {plural(Math.max(Math.min(images, 2), Math.ceil(images / 3)), 'minute')} environ.{quota && ` Quota ChatGPT utilisé à ${quota.used} %.`}
    </p>
  )
}

/** Des photos à choisir, une seule ou plusieurs. */
export function Pick({ project: p, angles, chosen, onToggle, note }: { project: Project; angles: Angle[]; chosen: string[]; onToggle: (root: string) => void; note?: (a: Angle) => string }) {
  return (
    <ul className="thumbs pick">
      {angles.map((a) => {
        const text = note?.(a)
        return (
          <li key={a.root}>
            <button type="button" aria-pressed={chosen.includes(a.root)} onClick={() => onToggle(a.root)}><Mini project={p} angle={a} alt={a.photo.name} /></button>
            {text && <span>{text}</span>}
          </li>
        )
      })}
    </ul>
  )
}

/** Sur la photo ouverte : reprendre ce qui a été fait sur une autre. */
export function TakeSame({ project: p, to, act, onDone }: { project: Project; to: Angle; act: Act; onDone?: () => void }) {
  const { near, far } = sourcesFor(p, to)
  const [picked, setPicked] = useState('')
  const [sending, setSending] = useState(false)
  const from = [...near, ...far].find((a) => a.root === picked) ?? near[0] ?? far[0]
  if (!from) return null
  const send = async () => {
    setSending(true)
    const ok = await act('POST', `/photos/${from.root}/copy`, { to: [to.root] })
    setSending(false)
    if (ok) onDone?.()
  }
  return (
    <div className="take">
      <p>{from.view.id === to.view.id ? 'Comme sur cette autre photo du dossier :' : `Comme sur cette photo de « ${from.view.name} » :`}</p>
      <div className="take-from"><Mini project={p} angle={from} alt="La photo d'où viennent les changements" /><Changes project={p} angle={from} /></div>
      <button type="button" className="primary" disabled={sending} onClick={send}>Appliquer à cette photo</button>
      <Cost images={imagesFor(p, from, to)} />
      {near.length + far.length > 1 && (
        <details>
          <summary>Partir d'une autre photo</summary>
          <Pick project={p} angles={[...near, ...far]} chosen={[from.root]} onToggle={setPicked} note={(a) => (a.view.id === to.view.id ? '' : a.view.name)} />
        </details>
      )}
    </div>
  )
}

/** Depuis une photo modifiée : choisir celles qui doivent recevoir la même chose. */
export function GiveSame({ project: p, from, act, onClose }: { project: Project; from: Angle; act: Act; onClose: () => void }) {
  const near = siblingsOf(p, from)
  const far = strangersOf(p, from)
  const [chosen, setChosen] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const toggle = (root: string) => setChosen((s) => (s.includes(root) ? s.filter((x) => x !== root) : [...s, root]))
  const left = near.filter((a) => !isSame(p, from, a))
  const targets = [...near, ...far].filter((a) => chosen.includes(a.root))
  const replaced = targets.filter((a) => isChanged(p, a) && !isSame(p, from, a)).length
  const note = (a: Angle) => (isSame(p, from, a) ? 'Déjà pareille' : isChanged(p, a) ? 'Déjà modifiée' : '')
  const send = async () => {
    setSending(true)
    const ok = await act('POST', `/photos/${from.root}/copy`, { to: chosen })
    setSending(false)
    if (ok) onClose()
  }
  return (
    <Dialog title="Appliquer les mêmes changements" onClose={onClose} footer={
      <>
        <button type="button" onClick={onClose}>Annuler</button>
        <button type="button" className="primary" disabled={!chosen.length || sending} onClick={send}>{chosen.length ? `Appliquer à ${plural(chosen.length, 'photo')}` : 'Appliquer'}</button>
      </>
    }>
      <div className="take-from"><Mini project={p} angle={from} alt="La photo ouverte" /><Changes project={p} angle={from} /></div>
      {near.length > 0 && (
        <>
          <div className="row between">
            <h3>Sur quelles photos ?</h3>
            {left.length > 1 && <button type="button" className="quiet" onClick={() => setChosen((s) => (left.every((a) => s.includes(a.root)) ? [] : left.map((a) => a.root)))}>{left.every((a) => chosen.includes(a.root)) ? 'Aucune' : 'Toutes celles du dossier'}</button>}
          </div>
          <Pick project={p} angles={near} chosen={chosen} onToggle={toggle} note={note} />
        </>
      )}
      {far.length > 0 && (
        <details open={!near.length}>
          <summary>Photos des autres dossiers</summary>
          <Pick project={p} angles={far} chosen={chosen} onToggle={toggle} note={(a) => [a.view.name, note(a)].filter(Boolean).join('. ')} />
        </details>
      )}
      {chosen.length > 0 && <Cost images={targets.reduce((n, a) => n + imagesFor(p, from, a), 0)} />}
      {replaced > 0 && <p className="notice">{from.view.inside ? 'Ce qui touche aux mêmes parties de la pièce sera remplacé.' : replaced > 1 ? `${replaced} photos ont déjà des changements : ils seront remplacés.` : 'Une photo a déjà des changements : ils seront remplacés.'} Vous pourrez revenir en arrière sur chacune.</p>}
    </Dialog>
  )
}

/** Pendant qu'Aplomb reprend les changements : où il en est. */
export function copyStep(p: Project, a: Angle): { label: string; startedAt?: number; expected?: number } {
  const layer = layerOf(a.view, todayOf(a.base))
  if (!layer?.file || isMisread(a.view, layer) || isBusy(layer.status)) return { label: 'Aplomb repère les mêmes zones sur cette photo', startedAt: layer?.startedAt }
  const busy = p.renders.filter((r) => r.like && isBusy(r.status) && rootOf(r.base) === a.root)
  const placing = a.view.retouches.find((r) => r.like && isBusy(r.status) && rootOf(r.from) === a.root)
  const startedAt = busy.find((r) => r.startedAt)?.startedAt ?? placing?.startedAt ?? (busy.length ? undefined : a.work.copy?.startedAt)
  const looking = a.work.copy?.looking
  // Une simple question, bien plus courte qu'une image.
  if (!busy.length && looking) return { label: looking.name ? `Aplomb cherche où placer : ${looking.name}` : `Aplomb reconnaît les ${a.view.inside ? 'murs' : 'bâtiments'} sur cette photo`, startedAt: looking.startedAt, expected: 15 }
  if (!busy.length) return { label: placing?.element ? `Aplomb place : ${placing.element.name}` : 'Aplomb reprend les changements', startedAt }
  return { label: busy.length > 1 ? `Aplomb pose les mêmes matériaux, encore ${busy.length}` : `Aplomb pose le même matériau sur ${ZONE_INFO[busy[0].zone].the}`, startedAt }
}

/** Une fois les changements repris : vérifier, ou revenir en arrière. */
export function CopyNote({ project: p, angle: a, act }: { project: Project; angle: Angle; act: Act }) {
  const { copy } = a.work
  if (!copy || isBusy(copy.status)) return null
  const undo = () => act('DELETE', `/photos/${a.root}/copy`)
  const model = copy.from === MODEL
  const again = () => {
    if (!model) return act('POST', `/photos/${copy.from}/copy`, { to: [a.root] })
    const form = new FormData()
    form.append('to', JSON.stringify([a.root]))
    return act('POST', '/maquette/photos', form)
  }
  if (copy.status === 'error') {
    return (
      <div className="error">
        <p>{copy.before ? 'Il manque une partie des changements.' : "Les changements n'ont pas été repris."} {copy.error}</p>
        {(model || angleOf(p, copy.from)) && <button type="button" onClick={again}>Relancer</button>}
        {copy.before && <button type="button" className="quiet" onClick={() => act('POST', `/photos/${a.root}/copy/seen`)}>Garder ainsi</button>}
        <button type="button" className="quiet" onClick={undo}>{copy.before ? 'Revenir comme avant' : 'Retirer'}</button>
      </div>
    )
  }
  return (
    <div className="caption">
      <div>
        <p><strong>{model ? 'Vos choix de la vue 3D sont repris ici.' : "Les changements de l'autre photo sont repris ici."}</strong></p>
        {copy.unsure && <p className="notice">Aplomb n'a pas reconnu {a.view.inside ? 'toute la pièce' : 'tous les bâtiments'} ({copy.unsure.map((z) => ZONE_INFO[z].name.toLowerCase()).join(', ')}) : {model ? "ce qui manquait n'a pas changé" : 'ce qui manquait a reçu le matériau le plus présent'}. Vérifiez, et touchez-les sur la photo pour en changer.</p>}
        {copy.left && <p className="notice">Une partie n'a pas changé, car vous l'aviez laissée telle quelle sur cette photo : {copy.left.map((z) => ZONE_INFO[z].name.toLowerCase()).join(', ')}. Pour la changer aussi, ouvrez « Zones ».</p>}
        {copy.skipped.length > 0 && <p className="hint">Pas visible sur cette photo : {copy.skipped.join(', ').toLowerCase()}.</p>}
      </div>
      <div className="row">
        <button type="button" onClick={() => act('POST', `/photos/${a.root}/copy/seen`)}>C'est bon</button>
        <button type="button" className="quiet" onClick={undo}>Revenir comme avant</button>
      </div>
    </div>
  )
}
