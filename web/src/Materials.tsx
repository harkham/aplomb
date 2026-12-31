import { useEffect, useState } from 'react'
import { rateText, usualPrice } from '../../shared/prices.ts'
import { meters, SURFACES, ZONE_INFO, type Material, type Picture, type Project, type Surface } from '../../shared/types.ts'
import { SAMPLE, seenAs } from '../../shared/catalog.ts'
import { useUpload, type Act } from './api.ts'
import { Catalogue } from './Catalogue.tsx'
import { CutOut } from './Placer.tsx'
import { AutoText, Dropzone, EditableTitle, Photo, Remove } from './ui.tsx'

export function Materials({ project: p, act }: { project: Project; act: Act }) {
  const [adding, setAdding] = useState<Surface | null>(null)
  const used = SURFACES.filter((s) => p.materials.some((m) => m.surface === s))

  return (
    <div className="materials">
      <section>
        <div className="section-head">
          <h1>Les matériaux à essayer</h1>
          <p>Enduit, ardoise, tuile, peinture des volets, pavés, porte de garage, papier peint… Déposez une photo du produit (échantillon, gros plan, autre maison), ou prenez un modèle du catalogue.</p>
          <div className="row">
            {SURFACES.map((s) => (
              <button type="button" key={s} onClick={() => setAdding(s)}><i className="swatch" style={{ background: ZONE_INFO[s].color }} />{s === 'element' ? 'Ajouter une porte, une fenêtre…' : `Ajouter pour ${ZONE_INFO[s].the}`}</button>
            ))}
          </div>
        </div>
        {used.map((s) => (
          <section key={s} className="surface">
            <h2><i className="swatch" style={{ background: ZONE_INFO[s].color }} />{ZONE_INFO[s].name}</h2>
            {p.materials.filter((m) => m.surface === s).map((m) => <MaterialCard key={m.id} project={p} material={m} act={act} />)}
          </section>
        ))}
      </section>
      <aside className="brief">
        <h2>Consignes pour toute la maison</h2>
        {p.views.some((v) => v.inside) && <p className="hint">Elles valent pour le dehors. Celles d'une pièce s'écrivent dans Modifier, sous « Précisions ».</p>}
        <AutoText
          label="Que faut-il remplacer, et où ?" value={p.brief.replace} rows={4}
          hint="Facultatif : les zones de chaque photo délimitent déjà les parties à changer."
          placeholder="Ex. : l'enduit s'arrête à 20 cm du sol"
          suggestions={['Toute la pierre apparente des murs', 'Laisser 20 cm sans enduit en bas des murs']}
          onSave={(replace) => act('PATCH', '', { replace })}
        />
        <AutoText
          label="Que faut-il garder tel quel ?" value={p.brief.keep} rows={4}
          placeholder="Ex. : les encadrements en granit et les pierres d'angle"
          suggestions={["Les encadrements en granit et les pierres d'angle", 'Les plantes grimpantes', 'Les portes bleues']}
          onSave={(keep) => act('PATCH', '', { keep })}
        />
        {p.views.length > 0 && p.materials.length > 0 && <a className="button primary next" href={`#/${p.id}/rendus`}>Modifier les photos</a>}
        {!p.photos.length && p.materials.length > 0 && <p className="hint">Il manque encore <a href={`#/${p.id}/maison`}>les photos de la maison</a>.</p>}
      </aside>
      {adding && <Catalogue project={p} surface={adding} act={act} onClose={() => setAdding(null)} />}
    </div>
  )
}

/** Un nom qui ne correspond pas à la photo : on le signale, sans jamais le changer tout seul. */
export function Seen({ material: m, act }: { material: Material; act: Act }) {
  const seen = seenAs(m)
  return seen ? (
    <p className="hint seen">Sur la photo, Aplomb voit : {seen}. <button type="button" className="quiet" onClick={() => act('PATCH', `/materials/${m.id}`, { name: seen })}>Utiliser ce nom</button></p>
  ) : null
}

function MaterialCard({ project: p, material: m, act }: { project: Project; material: Material; act: Act }) {
  const { uploading, upload } = useUpload(act)
  const [cutting, setCutting] = useState<Picture | null>(null)
  const path = `/materials/${m.id}`
  const usual = usualPrice(m)
  return (
    <article className="material">
      <div className="material-photos">
        {m.photos.map((x) => (
          <figure key={x.id} className={x.cutout ? 'cutout' : ''}>
            <Photo projectId={p.id} pic={x} alt={`${m.name}, ${x.name}`} />
            {m.size && (x.cutout ? <span className="hint">Modèle détouré</span> : <button type="button" className="quiet" onClick={() => setCutting(x)}>Détourer</button>)}
            <Remove question="Confirmer" onConfirm={() => act('DELETE', `${path}/photos/${x.id}`)}>Retirer</Remove>
          </figure>
        ))}
        <Dropzone compact={m.photos.length > 0} uploading={uploading} onFiles={(f) => upload(`${path}/photos`, f)}>
          <strong>{!m.photos.length ? 'Déposez les photos de ce produit' : m.photos.some((x) => x.name === SAMPLE) ? 'Mettre votre photo à la place' : 'Ajouter une photo'}</strong>
        </Dropzone>
      </div>
      <div className="material-text">
        <EditableTitle label="Nom du matériau" value={m.name} onSave={(name) => act('PATCH', path, { name })} />
        <Seen material={m} act={act} />
        {m.size && (
          <div className="pair">
            <Figure label="Largeur, en m" value={m.size.w} onSave={(w) => w && act('PATCH', path, { w })} />
            <Figure label="Hauteur, en m" value={m.size.h} onSave={(h) => h && act('PATCH', path, { h })} />
          </div>
        )}
        <AutoText
          label={m.size ? 'Détails du modèle' : 'Détails de pose'} value={m.notes} rows={3}
          placeholder={m.size ? 'Ex. : bois peint en bleu, ouverture à deux vantaux, référence du fournisseur' : m.surface === 'interieur' ? 'Ex. : un motif fait 32 cm de haut, bande de 10 cm laissée blanche sous le plafond, référence du magasin' : "Ex. : teinte sable, joints larges, bande lisse de 40 cm sous la gouttière, référence du fournisseur"}
          onSave={(notes) => act('PATCH', path, { notes })}
        />
        {m.surface !== 'sol' && <Figure label={m.size ? 'Prix posé, en euros' : 'Prix posé, en euros par m²'} value={m.price} optional onSave={(price) => act('PATCH', path, { price })}
          hint={m.price ? '' : usual ? `Vide : prix courant, ${rateText(usual, m.size ? '' : '/m²')}.` : 'Aucun prix courant fiable : demandez un devis.'} />}
        {m.size
          ? <Remove question="Supprimer de la liste" onConfirm={() => act('DELETE', path)}>Supprimer cet élément</Remove>
          : <Remove question="Supprimer le matériau et ses rendus" onConfirm={() => act('DELETE', path)}>Supprimer ce matériau</Remove>}
      </div>
      {cutting && <CutOut projectId={p.id} material={m} photo={cutting} act={act} onClose={() => setCutting(null)} />}
    </article>
  )
}

function Figure({ label, value, optional, hint, onSave }: { label: string; value: number | null; optional?: boolean; hint?: string; onSave: (v: number | null) => void }) {
  const shown = value === null ? '' : optional ? String(value).replace('.', ',') : meters(value)
  const [text, setText] = useState(shown)
  useEffect(() => setText(shown), [shown])
  const commit = () => {
    const n = Number(text.replace(',', '.'))
    const next = text.trim() && n > 0 ? n : null
    if (next !== value) onSave(next)
    if (!next && !optional) setText(shown)
  }
  return (
    <label className="price">{label}
      <input value={text} inputMode="decimal" placeholder={optional ? 'Facultatif' : ''} onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 8))} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}
