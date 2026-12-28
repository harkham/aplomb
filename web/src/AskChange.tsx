import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Painter } from './Painter.tsx'

const SPOT = [{ code: 1, name: 'À changer', color: '#d6336c' }]

/** Demander un changement avec une phrase, en montrant l'endroit si on veut être précis. */
export function AskChange({ label, placeholder, hint, submit, where = 'Conseillé pour un petit détail : Aplomb le regarde de près.', suggestions = [], image, onSubmit }: {
  label: string
  placeholder: string
  hint: string
  submit: string
  /** À quoi sert de montrer l'endroit. */
  where?: string
  suggestions?: string[]
  image: { src: string; width: number; height: number }
  onSubmit: (form: FormData) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  const [spot, setSpot] = useState<Blob | null>(null)
  const [painting, setPainting] = useState(false)
  const [sending, setSending] = useState(false)
  // L'endroit marqué l'a été sur une image précise.
  useEffect(() => setSpot(null), [image.src])

  const send = async () => {
    const form = new FormData()
    form.append('text', text)
    if (spot) form.append('area', new File([spot], 'endroit.png', { type: 'image/png' }))
    setSending(true)
    const ok = await onSubmit(form)
    setSending(false)
    if (ok) { setText(''); setSpot(null) }
  }

  return (
    <form className="correct" onSubmit={(e) => { e.preventDefault(); send() }}>
      <label>{label}
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} autoFocus required maxLength={1000} placeholder={placeholder} />
      </label>
      {suggestions.length > 0 && (
        <div className="suggestions">{suggestions.map((s) => <button type="button" key={s} onClick={() => setText(s)}>{s}</button>)}</div>
      )}
      <div className="row">
        {spot
          ? <><span className="done">Endroit marqué, le reste ne bougera pas</span><button type="button" className="quiet" onClick={() => setPainting(true)}>Le refaire</button><button type="button" className="quiet" onClick={() => setSpot(null)}>L'enlever</button></>
          : <><button type="button" onClick={() => setPainting(true)}>Montrer l'endroit sur la photo</button><span className="hint">{where}</span></>}
      </div>
      <div className="row"><button type="submit" className="primary" disabled={sending}>{submit}</button><span className="hint">{hint}</span></div>
      {/* Hors de la page : le formulaire peut se trouver sur un fond sombre, dont la fenêtre hériterait. */}
      {painting && createPortal(
        <Painter title="Où faut-il changer ?" {...image} paints={SPOT} tools={['pinceau', 'contour', 'main']} erase="Gomme" submit="Garder cet endroit"
          onSave={async (png) => { setSpot(png); return true }} onClose={() => setPainting(false)} />,
        document.body,
      )}
    </form>
  )
}

export const RETOUCH = {
  label: 'Que faut-il changer sur la photo ?',
  placeholder: 'Ex. : ouvre le volet de la fenêtre du haut à droite',
  suggestions: ['Enlève la voiture', 'Ouvre les volets', 'Enlève les pots de fleurs', 'Enlève les fils électriques', 'Mets un ciel bleu dégagé'],
  submit: 'Retoucher la photo',
  where: "Facultatif : sinon, Aplomb cherche l'endroit d'après votre phrase.",
}
