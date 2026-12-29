import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Picture } from '../../shared/types.ts'
import { src, type Uploading } from './api.ts'
import { Mark } from './Logo.tsx'

/** La photo et les onglets se voient en même temps. Sur un téléphone, ils sont l'un sous l'autre (même limite que dans styles.css). */
export const sideBySide = () => matchMedia('(min-width: 861px)').matches

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`

export function Photo({ projectId, pic, alt, full, className }: { projectId: string; pic: Picture; alt: string; full?: boolean; className?: string }) {
  return <img className={className} src={src(projectId, pic, full ? 'full' : 'thumb')} width={pic.width} height={pic.height} alt={alt} loading={full ? 'eager' : 'lazy'} draggable={false} />
}

/** Champ de texte enregistré tout seul, après une courte pause ou à la sortie du champ. */
export function AutoText({ label, hint, value, onSave, rows = 3, placeholder, suggestions, single }: {
  label: string
  hint?: string
  value: string
  onSave: (v: string) => void
  rows?: number
  placeholder?: string
  suggestions?: string[]
  single?: boolean
}) {
  const id = useId()
  const [text, setText] = useState(value)
  const saved = useRef(value)
  const latest = useRef(text)
  latest.current = text
  const save = useRef(onSave)
  save.current = onSave

  // Une valeur venue d'ailleurs ne remplace jamais une saisie en cours.
  useEffect(() => {
    if (latest.current === saved.current) setText(value)
    saved.current = value
  }, [value])

  const flush = () => {
    if (latest.current === saved.current) return
    saved.current = latest.current
    save.current(latest.current)
  }
  useEffect(() => {
    const t = setTimeout(flush, 700)
    return () => clearTimeout(t)
  }, [text])
  useEffect(() => () => flush(), [])

  const add = (s: string) => setText((t) => (t.trim() ? `${t.trim().replace(/[.,;]$/, '')}. ${s}` : s))
  const left = suggestions?.filter((s) => !text.includes(s)) ?? []
  const props = { id, value: text, placeholder, onBlur: flush, 'aria-describedby': hint ? `${id}-hint` : undefined, maxLength: single ? 80 : 2000 }

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      {single
        ? <input {...props} onChange={(e) => setText(e.target.value)} />
        : <textarea {...props} rows={rows} onChange={(e) => setText(e.target.value)} />}
      {left.length > 0 && (
        <div className="suggestions">
          {left.map((s) => <button type="button" key={s} onClick={() => add(s)}>{s}</button>)}
        </div>
      )}
    </div>
  )
}

/** Titre modifiable sur place. */
export function EditableTitle({ value, onSave, label, focus }: { value: string; onSave: (v: string) => void; label: string; focus?: boolean }) {
  const [text, setText] = useState(value)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => setText(value), [value])
  // Ce qui vient d'être créé attend son vrai nom : il suffit de l'écrire.
  useEffect(() => {
    if (!focus) return
    input.current?.scrollIntoView({ block: 'center' })
    input.current?.select()
  }, [focus])
  const commit = () => {
    const v = text.trim()
    if (!v) setText(value)
    else if (v !== value) onSave(v)
  }
  return (
    <input
      ref={input} className="title-input" aria-label={label} value={text} maxLength={80}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

/** Suppression en deux temps, sans fenêtre du navigateur. */
export function Remove({ onConfirm, children = 'Supprimer', question = 'Supprimer définitivement' }: { onConfirm: () => void; children?: ReactNode; question?: string }) {
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    if (!asking) return
    const t = setTimeout(() => setAsking(false), 5000)
    return () => clearTimeout(t)
  }, [asking])
  return asking
    ? <button type="button" className="quiet danger" onClick={() => { setAsking(false); onConfirm() }}>{question}</button>
    : <button type="button" className="quiet" onClick={() => setAsking(true)}>{children}</button>
}

export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-inner">
        <h2 id={id}>{title}</h2>
        <div className="dialog-body">{children}</div>
        <div className="dialog-foot">{footer}</div>
      </div>
    </dialog>
  )
}

const ACCEPT = 'image/*,.heic,.heif'
export const picturesIn = (list: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name))

/** Un bouton pour choisir des photos sur l'appareil. */
export function FileButton({ onFiles, uploading, children }: { onFiles: (f: File[]) => void; uploading: Uploading | null; children: ReactNode }) {
  return (
    <label className="button" aria-busy={!!uploading}>
      <input type="file" accept={ACCEPT} multiple disabled={!!uploading} onChange={(e) => { const files = picturesIn(e.target.files); e.target.value = ''; if (files.length) onFiles(files) }} />
      <span role="status">{uploading ? `Photo ${Math.min(uploading.done + 1, uploading.total)} sur ${uploading.total}` : children}</span>
    </label>
  )
}

export function Dropzone({ onFiles, uploading, children, compact }: { onFiles: (f: File[]) => void; uploading: Uploading | null; children: ReactNode; compact?: boolean }) {
  const [over, setOver] = useState(false)
  const take = (list: FileList | null) => {
    const files = picturesIn(list)
    if (files.length && !uploading) onFiles(files)
  }
  return (
    <label
      className={`dropzone${over ? ' over' : ''}${compact ? ' compact' : ''}`} aria-busy={!!uploading}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files) }}
    >
      <input type="file" accept={ACCEPT} multiple disabled={!!uploading} onChange={(e) => { take(e.target.files); e.target.value = '' }} />
      {uploading
        ? <span role="status">Ajout de la photo {Math.min(uploading.done + 1, uploading.total)} sur {uploading.total}<progress value={uploading.done} max={uploading.total} /></span>
        : <span>{children}</span>}
    </label>
  )
}

/** Temps écoulé depuis le début d'un travail Codex. */
export function useElapsed(startedAt?: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!startedAt) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [startedAt])
  return startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : 0
}

/** `onStop` : le bouton reste sous les yeux, avec le temps qui passe, même en plein écran. */
export function Working({ startedAt, label, expected = 60, onStop }: { startedAt?: number; label: string; expected?: number; onStop: () => Promise<unknown> }) {
  const s = useElapsed(startedAt)
  const [stopping, setStopping] = useState(false)
  const stop = async () => {
    setStopping(true)
    await onStop()
    setStopping(false)
  }
  const detail = !startedAt
    ? 'En attente de son tour'
    : s < expected ? `${s} s, il faut environ ${expected} s` : `${s} s, c'est plus long que d'habitude. Sans réponse, Aplomb arrêtera tout seul.`
  return (
    <div className="working" role="status">
      <Mark className="mark building" built={startedAt ? (s + 1) / expected : 0} />
      <p><strong>{label}</strong><span>{detail}</span></p>
      <button type="button" disabled={stopping} onClick={stop}>Annuler</button>
    </div>
  )
}
