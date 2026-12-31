import { useEffect, useId, useState, type ReactNode } from 'react'
import { PAINTS } from '../../shared/paints.ts'
import { adjust } from '../../shared/tint.ts'
import { isIndoor, ZONE_INFO, type Tint, type Zone } from '../../shared/types.ts'
import { currentColor, type Source } from './live.tsx'
import { MOST_TRIES, toggled } from './Tries.tsx'

/** Change la teinte d'une partie de la maison. L'image suit tout de suite : aucun appel à Codex. */
export function Nuancier({ zone, pan, tint, from, source, bare, laid, picking, tries, onTint, onPick, onTries, children }: {
  zone: Zone
  /** Le seul pan à repeindre. */
  pan?: number
  tint?: Tint
  /** La couleur à changer, touchée sur la photo. Absente : la principale. */
  from?: string
  source: Source
  /** Aucun matériau posé : c'est la photo d'aujourd'hui qui est repeinte. */
  bare: boolean
  /** Un papier peint ou un lambris est posé : voir `isLaid`. */
  laid: boolean
  picking: boolean
  onTint: (t: Tint | undefined) => void
  onPick: (on: boolean) => void
  /** Les couleurs qu'on compare. Absent : on n'en choisit qu'une. */
  tries?: Tint[]
  onTries: (t: Tint[] | undefined) => void
  /** Un petit aperçu, pour les écrans où la photo n'est plus visible à cet endroit. */
  children: ReactNode
}) {
  const id = useId()
  const [now, setNow] = useState<string | null>(null)
  // Les curseurs partent de la dernière couleur choisie, pas de la couleur déjà modifiée.
  const [start, setStart] = useState({ color: tint?.to ?? '#ffffff', name: tint?.name ?? '', light: 0, vivid: 0 })
  useEffect(() => {
    let alive = true
    currentColor(source, zone, from, pan).then((c) => alive && setNow(c), () => {})
    return () => { alive = false }
  }, [source.image, source.layer, zone, from, pan])

  const put = (color: string, name: string) => {
    if (tries) return onTries(toggled(tries, { to: color, name }))
    setStart({ color, name, light: 0, vivid: 0 })
    onTint({ to: color, name, from })
  }
  const slide = (next: Partial<typeof start>) => {
    const s = { ...start, ...next }
    setStart(s)
    const same = !s.light && !s.vivid
    onTint({ to: same ? s.color : adjust(s.color, s.light, s.vivid), name: same ? s.name : `${s.name.replace(/, ajusté$/, '')}, ajusté`, from })
  }
  const slider = (key: 'light' | 'vivid', label: string) => (
    <label key={key}>{label}
      <input type="range" min={-1} max={1} step={0.05} value={start[key]} onChange={(e) => slide({ [key]: Number(e.target.value) })} />
    </label>
  )

  return (
    <section className="nuancier" aria-labelledby={id}>
      <h2 id={id}>{isIndoor(zone) && zone !== 'plancher' && !laid ? 'Peindre' : 'Nuancier'}</h2>
      <p className="hint">{zone === 'menuiserie'
        ? 'La couleur change tout de suite, sans consommer de quota. Les vitres et les cadres d’une autre couleur ne bougent pas.'
        : zone === 'plancher'
          ? 'La teinte change tout de suite, sans consommer de quota. Les lames et les joints restent : pour un autre sol, posez un matériau.'
        : isIndoor(zone)
          ? laid
            ? 'La couleur du fond change tout de suite, sans consommer de quota. Les motifs et la lumière restent.'
            : !bare || zone !== 'interieur'
            ? 'La couleur change tout de suite, sans consommer de quota. La lumière et les ombres restent.'
            : 'La couleur change tout de suite, sans consommer de quota. Si l’ancien papier peint se devine dessous, posez d’abord « Peinture mate », plus bas : toutes les couleurs s’essaieront ensuite dessus.'
        : bare && (zone === 'mur' || zone === 'soubassement')
          ? "La couleur change tout de suite, sans consommer de quota. Pour un enduit, posez d'abord un matériau : ici, les pierres restent visibles."
          : 'La couleur change tout de suite, sans consommer de quota. Le relief et la lumière restent.'}</p>
      {children}
      <p className="row"><button type="button" className={tries ? '' : 'quiet'} onClick={() => onTries(tries ? undefined : tint && !tint.from ? [{ to: tint.to, name: tint.name }] : [])}>{tries ? 'Arrêter la comparaison' : 'Comparer plusieurs couleurs'}</button>
        {tries && <span className="hint">{tries.length === MOST_TRIES ? `${MOST_TRIES} au plus : touchez-en une pour l'enlever.` : 'Touchez les couleurs à comparer.'}</span>}</p>
      <div className="tones" role="group" aria-label={`Teinte ${ZONE_INFO[zone].of}`}>
        <button type="button" className="origin" aria-pressed={!tint && !tries} onClick={() => onTint(undefined)}><i style={{ background: now ?? 'transparent' }} />Couleur d'origine</button>
        {PAINTS[zone].map((x) => (
          <button type="button" key={x.color} className="tone" title={x.name} aria-label={x.name} aria-pressed={tries ? tries.some((t) => t.to === x.color) : tint?.to === x.color} style={{ background: x.color }} onClick={() => put(x.color, x.name)} />
        ))}
        <label className="origin other"><i />Une autre couleur
          <input type="color" value={tint?.to ?? now ?? '#ffffff'} onChange={(e) => put(e.target.value, e.target.value)} />
        </label>
      </div>
      {tint && !tries && (
        <>
          <p className="chosen-tone"><i style={{ background: tint.to }} /><strong>{tint.name}</strong></p>
          <div className="sliders">{slider('light', 'Plus clair')}{slider('vivid', 'Plus vif')}</div>
        </>
      )}
      {zone === 'menuiserie' && (
        <p className="row from">
          <button type="button" className="quiet" aria-pressed={picking} onClick={() => onPick(!picking)}>{picking ? 'Touchez la couleur à changer sur la photo' : 'Repeindre plutôt une autre couleur'}</button>
          {from && !picking && !tint && <span className="hint">Choisissez maintenant une teinte.</span>}
        </p>
      )}
      {tint && <p className="hint">Un écran ne montre jamais une teinte exacte : décidez sur un échantillon, {isIndoor(zone) ? 'dans la pièce, de jour et le soir' : 'dehors'}.</p>}
    </section>
  )
}
