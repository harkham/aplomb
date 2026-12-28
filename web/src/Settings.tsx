import { useEffect, useState } from 'react'
import type { Quota, Settings as Saved } from '../../shared/types.ts'
import { call, useCodex } from './api.ts'
import { AutoText, Dialog } from './ui.tsx'

declare const __VERSION__: string
declare const __COMMIT__: string
const REPO = 'https://github.com/harkham/aplomb'

/** Le numéro à donner pour signaler un problème. Le commit distingue deux essais d'une même version. */
function Version() {
  return (
    <p className="version">
      <a href={`${REPO}/releases/tag/v${__VERSION__}`} target="_blank" rel="noreferrer" title="Ce qui change dans cette version">Aplomb {__VERSION__}</a>
      {__COMMIT__ && <> · <a href={`${REPO}/commit/${__COMMIT__}`} target="_blank" rel="noreferrer">{__COMMIT__.slice(0, 7)}</a></>}
    </p>
  )
}

const windowName = (minutes: number) => (minutes < 1440 ? `sur ${Math.round(minutes / 60)} heures` : `sur ${Math.round(minutes / 1440)} jours`)
const when = (t: number) => new Date(t).toLocaleString('fr-FR', t - Date.now() < 20 * 3600_000 ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'long', hour: '2-digit', minute: '2-digit' })

export function QuotaBars({ quota }: { quota: Quota }) {
  return (
    <ul className="quota">
      {quota.map((w) => (
        <li key={w.minutes} className={w.used >= 80 ? 'high' : ''}>
          <span>{w.used} % utilisés {windowName(w.minutes)}</span>
          <div className="gauge-bar"><i style={{ width: `${w.used}%` }} /></div>
          {w.resetsAt > 0 && <small>Remis à zéro {w.resetsAt - Date.now() < 20 * 3600_000 ? 'à' : ''} {when(w.resetsAt)}</small>}
        </li>
      ))}
    </ul>
  )
}

/** Le logo est réduit dans le navigateur : inutile d'enregistrer une image de plusieurs mégaoctets. */
async function readLogo(file: File): Promise<string> {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 600 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * k)
  canvas.height = Math.round(img.height * k)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

export function Settings({ onError, onClose }: { onError: (m: string) => void; onClose: () => void }) {
  const { info, refresh } = useCodex()
  const [saved, setSaved] = useState<Saved | null>(null)
  useEffect(() => {
    call<Saved>('GET', '/settings').then(setSaved, (e: Error) => onError(e.message))
    refresh()
  }, [])
  const save = (patch: { model?: string; company?: Partial<Saved['company']> }) =>
    call<Saved>('PATCH', '/settings', patch).then(setSaved, (e: Error) => onError(e.message))
  const chosen = (info?.models.find((m) => m.id === saved?.model) ?? info?.models[0])?.id

  return (
    <Dialog title="Réglages" onClose={onClose} footer={<button type="button" onClick={onClose}>Fermer</button>}>
      <section className="settings">
        <h3>Modèle Codex</h3>
        <p>Il lit vos consignes et les transmet au générateur d'images, qui reste le même. Un modèle économe suffit presque toujours.</p>
        {info?.quota && <QuotaBars quota={info.quota} />}
        {!info && <p className="hint" role="status">Lecture des modèles et du quota</p>}
        {info && !info.models.length && <p className="hint">La liste des modèles n'a pas pu être lue : Codex choisira lui-même.</p>}
        {saved && info && (
          <fieldset className="models">
            <legend className="sr">Modèle</legend>
            {info.models.map((m) => (
              <label key={m.id}>
                <input type="radio" name="model" checked={m.id === chosen} onChange={() => save({ model: m.id })} />
                <span><strong>{m.title}</strong> {m.name}<small>{m.hint}</small></span>
              </label>
            ))}
          </fieldset>
        )}
      </section>
      {saved && (
        <section className="settings">
          <h3>Votre entreprise</h3>
          <p>Facultatif. Ces informations figurent sur les planches PDF et sur la présentation envoyée au client.</p>
          <AutoText single label="Nom" value={saved.company.name} onSave={(name) => save({ company: { name } })} />
          <AutoText label="Adresse, téléphone, SIRET" rows={2} value={saved.company.contact} onSave={(contact) => save({ company: { contact } })} />
          <AutoText single label="E-mail" hint="Le client pourra vous écrire la version qu'il préfère, d'un clic." value={saved.company.email} onSave={(email) => save({ company: { email } })} />
          <div className="row logo">
            {saved.company.logo && <img src={saved.company.logo} alt="Logo" />}
            <label className="button">{saved.company.logo ? 'Changer le logo' : 'Ajouter un logo'}
              <input type="file" accept="image/*" onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) readLogo(file).then((logo) => save({ company: { logo } }), () => onError("Ce logo n'est pas une image lisible."))
              }} />
            </label>
            {saved.company.logo && <button type="button" className="quiet" onClick={() => save({ company: { logo: '' } })}>Retirer</button>}
          </div>
        </section>
      )}
      <Version />
    </Dialog>
  )
}
