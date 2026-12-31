import { useEffect, useId, useRef, useState } from 'react'
import type { View } from '../../shared/types.ts'
import { spotPng, type Spot } from './Spot.tsx'
import { sideBySide } from './ui.tsx'

/** Demander un changement avec une phrase, en entourant l'endroit sur la photo si on veut être précis. */
export function AskChange({ label, placeholder, hint, submit, where, examples = [], size, spot, busy, onDraw, onSubmit }: {
  label: string
  placeholder: string
  hint: string
  submit: string
  /** À quoi sert de montrer l'endroit. */
  where: string
  examples?: string[]
  /** La taille de la photo, en pixels. */
  size: { width: number; height: number }
  spot: Spot
  /** Aplomb travaille déjà sur cette photo : on peut écrire la suite, pas l'envoyer. */
  busy: boolean
  onDraw: () => void
  onSubmit: (form: FormData) => Promise<boolean>
}) {
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const { marks, setMarks, drawing } = spot
  // L'endroit est montré, il reste à dire quoi y changer. Sur un téléphone, le clavier cacherait la photo.
  useEffect(() => { if (marks.length && sideBySide()) box.current?.focus() }, [marks.length])

  const send = async () => {
    const form = new FormData()
    form.append('text', text)
    setSending(true)
    if (marks.length) form.append('area', new File([await spotPng(marks, size)], 'endroit.png', { type: 'image/png' }))
    const ok = await onSubmit(form)
    setSending(false)
    if (ok) { setText(''); spot.reset() }
  }

  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); send() }}>
      <div className={`spot${drawing || marks.length ? ' on' : ''}`} aria-live="polite">
        {marks.length > 0 ? (
          <>
            <p><strong>{marks.length > 1 ? `${marks.length} endroits entourés` : 'Endroit entouré'}</strong> Le reste de la photo ne bougera pas.</p>
            <div className="row">
              {!drawing && <button type="button" className="quiet" onClick={onDraw}>Le revoir</button>}
              {marks.length > 1 && <button type="button" className="quiet" onClick={() => setMarks(marks.slice(0, -1))}>Enlever le dernier</button>}
              <button type="button" className="quiet" onClick={() => { setMarks([]); onDraw() }}>{marks.length > 1 ? 'Tout effacer' : 'Recommencer'}</button>
            </div>
          </>
        ) : drawing ? (
          <>
            <p><strong>Entourez l'endroit sur la photo</strong> Faites-en le tour sans lâcher. Un fil ou une gouttière se suit d'un trait.</p>
            <button type="button" className="quiet" onClick={() => spot.setDrawing(false)}>Passer : Aplomb cherchera tout seul</button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={onDraw}><Lasso />Entourer l'endroit sur la photo</button>
            <p className="hint">{where}</p>
          </>
        )}
      </div>
      <div className="field">
        <div className="row between">
          <label htmlFor={id}>{label}</label>
          {examples.length > 0 && (
            <span className="move">
              <span>Exemples</span>
              <select aria-label="Partir d'un exemple" value="" onChange={(e) => { setText(e.target.value); box.current?.focus() }}>
                <option value="" disabled>Partir d'un exemple</option>
                {examples.map((s) => <option key={s}>{s}</option>)}
              </select>
            </span>
          )}
        </div>
        <textarea id={id} ref={box} rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus={sideBySide()} required maxLength={1000} placeholder={placeholder} />
      </div>
      <button type="submit" className="primary" disabled={sending || busy}>{submit}</button>
      <p className="hint">{hint}</p>
    </form>
  )
}

const Lasso = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path d="M7.500 16.200C4.600 15.200 3 13.300 3 11c0-3.900 4-7 9-7s9 3.100 9 7-4 7-9 7c-.9 0-1.700-.1-2.500-.3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="3.600 3.200" />
    <path d="M9.500 15.500c1.600 1.300 1 4.500-2 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
)

const RETOUCH = {
  label: 'Que faut-il changer ?',
  placeholder: 'Ex. : ouvre le volet de la fenêtre du haut à droite',
  examples: ['Enlève la voiture', 'Ouvre les volets', 'Enlève les pots de fleurs', 'Enlève les fils électriques', 'Mets un ciel bleu dégagé'],
  submit: 'Retoucher la photo',
  where: "Plus précis : le reste de la photo ne bougera pas. Sinon, Aplomb cherche l'endroit d'après votre phrase.",
}
export const retouchIn = ({ inside }: Pick<View, 'inside'>) => (inside ? {
  ...RETOUCH,
  placeholder: 'Ex. : enlève les cadres du mur du fond',
  examples: ['Enlève les cadres et les étagères', 'Enlève le canapé', 'Enlève les rideaux', 'Enlève les fils et les câbles', 'Peins le radiateur de la couleur du mur'],
} : RETOUCH)
