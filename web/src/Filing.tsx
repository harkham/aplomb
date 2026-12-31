import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { describe, describedAs, filedMaterials, filedScenes, isGuarded, landArea, needsPlan, newFiling, outdated, parcelName, piecesOf, type Line, type Outdated, type Piece } from '../../shared/filing.ts'
import { scaled, type Quad } from '../../shared/plan.ts'
import { layerOf, mainAngle, placeName, rootOf, ZONE_INFO, type Filing as Dossier, type Picture, type Project, type Scene, type Spot, type View } from '../../shared/types.ts'
import { knownSizes, referenceOf, wallOf } from '../../shared/wall.ts'
import { call, montage, src, useUpload, type Act } from './api.ts'
import { loadCodes } from './mask.ts'
import { Seen } from './Materials.tsx'
import { QuadStage } from './QuadStage.tsx'
import { Mini } from './Same.tsx'
import { AutoText, Dialog, Dropzone, EditableTitle, Photo, plural } from './ui.tsx'

// La carte ne se charge que si l'on ouvre cette page.
const LandMap = lazy(() => import('./LandMap.tsx'))

const FORM = 'https://www.service-public.gouv.fr/particuliers/vosdroits/R2028'
const ONLINE = 'https://www.service-public.gouv.fr/particuliers/vosdroits/R52221'
const square = (m2: number) => `${m2.toLocaleString('fr-FR')} m²`

/** Le dossier de déclaration préalable : tout ce que la mairie demande avant de changer une façade. */
export function Filing({ project: p, act }: { project: Project; act: Act }) {
  const f = p.filing ?? newFiling()
  const save = (patch: Partial<Dossier>) => act('PATCH', '/filing', patch)
  const plans = filedScenes(p).filter((x) => needsPlan(x.scene))
  const late = outdated(p)
  // Déclarer une autre photo peut faire perdre ce que montre la première : cela se décide côté par côté.
  const simple = late.filter((x) => !(x.gone.length && isElsewhere(x)))
  const materials = filedMaterials(p)

  return (
    <div className="filing">
      <section>
        <div className="section-head">
          <h1>Le dossier pour la mairie</h1>
          <p>Créer une ouverture, changer la toiture ou l'aspect d'une façade demande en général une <strong>déclaration préalable</strong>, à déposer avant les travaux. Cette page prépare les pièces à joindre au formulaire.</p>
        </div>

        <section className="filing-part" id="travaux">
          <h2>Les travaux à déclarer</h2>
          <p className="hint">Un dossier montre un seul projet : une version par côté de la maison. Vos photos peuvent changer ensuite : le dossier garde la version choisie ici.</p>
          {simple.length > 1 && <div className="row"><button type="button" className="primary" onClick={async () => { for (const x of simple) if (!(await declare(act, x))) return }}>Mettre à jour les {simple.length} côtés qui ont changé</button></div>}
          {p.views.filter((v) => !v.inside && (!v.loose || p.scenes.some((s) => s.viewId === v.id))).map((v) => <Declared key={v.id} project={p} view={v} late={late.find((x) => x.view.id === v.id)} act={act} onChoose={(id) => save({ scenes: { ...f.scenes, [v.id]: id } })} />)}
        </section>

        {materials.length > 0 && (
          <section className="filing-part">
            <h2>Les matériaux du dossier</h2>
            <p className="hint">La mairie lira ces noms et ces détails : ils doivent dire ce que vous poserez vraiment.</p>
            {materials.map((m) => (
              <article className="filed" key={m.id}>
                {m.photos[0] ? <Photo projectId={p.id} pic={m.photos[0]} alt="" /> : <span className="nophoto" />}
                <div>
                  <EditableTitle label="Nom du matériau" value={m.name} onSave={(name) => act('PATCH', `/materials/${m.id}`, { name })} />
                  <Seen material={m} act={act} />
                  {!m.seen && describedAs(p, m) && <p className="hint">Description de l'image obtenue : « {describedAs(p, m)} ». Vérifiez que le nom va avec.</p>}
                  <AutoText label="Teinte, finition, référence" rows={2} value={m.notes} placeholder="Ex. : gris ardoise mat RAL 7015, référence du fournisseur" onSave={(notes) => act('PATCH', `/materials/${m.id}`, { notes })} />
                </div>
              </article>
            ))}
          </section>
        )}

        <Land filing={f} act={act} save={save} />

        <section className="filing-part">
          <h2>Les photos du terrain</h2>
          <p className="hint">Prises aujourd'hui, avant les travaux. L'endroit d'où elles sont prises doit figurer sur le plan : {f.place ? 'faites glisser leur repère sur la carte.' : 'il se placera sur la carte.'}</p>
          <div className="shots">
            <ShotCard project={p} filing={f} which="near" title="De près" text="La maison et ses abords immédiats." act={act} />
            <ShotCard project={p} filing={f} which="far" title="De loin" text="La maison dans le paysage, depuis la route ou un chemin." act={act} />
          </div>
          {!f.far && <AutoText label="Aucune photo de loin possible ? Expliquez pourquoi" rows={2} value={f.noFar} placeholder="Ex. : la maison est entourée de haies et n'est visible d'aucune route" onSave={(noFar) => save({ noFar })} />}
        </section>

        {plans.length > 0 && (
          <section className="filing-part">
            <h2>Les façades à l'échelle</h2>
            <p className="hint">La photo est redressée comme sur un plan. Les murs doivent être bien droits : sinon, corrigez les quatre coins.</p>
            {plans.map(({ view, scene }) => <Straight key={scene.id} project={p} filing={f} view={view} scene={scene} act={act} />)}
          </section>
        )}

        <section className="filing-part">
          <h2>Le texte</h2>
          <AutoText single label="Nom du déclarant" hint="La personne qui signe le formulaire. Il figure en bas de chaque page." value={f.owner} onSave={(owner) => save({ owner })} />
          <Summary value={f.summary} auto={describe(p)} onSave={(summary) => save({ summary })} />
          {isGuarded(f) && (
            <AutoText label="Comment les travaux seront faits" rows={4} value={f.execution} hint="Pour la notice des matériaux, demandée en secteur protégé. Votre artisan peut vous dicter ce passage."
              placeholder="Ex. : piquetage des anciens joints, enduit à la chaux en deux passes, finition brossée" onSave={(execution) => save({ execution })} />
          )}
        </section>
      </section>

      <Pieces project={p} filing={f} late={late} />
    </div>
  )
}

/** La photo à déclarer n'est pas celle que montre déjà le dossier. */
const isElsewhere = ({ scene, angle }: Outdated) => !!scene && rootOf(scene.base) !== angle.root
const declare = (act: Act, { angle }: Outdated) => act('POST', '/scenes', { photoId: angle.root, declare: true })
const lineText = (x: Line) => `${x.zone === 'element' ? '' : `${placeName(x)} : `}${x.name}`

/** Les photos ont changé depuis : on montre l'écart, et c'est l'utilisateur qui décide. */
function Late({ project: p, late, act }: { project: Project; late: Outdated; act: Act }) {
  const { angle, scene, missing, gone } = late
  const elsewhere = isElsewhere(late)
  return (
    <div className="notice outdated">
      <Mini project={p} angle={angle} />
      <div>
        <strong>{!scene ? "Rien n'est encore déclaré pour ce côté. La photo montre :" : missing.length ? (elsewhere ? 'Une autre photo montre aussi, sans que le dossier le dise :' : 'La photo a changé. Le dossier ne dit pas encore :')
          : gone.length ? 'La photo ne montre plus tout ce que le dossier déclare.' : "L'image a changé : le dossier montre encore l'ancienne."}</strong>
        {missing.length > 0 && <ul>{missing.map((x) => <li key={lineText(x)}><i className="swatch" style={{ background: ZONE_INFO[x.zone].color }} />{lineText(x)}</li>)}</ul>}
        {gone.length > 0 && <p className="hint">{elsewhere ? 'Cette photo ne montre pas' : 'La photo ne montre plus'} : {gone.map(lineText).join(', ')}.{elsewhere && " Le dossier n'a qu'une photo par côté : pour tout déclarer, faites d'abord tous ces changements sur la même."}</p>}
        <div className="row">
          <button type="button" onClick={() => declare(act, late)}>{!scene ? 'Déclarer ces changements' : elsewhere ? 'Déclarer plutôt cette photo' : 'Mettre à jour'}</button>
          <a href={`#/${p.id}/rendus/${angle.root}`}>Ouvrir la photo</a>
        </div>
      </div>
    </div>
  )
}

/** Un côté de la maison, et la version retenue qu'on en déclare. */
function Declared({ project: p, view: v, late, act, onChoose }: { project: Project; view: View; late?: Outdated; act: Act; onChoose: (sceneId: string) => void }) {
  const mine = p.scenes.filter((s) => s.viewId === v.id)
  const chosen = filedScenes(p).find((x) => x.view.id === v.id)?.scene
  const main = mainAngle(p, v)
  return (
    <article className="declared">
      <h3>{v.name}</h3>
      {mine.length > 0 && (
        <ul className="thumbs pick">
          {mine.map((s) => (
            <li key={s.id}>
              <button type="button" aria-pressed={s === chosen} onClick={() => onChoose(s.id)}><img src={montage(p, v, s.base, s, 'mini')} alt="" loading="lazy" /></button>
              <span>{s.name}</span>
            </li>
          ))}
          <li><button type="button" className="leave-out" aria-pressed={!chosen} onClick={() => onChoose('')}>Ne pas déclarer</button></li>
        </ul>
      )}
      {late ? <Late project={p} late={late} act={act} />
        : !mine.length && <p className="hint">Aucun changement prévu.{main && <> <a href={`#/${p.id}/rendus/${main.root}`}>Modifier une photo</a></>}</p>}
    </article>
  )
}

function Land({ filing: f, act, save }: { filing: Dossier; act: Act; save: (patch: Partial<Dossier>) => void }) {
  const [query, setQuery] = useState(f.address)
  const [found, setFound] = useState<(Spot & { label: string; precise: boolean })[] | null>(null)
  const [message, setMessage] = useState('')
  const [center, setCenter] = useState<Spot>()
  const [busy, setBusy] = useState(false)

  const working = async (job: () => Promise<unknown>) => {
    setBusy(true)
    setMessage('')
    await job()
    setBusy(false)
  }
  const search = (e: FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    working(() => call<typeof found>('GET', `/addresses?q=${encodeURIComponent(query)}`).then((list) => {
      setFound(list)
      if (!list?.length) setMessage('Adresse introuvable. Essayez avec le nom du lieu-dit et de la commune, ou cherchez la maison sur la carte.')
    }, (err: Error) => setMessage(err.message)))
  }
  const take = (s: Spot & { label: string; precise: boolean }) => {
    setFound(null)
    setQuery(s.label)
    setCenter({ lon: s.lon, lat: s.lat })
    working(() => act('POST', '/filing/place', { lon: s.lon, lat: s.lat, address: s.label }))
    if (!s.precise) setMessage("Cette adresse n'a pas de numéro précis : faites glisser le repère sur la maison.")
  }

  return (
    <section className="filing-part">
      <h2>Le terrain</h2>
      <form className="row address" onSubmit={search}>
        <input aria-label="Adresse du terrain" value={query} maxLength={200} placeholder="Numéro et rue, ou lieu-dit, puis commune" onChange={(e) => setQuery(e.target.value)} onBlur={() => f.place && query.trim() !== f.address && save({ address: query.trim() })} />
        <button type="submit" className={f.place ? '' : 'primary'} disabled={busy || !query.trim()}>Trouver</button>
      </form>
      {found && found.length > 0 && (
        <ul className="found">{found.map((s) => <li key={`${s.lon} ${s.lat} ${s.label}`}><button type="button" onClick={() => take(s)}>{s.label}</button></li>)}</ul>
      )}
      {message && <p className="notice" role="status">{message}</p>}
      <Suspense fallback={<div className="land"><div className="land-map" /></div>}>
        <LandMap filing={f} center={center}
          onPlace={(s) => working(() => act('POST', '/filing/place', s))}
          onParcel={(s) => working(() => act('POST', '/filing/parcels', s))}
          onShot={(which, s) => act('PATCH', `/filing/shots/${which}`, s)} />
      </Suspense>
      <p className="hint" role="status">{busy ? 'Lecture du cadastre' : f.place
        ? 'Faites glisser les repères pour les déplacer. Touchez une parcelle pour l\'ajouter ou la retirer : le terrain comprend souvent plusieurs parcelles.'
        : 'Cherchez l\'adresse, ou zoomez sur la carte et touchez la maison.'}</p>
      {f.parcels.length > 0 && (
        <p><strong>{plural(f.parcels.length, 'parcelle')} : </strong>{f.parcels.map((x) => `${parcelName(x)} (${square(x.area)})`).join(', ')}{f.parcels.length > 1 && `. En tout : ${square(landArea(f))}`}</p>
      )}
      {f.place && (
        <fieldset className="guarded">
          <legend>Le terrain est-il en secteur protégé (abords d'un monument, site classé) ?</legend>
          <p className={f.alerts?.length ? 'notice' : 'hint'}>{f.alerts?.length
            ? `Le Géoportail de l'urbanisme signale : ${f.alerts.join(', ').toLowerCase()}. L'architecte des Bâtiments de France peut devoir donner son avis : comptez un délai plus long, et joignez la notice des matériaux.`
            : "Le Géoportail de l'urbanisme ne signale rien ici, mais il est parfois incomplet : posez la question à la mairie."}</p>
          <div className="row">
            {([[true, 'Oui'], [false, 'Non'], [null, 'Je ne sais pas encore']] as const).map(([v, label]) => (
              <label key={label}><input type="radio" name="guarded" checked={f.guarded === v} onChange={() => save({ guarded: v })} />{label}</label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="hint">L'adresse et la position sont envoyées à l'IGN, le service public des cartes. Vos photos ne le sont pas.</p>
    </section>
  )
}

function ShotCard({ project: p, filing: f, which, title, text, act }: { project: Project; filing: Dossier; which: 'near' | 'far'; title: string; text: string; act: Act }) {
  const [picking, setPicking] = useState(false)
  const { uploading, upload } = useUpload(act)
  const shot = f[which]
  const path = `/filing/shots/${which}`
  const choose = async (x: Picture) => {
    if (await act('PATCH', path, { photoId: x.id })) setPicking(false)
  }
  return (
    <article className="shot">
      <h3>{title}</h3>
      <p className="hint">{text}</p>
      {shot && <Photo projectId={p.id} pic={shot.picture} alt={title} />}
      <div className="row">
        <button type="button" onClick={() => setPicking(true)}>{shot ? 'Changer' : 'Choisir une photo'}</button>
        {shot && <button type="button" className="quiet" onClick={() => act('DELETE', path)}>Retirer</button>}
      </div>
      {shot && !shot.from && <p className="hint high">{f.place ? 'Faites glisser son repère sur la carte.' : 'Placez d\'abord la maison sur la carte.'}</p>}
      {picking && (
        <Dialog title={`Photo du terrain, ${title.toLowerCase()}`} onClose={() => setPicking(false)} footer={<button type="button" onClick={() => setPicking(false)}>Fermer</button>}>
          <Dropzone compact uploading={uploading} onFiles={(files) => upload(path, files.slice(0, 1)).then(() => setPicking(false))}><strong>Ajouter une autre photo</strong></Dropzone>
          <ul className="thumbs pick big">
            {p.photos.map((x) => (
              <li key={x.id}><button type="button" aria-pressed={x.id === shot?.picture.id} aria-label={x.name} onClick={() => choose(x)}><Photo projectId={p.id} pic={x} alt="" /></button></li>
            ))}
          </ul>
        </Dialog>
      )}
    </article>
  )
}

/** La façade redressée, telle qu'elle sera imprimée, et la correction de ses coins. */
function Straight({ project: p, filing: f, view, scene, act }: { project: Project; filing: Dossier; view: View; scene: Scene; act: Act }) {
  const { base } = scene
  const root = rootOf(base)
  const [quad, setQuad] = useState<Quad | null>(null)
  const [failed, setFailed] = useState(false)
  const [sending, setSending] = useState(false)
  const corrected = f.walls[root]
  const layer = layerOf(view, base)
  // L'adresse change avec tout ce dont l'image dépend : le navigateur peut la garder.
  const url = `/files/${p.id}/redressee/${scene.id}?v=${encodeURIComponent([layer?.file, JSON.stringify(corrected ?? ''), JSON.stringify(view.works[root]?.gauge ?? '')].join())}`
  useEffect(() => setFailed(false), [url])

  const open = async () => {
    const k = Math.min(1, 1000 / base.width)
    const [width, height] = [Math.round(base.width * k), Math.round(base.height * k)]
    const codes = { width, height, codes: layer?.file ? await loadCodes(`/files/${p.id}/${layer.file}`, width, height) : new Uint8Array(width * height) }
    const ref = referenceOf(codes, knownSizes(view, base, layer))
    if (ref) setQuad(scaled(corrected ?? wallOf(codes, ref).quad, base.width, base.height))
  }
  const send = async (next: Quad | null) => {
    setSending(true)
    const ok = await act('PUT', `/filing/walls/${root}`, { quad: next && scaled(next, 1 / base.width, 1 / base.height) })
    setSending(false)
    if (ok) setQuad(null)
  }

  return (
    <article className="straight">
      <h3>{view.name}</h3>
      {failed
        ? <p className="notice">Aucune dimension n'est connue sur cette façade : le plan sera sans échelle. Pour la donner, ouvrez la photo dans Modifier, puis « Zones », et tracez une longueur avec « Mesurer ».</p>
        : (
          <>
            <img src={url} alt={`${view.name}, photo redressée`} onError={() => setFailed(true)} />
            <div className="row">
              <button type="button" onClick={open}>Corriger les coins</button>
              {corrected && <button type="button" className="quiet" disabled={sending} onClick={() => send(null)}>Revenir au calcul automatique</button>}
            </div>
          </>
        )}
      {quad && (
        <QuadStage title={`Redresser « ${view.name} »`} src={src(p.id, base, 'full')} width={base.width} height={base.height} quad={quad} onChange={setQuad} onClose={() => setQuad(null)}
          footer={<><button type="button" onClick={() => setQuad(null)}>Fermer</button><button type="button" className="primary" disabled={sending} onClick={() => send(quad)}>Garder ces coins</button></>}>
          <section className="step">
            <h3>Les quatre coins du mur</h3>
            <p className="hint">Placez les deux ronds du haut le long de la gouttière, et ceux du bas au pied du mur. Le cadre doit rester sur un seul mur, le plus large possible.</p>
            <p className="hint">Les dimensions viennent de l'élément ajouté : elles se recalculent toutes seules.</p>
          </section>
        </QuadStage>
      )}
    </article>
  )
}

/** Tant qu'on n'y touche pas, le texte suit les versions choisies. */
function Summary({ value, auto, onSave }: { value: string; auto: string; onSave: (v: string) => void }) {
  return (
    <div className="field">
      <AutoText key={value ? 'libre' : auto} label="Courte description des travaux" rows={5} value={value || auto} onSave={(v) => onSave(v.trim() === auto.trim() ? '' : v)}
        hint="Elle est à recopier dans le formulaire. Précisez ce que les images ne disent pas : ouverture créée ou remplacée, teintes, isolation." />
      {value && auto && <div className="row"><button type="button" className="quiet" onClick={() => onSave('')}>Reprendre le texte automatique</button></div>}
    </div>
  )
}

const STATUS = { ready: 'Prête', missing: 'À compléter', skip: 'Pas demandée' }

function Pieces({ project: p, filing: f, late }: { project: Project; filing: Dossier; late: Outdated[] }) {
  const pieces = piecesOf(p)
  const wanted = pieces.filter((x) => x.status !== 'skip')
  const ready = wanted.filter((x) => x.status === 'ready')
  const [copied, setCopied] = useState(false)
  const url = `/api/projects/${p.id}/filing`
  const notes = [
    f.address && `Terrain : ${f.address}`,
    ...f.parcels.map((x) => `Parcelle : préfixe ${x.prefix}, section ${x.section}, numéro ${x.number}, ${square(x.area)}`),
    f.parcels.length > 1 && `Superficie totale : ${square(landArea(f))}`,
    'Nature des travaux : travaux sur une construction existante',
    (f.summary.trim() || describe(p)) && `Description :\n${f.summary.trim() || describe(p)}`,
  ].filter(Boolean).join('\n')
  const copy = () => navigator.clipboard.writeText(notes).then(() => {
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  })
  const row = (x: Piece) => (
    <li key={x.code} className={x.status}>
      <b>{x.code}</b>
      <p><strong>{x.title}</strong><span>{x.note}</span></p>
      {x.status === 'ready' ? <a href={`${url}/pdf?piece=${x.code}`} target="_blank" rel="noreferrer" aria-label={`Voir ${x.title}`}>Voir</a> : <small>{STATUS[x.status]}</small>}
    </li>
  )
  return (
    <aside className="pieces">
      <h2>Les pièces à joindre</h2>
      <p className="hint" role="status">{ready.length === wanted.length ? (late.length ? 'Toutes les pièces sont là, mais vos photos ont changé.' : 'Tout est prêt.') : `${ready.length} sur ${wanted.length} prêtes.`}</p>
      <ul>{wanted.map(row)}</ul>
      {late.length > 0 && (
        <div className="notice">
          <p>Vos photos montrent des changements que le dossier n'a pas : {late.map((x) => x.view.name).join(', ')}.</p>
          <button type="button" onClick={() => document.getElementById('travaux')?.scrollIntoView({ behavior: 'smooth' })}>Vérifier</button>
        </div>
      )}
      {ready.length
        ? <><a className="button primary" href={`${url}/zip`} download>Télécharger le dossier</a><p className="hint">Un ZIP avec un PDF par pièce, pour un dépôt en ligne, et le dossier complet à imprimer en A4.</p></>
        : <button type="button" className="primary" disabled>Télécharger le dossier</button>}
      <details>
        <summary>Pièces inutiles pour ces travaux</summary>
        <ul>{pieces.filter((x) => x.status === 'skip').map(row)}</ul>
      </details>

      <h2>Le formulaire</h2>
      <p>Il se remplit à part : <a href={FORM} target="_blank" rel="noreferrer">Cerfa 16702 sur Service Public</a>, ou <a href={ONLINE} target="_blank" rel="noreferrer">demande en ligne</a> si votre commune l'accepte.</p>
      <button type="button" onClick={copy}>{copied ? 'Copié' : 'Copier les réponses à y reporter'}</button>
      <p className="hint">Sur papier, il faut {isGuarded(f) ? 'trois' : 'deux'} dossiers complets, plus deux plans de situation.</p>

      <div className="notice">
        <strong>Avant de déposer</strong>
        <ul className="bullets">
          <li>Montrez le dossier au service urbanisme de la mairie : c'est gratuit, et il connaît les règles de votre commune.</li>
          <li>Si une grange ou une dépendance devient en même temps un logement, il faut un permis de construire.</li>
          <li>Pour percer un mur en pierre, faites valider le linteau par un professionnel.</li>
        </ul>
      </div>
    </aside>
  )
}
