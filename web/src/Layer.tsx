import { useEffect, useRef, useState } from 'react'
import { areaOf, isBusy, layerOf, roundArea, ZONE_INFO, zoneCode, ZONES, type Angle, type Layer, type Picture, type Project, type Scale } from '../../shared/types.ts'
import { src, type Act } from './api.ts'
import { loadCodes, tint } from './mask.ts'
import { Painter, type Tool } from './Painter.tsx'
import { Remove } from './ui.tsx'

const COLORS = Object.fromEntries(ZONES.map((z) => [zoneCode(z), ZONE_INFO[z].color]))
const PAINTS = ZONES.map((z) => ({ code: zoneCode(z), name: ZONE_INFO[z].name, color: ZONE_INFO[z].color }))

/** Les zones en couleurs, posées sur la photo. */
export function Tint({ projectId, layer, pic }: { projectId: string; layer: Layer; pic: Picture }) {
  const ref = useRef<HTMLCanvasElement>(null)
  // La moitié de la taille suffit pour un aperçu.
  const [w, h] = [Math.round(pic.width / 2), Math.round(pic.height / 2)]
  useEffect(() => {
    let alive = true
    loadCodes(`/files/${projectId}/${layer.file}`, w, h).then((codes) => {
      const ctx = alive && ref.current?.getContext('2d')
      if (ctx) tint(ctx, codes, COLORS)
    }, () => {})
    return () => { alive = false }
  }, [projectId, layer.file, w, h])
  return <canvas ref={ref} className="tint" width={w} height={h} aria-hidden="true" />
}

const areas = (layer: Layer, base: Picture) =>
  ZONES.flatMap((z) => {
    const m2 = areaOf(layer, base, z)
    return m2 ? [<li key={z}><i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}<b>environ {roundArea(m2)} m²</b></li>] : []
  })

export function Legend({ layer, pic }: { layer: Layer; pic: Picture }) {
  return (
    <ul className="legend">
      {ZONES.filter((z) => layer.shares[z]).map((z) => {
        const m2 = areaOf(layer, pic, z)
        return <li key={z}><i className="swatch" style={{ background: ZONE_INFO[z].color }} />{ZONE_INFO[z].name}{m2 ? `, environ ${roundArea(m2)} m²` : ''}</li>
      })}
    </ul>
  )
}

export function LayerEditor({ project: p, angle, act, tool, onClose }: { project: Project; angle: Angle; act: Act; tool?: Tool; onClose: () => void }) {
  // L'image et ses zones restent celles de l'ouverture, même si Codex avance pendant ce temps.
  const [{ base, layer }] = useState(() => ({ base: angle.base, layer: layerOf(angle.view, angle.base) }))
  const path = `/photos/${angle.root}/layer`
  const save = async (png: Blob, scale: Scale | undefined, painted: boolean) => {
    if (painted) {
      const form = new FormData()
      form.append('calque', new File([png], 'calque.png', { type: 'image/png' }))
      if (!(await act('PUT', path, form))) return false
    }
    if (JSON.stringify(scale) !== JSON.stringify(layer?.scale)) return !!(await act('PATCH', path, { scale: scale ?? null }))
    return true
  }
  return (
    <Painter
      title="Les zones de cette photo" src={src(p.id, base, 'full')} width={base.width} height={base.height} paints={PAINTS}
      layerUrl={layer?.file && `/files/${p.id}/${layer.file}`} tools={['pan', 'couper', 'pinceau', 'contour', 'mesure', 'main']} firstTool={tool ?? (layer?.file ? 'pan' : 'contour')}
      scale={layer?.scale} submit="Enregistrer les zones"
      measured={(shares, scale) => (
        <>
          <ul className="legend">{areas({ ...(layer ?? { id: '', pictureId: base.id, status: 'done' }), scale, shares: Object.fromEntries(ZONES.map((z) => [z, shares[zoneCode(z)]])) }, base)}</ul>
          <p className="hint">Estimation pour une photo prise de face, ouvertures déduites. À vérifier sur place.</p>
        </>
      )}
      extra={layer?.file && <Remove question="Remplacer ces zones" onConfirm={() => { act('POST', `${path}/detect`); onClose() }}>Refaire la détection</Remove>}
      onSave={save} onClose={onClose}
    />
  )
}

/** Avant de changer quoi que ce soit : dire où sont les murs, le toit, les ouvertures et le sol. */
export function DetectCard({ angle, act, main, onDraw }: { angle: Angle; act: Act; main: boolean; onDraw: () => void }) {
  const layer = layerOf(angle.view, angle.base)
  const detect = () => act('POST', `/photos/${angle.root}/layer/detect`)
  // Pendant la détection, c'est la photo qui montre l'avancement.
  if (layer?.file || isBusy(layer?.status)) return null
  // Reprendre les changements d'une autre photo détecte déjà les zones : le faire à part devient l'exception.
  if (!main) return <p className="hint">Pour y faire autre chose, commencez par <button type="button" className="quiet" onClick={detect}>détecter les zones</button></p>
  return (
    <section className="card">
      <h2>Détecter les zones</h2>
      {layer?.status === 'error' ? <p className="error">{layer.error}</p> : <p>Aplomb repère les murs, la toiture, les portes et volets, et le sol. Les matériaux se poseront exactement là.</p>}
      <div className="row">
        <button type="button" className="primary" onClick={detect}>{layer?.status === 'error' ? 'Relancer' : 'Détecter les zones'}</button>
        <button type="button" className="quiet" onClick={onDraw}>Les dessiner moi-même</button>
      </div>
    </section>
  )
}
