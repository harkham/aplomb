import { tintKey } from './tint.ts'
import { layerOf, partsOf, type Look, type Picture, type Project, type View } from './types.ts'

/** Adresse de la photo avec les rendus et les teintes choisis, montée par le serveur sans appel à Codex. */
export function montage(p: Project, v: View, base: Picture, look: Look, size?: 'mini' | 'moyen') {
  const q = new URLSearchParams({ base: base.id })
  for (const { zone, render, tint } of partsOf(p, v, base, look)) {
    if (render) q.set(zone, render.id)
    if (tint) q.set(`t-${zone}`, tintKey(tint))
  }
  const layer = layerOf(v, base)?.file
  if (layer) q.set('calque', layer)
  if (size) q.set(size, '1')
  return `/files/${p.id}/montage/${v.id}?${q}`
}
