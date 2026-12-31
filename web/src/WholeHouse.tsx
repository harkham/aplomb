import { Fragment, useMemo, useState } from 'react'
import { costText, missingText, totalOf } from '../../shared/prices.ts'
import { PAINTS } from '../../shared/paints.ts'
import { MAX_VARIANTS, OUTSIDE, partsOf, roundArea, surfaceOf, ZONE_INFO, type Project, type Variant, type Zone } from '../../shared/types.ts'
import { costsOf, facesOf, type Face } from '../../shared/variants.ts'
import { montage, useCodex, type Act } from './api.ts'
import { Remarks, remarksOn } from './Share.tsx'
import { EditableTitle, plural, Remove } from './ui.tsx'

/** Compare jusqu'à trois projets complets : mêmes choix sur tous les côtés de la maison, budget compris. */
export function WholeHouse({ project: p, act, onOpen }: { project: Project; act: Act; onOpen: (face: Face) => void }) {
  const variants = p.variants ?? []
  const all = variants.map((x) => ({ variant: x, faces: facesOf(p, x) }))
  const views = all[0]?.faces.map((f) => f.view) ?? []
  return (
    <section className="entire nuit" aria-label="Toute la maison">
      <div className="stage-head">
        <h1>Toute la maison</h1>
        {variants.length > 0 && variants.length < MAX_VARIANTS && <button type="button" onClick={() => act('POST', '/variants')}>Ajouter un projet à comparer</button>}
      </div>
      {!variants.length ? (
        <div className="entire-start">
          <p>Composez un projet complet : un enduit, une toiture, une couleur de volets. Aplomb l'applique à une photo de chaque côté de la maison et additionne le budget. Vous pourrez en comparer jusqu'à trois.{p.views.some((v) => v.inside) && ' Les pièces ne sont pas concernées : elles se changent une par une.'}</p>
          <p className="hint">Les images déjà faites sont reprises. Il ne vous sera demandé que celles qui manquent.</p>
          <button type="button" className="primary" onClick={() => act('POST', '/variants')}>Composer un premier projet</button>
        </div>
      ) : (
        <div className="variants" style={{ gridTemplateColumns: `repeat(${variants.length}, minmax(min(300px, 80vw), 1fr))` }}>
          {all.map(({ variant, faces }) => <Card key={variant.id} project={p} variant={variant} faces={faces} act={act} />)}
          {views.map((v, i) => (
            <Fragment key={v.id}>
              <h2>{v.name}</h2>
              {all.map(({ variant, faces }) => <FaceView key={variant.id} project={p} face={faces[i]} onOpen={onOpen} />)}
            </Fragment>
          ))}
        </div>
      )}
      {variants.length > 0 && <p className="hint entire-note">Chaque dossier est montré par sa première photo modifiée. Budgets en ordre de grandeur, d'après ces photos : un mur visible dans deux dossiers est compté deux fois.</p>}
    </section>
  )
}

function FaceView({ project: p, face, onOpen }: { project: Project; face: Face; onOpen: (face: Face) => void }) {
  const { view, base, look, missing, running } = face
  const names = missing.map((m) => ZONE_INFO[m.zone].name.toLowerCase())
  const plain = !partsOf(p, view, base, look).length && !base.elements?.length
  return (
    <figure>
      <button type="button" onClick={() => onOpen(face)} title="Ouvrir cette photo">
        <img src={montage(p, view, base, look, 'moyen')} width={base.width} height={base.height} alt={`${view.name}, avec ce projet`} loading="lazy" />
      </button>
      <figcaption>
        {running > 0 ? `Aplomb crée ${plural(running, 'image')}` : missing.length ? `À créer : ${names.join(', ')}` : plain ? "Comme aujourd'hui" : ''}
      </figcaption>
    </figure>
  )
}

function Card({ project: p, variant: x, faces, act }: { project: Project; variant: Variant; faces: Face[]; act: Act }) {
  const { info } = useCodex()
  const [asking, setAsking] = useState(false)
  const path = `/variants/${x.id}`
  const zones = OUTSIDE.filter((z) => z !== 'soubassement' || x.materials.soubassement || p.views.some((v) => v.layers.some((l) => l.shares.soubassement)))
  const missing = faces.reduce((n, f) => n + f.missing.length, 0)
  const running = faces.reduce((n, f) => n + f.running, 0)
  const { costs, roof } = useMemo(() => costsOf(p, x, faces), [p, x])
  const total = totalOf(costs)
  const unmeasured = faces.filter((f) => f.unmeasured).map((f) => f.view.name)
  const mine = p.scenes.filter((s) => s.variantId === x.id)
  const shown = faces.filter((f) => partsOf(p, f.view, f.base, f.look).length || f.base.elements?.length)
  const kept = shown.length > 0 && shown.length === mine.length && shown.every((f) => mine.some((s) =>
    s.viewId === f.view.id && montage(p, f.view, s.base, s) === montage(p, f.view, f.base, f.look)))
  const quota = info?.quota?.[0]

  const setMaterial = (z: Zone, id: string) => {
    const { [z]: _, ...materials } = x.materials
    // Un autre matériau vient avec sa propre couleur.
    const { [z]: __, ...tints } = x.tints
    act('PATCH', path, { materials: id ? { ...materials, [z]: id } : materials, tints })
  }
  const setTint = (z: Zone, color: string) => {
    const { [z]: _, ...tints } = x.tints
    const paint = PAINTS[z].find((y) => y.color === color)
    act('PATCH', path, { tints: paint ? { ...tints, [z]: { to: paint.color, name: paint.name } } : tints })
  }

  return (
    <article className="variant">
      <EditableTitle label="Nom du projet complet" value={x.name} onSave={(name) => act('PATCH', path, { name })} />
      <ul>
        {zones.map((z) => {
          const tint = x.tints[z]
          return (
            <li key={z}>
              <span><i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}</span>
              <select aria-label={`${ZONE_INFO[z].name}, matériau`} value={x.materials[z] ?? ''} onChange={(e) => setMaterial(z, e.target.value)}>
                <option value="">Comme aujourd'hui</option>
                {p.materials.filter((m) => m.surface === surfaceOf(z)).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <span className="tint-choice">
                <i style={{ background: tint?.to ?? 'transparent' }} />
                <select aria-label={`${ZONE_INFO[z].name}, teinte`} value={tint?.to ?? ''} onChange={(e) => setTint(z, e.target.value)}>
                  <option value="">Teinte d'origine</option>
                  {tint && !PAINTS[z].some((y) => y.color === tint.to) && <option value={tint.to}>{tint.name}</option>}
                  {PAINTS[z].map((y) => <option key={y.color} value={y.color}>{y.name}</option>)}
                </select>
              </span>
            </li>
          )
        })}
      </ul>
      {total ? <p className="total">Budget : {costText(total)}{total.missing.length > 0 && <small>{missingText(total.missing)}</small>}</p> : <p className="hint">Choisissez un matériau pour voir le budget.</p>}
      {!!roof && <p className="hint">Toiture : environ {roundArea(roof)} m², mesurés sur la maquette 3D, versants cachés compris.</p>}
      {unmeasured.length > 0 && <p className="hint">Zones pas encore détectées, donc non comptées : {unmeasured.join(', ')}.</p>}
      {running > 0 && <p className="hint">Aplomb crée {plural(running, 'image')}. Vous pouvez continuer ailleurs.</p>}
      {missing > 0 && !asking && <button type="button" className="primary" onClick={() => setAsking(true)}>Créer {missing > 1 ? `les ${missing} images qui manquent` : "l'image qui manque"}</button>}
      {missing > 0 && asking && (
        <div className="notice">
          <p>{plural(missing, 'image')} à créer, en {plural(Math.ceil(missing / 3), 'minute')} environ. Cela utilise votre abonnement ChatGPT{quota ? `, déjà consommé à ${quota.used} %` : ''}.</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => { setAsking(false); act('POST', `${path}/renders`) }}>Créer maintenant</button>
            <button type="button" className="quiet" onClick={() => setAsking(false)}>Annuler</button>
          </div>
        </div>
      )}
      <div className="row">
        <button type="button" disabled={kept || !shown.length} onClick={() => act('POST', `${path}/keep`)}>{kept ? 'Projet retenu' : 'Retenir pour toute la maison'}</button>
        {shown.length > 0 && <a download href={`/api/projects/${p.id}/export/pdf?variant=${x.id}`}>Planches PDF</a>}
        <Remove question="Supprimer ce projet" onConfirm={() => act('DELETE', path)} />
      </div>
      {kept && <p className="hint">Le dossier pour la mairie reprend ce projet.</p>}
      <Remarks project={p} remarks={remarksOn(p, x.id)} />
    </article>
  )
}
