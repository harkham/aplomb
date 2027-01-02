import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { serve, type HttpBindings } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { addPhoto, CATALOG, kindOf, makeOwn, ownName, SAMPLE, type CatalogItem } from '../shared/catalog.ts'
import { newFiling, piecesOf } from '../shared/filing.ts'
import { lookOf, tidy } from '../shared/looks.ts'
import { montage } from '../shared/montage.ts'
import { isClean, type Point, type Quad } from '../shared/plan.ts'
import { isColor, readTint } from '../shared/tint.ts'
import {
  angleOf, anglesOf, isBusy, isMisread, jobsOf, layerOf, MAX_VARIANTS, pansOf, partsOf, rootOf, SURFACES, surfaceOf, todayOf, versionsOf, ZONE_INFO, ZONES, zonesIn,
  type Angle, type Filing, type Gauge, type Look, type Material, type Own, type Picks, type Picture, type Project, type Reach, type Scale, type Scene, type Spot, type Surface, type Tint, type Tints, type Variant, type View, type Zone,
} from '../shared/types.ts'
import { canCopy, changesOf } from '../shared/same.ts'
import { isMaquette, type Finishes, type Maquette, type Patch } from '../shared/maquette.ts'
import { facesOf, guessMaterials } from '../shared/variants.ts'
import { codexInfo, models } from './codex.ts'
import { buildPdf, buildZip, safeName, sheetsOf, wholeOf, type Scope } from './export.ts'
import { buildFiling, buildFilingZip, facadeOf, isPiece, straightFacade } from './filing.ts'
import { copiesOf, emptyTrash, listTrash, restoreCopy, restoreTrash, startCopies, trashProject } from './copies.ts'
import { summaryOf } from './home.ts'
import { applyModel } from './model.ts'
import { storePicture } from './images.ts'
import {
  assemble, cancel, copyChanges, correctRender, createRenders, detectZones, placeElement, retouch, runAssembly, runRender, runRetouch, saveLayer, showVersion, stopLayer, undoCopy,
} from './jobs.ts'
import { compose, writeArea } from './layers.ts'
import { findAddress, MapError, parcelAt, rulesAt } from './maps.ts'
import { refreshAreas } from './measure.ts'
import { DATA } from './paths.ts'
import { buildPresentation } from './presentation.ts'
import { saveSettings, settings } from './settings.ts'
import { groupsOf, guestPages, newToken } from './share.ts'
import { modelFile } from './touch.ts'
import { cutOut } from './warp.ts'
import {
  createProject, dropFile, dropLoose, dropPicture, filePath, forgetRenders, getProject, listProjects, looseOf, moveAngle, newId, newView, save, workOf,
} from './store.ts'

const PORT = Number(process.env.PORT ?? 4173)
const HOST = process.env.HOST ?? '127.0.0.1'
/** Adresse publique, quand l'appli est en ligne derrière un mot de passe demandé avant elle (voir deploy/k8s.yaml). */
const PUBLIC = process.env.APLOMB_URL ? new URL(process.env.APLOMB_URL) : null
const SHARED = !PUBLIC && !['127.0.0.1', 'localhost', '::1'].includes(HOST)
const DIST = path.resolve(import.meta.dirname, '../dist')

/** Clé d'accès, demandée seulement aux appareils qui passent par le réseau. */
function accessKey(): string {
  const file = path.join(DATA, 'cle-partage.txt')
  if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(9).toString('base64url'), { mode: 0o600 })
  return fs.readFileSync(file, 'utf8').trim()
}
const KEY = SHARED ? accessKey() : ''

const app = new Hono<{ Bindings: HttpBindings }>()

app.onError((e, c) => {
  const status = e instanceof HTTPException ? e.status : e instanceof MapError ? 502 : 500
  if (status === 500) console.error(e)
  return c.json({ error: e.message || 'Erreur inattendue.' }, status)
})

const fail = (status: 400 | 404 | 409 | 413 | 502, message: string) => new HTTPException(status, { message })

app.use(async (c, next) => {
  const host = new URL(c.req.url).hostname.replace(/^\[|\]$/g, '')
  const local = ['localhost', '127.0.0.1', '::1'].includes(host)
  const onNetwork = SHARED && (/^[\d.]+$/.test(host) || host.includes(':') || host.endsWith('.local'))
  if (!local && !onNetwork && host !== PUBLIC?.hostname) return c.text('Adresse refusée.', 403)

  // Le lien de partage porte sa propre clé : il ne donne accès qu'à un seul projet, en lecture.
  if (c.req.path.startsWith('/voir/')) return next()
  const from = c.env.incoming.socket.remoteAddress ?? ''
  if (!SHARED || ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(from)) return next()
  if (c.req.query('cle') === KEY) {
    setCookie(c, 'cle', KEY, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 24 * 180 })
    return c.redirect('/')
  }
  if (getCookie(c, 'cle') !== KEY) return c.text("Ouvrez le lien complet qui vous a été envoyé, avec sa clé d'accès.", 401)
  return next()
})
app.route('/', guestPages(PUBLIC?.origin))
// En ligne, le chiffrement s'arrête avant l'appli : elle se croit en http alors que le navigateur est en https.
app.use('/api/*', csrf(PUBLIC ? { origin: PUBLIC.origin } : undefined))
app.use('/api/*', bodyLimit({ maxSize: 60 * 1024 * 1024, onError: () => { throw fail(413, 'Photo trop lourde (60 Mo maximum).') } }))

const projectOf = (c: Context): Project => {
  const p = getProject(c.req.param('id') ?? '')
  if (!p) throw fail(404, "Ce projet n'existe plus.")
  return p
}
const pick = <T extends { id: string }>(list: T[], id: string | undefined, what: string): T => {
  const x = list.find((y) => y.id === id)
  if (!x) throw fail(404, `${what} n'existe plus. Rechargez la page.`)
  return x
}
const viewOf = (p: Project, c: Context) => pick(p.views, c.req.param('vid'), 'Ce dossier')
/** Une photo de la maison, ou une vue assemblée, avec ses changements. */
const angleIn = (p: Project, root: string | undefined): Angle => {
  const a = angleOf(p, root)
  if (!a) throw fail(404, "Cette photo n'existe plus. Rechargez la page.")
  return a
}
const photoOf = (p: Project, c: Context) => angleIn(p, c.req.param('pid'))
const materialOf = (p: Project, c: Context) => pick(p.materials, c.req.param('mid'), 'Ce matériau')
const renderOf = (p: Project, c: Context) => pick(p.renders, c.req.param('rid'), 'Ce rendu')

const body = async (c: Context): Promise<Record<string, unknown>> => {
  const b = await c.req.json().catch(() => null)
  if (!b || typeof b !== 'object') throw fail(400, 'Requête illisible.')
  return b as Record<string, unknown>
}
const text = (v: unknown, max = 2000): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)
const photoIds = (p: Project, v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v)].filter((id) => p.photos.some((x) => x.id === id)) : []

const isZone = (v: unknown): v is Zone => ZONES.includes(v as Zone)
const number = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined

const quadOf = (v: unknown): Quad => {
  const points = (Array.isArray(v) ? v : []).map((q: Partial<Point>) => ({ x: number(q?.x, -0.5, 1.5) ?? NaN, y: number(q?.y, -0.5, 1.5) ?? NaN }))
  if (points.length !== 4 || !isClean(points as Quad)) throw fail(400, 'Les quatre coins ne forment pas un rectangle lisible.')
  return points as Quad
}
const gaugeOf = (v: unknown): Gauge | undefined => {
  const g = (v ?? {}) as Partial<Gauge>
  const [x, y, width, height] = [g.x, g.y, g.width, g.height].map((n) => number(n, 0, 1))
  const h = number(g.h, 0.05, 50)
  return x !== undefined && y !== undefined && width && height && h ? { x, y, width, height, h, w: number(g.w, 0.05, 50) ?? null } : undefined
}
const materialIn = (p: Project, renderId?: string) => p.renders.find((r) => r.id === renderId)?.materialId
/** Ne garde que les rendus de ce dossier, chacun sur sa zone. */
const picksOf = (p: Project, view: View, v: unknown): Picks =>
  Object.fromEntries(Object.entries((v ?? {}) as object).filter(([zone, id]) =>
    p.renders.some((r) => r.id === id && r.zone === zone && r.viewId === view.id)))

/** Rien d'autre que des couleurs. */
const tintOf = (v: unknown): Tint | undefined => {
  const t = v as Tint | null | undefined
  return t && isColor(t.to) ? { to: t.to, name: text(t.name, 60)?.trim() || t.to, ...(isColor(t.from) && { from: t.from }) } : undefined
}
const tintsOf = (v: unknown): Tints =>
  Object.fromEntries(ZONES.flatMap((zone) => {
    const t = tintOf((v as Tints | null)?.[zone])
    return t ? [[zone, t]] : []
  }))
/** Le numéro d'un pan dans le calque. */
const panOf = (v: unknown): number | undefined => {
  const id = v === '' || v === null ? NaN : Number(v)
  return Number.isInteger(id) && id > 0 && id < 256 ? id : undefined
}
/** Ce que portent les pans qui ne suivent pas leur zone. */
const ownOf = (p: Project, view: View, v: unknown): NonNullable<Look['own']> =>
  Object.fromEntries(Object.entries((v ?? {}) as Record<string, Partial<Own> | null>).flatMap(([id, o]) => {
    if (!panOf(id) || !o || !isZone(o.zone)) return []
    const [found, tint] = [picksOf(p, view, { [o.zone]: o.pick })[o.zone], tintOf(o.tint)]
    return [[id, { zone: o.zone, ...(found && { pick: found }), ...(tint && { tint }) }]]
  }))

/** Les choix faits sur la maquette, partie par partie. */
const finishesOf = (m: Maquette, v: unknown): Finishes =>
  Object.fromEntries([...m.parts, ...m.floors.filter((f) => !f.fixed)].flatMap(({ id }) => {
    const mine = (v as Finishes | null)?.[id]
    const tints = tintsOf(Object.fromEntries(ZONES.map((z) => [z, mine?.[z]?.tint])))
    const kept = ZONES.flatMap((zone) => {
      const from = text(mine?.[zone]?.from, 60)
      const ok = from && /^[mc]:[\w-]+$/.test(from)
      return ok || tints[zone] ? [[zone, { ...(ok && { from }), ...(tints[zone] && { tint: tints[zone] }) }]] : []
    })
    return kept.length ? [[id, Object.fromEntries(kept)]] : []
  }))

const bytes = async (file: unknown) => (file instanceof File && file.size ? Buffer.from(await file.arrayBuffer()) : null)

/** Une photo retouchée encore utilisée ne se supprime pas : les rendus perdraient leur « avant ». */
function keepIfUsed(p: Project, pictureId?: string) {
  const used = pictureId && (p.renders.some((r) => r.base.id === pictureId) || p.scenes.some((s) => s.base.id === pictureId)
    || p.views.some((v) => v.retouches.some((r) => r.from.id === pictureId)))
  if (used) throw fail(409, "Cette image sert de départ à un rendu, à une retouche ou à une version retenue. Supprimez-les d'abord.")
}
function dropLayers(p: Project, view: View, pictureId?: string) {
  for (const l of view.layers.filter((x) => x.pictureId === pictureId)) {
    cancel(l.id)
    dropFile(p, l.file)
  }
  view.layers = view.layers.filter((x) => x.pictureId !== pictureId)
}

async function upload(p: Project, c: Context): Promise<Picture> {
  const file = (await c.req.parseBody()).photo
  if (!(file instanceof File)) throw fail(400, 'Aucune photo reçue.')
  const name = file.name.replace(/\.[^.]+$/, '')
  return storePicture(p.id, Buffer.from(await file.arrayBuffer()), name).catch((e: Error) => { throw fail(400, e.message) })
}

// Réglages
app.get('/api/codex', async (c) => c.json(await codexInfo()))
app.get('/api/settings', (c) => c.json(settings()))
app.patch('/api/settings', async (c) => {
  const b = await body(c)
  const { model, company } = settings()
  const next = (b.company ?? {}) as Record<string, unknown>
  const logo = typeof next.logo === 'string' && next.logo.length < 2_000_000 && /^(data:image\/(png|jpeg|webp);base64,[\w+/=]+)?$/.test(next.logo) ? next.logo : company.logo
  const wanted = text(b.model, 80)
  if (wanted && !(await models()).some((m) => m.id === wanted)) throw fail(400, "Ce modèle n'est pas disponible sur ce compte.")
  return c.json(saveSettings({
    model: wanted ?? model,
    company: {
      name: text(next.name, 120)?.trim() ?? company.name,
      contact: text(next.contact, 300)?.trim() ?? company.contact,
      email: text(next.email, 120)?.trim() ?? company.email,
      logo,
    },
  }))
})

// Projets
app.get('/api/projects', (c) => c.json(listProjects().map(summaryOf)))
app.post('/api/projects', async (c) => {
  const name = text((await body(c)).name, 120)?.trim()
  if (!name) throw fail(400, 'Donnez un nom au projet.')
  return c.json(createProject(name))
})
app.get('/api/projects/:id', async (c) => {
  const p = projectOf(c)
  await refreshAreas(p)
  return c.json(p)
})
app.patch('/api/projects/:id', async (c) => {
  const p = projectOf(c)
  const b = await body(c)
  p.name = text(b.name, 120)?.trim() || p.name
  p.brief.replace = text(b.replace) ?? p.brief.replace
  p.brief.keep = text(b.keep) ?? p.brief.keep
  return c.json(save(p))
})
/** La maison en 3D, mesurée à part. La remplacer garde les choix déjà faits. */
app.put('/api/projects/:id/maquette', async (c) => {
  const p = projectOf(c)
  const m = await body(c)
  if (!isMaquette(m)) throw fail(400, 'Maquette illisible.')
  const old = p.maquette?.patches ?? {}
  const same = (a: Patch, b?: Patch) => !!b && JSON.stringify([a.photo, a.quad]) === JSON.stringify([b.photo, b.quad])
  const patches = Object.fromEntries(Object.entries(m.patches).map(([k, x]) => [k, { ...x, picture: same(x, old[k]) ? old[k].picture : undefined }]))
  // Ses vues ne montreraient plus la même maison : la page en refera.
  for (const f of p.maquette?.guides ?? []) dropFile(p, f)
  p.maquette = { ...m, guides: undefined, patches, looks: p.maquette ? p.maquette.looks : finishesOf(m, m.looks) }
  for (const x of Object.values(old)) dropPicture(p, x.picture)
  return c.json(save(p))
})
/** Garde l'image redressée d'une matière d'aujourd'hui. */
app.put('/api/projects/:id/maquette/patches/:key', async (c) => {
  const p = projectOf(c)
  const key = c.req.param('key')
  if (!p.maquette || !Object.hasOwn(p.maquette.patches, key)) throw fail(404, "Cette matière n'est pas dans la maquette.")
  const picture = await upload(p, c)
  const patch = p.maquette.patches[key]
  const old = patch.picture
  patch.picture = picture
  dropPicture(p, old)
  return c.json(save(p))
})
app.patch('/api/projects/:id/maquette', async (c) => {
  const p = projectOf(c)
  if (!p.maquette) throw fail(404, "Ce projet n'a pas de maquette.")
  p.maquette.looks = finishesOf(p.maquette, (await body(c)).looks)
  return c.json(save(p))
})
/** Reporte sur des photos les choix faits sur la maquette. `vue` : deux images où chaque bâtiment porte sa lettre, faites par la page. */
app.post('/api/projects/:id/maquette/photos', async (c) => {
  const p = projectOf(c)
  const m = p.maquette
  if (!m) throw fail(404, "Ce projet n'a pas de maquette.")
  if (!Object.values(m.looks).some((x) => Object.keys(x).length)) throw fail(400, "Changez d'abord quelque chose sur la maquette.")
  const form = await c.req.parseBody({ all: true })
  const wanted = (() => { try { return JSON.parse(String(form.to)) as unknown } catch { return [] } })()
  const angles = (Array.isArray(wanted) ? wanted : []).map((id) => angleIn(p, text(id)))
  if (!angles.length) throw fail(400, 'Choisissez au moins une photo.')
  for (const { view, base } of angles) {
    const layer = layerOf(view, base)
    if (view.inside || !layer?.file || isMisread(view, layer)) throw fail(400, `Détectez d'abord les zones de « ${view.name} », vu du dehors.`)
  }
  const views = [form.vue].flat().filter((x): x is File => x instanceof File && x.size > 0).slice(0, 2)
  if (views.length) {
    const guides = await Promise.all(views.map(async (x) => {
      const file = `${newId()}-maquette.jpg`
      await sharp(Buffer.from(await x.arrayBuffer())).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 88 }).toFile(filePath(p.id, file)).catch(() => { throw fail(400, 'Vue de la maquette illisible.') })
      return file
    }))
    for (const f of m.guides ?? []) dropFile(p, f)
    m.guides = guides
  }
  if (!m.guides?.length) throw fail(400, 'Rouvrez la vue 3D, puis recommencez.')
  // Un matériau du catalogue essayé en 3D devient un matériau du projet : une photo ne peut porter que ceux-là.
  for (const look of Object.values(m.looks)) {
    for (const [zone, f] of Object.entries(look)) {
      const item = f.from?.startsWith('c:') && CATALOG.find((x) => x.id === f.from!.slice(2))
      if (item) f.from = `m:${(p.materials.find((x) => x.surface === surfaceOf(zone as Zone) && x.name === item.name) ?? (await addFromCatalog(p, item))).id}`
      // Supprimé depuis : seule sa teinte reste.
      else if (f.from && !p.materials.some((x) => `m:${x.id}` === f.from)) delete f.from
    }
  }
  for (const root of new Set(angles.map((a) => a.root))) applyModel(p, root)
  return c.json(save(p))
})
const stopJobs = (p: Project) => { for (const job of [...p.renders, ...p.views.flatMap(jobsOf)]) cancel(job.id) }
app.delete('/api/projects/:id', (c) => {
  const p = projectOf(c)
  stopJobs(p)
  trashProject(p.id)
  return c.json({ ok: true })
})

// Revenir en arrière : les copies d'un projet, et la corbeille
app.get('/api/projects/:id/copies', (c) => c.json(copiesOf(projectOf(c).id)))
app.post('/api/projects/:id/copies/:at/restore', (c) => {
  const p = projectOf(c)
  stopJobs(p)
  const back = restoreCopy(p, Number(c.req.param('at')))
  if (!back) throw fail(404, "Cette copie n'existe plus, ou ne s'ouvre pas.")
  return c.json(back)
})
app.get('/api/trash', (c) => c.json(listTrash()))
app.post('/api/trash/:id/restore', (c) => {
  const p = restoreTrash(c.req.param('id'))
  if (!p) throw fail(404, "Ce projet n'est plus dans la corbeille.")
  return c.json(p)
})
app.delete('/api/trash/:id', (c) => {
  emptyTrash(c.req.param('id'))
  return c.json(listTrash())
})

// Photos de la maison
/** Arrive dans un dossier, ou attend d'être rangée. */
app.post('/api/projects/:id/photos', async (c) => {
  const p = projectOf(c)
  const photo = await upload(p, c)
  const viewId = (await c.req.parseBody()).viewId
  p.photos.push(photo)
  const view = p.views.find((v) => v.id === viewId) ?? looseOf(p)
  view.photoIds.push(photo.id)
  return c.json(save(p))
})
/** Range la photo ailleurs (`viewId`, juste avant la photo `before`), ou change ce qu'on y voit. */
app.patch('/api/projects/:id/photos/:pid', async (c) => {
  const p = projectOf(c)
  const { view, root, photo } = photoOf(p, c)
  const b = await body(c)
  if (typeof b.viewId === 'string') {
    moveAngle(p, root, view, b.viewId ? pick(p.views, b.viewId, 'Ce dossier') : looseOf(p), text(b.before))
    return c.json(save(p))
  }
  const work = workOf(view, root)
  if (typeof b.shown === 'string' && versionsOf(view, photo).some((x) => x.id === b.shown)) await showVersion(p, view, root, b.shown)
  if (b.picks) {
    const old = work.picks
    work.picks = picksOf(p, view, b.picks)
    // Un autre matériau vient avec sa propre couleur.
    for (const zone of ZONES) if (materialIn(p, old[zone]) !== materialIn(p, work.picks[zone])) delete work.tints?.[zone]
  }
  if (b.tints) work.tints = tintsOf(b.tints)
  if (b.own) work.own = ownOf(p, view, b.own)
  if (b.picks || b.own) Object.assign(work, tidy(work, layerOf(view, photoOf(p, c).base)?.pans))
  return c.json(save(p))
})
/** Supprime une photo ou une vue assemblée, avec tout ce qu'on y a fait. */
app.delete('/api/projects/:id/photos/:pid', (c) => {
  const p = projectOf(c)
  const { view, root, photo, work } = photoOf(p, c)
  if (work.copy) cancel(work.copy.id)
  p.photos = p.photos.filter((x) => x.id !== root)
  view.photoIds = view.photoIds.filter((id) => id !== root)
  view.assemblies = view.assemblies.filter((a) => a.picture?.id !== root)
  delete view.works[root]
  delete p.filing?.walls[root]
  const scenes = p.scenes.filter((s) => rootOf(s.base) === root)
  p.scenes = p.scenes.filter((s) => !scenes.includes(s))
  const retouches = view.retouches.filter((r) => rootOf(r.from) === root)
  view.retouches = view.retouches.filter((r) => !retouches.includes(r))
  const renders = p.renders.filter((r) => rootOf(r.base) === root)
  for (const job of [...renders, ...retouches]) cancel(job.id)
  forgetRenders(p, renders)
  const pictures = [photo, ...retouches.flatMap((r) => [r.picture, r.from, todayOf(r.from)]), ...scenes.flatMap((s) => [s.base, todayOf(s.base)])]
  for (const pic of pictures) {
    dropLayers(p, view, pic?.id)
    dropPicture(p, pic)
  }
  for (const r of retouches) dropFile(p, r.area)
  dropLoose(p)
  return c.json(save(p))
})

// Reprendre les mêmes changements sur d'autres photos
app.post('/api/projects/:id/photos/:pid/copy', async (c) => {
  const p = projectOf(c)
  const from = photoOf(p, c)
  const { parts, elements } = changesOf(p, from)
  if (!parts.length && !elements.length) throw fail(400, "Il n'y a encore aucun changement à reprendre sur cette photo.")
  const { to } = await body(c)
  const targets = [...new Set(Array.isArray(to) ? to : [])].map((id) => angleIn(p, text(id)))
  if (targets.some((a) => !canCopy(from.view, a.view))) throw fail(400, "Les changements d'une pièce ne se reprennent que sur les autres photos de cette pièce.")
  const roots = targets.map((a) => a.root).filter((id) => id !== from.root)
  if (!roots.length) throw fail(400, 'Choisissez au moins une photo.')
  for (const root of roots) copyChanges(p, from.root, root)
  return c.json(save(p))
})
app.delete('/api/projects/:id/photos/:pid/copy', (c) => {
  const p = projectOf(c)
  undoCopy(p, photoOf(p, c))
  return c.json(save(p))
})
/** L'avis de reprise a été lu. */
app.post('/api/projects/:id/photos/:pid/copy/seen', (c) => {
  const p = projectOf(c)
  const { view, root, work } = photoOf(p, c)
  if (!isBusy(work.copy?.status)) delete workOf(view, root).copy
  return c.json(save(p))
})

// Dossiers
app.post('/api/projects/:id/views', async (c) => {
  const p = projectOf(c)
  const b = await body(c)
  const inside = b.inside === true
  const view = { ...newView(text(b.name, 80)?.trim() || (inside ? 'Nouvelle pièce' : 'Nouveau dossier')), ...(inside && { inside }) }
  // Les photos pas encore rangées restent en dernier.
  p.views.splice(p.views.filter((v) => !v.loose).length, 0, view)
  for (const id of photoIds(p, b.photoIds)) moveAngle(p, id, angleIn(p, id).view, view)
  return c.json(save(p))
})
app.patch('/api/projects/:id/views/:vid', async (c) => {
  const p = projectOf(c)
  const v = viewOf(p, c)
  const b = await body(c)
  v.name = text(b.name, 80)?.trim() || v.name
  v.instructions = text(b.instructions) ?? v.instructions
  // Les photos pas encore rangées sont mélangées : c'est leur futur dossier qui dira ce qu'elles montrent.
  if (typeof b.inside === 'boolean' && !v.loose) {
    if (b.inside) v.inside = true
    else delete v.inside
  }
  return c.json(save(p))
})
/** Supprime le dossier, pas ses photos : elles redeviennent à ranger, avec leurs changements. */
app.delete('/api/projects/:id/views/:vid', (c) => {
  const p = projectOf(c)
  const v = viewOf(p, c)
  if (v.loose) throw fail(400, 'Rangez ou supprimez les photos une à une.')
  for (const { root } of anglesOf(p, v)) moveAngle(p, root, v, looseOf(p))
  for (const a of v.assemblies) cancel(a.id)
  p.views = p.views.filter((x) => x !== v)
  if (p.filing) delete p.filing.scenes[v.id]
  return c.json(save(p))
})
app.post('/api/projects/:id/views/:vid/assemblies', async (c) => {
  const p = projectOf(c)
  const v = viewOf(p, c)
  const ids = photoIds(p, (await body(c)).photoIds)
  if (ids.length < 2 || ids.length > 6) throw fail(400, 'Choisissez entre 2 et 6 photos à assembler.')
  return c.json(assemble(p, v, ids))
})
app.post('/api/projects/:id/views/:vid/assemblies/:aid/retry', (c) => {
  const p = projectOf(c)
  const v = viewOf(p, c)
  const a = pick(v.assemblies, c.req.param('aid'), 'Cet assemblage')
  if (a.status === 'error') runAssembly(p, v, a)
  return c.json(save(p))
})
/** Un assemblage raté ou en cours. Une fois réussi, il se supprime comme une photo. */
app.delete('/api/projects/:id/views/:vid/assemblies/:aid', (c) => {
  const p = projectOf(c)
  const v = viewOf(p, c)
  const a = pick(v.assemblies, c.req.param('aid'), 'Cet assemblage')
  if (a.picture) throw fail(409, 'Cette vue est terminée : supprimez-la comme une photo.')
  cancel(a.id)
  v.assemblies = v.assemblies.filter((x) => x !== a)
  return c.json(save(p))
})

// Zones d'une photo
app.post('/api/projects/:id/photos/:pid/layer/detect', (c) => {
  const p = projectOf(c)
  // « reste » : garder les murs d'une pièce, et n'ajouter que ce qui n'avait pas été cherché.
  detectZones(p, photoOf(p, c), c.req.query('reste') === '1')
  return c.json(save(p))
})
app.delete('/api/projects/:id/photos/:pid/layer/detect', (c) => {
  const p = projectOf(c)
  const { view, base } = photoOf(p, c)
  stopLayer(view, layerOf(view, base))
  return c.json(save(p))
})
app.put('/api/projects/:id/photos/:pid/layer', async (c) => {
  const p = projectOf(c)
  const file = await bytes((await c.req.parseBody()).calque)
  if (!file) throw fail(400, 'Zones illisibles.')
  await saveLayer(p, photoOf(p, c), file)
  await refreshAreas(p)
  return c.json(p)
})
app.patch('/api/projects/:id/photos/:pid/layer', async (c) => {
  const p = projectOf(c)
  const { view, base } = photoOf(p, c)
  const layer = layerOf(view, base)
  if (!layer?.file) throw fail(400, "Détectez d'abord les zones de cette photo.")
  const s = (await body(c)).scale as Partial<Scale> | null
  if (!s) delete layer.scale
  else {
    const [x1, y1, x2, y2] = [s.x1, s.y1, s.x2, s.y2].map((n) => number(n, 0, 1))
    const meters = number(s.meters, 0.05, 200)
    if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined || !meters) throw fail(400, 'Mesure illisible.')
    layer.scale = { x1, y1, x2, y2, meters, pitch: number(s.pitch, 5, 90) ?? 45 }
  }
  await refreshAreas(p)
  return c.json(save(p))
})

// Retouches d'une photo
app.post('/api/projects/:id/photos/:pid/retouches', async (c) => {
  const p = projectOf(c)
  const a = photoOf(p, c)
  const form = await c.req.parseBody()
  const wanted = text(form.text, 1000)?.trim()
  if (!wanted) throw fail(400, 'Écrivez ce qui doit changer sur la photo.')
  const area = await bytes(form.area)
  return c.json(retouch(p, a, wanted, area ? await writeArea(p.id, area, a.base) : undefined))
})
app.post('/api/projects/:id/photos/:pid/elements', async (c) => {
  const p = projectOf(c)
  const a = photoOf(p, c)
  const b = await body(c)
  const m = pick(p.materials, text(b.materialId), 'Cet élément')
  const replaces = b.replaces ? pick(a.view.retouches, text(b.replaces), 'Cet élément') : undefined
  if (m.surface !== 'element') throw fail(400, `« ${m.name} » est un matériau : il se pose sur une partie de la maison.`)
  const [w, h] = [number(b.w, 0.1, 20), number(b.h, 0.1, 20)]
  if (!w || !h) throw fail(400, "Indiquez la largeur et la hauteur de l'élément, en mètres.")
  const surround = b.surround !== false
  // La prochaine fois, on repart de ces choix.
  Object.assign(m, { size: { w, h }, surround })
  const work = workOf(a.view, a.root)
  work.gauge = gaugeOf(b.gauge) ?? work.gauge
  return c.json(placeElement(p, a, { materialId: m.id, name: m.name, quad: quadOf(b.quad), w, h, surround }, text(b.text, 1000)?.trim() ?? '', replaces))
})
app.post('/api/projects/:id/photos/:pid/retouches/:tid/retry', (c) => {
  const p = projectOf(c)
  const { view } = photoOf(p, c)
  const r = pick(view.retouches, c.req.param('tid'), 'Cette retouche')
  if (r.status === 'error') runRetouch(p, view, r)
  return c.json(save(p))
})
app.delete('/api/projects/:id/photos/:pid/retouches/:tid', async (c) => {
  const p = projectOf(c)
  const { view, root } = photoOf(p, c)
  const r = pick(view.retouches, c.req.param('tid'), 'Cette retouche')
  keepIfUsed(p, r.picture?.id)
  cancel(r.id)
  view.retouches = view.retouches.filter((x) => x !== r)
  // On revient à l'image d'avant la retouche.
  const work = workOf(view, root)
  if (r.picture && work.shown === r.picture.id) await showVersion(p, view, root, r.from.id)
  dropLayers(p, view, r.picture?.id)
  for (const pic of [r.picture, r.from, todayOf(r.from)]) dropPicture(p, pic)
  dropFile(p, r.area)
  return c.json(save(p))
})

// Matériaux
const SAMPLES = path.resolve(import.meta.dirname, '../web/public/catalogue')
async function addFromCatalog(p: Project, x: CatalogItem): Promise<Material> {
  const sample = await storePicture(p.id, fs.readFileSync(path.join(SAMPLES, `${x.id}.jpg`)), SAMPLE)
  if (x.surface === 'element') sample.cutout = true
  const m: Material = { id: newId(), surface: x.surface, name: x.name, notes: x.notes, photos: [sample], price: null, size: x.size, surround: x.surround }
  p.materials.push(m)
  return m
}
app.post('/api/projects/:id/materials', async (c) => {
  const p = projectOf(c)
  // Une photo suffit : le nom viendra d'elle, au premier rendu.
  const photo = c.req.header('content-type')?.startsWith('multipart/') ? await upload(p, c) : undefined
  const b = photo ? await c.req.parseBody() : await body(c)
  const model = CATALOG.find((x) => x.id === b.catalogId)
  if (model) {
    await addFromCatalog(p, model)
    return c.json(save(p))
  }
  const surface = SURFACES.includes(b.surface as Surface) ? (b.surface as Surface) : 'mur'
  const said = text(b.name, 80)?.trim()
  if (!photo && !said) throw fail(400, 'Ajoutez une photo du matériau, ou décrivez-le.')
  const name = photo ? ownName(surface, said) : said!
  const { size, surround } = kindOf(name)
  p.materials.push({ id: newId(), surface, name, notes: '', photos: photo ? [photo] : [], price: null, ...(surface === 'element' && { size, surround }) })
  return c.json(save(p))
})
app.patch('/api/projects/:id/materials/:mid', async (c) => {
  const p = projectOf(c)
  const m = materialOf(p, c)
  const b = await body(c)
  const name = text(b.name, 80)?.trim()
  if (name && name !== m.name) Object.assign(m, { name, auto: undefined })
  m.notes = text(b.notes) ?? m.notes
  if (b.price === null) m.price = null
  else m.price = number(b.price, 0, 100_000) || m.price
  if (m.size) m.size = { w: number(b.w, 0.1, 20) ?? m.size.w, h: number(b.h, 0.1, 20) ?? m.size.h }
  return c.json(save(p))
})
app.delete('/api/projects/:id/materials/:mid', (c) => {
  const p = projectOf(c)
  const m = materialOf(p, c)
  p.materials = p.materials.filter((x) => x !== m)
  const renders = p.renders.filter((r) => r.materialId === m.id)
  for (const r of renders) cancel(r.id)
  forgetRenders(p, renders)
  for (const x of p.variants ?? []) for (const zone of ZONES) if (x.materials[zone] === m.id) delete x.materials[zone]
  for (const pic of m.photos) dropPicture(p, pic)
  return c.json(save(p))
})
app.post('/api/projects/:id/materials/:mid/photos', async (c) => {
  const p = projectOf(c)
  const m = materialOf(p, c)
  for (const pic of addPhoto(m, await upload(p, c))) dropPicture(p, pic)
  return c.json(save(p))
})
/** Extrait l'objet seul d'une photo d'exemple, à partir de ses quatre coins. */
app.post('/api/projects/:id/materials/:mid/photos/:pid/cutout', async (c) => {
  const p = projectOf(c)
  const m = materialOf(p, c)
  const photo = pick(m.photos, c.req.param('pid'), 'Cette photo')
  if (!m.size) throw fail(400, 'Seul un élément à placer se détoure.')
  const jpg = await cutOut(filePath(p.id, photo.file), quadOf((await body(c)).quad), m.size.w / m.size.h)
  const next = { ...(await storePicture(p.id, jpg, 'Modèle détouré')), cutout: true }
  const old = m.photos.filter((x) => x.cutout)
  m.photos = [next, ...m.photos.filter((x) => !x.cutout)]
  for (const x of [...old, ...makeOwn(m)]) dropPicture(p, x)
  return c.json(save(p))
})
app.delete('/api/projects/:id/materials/:mid/photos/:pid', (c) => {
  const p = projectOf(c)
  const m = materialOf(p, c)
  const photo = pick(m.photos, c.req.param('pid'), 'Cette photo')
  m.photos = m.photos.filter((x) => x !== photo)
  dropPicture(p, photo)
  return c.json(save(p))
})

// Rendus
app.post('/api/projects/:id/renders', async (c) => {
  const p = projectOf(c)
  const b = await body(c)
  const count = Math.min(3, Math.max(1, Math.round(Number(b.count)) || 1))
  const wanted = (Array.isArray(b.wanted) ? (b.wanted as { photoId: string; materialId: string; zone: Zone; pan?: number }[]) : []).map((x) => {
    if (!isZone(x?.zone)) throw fail(400, 'Choisissez une partie de la maison.')
    const angle = angleIn(p, x.photoId)
    const material = pick(p.materials, x.materialId, 'Ce matériau')
    if (material.surface !== surfaceOf(x.zone)) throw fail(400, `« ${material.name} » ne se pose pas sur ${ZONE_INFO[x.zone].the}.`)
    // Même si d'anciennes zones en parlent : le dossier a pu changer de sorte depuis.
    if (!zonesIn(angle.view).includes(x.zone)) throw fail(400, `${ZONE_INFO[x.zone].name} : cela ne se voit que ${angle.view.inside ? 'du dehors' : 'dans une pièce'}.`)
    const layer = layerOf(angle.view, angle.base)
    if ((layer?.file || x.zone === 'soubassement') && !layer?.shares[x.zone]) {
      throw fail(400, `Les zones de cette photo ne comprennent pas ${ZONE_INFO[x.zone].the}. Dessinez d'abord cette partie.`)
    }
    const pan = panOf(x.pan)
    if (pan && !pansOf(layer, x.zone).some((y) => y.id === pan)) throw fail(409, 'Les zones de cette photo ont changé. Choisissez de nouveau où poser ce matériau.')
    return { angle, material, zone: x.zone, pan }
  })
  if (!wanted.length) throw fail(400, 'Choisissez une photo et un matériau.')
  return c.json(createRenders(p, wanted, count))
})
app.post('/api/projects/:id/renders/:rid/correct', async (c) => {
  const p = projectOf(c)
  const r = renderOf(p, c)
  const form = await c.req.parseBody()
  const correction = text(form.text)?.trim()
  if (!correction) throw fail(400, 'Écrivez ce qui doit être corrigé.')
  if (!r.picture) throw fail(400, "Ce rendu n'est pas terminé.")
  const area = await bytes(form.area)
  return c.json(correctRender(p, r, correction, { area: area ? await writeArea(p.id, area, r.base) : undefined, pan: panOf(form.pan) }))
})
app.post('/api/projects/:id/renders/:rid/retry', (c) => {
  const p = projectOf(c)
  const r = renderOf(p, c)
  if (r.status === 'error') runRender(p, r)
  return c.json(save(p))
})
app.delete('/api/projects/:id/renders/:rid', (c) => {
  const p = projectOf(c)
  const r = renderOf(p, c)
  cancel(r.id)
  forgetRenders(p, [r])
  return c.json(save(p))
})

// Projets pour toute la maison
const variantOf = (p: Project, c: Context) => pick(p.variants ?? [], c.req.param('xid'), 'Ce projet complet')
app.post('/api/projects/:id/variants', (c) => {
  const p = projectOf(c)
  const all = (p.variants ??= [])
  if (all.length >= MAX_VARIANTS) throw fail(400, `${MAX_VARIANTS} projets au plus, pour qu'ils restent lisibles côte à côte.`)
  const names = all.map((x) => x.name)
  const name = ['Projet 1', 'Projet 2', 'Projet 3'].find((n) => !names.includes(n)) ?? 'Autre projet'
  // Le suivant part du précédent : on n'y change que ce qu'on veut comparer.
  const last = all.at(-1)
  all.push({ id: newId(), name, materials: last ? { ...last.materials } : guessMaterials(p), tints: { ...last?.tints } })
  return c.json(save(p))
})
app.patch('/api/projects/:id/variants/:xid', async (c) => {
  const p = projectOf(c)
  const x = variantOf(p, c)
  const b = await body(c)
  x.name = text(b.name, 60)?.trim() || x.name
  if (b.materials) {
    x.materials = Object.fromEntries(Object.entries(b.materials as Variant['materials']).filter(([zone, id]) =>
      isZone(zone) && p.materials.some((m) => m.id === id && m.surface === surfaceOf(zone))))
  }
  if (b.tints) x.tints = tintsOf(b.tints)
  return c.json(save(p))
})
app.delete('/api/projects/:id/variants/:xid', (c) => {
  const p = projectOf(c)
  const x = variantOf(p, c)
  p.variants = p.variants!.filter((y) => y !== x)
  return c.json(save(p))
})
/** Demande à Codex toutes les images qui manquent à ce projet. */
app.post('/api/projects/:id/variants/:xid/renders', async (c) => {
  const p = projectOf(c)
  const missing = facesOf(p, variantOf(p, c)).flatMap((f) => f.missing.map((m) => ({ angle: angleIn(p, f.root), zone: m.zone, material: p.materials.find((x) => x.id === m.materialId)! })))
  if (!missing.length) throw fail(400, 'Toutes les images de ce projet existent déjà.')
  return c.json(createRenders(p, missing, 1, false))
})
/** Retient ce projet pour chaque dossier. Le dossier de la mairie le reprend aussitôt. */
app.post('/api/projects/:id/variants/:xid/keep', (c) => {
  const p = projectOf(c)
  const x = variantOf(p, c)
  const scenes = facesOf(p, x).flatMap((f) => sceneOf(p, f.view, f.base, f.look, x.name) ?? []).map((s) => ({ ...s, variantId: x.id }))
  if (!scenes.length) throw fail(400, 'Ce projet ne change encore rien sur les façades.')
  p.scenes = [...p.scenes.filter((s) => s.variantId !== x.id), ...scenes]
  const f = filingOf(p)
  for (const s of scenes) f.scenes[s.viewId] = s.id
  return c.json(save(p))
})

// Versions retenues
/** Fige ce qu'on voit sur une photo. Rien si elle est restée comme aujourd'hui. */
function sceneOf(p: Project, v: View, base: Picture, look: Look, name?: string): Scene | null {
  const used = partsOf(p, v, base, look)
  if (!used.length && !base.elements?.length) return null
  return {
    id: newId(), viewId: v.id, base, createdAt: Date.now(),
    name: name ?? [...used.map((x) => x.name), ...(base.elements ?? []).map((x) => x.name)].join(' + ').slice(0, 80),
    ...lookOf(used),
  }
}
app.post('/api/projects/:id/scenes', async (c) => {
  const p = projectOf(c)
  const b = await body(c)
  const a = angleIn(p, text(b.photoId))
  const s = sceneOf(p, a.view, a.base, a.work)
  if (!s) throw fail(400, "Posez d'abord un matériau, une teinte ou un élément sur cette photo.")
  // Pour le dossier de la mairie, la même version peut déjà avoir été retenue.
  const known = b.declare === true && p.scenes.findLast((x) => x.viewId === s.viewId && montage(p, a.view, x.base, x) === montage(p, a.view, s.base, s))
  if (!known) p.scenes.push(s)
  if (b.declare === true) filingOf(p).scenes[s.viewId] = (known || s).id
  return c.json(save(p))
})
app.patch('/api/projects/:id/scenes/:sid', async (c) => {
  const p = projectOf(c)
  const s = pick(p.scenes, c.req.param('sid'), 'Cette version')
  s.name = text((await body(c)).name, 80)?.trim() || s.name
  return c.json(save(p))
})
app.delete('/api/projects/:id/scenes/:sid', (c) => {
  const p = projectOf(c)
  const s = pick(p.scenes, c.req.param('sid'), 'Cette version')
  p.scenes = p.scenes.filter((x) => x !== s)
  dropPicture(p, s.base)
  dropPicture(p, s.base.today)
  return c.json(save(p))
})

// Lien de partage
/** Les adresses de cet ordinateur, celle du wifi en premier : un VPN en donne aussi une, que le téléphone de la famille n'atteint pas. */
const lan = () => {
  const home = (ip: string) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(ip)
  const all = Object.values(os.networkInterfaces()).flat().flatMap((i) => (i && i.family === 'IPv4' && !i.internal ? [i.address] : []))
  return all.sort((a, b) => Number(home(b)) - Number(home(a)))
}
app.get('/api/reach', (c) => {
  const [ip] = SHARED ? lan() : []
  const online = PUBLIC && PUBLIC.hostname !== 'localhost'
  return c.json((online ? { origin: PUBLIC.origin, from: 'partout' } : ip ? { origin: `http://${ip}:${PORT}`, from: 'wifi' } : { origin: PUBLIC?.origin ?? `http://localhost:${PORT}`, from: 'ici' }) satisfies Reach)
})
app.post('/api/projects/:id/share', async (c) => {
  const p = projectOf(c)
  if (!(await groupsOf(p)).length) throw fail(400, "Il n'y a encore rien à montrer. Retenez une version, ou composez un projet dans « Toute la maison ».")
  p.share ??= { token: newToken(), figures: true }
  return c.json(save(p))
})
app.patch('/api/projects/:id/share', async (c) => {
  const p = projectOf(c)
  const { figures } = await body(c)
  if (p.share && typeof figures === 'boolean') p.share.figures = figures
  return c.json(save(p))
})
/** Le lien cesse de marcher aussitôt. Les avis reçus restent. */
app.delete('/api/projects/:id/share', (c) => {
  const p = projectOf(c)
  delete p.share
  return c.json(save(p))
})
app.post('/api/projects/:id/remarks/read', (c) => {
  const p = projectOf(c)
  for (const r of p.remarks ?? []) r.read = true
  return c.json(save(p))
})
app.delete('/api/projects/:id/remarks/:mid', (c) => {
  const p = projectOf(c)
  const r = pick(p.remarks ?? [], c.req.param('mid'), 'Cet avis')
  p.remarks = p.remarks!.filter((x) => x !== r)
  return c.json(save(p))
})

// Export
const attachment = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16)}`)}`
const FORMATS = { pdf: 'application/pdf', zip: 'application/zip', html: 'text/html; charset=utf-8' }
app.get('/api/projects/:id/export/:format', async (c) => {
  const p = projectOf(c)
  const format = c.req.param('format') as keyof typeof FORMATS
  if (!Object.hasOwn(FORMATS, format)) throw fail(404, 'Format inconnu.')
  const [scene, photo, variant] = [c.req.query('scene'), c.req.query('photo'), c.req.query('variant')]
  const scope: Scope = scene ? { scene } : photo ? { photo } : variant ? { variant } : c.req.query('scope') === 'kept' ? 'kept' : 'all'
  const sheets = await sheetsOf(p, scope)
  if (!sheets.length) throw fail(400, "Rien à exporter pour l'instant.")
  const figures = c.req.query('chiffres') !== 'non'
  const whole = wholeOf(p, variant)
  const data = format === 'pdf' ? await buildPdf(p, sheets, figures, whole) : format === 'zip' ? await buildZip(p, sheets, figures, whole) : Buffer.from(await buildPresentation(p, sheets, figures, whole))
  return c.body(new Uint8Array(data), 200, { 'Content-Type': FORMATS[format], 'Content-Disposition': attachment(`${safeName(p.name)}.${format}`) })
})

// Dossier de déclaration préalable
const filingOf = (p: Project): Filing => (p.filing ??= newFiling())
const spotOf = (b: Record<string, unknown>): Spot => {
  const [lon, lat] = [number(b.lon, -180, 180), number(b.lat, -80, 80)]
  if (lon === undefined || lat === undefined) throw fail(400, 'Point illisible sur la carte.')
  return { lon, lat }
}
app.get('/api/addresses', async (c) => c.json(await findAddress(text(c.req.query('q'), 200)?.trim() || 'France')))
app.patch('/api/projects/:id/filing', async (c) => {
  const p = projectOf(c)
  const f = filingOf(p)
  const b = await body(c)
  f.owner = text(b.owner, 120) ?? f.owner
  f.address = text(b.address, 200) ?? f.address
  f.summary = text(b.summary) ?? f.summary
  f.execution = text(b.execution) ?? f.execution
  f.noFar = text(b.noFar, 600) ?? f.noFar
  if (typeof b.guarded === 'boolean' || b.guarded === null) f.guarded = b.guarded
  for (const [viewId, id] of Object.entries((b.scenes ?? {}) as object)) {
    if (p.views.some((v) => v.id === viewId) && (id === '' || p.scenes.some((s) => s.id === id && s.viewId === viewId))) f.scenes[viewId] = id
  }
  return c.json(save(p))
})
/** Place la maison : le cadastre et les protections se retrouvent tout seuls. */
app.post('/api/projects/:id/filing/place', async (c) => {
  const p = projectOf(c)
  const b = await body(c)
  const place = spotOf(b)
  const [parcel, rules] = await Promise.all([parcelAt(place), rulesAt(place)])
  const f = filingOf(p)
  // Déplacer un peu le repère ne doit pas défaire la liste des parcelles.
  const known = f.parcels.some((x) => x.id === parcel?.id)
  Object.assign(f, { place, ...rules, parcels: known ? f.parcels : parcel ? [parcel] : [] })
  f.address = text(b.address, 200)?.trim() || f.address
  return c.json(save(p))
})
/** Ajoute la parcelle touchée sur la carte, ou la retire. */
app.post('/api/projects/:id/filing/parcels', async (c) => {
  const p = projectOf(c)
  const parcel = await parcelAt(spotOf(await body(c)))
  if (!parcel) throw fail(404, "Aucune parcelle à cet endroit : un chemin ou une rue n'en a pas.")
  const f = filingOf(p)
  f.parcels = f.parcels.some((x) => x.id === parcel.id) ? f.parcels.filter((x) => x.id !== parcel.id) : [...f.parcels, parcel]
  return c.json(save(p))
})
const shotName = (c: Context) => {
  const which = c.req.param('which')
  if (which !== 'near' && which !== 'far') throw fail(404, 'Photo inconnue.')
  return which
}
const setShot = (p: Project, which: 'near' | 'far', picture?: Picture) => {
  const f = filingOf(p)
  const old = f[which]?.picture
  if (picture) f[which] = { picture }
  else delete f[which]
  if (old && old.id !== picture?.id) dropPicture(p, old)
}
app.post('/api/projects/:id/filing/shots/:which', async (c) => {
  const p = projectOf(c)
  const which = shotName(c)
  setShot(p, which, await upload(p, c))
  return c.json(save(p))
})
app.patch('/api/projects/:id/filing/shots/:which', async (c) => {
  const p = projectOf(c)
  const which = shotName(c)
  const b = await body(c)
  if (b.photoId) setShot(p, which, pick(p.photos, text(b.photoId), 'Cette photo'))
  const shot = filingOf(p)[which]
  if (!shot) throw fail(400, "Choisissez d'abord une photo.")
  if (b.lon !== undefined) shot.from = spotOf(b)
  return c.json(save(p))
})
app.delete('/api/projects/:id/filing/shots/:which', (c) => {
  const p = projectOf(c)
  setShot(p, shotName(c))
  return c.json(save(p))
})
/** Coins du mur corrigés à la main. Sans coins : retour au calcul automatique. */
app.put('/api/projects/:id/filing/walls/:root', async (c) => {
  const p = projectOf(c)
  const { quad } = await body(c)
  const f = filingOf(p)
  if (quad) f.walls[c.req.param('root')] = quadOf(quad)
  else delete f.walls[c.req.param('root')]
  return c.json(save(p))
})
app.get('/api/projects/:id/filing/:format', async (c) => {
  const p = projectOf(c)
  const format = c.req.param('format')
  if (format !== 'pdf' && format !== 'zip') throw fail(404, 'Format inconnu.')
  const only = c.req.query('piece')
  if (only && !isPiece(only)) throw fail(404, 'Pièce inconnue.')
  const ready = piecesOf(p).filter((x) => x.status === 'ready' && (!only || x.code === only))
  if (!ready.length) throw fail(400, "Cette pièce n'est pas encore prête.")
  const data = format === 'zip' ? await buildFilingZip(p) : await buildFiling(p, isPiece(only) ? only : undefined)
  const name = `${safeName(only ? `${only} ${p.name}` : `Dossier mairie, ${p.name}`)}.${format}`
  return c.body(new Uint8Array(data), 200, {
    'Content-Type': FORMATS[format],
    // Une seule pièce s'ouvre dans le navigateur, pour la vérifier.
    'Content-Disposition': only ? attachment(name).replace('attachment', 'inline') : attachment(name),
  })
})
/** La façade redressée d'une version retenue, pour vérifier le plan avant de l'imprimer. */
app.get('/files/:id/redressee/:sid', async (c) => {
  const p = projectOf(c)
  const s = pick(p.scenes, c.req.param('sid'), 'Cette version')
  const view = pick(p.views, s.viewId, 'Ce dossier')
  const plan = await facadeOf(p, view, s.base)
  if (!plan) throw fail(404, 'Aucune dimension connue sur cette façade.')
  const jpg = await straightFacade(await compose(p, view, s.base, s), plan)
  return c.body(new Uint8Array(jpg), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' })
})

/**
 * La façade avec les rendus choisis, montée à la demande. L'adresse contient tout ce dont l'image
 * dépend (photo, calque, rendus, teintes, pièce ou façade) : elle peut donc rester en cache indéfiniment.
 */
app.get('/files/:id/montage/:vid', async (c) => {
  const p = projectOf(c)
  const v = viewOf(p, c)
  const baseId = c.req.query('base')
  const base = [...anglesOf(p, v).flatMap((a) => [...versionsOf(v, a.photo), todayOf(a.base)]), ...p.scenes.map((s) => s.base), ...p.renders.map((r) => r.base)].find((x) => x.id === baseId)
  if (!base) throw fail(404, 'Image introuvable.')
  // « toit.3-5.<rendu>.<teinte> » : voir shared/montage.ts.
  const own = (c.req.queries('pans') ?? []).flatMap((s) => {
    const [zone, ids = '', pick, tint] = s.split('.')
    return ids.split('-').map((id) => [id, { zone, pick, tint: readTint(tint) }])
  })
  const look: Look = {
    own: ownOf(p, v, Object.fromEntries(own)),
    picks: picksOf(p, v, Object.fromEntries(ZONES.map((z) => [z, c.req.query(z)]))),
    tints: Object.fromEntries(ZONES.flatMap((z) => {
      const t = readTint(c.req.query(`t-${z}`))
      return t ? [[z, t]] : []
    })),
  }
  // L'adresse dit si c'est une pièce : le dossier a pu changer de sorte depuis qu'elle a été écrite.
  const jpg = await compose(p, { ...v, inside: c.req.query('piece') === '1' }, base, look, c.req.query('mini') ? 640 : c.req.query('moyen') ? 1200 : 2048)
  const name = c.req.query('nom')
  return c.body(new Uint8Array(jpg), 200, {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'private, max-age=31536000, immutable',
    ...(name && { 'Content-Disposition': attachment(`${safeName(name)}.jpg`) }),
  })
})
app.get('/files/:id/:file', (c) => {
  const p = projectOf(c)
  const file = c.req.param('file')
  if (!/^[\w-]+\.(jpg|webp|png)$/.test(file)) throw fail(404, 'Image introuvable.')
  const full = filePath(p.id, file)
  if (!fs.existsSync(full)) throw fail(404, 'Image introuvable.')
  const name = c.req.query('nom')
  return c.body(new Uint8Array(fs.readFileSync(full)), 200, {
    'Content-Type': file.endsWith('.webp') ? 'image/webp' : file.endsWith('.png') ? 'image/png' : 'image/jpeg',
    'Cache-Control': 'private, max-age=31536000, immutable',
    ...(name && { 'Content-Disposition': attachment(`${safeName(name)}.jpg`) }),
  })
})

/** Les fichiers du modèle de « Toucher ». Leur adresse est leur empreinte : le navigateur peut les garder pour toujours. */
app.get('/api/touch/:sha', async (c) => {
  const found = await modelFile(c.req.param('sha')).catch(() => { throw fail(502, 'L’outil « Toucher » n’a pas pu être téléchargé. Réessayez dans un moment.') })
  if (!found) throw fail(404, 'Fichier inconnu.')
  return c.body(Readable.toWeb(fs.createReadStream(found.file)) as ReadableStream, 200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(found.size),
    'Cache-Control': 'private, max-age=31536000, immutable',
  })
})

app.all('/api/*', () => { throw fail(404, 'Adresse inconnue.') })
app.use('*', serveStatic({ root: path.relative(process.cwd(), DIST) || '.', precompressed: true }))

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
  startCopies()
  console.log(`\n  Aplomb est prêt : ${PUBLIC?.origin ?? `http://localhost:${PORT}`}`)
  if (SHARED) {
    for (const ip of lan()) console.log(`  Depuis un autre appareil du même réseau : http://${ip}:${PORT}/?cle=${KEY}`)
  }
  console.log()
}).on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Le port ${PORT} est déjà utilisé : Aplomb est peut-être déjà ouvert.` : e)
  process.exit(1)
})

// En ligne, les pages de partage passent par un port à part : le reste de l'appli n'y existe pas.
if (process.env.GUEST_PORT) serve({ fetch: guestPages(PUBLIC?.origin).fetch, port: Number(process.env.GUEST_PORT), hostname: HOST })

// Dans un conteneur, rien n'arrête Node à sa place. Les projets sont toujours entiers sur le disque.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0))
