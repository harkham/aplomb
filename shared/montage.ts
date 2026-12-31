import { tintKey } from './tint.ts'
import { layerOf, partsOf, type Look, type Picture, type Project, type View } from './types.ts'

/**
 * Adresse de la photo avec les rendus et les teintes choisis, montée par le serveur sans appel à Codex. Deux aspects qui se
 * voient pareil ont la même adresse : c'est aussi le moyen de les comparer.
 */
export function montage(p: Project, v: View, base: Picture, look: Look, size?: 'mini' | 'moyen') {
  const q = new URLSearchParams({ base: base.id })
  for (const { zone, pans, render, tint } of partsOf(p, v, base, look)) {
    if (pans) q.append('pans', [zone, pans.join('-'), render?.id, tint && tintKey(tint)].join('.'))
    else {
      if (render) q.set(zone, render.id)
      if (tint) q.set(`t-${zone}`, tintKey(tint))
    }
  }
  const layer = layerOf(v, base)?.file
  if (layer) q.set('calque', layer)
  // Ce qui se voit en dépend aussi : une page ouverte pendant qu'on change la sorte du dossier garderait la mauvaise image.
  if (v.inside) q.set('piece', '1')
  if (size) q.set(size, '1')
  return `/files/${p.id}/montage/${v.id}?${q}`
}
