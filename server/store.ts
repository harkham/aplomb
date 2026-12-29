import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { makeOwn } from '../shared/catalog.ts'
import { changesZone, swapPick } from '../shared/looks.ts'
import { anglesOf, isBusy, jobsOf, rootOf, versionsOf, ZONES, type Gauge, type Look, type Picture, type Project, type Render, type View, type Work } from '../shared/types.ts'
import { PROJECTS } from './paths.ts'

export const newId = () => randomUUID().slice(0, 8)
export const projectDir = (id: string) => path.join(PROJECTS, id)
export const filePath = (projectId: string, file: string) => path.join(projectDir(projectId), 'images', file)

const projects = new Map<string, Project>()
/** Quand chaque projet a été enregistré pour la dernière fois. La date du fichier suffit : rien à garder dans le projet. */
const touched = new Map<string, number>()
export const touchedAt = (p: Project) => touched.get(p.id) ?? p.createdAt

/** Versions 1 et 2 : une façade n'avait qu'une image de travail, et les changements de cette image-là. */
type OldView = View & Look & { baseId?: string | null; gauge?: Gauge & { root: string }; suggestedIds?: string[]; touched?: boolean }
type OldProject = Omit<Project, 'version' | 'views'> & { version?: number; views: OldView[]; sorting?: unknown }

/** Version 1 : un rendu couvrait toute l'image, seulement pour les murs, et portait lui-même la mention « retenu ». */
function toLayers(p: OldProject) {
  const old = p.renders as (Render & { kept?: boolean })[]
  const done = (r: Render) => r.status === 'done' && !!r.picture
  for (const m of p.materials) Object.assign(m, { surface: 'mur', price: null })
  for (const v of p.views) {
    const last = old.findLast((r) => r.viewId === v.id && done(r) && r.kept) ?? old.findLast((r) => r.viewId === v.id && done(r))
    Object.assign(v, { retouches: [], layers: [], picks: last ? { mur: last.id } : {} } satisfies Partial<OldView>)
  }
  p.scenes = old.filter((r) => r.kept && done(r)).map((r) => ({
    id: newId(), viewId: r.viewId, name: r.label, base: r.base, picks: { mur: r.id }, createdAt: r.startedAt ?? Date.now(),
  }))
  for (const r of old) {
    r.zone = 'mur'
    delete r.kept
  }
}

/** Version 3 : les façades deviennent des dossiers, où chaque photo garde ses propres changements et n'est rangée qu'à un seul endroit. */
function toFolders(old: OldProject): Project {
  const shownIn = new Map<string, View>()
  for (const v of old.views) {
    const { baseId, picks, tints, gauge } = v
    for (const key of ['baseId', 'picks', 'tints', 'gauge', 'suggestedIds', 'touched'] as const) delete v[key]
    v.works = {}
    const shown = [...v.assemblies, ...v.retouches].find((x) => x.id === baseId)?.picture ?? old.photos.find((x) => x.id === (baseId ?? v.photoIds[0]))
    const mine = old.renders.filter((r) => r.viewId === v.id && r.status === 'done' && r.picture)
    // Les rendus faits sur une autre photo ne se voyaient plus : ils reviennent sur la leur.
    for (const r of mine) (v.works[rootOf(r.base)] ??= { picks: {} }).picks[r.zone] = r.id
    if (gauge) {
      const { root, ...rest } = gauge
      ;(v.works[root] ??= { picks: {} }).gauge = rest
    }
    if (shown) {
      const root = rootOf(shown)
      const here = Object.entries(picks).filter(([, id]) => old.renders.some((r) => r.id === id && rootOf(r.base) === root))
      Object.assign((v.works[root] ??= { picks: {} }), { picks: Object.fromEntries(here), tints, shown: shown.id === root ? undefined : shown.id })
      if (!shownIn.has(root)) shownIn.set(root, v)
    }
  }
  const p = Object.assign(old, { version: 3 }) as Project & { sorting?: unknown }
  delete p.sorting
  joinTwins(p)

  const worked = (v: View, root: string) => v.layers.some((l) => versionsOf(v, p.photos.find((x) => x.id === root)!).some((x) => x.id === l.pictureId))
    || v.retouches.some((r) => rootOf(r.from) === root) || [...p.renders, ...p.scenes].some((x) => x.viewId === v.id && rootOf(x.base) === root)
  for (const { id } of p.photos) {
    const homes = p.views.filter((v) => v.photoIds.includes(id))
    if (homes.length < 2) continue
    // Là où l'on y a travaillé, sinon là où elle était en grand, sinon dans le dossier le plus précis.
    const home = homes.find((v) => worked(v, id)) ?? homes.find((v) => v === shownIn.get(id)) ?? homes.toSorted((a, b) => a.photoIds.length - b.photoIds.length)[0]
    for (const v of homes) if (v !== home) moveAngle(p, id, v, home, home.photoIds[home.photoIds.indexOf(id) + 1])
  }
  p.views = p.views.filter((v) => v.photoIds.length || v.assemblies.length)
  const away = p.photos.filter((x) => !p.views.some((v) => v.photoIds.includes(x.id)))
  if (away.length) looseOf(p).photoIds.push(...away.map((x) => x.id))
  return p
}

/** Un tri refait laissait deux façades du même nom, avec les mêmes photos : séparées, elles se les partageraient au hasard. */
function joinTwins(p: Project) {
  const key = (v: View) => v.name.trim().toLowerCase()
  for (const v of [...p.views]) {
    const first = p.views.find((x) => key(x) === key(v))!
    if (first === v) continue
    const filed = p.filing?.scenes[v.id]
    for (const { root } of anglesOf(p, v)) {
      const [mine, other] = [first.works[root], v.works[root]]
      if (mine && other && !Object.keys(mine.picks).length && Object.keys(other.picks).length) first.works[root] = { ...mine, ...other }
      const at = first.photoIds.indexOf(root)
      moveAngle(p, root, v, first, at < 0 ? undefined : first.photoIds[at + 1])
    }
    first.assemblies.push(...v.assemblies)
    first.instructions = [...new Set([first.instructions.trim(), v.instructions.trim()])].filter(Boolean).join('\n')
    if (filed) p.filing!.scenes[first.id] = filed
    if (p.filing) delete p.filing.scenes[v.id]
    p.views = p.views.filter((x) => x !== v)
  }
}

function upgrade(saved: Project | OldProject): Project {
  if (saved.version === 3) return saved as Project
  if (saved.version !== 2) toLayers(saved as OldProject)
  return toFolders(saved as OldProject)
}

export const newView = (name: string, more?: Partial<View>): View => ({ id: newId(), name, photoIds: [], instructions: '', assemblies: [], retouches: [], layers: [], works: {}, ...more })

/** Où vont les photos qui ne sont dans aucun dossier. */
export function looseOf(p: Project): View {
  const found = p.views.find((v) => v.loose)
  if (found) return found
  const v = newView('Photos à ranger', { loose: true })
  p.views.push(v)
  return v
}

/** Ce qu'on a changé sur une photo, prêt à être modifié. */
export const workOf = (v: View, root: string): Work => (v.works[root] ??= { picks: {} })

/** Change une photo de dossier, avec tout ce qu'on y a fait. */
export function moveAngle(p: Project, root: string, from: View, to: View, before?: string) {
  if (from !== to) {
    const ids = new Set([root, ...from.retouches.flatMap((r) => (r.picture && rootOf(r.picture) === root ? [r.picture.id] : []))])
    const take = <T>(list: T[], mine: (x: T) => boolean): [T[], T[]] => [list.filter(mine), list.filter((x) => !mine(x))]
    const [layers, otherLayers] = take(from.layers, (l) => ids.has(l.pictureId))
    const [retouches, otherRetouches] = take(from.retouches, (r) => rootOf(r.from) === root)
    const [assemblies, otherAssemblies] = take(from.assemblies, (a) => a.picture?.id === root)
    Object.assign(from, { layers: otherLayers, retouches: otherRetouches, assemblies: otherAssemblies })
    to.layers.push(...layers)
    to.retouches.push(...retouches)
    to.assemblies.push(...assemblies)
    if (from.works[root]) to.works[root] ??= from.works[root]
    delete from.works[root]
    for (const x of [...p.renders, ...p.scenes]) if (x.viewId === from.id && rootOf(x.base) === root) x.viewId = to.id
    // Une façade du dossier de la mairie ne peut pas montrer une photo partie ailleurs.
    if (p.filing && p.scenes.some((s) => s.id === p.filing!.scenes[from.id] && s.viewId !== from.id)) delete p.filing.scenes[from.id]
  }
  if (p.photos.some((x) => x.id === root)) {
    from.photoIds = from.photoIds.filter((id) => id !== root)
    to.photoIds = to.photoIds.filter((id) => id !== root)
    const at = before ? to.photoIds.indexOf(before) : -1
    to.photoIds.splice(at < 0 ? to.photoIds.length : at, 0, root)
  }
  dropLoose(p)
}

/** Une fois tout rangé, il n'y a plus rien à ranger. */
export const dropLoose = (p: Project) => { p.views = p.views.filter((v) => !v.loose || v.photoIds.length || v.assemblies.length) }

/** Lit un projet sur le disque. Aucun travail ne peut encore y tourner : ceux qui étaient en cours sont donc interrompus. */
export function openProject(id: string): Project | undefined {
  const file = path.join(PROJECTS, id, 'projet.json')
  if (!fs.existsSync(file)) return undefined
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Project
    // L'ancien fichier reste à côté : une mise à jour ne doit jamais faire perdre un projet.
    if (saved.version !== 3) fs.copyFileSync(file, path.join(PROJECTS, id, `projet-v${saved.version ?? 1}.json`))
    const p = upgrade(saved)
    const interrupted = "Interrompu par l'arrêt de l'application."
    for (const job of [...p.renders, ...p.views.flatMap(jobsOf)]) if (isBusy(job.status)) Object.assign(job, { status: 'error', error: interrupted })
    for (const m of p.materials) makeOwn(m)
    projects.set(p.id, p)
    touched.set(p.id, fs.statSync(file).mtimeMs)
    return p
  } catch (e) {
    console.error(`Projet illisible, ignoré : ${file}`, e)
    return undefined
  }
}
for (const id of fs.readdirSync(PROJECTS)) openProject(id)

/** Le dernier travaillé d'abord. */
export const listProjects = () => [...projects.values()].sort((a, b) => touchedAt(b) - touchedAt(a))
export const getProject = (id: string) => projects.get(id)

export function createProject(name: string): Project {
  const p: Project = {
    version: 3,
    id: newId(),
    name,
    createdAt: Date.now(),
    rev: 0,
    brief: { replace: '', keep: '' },
    photos: [],
    views: [],
    materials: [],
    renders: [],
    scenes: [],
  }
  fs.mkdirSync(path.join(projectDir(p.id), 'images'), { recursive: true })
  projects.set(p.id, p)
  save(p)
  return p
}

/** Un travail arrêté peut finir après coup. Le projet a pu être supprimé, ou remplacé par une de ses copies : il n'y touche plus. */
const isGone = (p: Project) => projects.get(p.id) !== p

/** Écriture atomique : un arrêt brutal ne laisse jamais un projet à moitié écrit. */
export function save(p: Project): Project {
  if (isGone(p)) return p
  p.rev++
  const file = path.join(projectDir(p.id), 'projet.json')
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(p, null, 2))
  fs.renameSync(`${file}.tmp`, file)
  touched.set(p.id, Date.now())
  return p
}

/** Oublie un projet, sans toucher à ses fichiers. */
export function closeProject(id: string) {
  projects.delete(id)
  touched.delete(id)
}

const jobPictures = (v: View) => [...v.assemblies.map((a) => a.picture), ...v.retouches.flatMap((r) => [r.from, r.picture])]

/** Efface les fichiers d'une image, sauf si elle sert encore ailleurs (par exemple comme « avant » d'un rendu). */
export function dropPicture(p: Project, pic?: Picture) {
  if (!pic) return
  const used = [
    ...p.photos,
    ...p.materials.flatMap((m) => m.photos),
    ...p.views.flatMap(jobPictures),
    ...p.renders.flatMap((r) => [r.base, r.picture]),
    ...p.scenes.map((s) => s.base),
    p.filing?.near?.picture,
    p.filing?.far?.picture,
    ...Object.values(p.maquette?.patches ?? {}).map((x) => x.picture),
  ]
  if (used.some((x) => x?.id === pic.id || x?.today?.id === pic.id)) return
  for (const f of [pic.file, pic.thumb]) dropFile(p, f)
}

/** Pour les calques et les masques, qui n'appartiennent qu'à un seul travail. */
export function dropFile(p: Project, file?: string) {
  if (file && !isGone(p)) fs.rmSync(filePath(p.id, file), { force: true })
}

/** Retire un rendu partout où il est posé. Une version retenue qui ne pose plus rien disparaît. */
export function forgetRenders(p: Project, gone: Render[]) {
  const ids = new Set(gone.map((r) => r.id))
  p.renders = p.renders.filter((r) => !ids.has(r.id))
  for (const look of [...p.views.flatMap((v) => Object.values(v.works)), ...p.scenes]) for (const id of ids) swapPick(look, id)
  const empty = p.scenes.filter((s) => !ZONES.some((z) => changesZone(s, z)) && !s.base.elements?.length)
  p.scenes = p.scenes.filter((s) => !empty.includes(s))
  for (const r of gone) {
    dropPicture(p, r.picture)
    dropPicture(p, r.base)
    dropFile(p, r.area)
  }
  for (const s of empty) dropPicture(p, s.base)
}
