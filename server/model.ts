import fs from 'node:fs/promises'
import path from 'node:path'
import { picksIn, put } from '../shared/looks.ts'
import { letterOf, MODEL, type Maquette } from '../shared/maquette.ts'
import { angleOf, isBusy, isDated, isMisread, layerOf, pansOf, rootOf, ZONE_INFO, type Copy, type Layer, type Pan, type Picture, type Project, type Render, type Zone } from '../shared/types.ts'
import { askCodex } from './codex.ts'
import { shrinkFor } from './images.ts'
import { inTemp, PHOTO_SIDE, runRender, start } from './jobs.ts'
import { readPans } from './layers.ts'
import { BUILDING_SCHEMA, buildingPrompt } from './prompts.ts'
import { filePath, newId, save, workOf } from './store.ts'
import { numbered } from './warp.ts'

/** Un pan plus petit que cette part de la photo ne vaut pas une question : on le range avec ses voisins. */
const TINY = 0.002

/** Reporte sur une photo les choix faits sur la maquette, bâtiment par bâtiment. Ce que la maquette n'a pas changé reste comme il est. */
export function applyModel(p: Project, to: string) {
  const target = angleOf(p, to)
  if (!target || isBusy(target.work.copy?.status)) return
  const copy: Copy = { id: newId(), status: 'queued', from: MODEL, skipped: [] }
  const last = target.work.copy
  workOf(target.view, to).copy = copy
  start(p, copy.id, copy, async (signal, onStart) => {
    onStart()
    const here = () => {
      signal.throwIfAborted()
      const a = angleOf(p, to)
      if (!a) throw new Error("Cette photo n'existe plus.")
      return a
    }
    const m = p.maquette
    if (!m) throw new Error("Ce projet n'a plus de maquette.")
    const { base, view } = here()
    const layer = layerOf(view, base)
    if (!layer?.file || isMisread(view, layer)) throw new Error("Détectez d'abord les zones de cette photo.")
    await recognise(p, m, layer, base, signal, () => {
      copy.looking = { name: '', startedAt: Date.now() }
      save(p)
    }).finally(() => { delete copy.looking })

    const work = workOf(here().view, to)
    const jobs: Promise<void>[] = []
    const made = new Map<string, string>()
    const renderFor = (materialId: string, zone: Zone) => {
      const key = `${zone} ${materialId}`
      const material = p.materials.find((x) => x.id === materialId)
      const all = p.renders.filter((r) => r.zone === zone && r.materialId === materialId && !isDated(material, r))
      const mine = all.filter((r) => rootOf(r.base) === to)
      const done = mine.filter((r) => r.status === 'done' && r.picture)
      const known = made.get(key) ?? (done.find((r) => picksIn(work).includes(r.id)) ?? done.at(-1) ?? mine.find((r) => isBusy(r.status)))?.id
      if (known) return known
      // Déjà posé sur une autre photo : l'IA le voit et s'y tient, les deux photos se ressemblent.
      const like = all.find((r) => r.status === 'done' && r.picture && r.variant === 1)?.id
      const r: Render = { id: newId(), viewId: here().view.id, zone, materialId, status: 'queued', variant: 1, label: 'Comme en 3D', base, ...(like && { like }) }
      made.set(key, r.id)
      p.renders.push(r)
      jobs.push(runRender(p, r))
      return r.id
    }

    let look = { picks: work.picks, tints: work.tints, own: work.own }
    let found = 0
    for (const zone of ['mur', 'toit', 'menuiserie'] as const) {
      if (!m.parts.some((x) => m.looks[x.id]?.[zone])) continue
      if (layer.pans?.some((x) => x.zone === zone && x.off && x.part && m.looks[x.part]?.[zone])) (copy.left ??= []).push(zone)
      for (const pan of pansOf(layer, zone)) {
        if (!pan.part) {
          if (pan.share > TINY && zone !== 'menuiserie' && !copy.unsure?.includes(zone)) (copy.unsure ??= []).push(zone)
          continue
        }
        const f = m.looks[pan.part]?.[zone]
        if (!f) continue
        found++
        look = put(look, layer, zone, pan.id, { pick: f.from && renderFor(f.from.slice(2), zone), tint: f.tint })
      }
    }
    // Rien ne dit quel sol est lequel sur une photo : on ne le reporte que si tous portent la même chose.
    const floors = m.floors.filter((x) => !x.fixed).map((x) => m.looks[x.id]?.sol)
    if (floors.some(Boolean) && layer.shares.sol) {
      if (new Set(floors.map((f) => JSON.stringify(f ?? null))).size > 1) copy.skipped.push(`${ZONE_INFO.sol.name} (il n'est pas partout pareil en 3D)`)
      else {
        found++
        look = put(look, layer, 'sol', undefined, { pick: floors[0]!.from && renderFor(floors[0]!.from.slice(2), 'sol'), tint: floors[0]!.tint })
      }
    }
    if (!found) throw new Error(copy.left ? `Vous avez laissé tel quel sur cette photo : ${copy.left.map((z) => ZONE_INFO[z].name.toLowerCase()).join(', ')}. Pour en changer, ouvrez « Zones ».` : copy.unsure ? "Aplomb n'a pas reconnu les bâtiments de cette photo." : 'Rien de ce que vous avez choisi en 3D ne se voit sur cette photo.')
    copy.before = (last?.status === 'error' && last.before) || { picks: work.picks, tints: work.tints, own: work.own, shown: work.shown }
    Object.assign(work, look)
    save(p)
    await Promise.all(jobs)
  })
}

/** Quel bâtiment de la maquette montre chaque pan. La réponse reste avec les zones : la question n'est posée qu'une fois par photo. */
async function recognise(p: Project, m: Maquette, layer: Layer, base: Picture, signal: AbortSignal, onStart: () => void) {
  const walls = (layer.pans ?? []).filter((x) => (x.zone === 'mur' || x.zone === 'toit') && x.share > TINY)
  const parts = new Set(m.parts.map((x) => x.id))
  if (walls.some((x) => x.part === undefined || (x.part && !parts.has(x.part)))) {
    await inTemp(async (dir) => {
      const k = Math.min(1, PHOTO_SIDE / Math.max(base.width, base.height))
      const size = { width: Math.round(base.width * k), height: Math.round(base.height * k) }
      const marks = walls.map((x, i) => ({ ...x, n: i + 1 }))
      const { ids } = await readPans(filePath(p.id, layer.file!), size)
      const photo = path.join(dir, 'photo.jpg')
      await fs.writeFile(photo, await numbered(filePath(p.id, base.file), ids, size, marks))
      const guides = await Promise.all((m.guides ?? []).map((f, i) => shrinkFor(filePath(p.id, f), path.join(dir, `maquette-${i}.jpg`), 1200)))
      const numbers = (zone: Zone) => marks.filter((x) => x.zone === zone).map((x) => x.n)
      const prompt = buildingPrompt(m.parts.map((x) => ({ letter: letterOf(m, x.id), name: x.name })), numbers('mur'), numbers('toit'), guides.length)
      const { text } = await askCodex({ prompt, images: [photo, ...guides], schema: BUILDING_SCHEMA, look: true, signal, onStart })
      const { batiments } = JSON.parse(text) as { batiments: { numero: number; lettre: string }[] }
      for (const x of marks) {
        const letter = batiments.find((y) => y.numero === x.n)?.lettre.trim().toUpperCase()
        walls.find((y) => y.id === x.id)!.part = m.parts.find((y) => letterOf(m, y.id) === letter)?.id ?? ''
      }
    })
  }
  await around(p, layer, base)
}

/** Une porte est sur le mur qui l'entoure, un petit bout de toit sur le bâtiment d'à côté : inutile de le demander. */
async function around(p: Project, layer: Layer, base: Picture) {
  const [width, height] = [700, Math.round((700 * base.height) / base.width)]
  const { ids } = await readPans(filePath(p.id, layer.file!), { width, height })
  const known = new Map((layer.pans ?? []).map((x) => [x.id, x]))
  const asks = (x?: Pan) => !!x && (x.zone === 'menuiserie' || ((x.zone === 'mur' || x.zone === 'toit') && x.share <= TINY))
  const votes = new Map<number, Map<string, number>>()
  for (let i = 0; i < ids.length; i++) {
    if (!asks(known.get(ids[i]))) continue
    for (const step of [-1, 1, -width, width]) {
      for (let k = 1, j = i + step; k < width / 25 && j >= 0 && j < ids.length; k++, j += step) {
        if (ids[j] === ids[i]) break
        const next = known.get(ids[j])
        if (!next?.part || asks(next)) continue
        const mine = votes.get(ids[i]) ?? new Map<string, number>()
        // Une lucarne touche surtout le toit, une porte surtout le mur : tous deux disent le bâtiment.
        mine.set(next.part, (mine.get(next.part) ?? 0) + 1)
        votes.set(ids[i], mine)
        break
      }
    }
  }
  for (const [id, mine] of votes) known.get(id)!.part = [...mine].sort((a, b) => b[1] - a[1])[0][0]
}
