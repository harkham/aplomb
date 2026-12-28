import { createHash, randomBytes } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { csrf } from 'hono/csrf'
import type { Project, Remark } from '../shared/types.ts'
import { sheetsOf, wholeOf } from './export.ts'
import { page, shrink, type Group, type Shot } from './presentation.ts'
import { listProjects, newId, save } from './store.ts'

/** Au-delà, quelqu'un s'amuse : le fichier du projet ne doit pas gonfler. */
const MAX_REMARKS = 300
const PER_MINUTE = 8

export const newToken = () => randomBytes(16).toString('base64url')

/** Ce que voit la personne qui a le lien : les projets complets, puis les versions retenues à part. */
export async function groupsOf(p: Project): Promise<Group[]> {
  const variants = await Promise.all((p.variants ?? []).map(async (x) => ({ id: x.id, whole: wholeOf(p, x.id), sheets: await sheetsOf(p, { variant: x.id }) })))
  const alone = p.scenes.filter((s) => !p.variants?.some((x) => x.id === s.variantId))
  const kept = await Promise.all(alone.map(async (s) => ({ id: s.id, sheets: await sheetsOf(p, { scene: s.id }) })))
  return [...variants, ...kept].filter((g) => g.sheets.length)
}

/** Les images de chaque page ouverte, par adresse. L'adresse dépend de leur contenu : elles se gardent en cache. */
const shots = new Map<string, Map<string, Shot>>()
const ready = new Map<string, Promise<Buffer>>()
const READY = 80

async function build(p: Project, nonce: string) {
  const mine = new Map<string, Shot>()
  const html = await page(p, await groupsOf(p), p.share!.figures, {
    nonce,
    action: `/voir/${p.share!.token}/avis`,
    url: (shot) => {
      const id = createHash('sha256').update(`${p.id} ${shot.key} ${shot.side}`).digest('hex').slice(0, 24)
      mine.set(id, shot)
      return `/voir/${p.share!.token}/${id}.jpg`
    },
  })
  shots.set(p.id, mine)
  return html
}

function image(id: string, shot: Shot) {
  const hit = ready.get(id)
  if (hit) return hit
  const work = shrink(shot)
  ready.set(id, work)
  work.catch(() => ready.delete(id))
  if (ready.size > READY) ready.delete(ready.keys().next().value!)
  return work
}

const shared = (c: Context) => {
  const token = c.req.param('token') ?? ''
  return token.length > 15 ? listProjects().find((p) => p.share?.token === token) : undefined
}
const gone = (c: Context) => c.text("Ce lien ne montre plus rien : le partage a été arrêté, ou l'adresse est incomplète.", 404)
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/**
 * Les seules pages ouvertes à qui a le lien. Elles ne donnent accès à rien d'autre : ni aux autres projets, ni à Codex.
 * En ligne, elles ont leur propre port, pour que rien de privé ne puisse passer par là (voir deploy/k8s.yaml).
 */
export function guestPages(origin?: string) {
  const app = new Hono()
  app.use('/voir/*', csrf(origin ? { origin } : undefined))
  app.use('/voir/*', bodyLimit({ maxSize: 16 * 1024 }))
  app.use('/voir/*', async (c, next) => {
    await next()
    c.header('X-Robots-Tag', 'noindex, nofollow')
    c.header('X-Content-Type-Options', 'nosniff')
    // L'adresse est le secret : elle ne doit pas partir vers un autre site.
    c.header('Referrer-Policy', 'same-origin')
  })
  app.get('/voir/:token', async (c) => {
    const p = shared(c)
    if (!p) return gone(c)
    const nonce = randomBytes(12).toString('base64')
    c.header('Content-Security-Policy', `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`)
    c.header('Cache-Control', 'no-store')
    return c.html(await build(p, nonce))
  })
  app.get('/voir/:token/:file{[0-9a-f]{24}\\.jpg}', async (c) => {
    const p = shared(c)
    if (!p) return gone(c)
    const id = c.req.param('file').slice(0, 24)
    // Après un redémarrage, la page n'a pas encore été refaite.
    if (!shots.get(p.id)?.has(id)) await build(p, '')
    const shot = shots.get(p.id)?.get(id)
    if (!shot) return gone(c)
    return c.body(new Uint8Array(await image(id, shot)), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' })
  })
  app.post('/voir/:token/avis', async (c) => {
    const p = shared(c)
    if (!p) return gone(c)
    const b = await c.req.parseBody()
    const [about, name, text, liked] = [line(b.about, 20), line(b.name, 60), line(b.text, 500), b.liked === '1']
    const refuse = (message: string, status: 400 | 429) => (c.req.header('Accept') === 'application/json' ? c.json({ error: message }, status) : c.text(message, status))
    if (!name) return refuse('Écrivez votre prénom.', 400)
    if (!text && !liked) return refuse('Écrivez votre avis, ou choisissez « C’est mon préféré ».', 400)
    if (![...(p.variants ?? []), ...p.scenes].some((x) => x.id === about)) return refuse("Ce projet vient d'être retiré. Rechargez la page.", 400)
    const all = (p.remarks ??= [])
    const now = Date.now()
    if (all.length >= MAX_REMARKS || all.filter((r) => now - r.at < 60_000).length >= PER_MINUTE) return refuse('Trop d’avis d’un coup. Réessayez dans une minute.', 429)
    all.push({ id: newId(), about, name, text, liked, at: now, read: false } satisfies Remark)
    save(p)
    return c.req.header('Accept') === 'application/json' ? c.json({ ok: true }) : c.redirect(`/voir/${p.share!.token}#${about}`, 303)
  })
  return app
}
