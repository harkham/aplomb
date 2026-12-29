import { pansOf, sameTint, ZONES, type Layer, type Look, type Own, type Pan, type Part, type Tint, type Zone } from './types.ts'

/**
 * Poser un matériau ou une teinte, sur toute une zone ou sur un seul pan : l'ardoise sur la maison, une autre couverture sur la
 * grange. `picks` et `tints` valent pour toute la zone ; `own` ne garde que les pans qui portent autre chose.
 */

/** Ce qui est posé quelque part. Vide : comme aujourd'hui. */
export type Finish = Pick<Own, 'pick' | 'tint'>

const same = (a: Finish, b: Finish) => a.pick === b.pick && sameTint(a.tint, b.tint)

/** Ce que porte un pan, ou la zone. */
export function finishOf(look: Look, zone: Zone, pan?: number): Finish {
  const mine = pan === undefined ? undefined : look.own?.[pan]
  return mine?.zone === zone ? { pick: mine.pick, tint: mine.tint } : { pick: look.picks[zone], tint: look.tints?.[zone] }
}

/** Les pans de cette zone ne portent pas tous la même chose. */
export const isMixed = (look: Look, layer: Layer | undefined, zone: Zone) => pansOf(layer, zone).some((x) => !same(finishOf(look, zone, x.id), finishOf(look, zone)))

/** Range un aspect : oublie les pans disparus, et ceux qui portent la même chose que leur zone. */
export function tidy(look: Look, all: Pan[] | undefined): Required<Look> {
  const [picks, tints, own] = [{ ...look.picks }, { ...look.tints }, { ...look.own }]
  // Sans la liste des pans, on ne peut juger de rien.
  if (!all) return { picks, tints, own }
  for (const [id, o] of Object.entries(own)) if (!all.some((x) => x.id === Number(id) && x.zone === o.zone)) delete own[id]
  for (const zone of ZONES) {
    const pans = all.filter((x) => x.zone === zone && !x.off)
    // Plus aucun pan ne porte ce que porte la zone : le plus présent prend sa place, sinon elle garderait un matériau invisible.
    if (pans.length && pans.every((x) => own[x.id])) {
      const weight = (f: Finish) => pans.reduce((sum, x) => sum + (same(own[x.id], f) ? x.share : 0), 0)
      const { pick, tint } = pans.map((x) => own[x.id]).reduce((a, b) => (weight(b) > weight(a) ? b : a))
      if (pick) picks[zone] = pick
      else delete picks[zone]
      if (tint) tints[zone] = tint
      else delete tints[zone]
    }
    for (const [id, o] of Object.entries(own)) if (o.zone === zone && same(o, { pick: picks[zone], tint: tints[zone] })) delete own[id]
  }
  return { picks, tints, own }
}

/** Pose sur un pan, ou sur toute la zone : ses pans portent alors tous la même chose. */
export function put(look: Look, layer: Layer | undefined, zone: Zone, pan: number | undefined, { pick, tint }: Finish): Required<Look> {
  const { [zone]: _, ...picks } = look.picks
  const { [zone]: __, ...tints } = look.tints ?? {}
  const finish: Finish = { ...(pick && { pick }), ...(tint && { tint }) }
  if (pan !== undefined) return tidy({ ...look, own: { ...look.own, [pan]: { zone, ...finish } } }, layer?.pans)
  const own = Object.fromEntries(Object.entries(look.own ?? {}).filter(([, o]) => o.zone !== zone))
  return tidy({ picks: pick ? { ...picks, [zone]: pick } : picks, tints: tint ? { ...tints, [zone]: tint } : tints, own }, layer?.pans)
}

/** Repeint un pan, ou toute la zone : chaque pan garde alors son matériau. */
export function paint(look: Look, layer: Layer | undefined, zone: Zone, pan: number | undefined, tint?: Tint): Required<Look> {
  if (pan !== undefined) return put(look, layer, zone, pan, { ...finishOf(look, zone, pan), tint })
  const { [zone]: _, ...tints } = look.tints ?? {}
  const own = Object.fromEntries(Object.entries(look.own ?? {}).map(([id, o]) => [id, o.zone === zone ? { zone, ...(o.pick && { pick: o.pick }), ...(tint && { tint }) } : o]))
  return tidy({ picks: look.picks, tints: tint ? { ...tints, [zone]: tint } : tints, own }, layer?.pans)
}

/** Après un nouveau dessin des zones, chaque pan garde ce que portait celui dont il vient. `origins` : voir `originsOf` dans pans.ts. */
export const carry = (own: Look['own'], origins: Map<number, number>): Look['own'] =>
  own && Object.fromEntries([...origins].flatMap(([id, from]) => (own[from] ? [[id, own[from]]] : [])))

/** Le même aspect, sans aucune teinte. */
export const untinted = (look: Look): Look => ({ picks: look.picks, own: Object.fromEntries(Object.entries(look.own ?? {}).map(([id, { zone, pick }]) => [id, { zone, ...(pick && { pick }) }])) })

/** Seulement ce qui se voit : sans les rendus inachevés, ni les teintes sans effet. */
export const lookOf = (parts: Part[]): Required<Look> => ({
  picks: Object.fromEntries(parts.flatMap((x) => (x.render && !x.pans ? [[x.zone, x.render.id]] : []))),
  tints: Object.fromEntries(parts.flatMap((x) => (x.tint && !x.pans ? [[x.zone, x.tint]] : []))),
  own: Object.fromEntries(parts.flatMap(({ zone, pans, render, tint }) => (pans ?? []).map((id) => [id, { zone, ...(render && { pick: render.id }), ...(tint && { tint }) }]))),
})

/** Tous les rendus posés, terminés ou non. */
export const picksIn = (look: Look): string[] => [...Object.values(look.picks), ...Object.values(look.own ?? {}).flatMap((o) => o.pick ?? [])]

/** Cette partie de la maison change, en entier ou sur un seul de ses pans. */
export const changesZone = (look: Look, zone: Zone) => !!look.picks[zone] || !!look.tints?.[zone] || Object.values(look.own ?? {}).some((o) => o.zone === zone && (o.pick || o.tint))

/** Met `next` partout où `old` est posé. Sans `next`, l'enlève. Renvoie faux s'il ne l'était nulle part. Modifie `look`. */
export function swapPick(look: Look, old: string, next?: string): boolean {
  let found = false
  for (const zone of ZONES) {
    if (look.picks[zone] !== old) continue
    found = true
    if (next) look.picks[zone] = next
    else delete look.picks[zone]
  }
  for (const o of Object.values(look.own ?? {})) {
    if (o.pick !== old) continue
    found = true
    if (next) o.pick = next
    else delete o.pick
  }
  return found
}
