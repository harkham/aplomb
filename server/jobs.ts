import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isUnnamed } from '../shared/catalog.ts'
import { finishOf, picksIn, put, swapPick } from '../shared/looks.ts'
import { isClean, type Box, type Quad } from '../shared/plan.ts'
import { complete } from '../shared/pans.ts'
import { changesOf, mostSeen, needsRest, sameElement, sameRender } from '../shared/same.ts'
import {
  angleOf, anglesOf, isBusy, isDated, isMisread, lacksRest, layerOf, pansOf, retouchName, ROOM, rootOf, todayOf, ZONE_INFO, zoneCode, ZONES,
  type Angle, type Assembly, type Copy, type Layer, type Look, type Material, type Part, type Picture, type Placement, type Project, type Render, type Retouch, type Status, type View, type Zone,
} from '../shared/types.ts'
import { askCodex, NoAnswer } from './codex.ts'
import { shrinkFor, storePicture } from './images.ts'
import {
  carryLooks, carryParts, closeUp, compose, copyLayer, frameAround, isUntouched, layerAround, layerWithout, maskOf, mergeChanges, mergeInArea, pansFromSegments, putBack, readPans, segmentsOf, spotAround, spotOf, writeLayer,
  zoneMask,
} from './layers.ts'
import {
  ASSEMBLE_SCHEMA, assemblePrompt, CORNERS, correctionPrompt, elementPrompt, LOCATE_SCHEMA, locatePrompt, MATCH_SCHEMA, matchPrompt, PLACE_SCHEMA, placePrompt, RENDER_SCHEMA, renderPrompt, RETOUCH_SCHEMA, retouchPrompt, segmentLikePrompt,
  segmentPrompt, VARIANTS,
} from './prompts.ts'
import { dropFile, dropPicture, filePath, forgetRenders, newId, save, workOf } from './store.ts'
import { collage, locate, markPlace, numbered, outlined } from './warp.ts'

const MAX_SAMPLES = 3
/** Codex rend des images d'environ 1500 pixels : lui en envoyer de plus grandes ne sert à rien. */
export const PHOTO_SIDE = 1536
const SAMPLE_SIDE = 1024
/** Pour chercher un détail sur la photo entière. */
const LOOK_SIDE = 2048
const running = new Map<string, { ctrl: AbortController; done: Promise<void> }>()

/** À appeler quand on supprime un rendu, un recollage ou un projet encore en cours. */
export function cancel(id: string) {
  running.get(id)?.ctrl.abort()
}
/** Attend la fin d'un travail, réussi ou non. */
const finished = async (id: string) => running.get(id)?.done

interface Job {
  status: Status
  error?: string
  startedAt?: number
}

/** Suit un travail Codex du début à la fin et garde son état à jour dans le projet. Ne rejette jamais : l'échec se lit dans `job`. */
export function start(p: Project, key: string, job: Job, work: (signal: AbortSignal, onStart: () => void) => Promise<void>): Promise<void> {
  const ctrl = new AbortController()
  job.status = 'queued'
  delete job.error
  delete job.startedAt
  const onStart = () => {
    job.status = 'running'
    job.startedAt = Date.now()
    save(p)
  }
  const done = work(ctrl.signal, onStart)
    // Arrêté pendant la dernière étape, il a pu être relancé entre-temps.
    .then(() => { if (!ctrl.signal.aborted) job.status = 'done' })
    .catch((e: Error) => {
      if (ctrl.signal.aborted) return
      console.error(`[${key}]`, e)
      job.status = 'error'
      job.error = e.message
    })
    .finally(() => {
      if (running.get(key)?.ctrl === ctrl) running.delete(key)
      if (!ctrl.signal.aborted) save(p)
    })
  running.set(key, { ctrl, done })
  return done
}

function needImage(image: Buffer | null, text: string): Buffer {
  if (image) return image
  console.error('[codex] aucune image, réponse :', text)
  throw new Error("Aucune image n'a été produite. Relancez, ou reformulez les consignes.")
}

/** Un dossier temporaire où préparer les images à envoyer, effacé ensuite quoi qu'il arrive. */
export async function inTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aplomb-envoi-'))
  try {
    return await work(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

export function assemble(p: Project, view: View, photoIds: string[]) {
  const a: Assembly = { id: newId(), status: 'queued', photoIds }
  view.assemblies.push(a)
  runAssembly(p, view, a)
  return save(p)
}

export function runAssembly(p: Project, view: View, a: Assembly) {
  start(p, a.id, a, (signal, onStart) =>
    inTemp(async (dir) => {
      const photos = a.photoIds.flatMap((id) => p.photos.find((x) => x.id === id) ?? [])
      if (photos.length < 2) throw new Error('Il faut au moins deux photos à assembler.')
      const images = await Promise.all(photos.map((x, i) => shrinkFor(filePath(p.id, x.file), path.join(dir, `${i}.jpg`), PHOTO_SIDE)))
      const { image, text } = await askCodex({ prompt: assemblePrompt(images.length, view), images, schema: ASSEMBLE_SCHEMA, signal, onStart })
      a.picture = await storePicture(p.id, needImage(image, text), `Vue assemblée de ${photos.length} photos`)
      if (signal.aborted) dropPicture(p, a.picture)
    }),
  )
}

/** Le calque d'une image, créé vide s'il n'existe pas encore. */
function layerIn(view: View, base: Picture): Layer {
  const found = layerOf(view, base)
  if (found) return found
  view.layers.push({ id: newId(), pictureId: base.id, status: 'done', shares: {} })
  return view.layers.at(-1)!
}

/** Les zones d'une image viennent de changer : ce qui était posé bâtiment par bâtiment suit. */
async function replaceLayer(p: Project, layer: Layer, next: Partial<Layer>) {
  const old = layer.file
  const looks: Look[] = p.scenes.filter((s) => s.base.id === layer.pictureId)
  // La photo a pu changer de dossier pendant le repérage.
  for (const [root, work] of Object.entries(p.views.find((v) => v.layers.includes(layer))?.works ?? {})) {
    for (const x of [work, work.copy?.before]) if (x && (x.shown ?? root) === layer.pictureId) looks.push(x)
  }
  // Un matériau posé sur le mauvais toit serait pire que perdu.
  const forget = () => { for (const x of looks) delete x.own }
  if (old) {
    // Le bâtiment de la maquette que montre chaque pan : le redemander coûterait une question.
    if (next.pans) await carryParts(p.id, old, next, layer.pans).catch((e: Error) => console.error('[zones] bâtiments de la maquette oubliés :', e))
    await carryLooks(p.id, old, next, looks).catch((e: Error) => {
      console.error('[zones] choix par bâtiment oubliés :', e)
      forget()
    })
  } else forget()
  Object.assign(layer, next)
  dropFile(p, old)
}

/** Montre une autre version de la photo. Ses zones ont pu être redessinées depuis : les choix par bâtiment suivent. */
export async function showVersion(p: Project, view: View, root: string, pictureId: string) {
  const work = workOf(view, root)
  const [from, to] = [work.shown ?? root, pictureId].map((id) => view.layers.find((l) => l.pictureId === id && l.file))
  work.shown = pictureId === root ? undefined : pictureId
  if (from && to) await carryLooks(p.id, from.file!, to, [work])
}

/**
 * Une photo du même dossier dont les zones ont été corrigées à la main : ce qu'on y a laissé tel quel doit l'être aussi
 * sur les suivantes, sans avoir à le redire. La plus récente fait foi.
 */
function checkedNear({ view, root }: Angle, p: Project): Angle | undefined {
  const age = (a: Angle) => layerOf(a.view, a.base)?.checked ?? 0
  return anglesOf(p, view).filter((a) => a.root !== root && age(a) && layerOf(a.view, a.base)?.file && !isMisread(view, layerOf(a.view, a.base))).sort((a, b) => age(b) - age(a))[0]
}

/** Repère les zones d'une photo, en suivant les choix faits à la main sur une autre du même dossier. `rest` : voir `detectLayer`. */
export const detectZones = (p: Project, angle: Angle, rest = false) => detectLayer(p, angle, checkedNear(angle, p), rest)

/**
 * Demande à Codex de repérer les zones d'une photo. `like` : une autre photo, dont il doit suivre les choix. `rest` : garder les murs
 * déjà connus d'une pièce, tels qu'ils ont été corrigés, et n'ajouter que son plafond, son sol et ses portes.
 */
export function detectLayer(p: Project, { view, base }: Pick<Angle, 'view' | 'base'>, like?: Angle, rest = false): Promise<void> {
  const target = layerIn(view, base)
  if (isBusy(target.status)) return finished(target.id)
  return start(p, target.id, target, (signal, onStart) =>
    inTemp(async (dir) => {
      const images = [await shrinkFor(filePath(p.id, base.file), path.join(dir, 'photo.jpg'), PHOTO_SIDE)]
      const layer = like && layerOf(like.view, like.base)
      const model = layer?.file ? await segmentsOf(p.id, layer, like!.base, view.inside) : undefined
      if (model) {
        images.push(await shrinkFor(filePath(p.id, like!.base.file), path.join(dir, 'autre-angle.jpg'), PHOTO_SIDE))
        images.push(await shrinkFor(model.image, path.join(dir, 'autre-angle-zones.png'), PHOTO_SIDE))
      }
      const { image, text } = await askCodex({ prompt: model ? segmentLikePrompt(model.base, view.inside, lacksRest(view, layer)) : segmentPrompt(view.inside), images, schema: ASSEMBLE_SCHEMA, signal, onStart })
      const found = await pansFromSegments(needImage(image, text), base, { ...model, room: view.inside })
      const kept = rest && target.file ? await readPans(filePath(p.id, target.file), base) : undefined
      const next = await writeLayer(p.id, kept ? complete(kept, found, ROOM.filter((z) => z !== 'interieur').map(zoneCode)) : found)
      if (signal.aborted) return dropFile(p, next.file)
      await replaceLayer(p, target, { ...next, whole: view.inside, ...(!kept && { checked: undefined }) })
    }),
  )
}

/** Arrête un repérage en cours. Les zones d'avant, s'il y en avait, restent. */
export function stopLayer(view: View, layer?: Layer) {
  if (!layer || !isBusy(layer.status)) return
  cancel(layer.id)
  if (layer.file) layer.status = 'done'
  else view.layers = view.layers.filter((x) => x !== layer)
}

/** Enregistre un calque dessiné ou corrigé à la main. */
export async function saveLayer(p: Project, { view, base }: Angle, input: Buffer): Promise<Project> {
  const next = await writeLayer(p.id, await readPans(input, base))
  const layer = layerIn(view, base)
  cancel(layer.id)
  await replaceLayer(p, layer, { ...next, status: 'done', error: undefined, checked: Date.now() })
  return save(p)
}

export function retouch(p: Project, { view, base: from }: Angle, text: string, area?: string) {
  const r: Retouch = { id: newId(), status: 'queued', from, text, area }
  view.retouches.push(r)
  runRetouch(p, view, r)
  return save(p)
}

/** Pose un élément sur la photo. `replaces` : la même chose, à une autre place, en repartant de la même photo. */
export function placeElement(p: Project, { view, base }: Angle, element: Placement, text: string, replaces?: Retouch) {
  const r: Retouch = { id: newId(), status: 'queued', from: replaces?.from ?? base, text, element, replaces: replaces?.id }
  view.retouches.push(r)
  runRetouch(p, view, r)
  return save(p)
}

/** Ce qu'on enlève laisse voir un mur, un toit ou le sol : le calque doit suivre. */
const REMOVAL = /(^|[^\p{L}])(enl[eè]v|supprim|retir|effac|[ôo]te|dispara[iî]|d[ée]moli|bouch|mure)/iu

const UNTOUCHED = "L'IA n'a rien changé à cet endroit. Relancez, ou décrivez autrement ce que vous voulez voir."

/** Les mêmes gros plans de plusieurs images, autour de l'endroit marqué. */
async function closeUps(area: string, sources: string[]) {
  const frame = await frameAround(area)
  return { frame, cuts: await Promise.all(sources.map((x) => closeUp(x, frame, PHOTO_SIDE))) }
}

/** Ce que la demande désigne. Une photo de façade montre plusieurs volets : sans cela, l'IA retouche parfois le voisin. */
async function findTarget(photo: string, request: string, inside: boolean | undefined, signal: AbortSignal, onStart: () => void): Promise<{ what?: string; boxes: Box[] }> {
  try {
    const { text } = await askCodex({ prompt: locatePrompt(request, inside), images: [photo], schema: LOCATE_SCHEMA, look: true, signal, onStart })
    const { choix, partout, cadres } = JSON.parse(text) as { choix: string; partout: boolean; cadres: Record<'gauche' | 'haut' | 'droite' | 'bas', number>[] }
    if (partout) return { boxes: [] }
    const share = (n: number) => Math.min(1000, Math.max(0, n)) / 1000
    const boxes = cadres
      .map((c) => ({ x0: share(c.gauche), y0: share(c.haut), x1: share(c.droite), y1: share(c.bas) }))
      .filter((b) => b.x1 - b.x0 > 0.003 && b.y1 - b.y0 > 0.003)
    return { boxes, what: boxes.length ? choix.trim().slice(0, 400) : undefined }
  } catch (e) {
    // Si Codex se tait, l'image ne viendrait pas non plus.
    if (signal.aborted || e instanceof NoAnswer) throw e
    // Ce n'est qu'une aide : sans elle, la retouche se fait sur la photo entière.
    console.error('[retouche] endroit non trouvé :', e)
    return { boxes: [] }
  }
}

export function runRetouch(p: Project, view: View, r: Retouch): Promise<void> {
  const { from, element } = r
  delete r.target
  return start(p, r.id, r, (signal, onStart) =>
    inTemp(async (dir) => {
      const source = filePath(p.id, from.file)
      let area = r.area && filePath(p.id, r.area)
      let what: string | undefined
      if (!area && !element) {
        const found = await findTarget(await shrinkFor(source, path.join(dir, 'entiere.jpg'), LOOK_SIDE), r.text, view.inside, signal, onStart)
        if (found.boxes.length) {
          what = found.what
          r.target = found.boxes
          save(p)
          await fs.writeFile((area = path.join(dir, 'endroit.png')), await maskOf(found.boxes, from))
        }
      }
      const near = area ? await closeUps(area, [source, area]) : undefined
      const photo = await shrinkFor(near?.cuts[0] ?? source, path.join(dir, 'photo.jpg'), PHOTO_SIDE)
      const { prompt, images } = element
        ? await elementRequest(p, view, r, element, photo, dir)
        : { prompt: retouchPrompt(r.text, !!area, what, view.inside), images: [photo, ...(near ? [await shrinkFor(near.cuts[1], path.join(dir, 'masque.png'), PHOTO_SIDE)] : [])] }
      const { image, text } = await askCodex({ prompt, images, schema: RETOUCH_SCHEMA, signal, onStart })
      const raw = needImage(image, text)
      if (near && (await isUntouched(near.cuts[0], raw, near.cuts[1]))) throw new Error(UNTOUCHED)
      const whole = near ? await putBack(source, raw, near.frame, from) : raw
      // Un endroit entouré à la main ne déborde pas. Un endroit deviné peut laisser passer une ombre juste à côté.
      const merged = await (r.area ? mergeInArea(source, whole, area!, from) : mergeChanges(source, whole, from, element ? [spotOf(element)] : r.target?.map(spotAround)))
      const picture: Picture = {
        ...(await storePicture(p.id, merged, retouchName(r).slice(0, 80))),
        root: rootOf(from),
        today: element ? todayOf(from) : from.today,
        elements: element ? [...(from.elements ?? []), element] : from.elements,
      }
      const drawn = element && (await locate(source, merged, element))
      if (signal.aborted) return dropPicture(p, picture)
      r.picture = picture
      r.moved = drawn && drawn.shift > 0.15
      if (element) element.drawn = drawn!.quad
      // Le cadrage n'a pas bougé : le calque et les rendus déjà faits restent valables.
      // La photo a pu changer de dossier pendant ce temps.
      const home = p.views.find((v) => v.retouches.includes(r)) ?? view
      const layer = layerOf(home, from)
      if (layer?.file) home.layers.push(await (element ? layerAround(p.id, layer, picture, element, drawn!) : REMOVAL.test(r.text) ? layerWithout(p.id, layer, source, picture) : copyLayer(p.id, layer, picture.id)))
      const work = workOf(home, rootOf(from))
      const shown = work.shown ?? rootOf(from)
      if (shown === from.id || (r.replaces && shown === home.retouches.find((x) => x.id === r.replaces)?.picture?.id)) await showVersion(p, home, rootOf(from), picture.id)
    }),
  )
}

async function elementRequest(p: Project, view: View, r: Retouch, e: Placement, photo: string, dir: string) {
  const material = p.materials.find((m) => m.id === e.materialId)
  if (!material) throw new Error("Cet élément n'existe plus dans la liste. Ajoutez-le de nouveau.")
  const model = material.photos.find((x) => x.cutout)
  const others = material.photos.filter((x) => !x.cutout).slice(0, MAX_SAMPLES)
  const guide = path.join(dir, 'place.jpg')
  await fs.writeFile(guide, await (model ? collage(photo, filePath(p.id, model.file), e.quad) : markPlace(photo, e.quad)))
  // Le modèle détouré part aussi à part : une fois collé, il peut être tout petit.
  const samples = await Promise.all([...(model ? [model] : []), ...others].map((x, i) => shrinkFor(filePath(p.id, x.file), path.join(dir, `modele-${i}.jpg`), SAMPLE_SIDE)))
  return { prompt: elementPrompt(view, e, material, r.text, !!model, samples.length), images: [photo, guide, ...samples] }
}

/** `pan` : ne poser que sur ce pan. L'image couvre quand même toute la zone : elle servira aux autres. `show` : poser aussitôt chaque nouvelle proposition sur sa photo. */
export function createRenders(p: Project, wanted: { angle: Angle; material: Material; zone: Zone; pan?: number }[], count: number, show = true) {
  // Sans calque, le premier repérage part en même temps que le rendu : il servira au montage.
  for (const angle of new Set(wanted.map((w) => w.angle))) if (!layerOf(angle.view, angle.base)?.file) detectZones(p, angle)
  // On fait d'abord la proposition 1 partout : on voit vite quelque chose pour chaque choix.
  for (let variant = 1; variant <= count; variant++) {
    for (const { angle: { view, root, base }, material, zone, pan } of wanted) {
      const r: Render = { id: newId(), viewId: view.id, zone, materialId: material.id, status: 'queued', variant, label: VARIANTS[variant].title, base }
      p.renders.push(r)
      if (variant === 1 && show) {
        const work = workOf(view, root)
        const now = finishOf(work, zone, pan)
        // Un autre matériau vient avec sa propre couleur.
        const tint = p.renders.find((x) => x.id === now.pick)?.materialId === material.id ? now.tint : undefined
        Object.assign(work, put(work, layerOf(view, base), zone, pan, { pick: r.id, tint }))
      }
      runRender(p, r)
    }
  }
  return save(p)
}

/** `pan` : le seul pan à corriger. Sinon, la version corrigée prend la place de l'autre partout où elle est posée. */
export function correctRender(p: Project, parent: Render, correction: string, { area, pan }: { area?: string; pan?: number } = {}) {
  const r: Render = {
    id: newId(), viewId: parent.viewId, zone: parent.zone, materialId: parent.materialId, status: 'queued', variant: parent.variant,
    label: 'Version corrigée', base: parent.base, correction, area, parentId: parent.id,
  }
  p.renders.splice(p.renders.indexOf(parent) + 1, 0, r)
  const view = p.views.find((v) => v.id === r.viewId)
  if (view) {
    const work = workOf(view, rootOf(r.base))
    const { base } = angleOf(p, rootOf(r.base)) ?? r
    if (pan !== undefined || !swapPick(work, parent.id, r.id)) Object.assign(work, put(work, layerOf(view, base), r.zone, pan, { ...finishOf(work, r.zone, pan), pick: r.id }))
  }
  runRender(p, r)
  return save(p)
}

/** Les corrections demandées sur un rendu, de la première à la dernière. */
function correctionsOf(p: Project, r: Render): string[] {
  const parent = p.renders.find((x) => x.id === (r.parentId ?? r.like))
  return [...(parent ? correctionsOf(p, parent) : []), ...(r.correction ? [r.correction] : [])]
}

export function runRender(p: Project, r: Render): Promise<void> {
  return start(p, r.id, r, (signal, onStart) =>
    inTemp(async (dir) => {
      const view = p.views.find((v) => v.id === r.viewId)
      const material = p.materials.find((m) => m.id === r.materialId)
      if (!view || !material) throw new Error("La photo ou le matériau n'existe plus.")
      const send = (source: string | Buffer, name: string, side = PHOTO_SIDE) => shrinkFor(source, path.join(dir, name), side)
      const samples = await Promise.all(
        material.photos.slice(0, MAX_SAMPLES).map((x, i) => send(filePath(p.id, x.file), `materiau-${i}.jpg`, SAMPLE_SIDE)),
      )
      let near: Awaited<ReturnType<typeof closeUps>> | undefined
      let prompt: string
      let images: string[]
      const parent = r.correction ? p.renders.find((x) => x.id === r.parentId)?.picture : undefined
      const area = r.area && filePath(p.id, r.area)
      if (r.correction) {
        if (!parent) throw new Error("Le rendu à corriger n'existe plus.")
        prompt = correctionPrompt(view, material, r.zone, r.correction, samples.length, !!area)
        const all = [filePath(p.id, parent.file), filePath(p.id, r.base.file)]
        near = area ? await closeUps(area, [...all, area]) : undefined
        const [now, before, spot] = near?.cuts ?? all
        images = [await send(now, 'rendu.jpg'), await send(before, 'photo.jpg'), ...(spot ? [await send(spot, 'masque.png')] : []), ...samples]
      } else {
        const layer = layerOf(view, r.base)
        const mask = layer?.file && layer.shares[r.zone] ? [await send(await zoneMask(p.id, layer, r.zone, r.base), 'masque.png')] : []
        // Le même matériau, déjà posé sur une photo prise d'un autre angle : l'IA le voit et s'y tient.
        const like = p.renders.find((x) => x.id === r.like && x.picture)
        const there = like && p.views.find((v) => v.id === like.viewId)
        const model = like && there ? [await send(await compose(p, there, like.base, { picks: { [r.zone]: like.id } }), 'autre-angle.jpg')] : []
        prompt = renderPrompt(p, view, material, r.zone, r.variant, samples.length, mask.length > 0, like && there ? { corrections: correctionsOf(p, like) } : undefined)
        images = [await send(filePath(p.id, r.base.file), 'photo.jpg'), ...mask, ...samples, ...model]
      }

      let began = 0
      const { image, text } = await askCodex({
        prompt, images, schema: RENDER_SCHEMA, signal,
        onStart: () => { began = Date.now(); onStart() },
      })
      let result = needImage(image, text)
      if (parent && near) {
        if (await isUntouched(near.cuts[0], result, near.cuts[2])) throw new Error(UNTOUCHED)
        result = await mergeInArea(filePath(p.id, parent.file), await putBack(filePath(p.id, parent.file), result, near.frame, parent), area!, parent)
      }
      r.picture = await storePicture(p.id, result, material.name, r.base.width / r.base.height)
      r.seconds = Math.round((Date.now() - began) / 1000)
      if (!r.like) r.label = readText(text, 'libelle') ?? r.label
      const seen = readText(text, 'materiau')
      if (seen && samples.length && !isDated(material, r)) Object.assign(material, { seen }, isUnnamed(material) && { name: seen, auto: true })
      if (signal.aborted) dropPicture(p, r.picture)
    }),
  )
}

/** Reprend sur une photo tout ce qui est posé sur une autre : les zones à changer, les matériaux, les teintes et les éléments ajoutés. */
export function copyChanges(p: Project, from: string, to: string) {
  const target = angleOf(p, to)
  if (!target || isBusy(target.work.copy?.status)) return
  const copy: Copy = { id: newId(), status: 'queued', from, skipped: [] }
  const last = target.work.copy
  workOf(target.view, to).copy = copy
  start(p, copy.id, copy, async (signal, onStart) => {
    onStart()
    /** Relu à chaque étape : on a pu ranger la photo ailleurs, ou la supprimer. */
    const here = () => {
      signal.throwIfAborted()
      const a = angleOf(p, to)
      if (!a) throw new Error("Cette photo n'existe plus.")
      return a
    }
    const source = angleOf(p, from)
    if (!source) throw new Error("La photo d'où viennent les changements n'existe plus.")
    const { parts, elements } = changesOf(p, source)

    // On repart de la photo sans élément ajouté : seuls ceux de l'autre photo doivent s'y trouver à la fin.
    const base = todayOf(here().base)
    const known = layerOf(here().view, base)
    if (!known?.file || isMisread(here().view, known)) await detectLayer(p, { view: here().view, base }, source)
    else if (needsRest(here().view, known, parts)) await detectLayer(p, { view: here().view, base }, source, true)
    const layer = layerOf(here().view, base)
    if (!layer?.file) throw new Error(layer?.error ?? "Les zones de cette photo n'ont pas pu être repérées.")

    const zones = ZONES.filter((zone) => {
      const changed = parts.some((x) => x.zone === zone)
      if (changed && !layer.shares[zone]) copy.skipped.push(ZONE_INFO[zone].name)
      return changed && layer.shares[zone]
    })
    // Chaque bâtiment porte son matériau : il faut savoir lequel est lequel, vu d'ici.
    const mixed = zones.filter((zone) => parts.some((x) => x.zone === zone && x.pans))
    const twins = mixed.length ? await matchPans(p, source, { layer, base }, mixed, signal, () => {
      copy.looking = { name: '', startedAt: Date.now() }
      save(p)
    }).finally(() => { delete copy.looking }) : new Map<number, number>()

    const jobs: Promise<void>[] = []
    const made = new Map<string, string>()
    /** Une même image sert à tous les bâtiments qui portent ce matériau. */
    const renderFor = (render: Render) => {
      const id = made.get(render.id) ?? sameRender(p, here(), render)?.id ?? newId()
      made.set(render.id, id)
      if (!p.renders.some((r) => r.id === id)) {
        const r: Render = { id, viewId: here().view.id, zone: render.zone, materialId: render.materialId, status: 'queued', variant: render.variant, label: render.label, base, like: render.id }
        p.renders.push(r)
        jobs.push(runRender(p, r))
      }
      return id
    }
    const finish = (x?: Part) => ({ pick: x?.render && renderFor(x.render), tint: x?.tint })
    const before = workOf(here().view, to)
    // Dans une pièce, reprendre la couleur des murs ne doit pas enlever le parquet posé ici.
    const other = (zone: string) => !parts.some((x) => x.zone === zone)
    const only = <T,>(x?: Record<string, T>) => Object.fromEntries(Object.entries(x ?? {}).filter(([zone]) => other(zone)))
    let look: Look = here().view.inside
      ? { picks: only(before.picks), tints: only(before.tints), own: Object.fromEntries(Object.entries(before.own ?? {}).filter(([, o]) => other(o.zone))) }
      : { picks: {} }
    for (const zone of zones) {
      const mine = parts.filter((x) => x.zone === zone)
      if (!mixed.includes(zone)) {
        look = put(look, layer, zone, undefined, finish(mine[0]))
        continue
      }
      for (const { id } of pansOf(layer, zone)) {
        const twin = twins.get(id)
        if (!twin && !copy.unsure?.includes(zone)) (copy.unsure ??= []).push(zone)
        look = put(look, layer, zone, id, finish(twin ? mine.find((x) => x.pans!.includes(twin)) : mostSeen(layerOf(source.view, source.base), zone, mine)))
      }
    }
    const work = workOf(here().view, to)
    // Relancée après un échec, la reprise doit toujours pouvoir ramener à la photo d'avant le premier essai.
    copy.before = (last?.status === 'error' && last.before) || { picks: work.picks, tints: work.tints, own: work.own, shown: work.shown }
    Object.assign(work, { tints: {}, own: undefined }, look, { shown: base.id === to ? undefined : base.id })
    save(p)
    // Les images en cours vont au bout même si un élément échoue : relancer ne doit pas les redemander.
    const [failure] = await Promise.all([copyElements(p, copy, elements, base, here, signal).then(() => null, (e: Error) => e), ...jobs])
    if (failure) throw failure
  })
}

/** Les éléments se posent l'un après l'autre : chacun part de la photo où le précédent est déjà. */
async function copyElements(p: Project, copy: Copy, elements: Retouch[], base: Picture, here: () => Angle, signal: AbortSignal) {
  for (const model of elements) {
    const known = sameElement(p, here(), model, base.id)
    if (known) {
      base = known.picture!
      const { view, root } = here()
      await showVersion(p, view, root, base.id)
      save(p)
      continue
    }
    const { drawn: _, ...element } = model.element!
    const quad = await findPlace(p, model, base, signal, () => {
      copy.looking = { name: element.name, startedAt: Date.now() }
      save(p)
    })
      .catch((e: Error) => { throw e instanceof NoAnswer ? new Error(`« ${element.name} » n'est pas encore posé. ${e.message}`) : e })
      .finally(() => { delete copy.looking })
    const { view } = here()
    if (!quad) {
      copy.skipped.push(element.name)
      continue
    }
    const r: Retouch = { id: newId(), status: 'queued', from: base, text: model.text, element: { ...element, quad }, like: model.id }
    view.retouches.push(r)
    await runRetouch(p, view, r)
    // En cas d'échec, l'erreur se lit sur l'élément, avec de quoi relancer.
    if (!r.picture) return
    base = r.picture
  }
}

/**
 * Pour chaque pan de cette photo, celui de l'autre photo qui est sur le même bâtiment. Il en manque si Codex hésite, ou si l'autre
 * photo ne le montre pas.
 */
async function matchPans(p: Project, source: Angle, target: { layer: Layer; base: Picture }, zones: Zone[], signal: AbortSignal, onStart: () => void): Promise<Map<number, number>> {
  const there = { layer: layerOf(source.view, source.base)!, base: source.base }
  return inTemp(async (dir) => {
    const shoot = async ({ layer, base }: typeof target, name: string, first: number) => {
      const k = Math.min(1, PHOTO_SIDE / Math.max(base.width, base.height))
      const size = { width: Math.round(base.width * k), height: Math.round(base.height * k) }
      const marks = zones.flatMap((zone) => pansOf(layer, zone)).map((x, i) => ({ ...x, n: first + i }))
      const { ids } = await readPans(filePath(p.id, layer.file!), size)
      const file = path.join(dir, name)
      await fs.writeFile(file, await numbered(filePath(p.id, base.file), ids, size, marks))
      return { file, marks }
    }
    const here = await shoot(target, 'photo.jpg', 1)
    const other = await shoot(there, 'autre-angle.jpg', 10 * Math.ceil(here.marks.length / 10) + 1)
    const numbers = (marks: typeof here.marks, zone: Zone) => marks.filter((m) => m.zone === zone).map((m) => m.n)
    const prompt = matchPrompt(zones.map((zone) => ({ what: ZONE_INFO[zone].name, here: numbers(here.marks, zone), there: numbers(other.marks, zone) })), source.view.inside)
    const { text } = await askCodex({ prompt, images: [here.file, other.file], schema: MATCH_SCHEMA, look: true, signal, onStart })
    const { paires } = JSON.parse(text) as { paires: { photo1: number; photo2: number }[] }
    return new Map(paires.flatMap(({ photo1, photo2 }): [number, number][] => {
      const [a, b] = [here.marks.find((m) => m.n === photo1), other.marks.find((m) => m.n === photo2)]
      return a && b && a.zone === b.zone ? [[a.id, b.id]] : []
    }))
  }).catch((e: Error) => {
    // Si Codex se tait, les images ne viendraient pas non plus.
    if (signal.aborted || e instanceof NoAnswer) throw e
    // Sans réponse lisible, l'utilisateur est prévenu que c'est à vérifier.
    console.error('[reprise] bâtiments non reconnus :', e)
    return new Map()
  })
}

/** Le même endroit de la maison, vu d'ailleurs. Rien s'il est hors de la photo. */
async function findPlace(p: Project, { element: e, picture }: Retouch, base: Picture, signal: AbortSignal, onStart: () => void): Promise<Quad | null> {
  return inTemp(async (dir) => {
    const images = [
      await shrinkFor(filePath(p.id, base.file), path.join(dir, 'photo.jpg'), LOOK_SIDE),
      await shrinkFor(await outlined(filePath(p.id, picture!.file), e!.drawn ?? e!.quad), path.join(dir, 'autre-angle.jpg'), PHOTO_SIDE),
    ]
    const { text } = await askCodex({ prompt: placePrompt(e!), images, schema: PLACE_SCHEMA, look: true, signal, onStart })
    const answer = JSON.parse(text) as { visible: boolean } & Record<(typeof CORNERS)[number], { x: number; y: number }>
    const quad = CORNERS.map((k) => ({ x: answer[k].x / 1000, y: answer[k].y / 1000 })) as Quad
    return answer.visible && isClean(quad) ? quad : null
  })
}

/** Revient à ce qu'on voyait avant la reprise. Si elle est en cours, arrête aussi les images demandées. */
export function undoCopy(p: Project, { view, root, base }: Angle) {
  const work = workOf(view, root)
  const { copy } = work
  if (!copy) return
  const posed = picksIn(work)
  delete work.copy
  if (copy.before) Object.assign(work, { own: undefined }, copy.before)
  if (!isBusy(copy.status)) return
  cancel(copy.id)
  const waiting = p.renders.filter((r) => r.viewId === view.id && (r.like || posed.includes(r.id)) && rootOf(r.base) === root && isBusy(r.status))
  for (const r of waiting) cancel(r.id)
  forgetRenders(p, waiting)
  for (const r of view.retouches.filter((x) => x.like && rootOf(x.from) === root && isBusy(x.status))) {
    cancel(r.id)
    view.retouches = view.retouches.filter((x) => x !== r)
  }
  stopLayer(view, layerOf(view, todayOf(base)))
}

function readText(answer: string, key: string): string | null {
  try {
    const value = JSON.parse(answer)[key]
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 90) : null
  } catch {
    return null
  }
}
