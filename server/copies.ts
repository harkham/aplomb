import fs from 'node:fs'
import path from 'node:path'
import { KEPT_DAYS, type Project, type ProjectCopy, type TrashedProject } from '../shared/types.ts'
import { DATA } from './paths.ts'
import { closeProject, getProject, listProjects, openProject, projectDir, save, touchedAt } from './store.ts'

/**
 * De quoi revenir sur une erreur : une copie de chaque projet par jour où il a changé, et une corbeille pour les projets
 * supprimés. Tout reste sur le même disque : cela ne protège pas d'une panne.
 */
const COPIES = path.join(DATA, 'copies')
const TRASH = path.join(DATA, 'corbeille')
const DAY = 24 * 3600_000

const list = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
/** Les copies d'un projet portent leur date, en millisecondes. Une copie inachevée n'a pas un nom de nombre. */
const datesOf = (id: string) => list(path.join(COPIES, id)).map(Number).filter((x) => x > 0).sort((a, b) => a - b)
const copyDir = (id: string, at: number) => path.join(COPIES, id, String(at))
const read = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'projet.json'), 'utf8')) as Project

/**
 * Une image n'est jamais réécrite sous le même nom : les deux dossiers peuvent partager le même fichier, qui ne s'efface du disque
 * que lorsque plus aucun ne s'en sert. Sans pause entre deux fichiers, rien ne peut changer pendant la copie.
 */
function duplicate(from: string, to: string) {
  const draft = `${to}.tmp`
  fs.rmSync(draft, { recursive: true, force: true })
  fs.mkdirSync(path.join(draft, 'images'), { recursive: true })
  for (const f of list(from).filter((x) => /^projet.*\.json$/.test(x))) fs.copyFileSync(path.join(from, f), path.join(draft, f))
  for (const f of list(path.join(from, 'images'))) {
    const [a, b] = [from, draft].map((dir) => path.join(dir, 'images', f))
    // Certains disques ne savent pas partager un fichier.
    try { fs.linkSync(a, b) } catch { fs.copyFileSync(a, b, fs.constants.COPYFILE_FICLONE) }
  }
  fs.renameSync(draft, to)
}

/** Deux copies dans la même milliseconde auraient le même nom. */
function copyNow(id: string) {
  const at = Math.max(Date.now(), (datesOf(id).at(-1) ?? 0) + 1)
  duplicate(projectDir(id), copyDir(id, at))
}

export const copiesOf = (id: string): ProjectCopy[] => datesOf(id).reverse().flatMap((at) => {
  try {
    const p = read(copyDir(id, at))
    return [{ at, photos: p.photos.length, renders: p.renders.filter((r) => r.picture).length, scenes: p.scenes.length }]
  } catch {
    return []
  }
})

/** Remet le projet dans l'état d'une copie. L'état d'avant devient lui-même une copie : on peut toujours en revenir. */
export function restoreCopy(p: Project, at: number): Project | null {
  if (!datesOf(p.id).includes(at)) return null
  copyNow(p.id)
  const [next, old] = ['retour', 'avant'].map((name) => path.join(COPIES, p.id, name))
  for (const dir of [next, old]) fs.rmSync(dir, { recursive: true, force: true })
  duplicate(copyDir(p.id, at), next)
  closeProject(p.id)
  fs.renameSync(projectDir(p.id), old)
  fs.renameSync(next, projectDir(p.id))
  const back = openProject(p.id)
  if (!back) {
    // Une copie illisible ne doit pas prendre la place d'un projet qui s'ouvre.
    fs.renameSync(projectDir(p.id), next)
    fs.renameSync(old, projectDir(p.id))
    openProject(p.id)
    return null
  }
  fs.rmSync(old, { recursive: true, force: true })
  // Un partage arrêté depuis ne doit pas reprendre. Et la page ouverte ignore ce qui lui paraît plus ancien.
  return save(Object.assign(back, { share: p.share, rev: Math.max(p.rev, back.rev) }))
}

/** Chaque projet supprimé garde son dossier entier, au nom de la date et du projet. */
const trashed = () => list(TRASH).flatMap((name) => {
  const [, at, id] = /^(\d+)-([\w-]+)$/.exec(name) ?? []
  return id ? [{ id, at: Number(at), dir: path.join(TRASH, name) }] : []
}).sort((a, b) => b.at - a.at)

export function trashProject(id: string) {
  closeProject(id)
  fs.mkdirSync(TRASH, { recursive: true })
  fs.renameSync(projectDir(id), path.join(TRASH, `${Date.now()}-${id}`))
}

export const listTrash = (): TrashedProject[] => trashed().map(({ id, at, dir }) => {
  try {
    const p = read(dir)
    return { id, at, name: p.name, photos: p.photos.length }
  } catch {
    return { id, at, name: 'Projet illisible', photos: 0 }
  }
})

export function restoreTrash(id: string): Project | undefined {
  const found = trashed().find((x) => x.id === id)
  if (!found || getProject(id)) return undefined
  fs.renameSync(found.dir, projectDir(id))
  return openProject(id)
}

/** Efface pour de bon, copies comprises. */
export function emptyTrash(id: string) {
  const found = trashed().filter((x) => x.id === id)
  for (const { dir } of found) fs.rmSync(dir, { recursive: true, force: true })
  if (found.length && !getProject(id)) fs.rmSync(path.join(COPIES, id), { recursive: true, force: true })
}

/** Copie ce qui a changé depuis la dernière copie, une fois par jour, et efface ce qui a fait son temps. */
export function keepCopies(now = Date.now()) {
  const safely = (what: string, job: () => void) => {
    try { job() } catch (e) { console.error(`[copies] ${what} :`, e) }
  }
  const day = (t: number) => new Date(t).toDateString()
  for (const p of listProjects()) {
    safely(p.id, () => {
      const last = datesOf(p.id).at(-1)
      if (p.photos.length && (!last || (touchedAt(p) > last && day(last) !== day(now)))) copyNow(p.id)
      // La dernière reste toujours, même vieille : c'est la seule d'un projet qui ne bouge plus.
      for (const at of datesOf(p.id).slice(0, -1)) if (at < now - KEPT_DAYS * DAY) fs.rmSync(copyDir(p.id, at), { recursive: true, force: true })
    })
  }
  for (const { id, at } of trashed()) if (at < now - KEPT_DAYS * DAY) safely(id, () => emptyTrash(id))
}

/**
 * Au démarrage puis toutes les heures : la première vérification après minuit garde le travail de la veille. Un ordinateur éteint la
 * nuit fait sa copie le matin.
 */
export function startCopies() {
  keepCopies()
  setInterval(keepCopies, 3600_000).unref()
}
