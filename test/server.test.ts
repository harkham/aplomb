// The real server, on throwaway data and with a fake Codex: nothing is sent and nothing is billed.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import { maquette } from '../examples/maison-3d.ts'
import { describe, outdated } from '../shared/filing.ts'
import { montage } from '../shared/montage.ts'
import { codeOf, emptyPans, fromPixels, toPixels, type Pans } from '../shared/pans.ts'
import { isSame } from '../shared/same.ts'
import { MODEL } from '../shared/touch.ts'
import { angleOf, CODE_STEP, isBusy, isMisread, partsOf, zoneCode, type Layer, type Project, type ProjectCopy, type ProjectSummary, type TrashedProject } from '../shared/types.ts'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aplomb-test-'))
/**
 * Paints `map.png`, or the map it is told to follow, whatever the photo. As the real one sometimes does, its first answer
 * has no picture, and it reports a lost connection before it ends well. The file `silent` holds how many calls stay without
 * an answer, and `pids` the process of each of those. The file `answer` holds what to say besides its usual answer.
 */
const codex = path.join(data, 'codex')
let server: ChildProcess
/** Where the server finds the outline model: it answers, but never with the right file. */
const models = http.createServer((_, r) => r.end('something else'))
let port = 0
let url = ''

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number }
    s.close(() => resolve(port))
  })
})

async function start() {
  server = spawn(process.execPath, ['server/index.ts'], {
    cwd: path.join(import.meta.dirname, '..'),
    env: { PATH: process.env.PATH, HOME: data, APLOMB_DATA: data, PORT: String(port), CODEX_BIN: codex, CODEX_HOME: data, CODEX_LIMIT: '3', APLOMB_MODEL_URL: `http://127.0.0.1:${(models.address() as { port: number }).port}` },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${url}/api/projects`).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('The server did not start.')
}
const stop = () => new Promise((resolve) => { server.once('exit', resolve); server.kill() })

async function call<T = Project>(method: string, route: string, body?: object, status = 200): Promise<T> {
  const form = body instanceof FormData
  const r = await fetch(`${url}/api${route}`, { method, headers: { Origin: url, ...(body && !form && { 'Content-Type': 'application/json' }) }, body: form ? body : body && JSON.stringify(body) })
  const text = await r.text()
  assert.equal(r.status, status, `${method} ${route}: ${text}`)
  return JSON.parse(text) as T
}
/** fetch always sends the real host: this one can lie. */
const statusFor = (host: string, route: string) => new Promise<number>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: route, headers: { Host: host } }, (r) => { r.resume(); resolve(r.statusCode!) }).on('error', reject)
})
const photo = async (name: string) => {
  const jpg = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c9b08a' } })
    .withExif({ IFD0: { Make: 'Test' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '48/1 0/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '2/1 0/1 0/1' } }).jpeg().toBuffer()
  assert.ok((await sharp(jpg).metadata()).exif, 'the test photo has no metadata to lose')
  const form = new FormData()
  form.set('photo', new File([new Uint8Array(jpg)], name, { type: 'image/jpeg' }))
  return form
}

before(async () => {
  fs.writeFileSync(codex, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), args = process.argv.slice(2), home = process.env.CODEX_HOME
if (args[0] === 'debug') console.log('{"models":[]}')
if (args[0] !== 'exec') process.exit()
process.stdin.resume().on('end', () => {
  const calls = path.join(home, 'calls'), n = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').length : 0
  const images = args.filter((a, i) => args[i - 1] === '--image'), id = 'thread-' + n
  fs.appendFileSync(calls, String(images.length))
  const silent = path.join(home, 'silent'), left = fs.existsSync(silent) ? Number(fs.readFileSync(silent, 'utf8')) : 0
  if (left) {
    fs.writeFileSync(silent, String(left - 1))
    fs.appendFileSync(path.join(home, 'pids'), process.pid + ' ')
    return setInterval(() => {}, 1000)
  }
  if (n) {
    fs.mkdirSync(path.join(home, 'generated_images', id), { recursive: true })
    fs.copyFileSync(images[2] ?? path.join(home, 'map.png'), path.join(home, 'generated_images', id, 'a.png'))
  }
  // Asked where an element goes on another photo, it does not see it there.
  const corner = { x: 0, y: 0 }, answer = JSON.stringify({ libelle: 'ok', visible: false, haut_gauche: corner, haut_droit: corner, bas_droit: corner, bas_gauche: corner,
    ...(fs.existsSync(path.join(home, 'answer')) && JSON.parse(fs.readFileSync(path.join(home, 'answer'), 'utf8'))) })
  for (const e of [{ type: 'thread.started', thread_id: id }, { type: 'error', message: 'Reconnecting... 1/5' }, { type: 'item.completed', item: { type: 'agent_message', text: answer } }, { type: 'turn.completed' }]) console.log(JSON.stringify(e))
})
`, { mode: 0o755 })
  await new Promise<void>((resolve) => models.listen(0, '127.0.0.1', resolve))
  port = await freePort()
  url = `http://localhost:${port}`
  await start()
})
after(async () => {
  await stop()
  models.close()
  fs.rmSync(data, { recursive: true, force: true })
})

test('a photo joins its folder without its metadata, GPS position included', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const folder = (await call('POST', `/projects/${id}/views`, { name: 'Street side' })).views[0]
  const form = await photo('street.jpg')
  form.set('viewId', folder.id)
  const p = await call('POST', `/projects/${id}/photos`, form)
  assert.deepEqual(p.views.find((v) => v.id === folder.id)!.photoIds, [p.photos[0].id])
  const stored = await fetch(`${url}/files/${id}/${p.photos[0].file}`)
  assert.equal(stored.headers.get('content-type'), 'image/jpeg')
  const { exif, width } = await sharp(Buffer.from(await stored.arrayBuffer())).metadata()
  assert.equal(exif, undefined)
  assert.equal(width, 900)
})

test('projects survive a restart', async () => {
  const { id } = await call('POST', '/projects', { name: 'Kept' })
  await call('POST', `/projects/${id}/materials`, { catalogId: 'ardoise' })
  await stop()
  await start()
  const p = await call('GET', `/projects/${id}`)
  assert.equal(p.name, 'Kept')
  assert.equal(p.materials[0].surface, 'toit')
})

test('a deleted project leaves the site at once, and comes back from the trash after a restart', async () => {
  const { id } = await call('POST', '/projects', { name: 'Regretted' })
  const { photos } = await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))
  const image = () => fetch(`${url}/files/${id}/${photos[0].file}`).then((r) => r.status)
  await call('DELETE', `/projects/${id}`)
  assert.equal(await image(), 404)
  await call('GET', `/projects/${id}`, undefined, 404)
  await stop()
  await start()
  assert.ok((await call<TrashedProject[]>('GET', '/trash')).some((x) => x.id === id))
  assert.equal((await call('POST', `/trash/${id}/restore`)).name, 'Regretted')
  assert.equal(await image(), 200)
  await call('POST', `/trash/${id}/restore`, undefined, 404)

  // The copy of the day is made when the app starts.
  await stop()
  await start()
  const [copy] = await call<ProjectCopy[]>('GET', `/projects/${id}/copies`)
  await call('PATCH', `/projects/${id}`, { name: 'Renamed' })
  assert.equal((await call('POST', `/projects/${id}/copies/${copy.at}/restore`)).name, 'Regretted')
  await call('POST', `/projects/${id}/copies/1/restore`, undefined, 404)
})

test('without zones, a material does not land just anywhere', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const { photos } = await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))
  const { materials } = await call('POST', `/projects/${id}/materials`, { catalogId: 'ardoise' })
  await call('POST', `/projects/${id}/renders`, { wanted: [{ photoId: photos[0].id, materialId: materials[0].id, zone: 'mur' }] }, 400)
})

test('the home page starts with the project last worked on, and shows one photo per side of the house', async () => {
  const first = await call('POST', '/projects', { name: 'First' })
  const second = await call('POST', '/projects', { name: 'Second' })
  const home = async () => (await call<ProjectSummary[]>('GET', '/projects')).filter((p) => [first.id, second.id].includes(p.id))
  assert.deepEqual((await home()).map((p) => p.name), ['Second', 'First'])
  const [street, yard] = (await call('POST', `/projects/${first.id}/views`, { name: 'Street side' }), await call('POST', `/projects/${first.id}/views`, { name: 'Yard' })).views
  for (const folder of [street, street, street, street, yard]) {
    const form = await photo('a.jpg')
    form.set('viewId', folder.id)
    await call('POST', `/projects/${first.id}/photos`, form)
  }
  const [latest, other] = await home()
  assert.deepEqual([latest.name, latest.photos, other.name, other.sides.length], ['First', 5, 'Second', 0])
  // One per folder, then other photos so that the page is not left half empty.
  assert.deepEqual(latest.sides.map((s) => s.name), ['Street side', 'Yard', 'Street side', 'Street side'])
  assert.equal(new Set(latest.sides.map((s) => s.root)).size, 4)
  assert.deepEqual([latest.sides[0].project, latest.sides[0].parts], [null, []], 'nothing was changed yet')
  const shown = await fetch(`${url}${latest.sides[0].today}&mini=1`)
  assert.equal(shown.headers.get('content-type'), 'image/jpeg')
  assert.equal((await sharp(Buffer.from(await shown.arrayBuffer())).metadata()).width, 640)
})

test('another site cannot act on the projects', async () => {
  assert.equal(await statusFor('evil.example', '/api/projects'), 403, 'a domain pointed at this computer')
  const forged = await fetch(`${url}/api/projects`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' }, body: '{"name":"Forged"}' })
  assert.equal(forged.status, 403)
})

test('a file request never leaves the images of the project', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  for (const file of ['..%2Fprojet.json', '%2e%2e%2f%2e%2e%2f%2e%2e%2freglages.json', 'projet.json']) {
    assert.equal(await statusFor(`localhost:${port}`, `/files/${id}/${file}`), 404, file)
  }
})

test('a share link opens one project, until sharing stops', async () => {
  const { id } = await call('POST', '/projects', { name: 'Shared house' })
  await call('POST', `/projects/${id}/share`, undefined, 400)
  // Something to show: a photo that is all wall, repainted without Codex.
  const root = (await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))).photos[0].id
  const zones = new FormData()
  const wall = zoneCode('mur') * CODE_STEP
  zones.set('calque', new File([new Uint8Array(await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: wall, g: wall, b: wall } } }).png().toBuffer())], 'zones.png'))
  await call('PUT', `/projects/${id}/photos/${root}/layer`, zones)
  await call('PATCH', `/projects/${id}/photos/${root}`, { tints: { mur: { to: '#1b588f', name: 'Blue' } } })
  assert.equal((await call('POST', `/projects/${id}/scenes`, { photoId: root })).scenes.length, 1)
  const { share } = await call('POST', `/projects/${id}/share`)
  const open = () => fetch(`${url}/voir/${share!.token}`)
  const page = await open()
  assert.equal(page.status, 200)
  assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/)
  assert.equal((await fetch(`${url}/voir/${'x'.repeat(22)}`)).status, 404, 'a guessed address')
  await call('DELETE', `/projects/${id}/share`)
  assert.equal((await open()).status, 404)
})

test('walls are told apart, and one left as it is stays so on the next photo of the folder', async () => {
  // Two walls that touch, under one roof, on a black sky.
  const rect = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
  await sharp(Buffer.from(`<svg width="900" height="600">${rect(0, 0, 900, 600, '#000')}${rect(0, 100, 900, 100, '#00f')}${rect(0, 200, 300, 300, '#f00')}${rect(300, 200, 600, 300, '#f0f')}</svg>`)).png().toFile(path.join(data, 'map.png'))
  const { id } = await call('POST', '/projects', { name: 'House' })
  const folder = (await call('POST', `/projects/${id}/views`, { name: 'Yard' })).views[0].id
  const roots: string[] = []
  for (const name of ['a.jpg', 'b.jpg']) {
    const form = await photo(name)
    form.set('viewId', folder)
    roots.push((await call('POST', `/projects/${id}/photos`, form)).photos.at(-1)!.id)
  }
  const detect = async (root: string): Promise<{ layer: Layer; pans: Pans }> => {
    let p = await call('POST', `/projects/${id}/photos/${root}/layer/detect`)
    const find = () => p.views.flatMap((v) => v.layers).find((l) => l.pictureId === root)!
    for (let i = 0; i < 100 && isBusy(find().status); i++) {
      await new Promise((r) => setTimeout(r, 100))
      p = await call('GET', `/projects/${id}`)
    }
    assert.equal(find().status, 'done', find().error)
    const file = Buffer.from(await (await fetch(`${url}/files/${id}/${find().file}`)).arrayBuffer())
    const { data: raw, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true })
    return { layer: find(), pans: fromPixels(raw, info.channels, info) }
  }
  const at = (p: Pans, x: number, y: number) => p.ids[y * p.width + x]

  const first = await detect(roots[0])
  const [left, right] = [at(first.pans, 100, 350), at(first.pans, 700, 350)]
  assert.ok(left && right && left !== right)
  assert.equal(codeOf(first.pans, left), zoneCode('mur'))
  assert.equal(codeOf(first.pans, at(first.pans, 100, 150)), zoneCode('toit'))
  assert.ok(Math.abs(first.layer.shares.mur! - 0.5) < 0.02)

  first.pans.off[left] = 1
  const png = await sharp(toPixels(first.pans), { raw: { width: 900, height: 600, channels: 3 } }).png().toBuffer()
  const zones = new FormData()
  zones.set('calque', new File([new Uint8Array(png)], 'zones.png'))
  const saved = (await call('PUT', `/projects/${id}/photos/${roots[0]}/layer`, zones)).views.flatMap((v) => v.layers)[0]
  assert.ok(Math.abs(saved.shares.mur! - 1 / 3) < 0.02, 'only the wall that changes counts')

  const second = await detect(roots[1])
  assert.equal(codeOf(second.pans, at(second.pans, 700, 350)), zoneCode('mur'))
  assert.ok(at(second.pans, 100, 350), 'the wall is still known')
  assert.equal(codeOf(second.pans, at(second.pans, 100, 350)), 0, 'and left as it is')
  assert.equal(fs.readFileSync(path.join(data, 'calls'), 'utf8'), '113', 'one image, asked again, then the photo with its model and its map')
})

/** The next calls to Codex stay without an answer. */
const silence = (calls: number) => fs.writeFileSync(path.join(data, 'silent'), String(calls))
const callCount = () => fs.readFileSync(path.join(data, 'calls'), 'utf8').length
const until = async (id: string, ready: (p: Project) => boolean) => {
  for (let i = 0; i < 100; i++) {
    const p = await call('GET', `/projects/${id}`)
    if (ready(p)) return p
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('Still waiting after 10 seconds.')
}
const layersOf = (p: Project) => p.views.flatMap((v) => v.layers)
const allWall = async () => {
  const wall = zoneCode('mur') * CODE_STEP
  const zones = new FormData()
  zones.set('calque', new File([new Uint8Array(await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: wall, g: wall, b: wall } } }).png().toBuffer())], 'zones.png'))
  return zones
}

test('a search for zones can be stopped, and Codex stops with it', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const root = (await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))).photos[0].id
  silence(1)
  await call('POST', `/projects/${id}/photos/${root}/layer/detect`)
  await until(id, () => fs.readFileSync(path.join(data, 'silent'), 'utf8') === '0' && fs.existsSync(path.join(data, 'pids')))
  const pid = Number(fs.readFileSync(path.join(data, 'pids'), 'utf8').trim().split(' ').at(-1))
  process.kill(pid, 0)
  assert.deepEqual(layersOf(await call('DELETE', `/projects/${id}/photos/${root}/layer/detect`)), [])
  await until(id, () => { try { process.kill(pid, 0); return false } catch { return true } })
})

test('an image that never comes is given up, without asking for another one', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const root = (await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))).photos[0].id
  silence(1)
  const before = callCount()
  await call('POST', `/projects/${id}/photos/${root}/layer/detect`)
  const [layer] = layersOf(await until(id, (p) => !isBusy(layersOf(p)[0].status)))
  assert.equal(layer.status, 'error')
  assert.match(layer.error!, /3 secondes/)
  assert.equal(callCount() - before, 1)
})

test('a question without an answer is asked again, then the copy can be resumed or undone', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const [a, b] = [(await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))).photos[0].id, (await call('POST', `/projects/${id}/photos`, await photo('b.jpg'))).photos[1].id]
  for (const root of [a, b]) await call('PUT', `/projects/${id}/photos/${root}/layer`, await allWall())
  const material = (await call('POST', `/projects/${id}/materials`, { surface: 'element', name: 'Door' })).materials[0].id
  const quad = [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }, { x: 0.6, y: 0.8 }, { x: 0.4, y: 0.8 }]
  await call('POST', `/projects/${id}/photos/${a}/elements`, { materialId: material, quad, w: 1, h: 2 })
  const placed = await until(id, (p) => !isBusy(p.views[0].retouches[0].status))
  assert.equal(placed.views[0].retouches[0].status, 'done', placed.views[0].retouches[0].error)
  for (const [root, to] of [[a, '#1b588f'], [b, '#e3b23c']]) await call('PATCH', `/projects/${id}/photos/${root}`, { tints: { mur: { to, name: to } } })

  const copyOf = (p: Project) => p.views[0].works[b].copy!
  const copy = async () => {
    await call('POST', `/projects/${id}/photos/${a}/copy`, { to: [b] })
    return until(id, (p) => !isBusy(copyOf(p).status))
  }
  silence(2)
  let before = callCount()
  let p = await copy()
  assert.equal(callCount() - before, 2, 'asked twice, then given up')
  assert.equal(copyOf(p).status, 'error')
  assert.match(copyOf(p).error!, /« Door » .*3 secondes/)
  assert.equal(p.views[0].works[b].tints?.mur?.to, '#1b588f', 'what could be copied stays')

  silence(1)
  before = callCount()
  p = await copy()
  assert.equal(callCount() - before, 2, 'the second question gets its answer')
  assert.deepEqual([copyOf(p).status, copyOf(p).skipped], ['done', ['Door']])
  p = await call('DELETE', `/projects/${id}/photos/${b}/copy`)
  assert.equal(p.views[0].works[b].tints?.mur?.to, '#e3b23c', 'back to what it was before the first try')
})

test('a retouch changes the circled spot, and nothing else', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const root = (await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))).photos[0].id
  // As the page draws it: white on black, at the size of the photo.
  const spot = await sharp(Buffer.from('<svg width="900" height="600"><rect width="900" height="600"/><circle cx="600" cy="300" r="80" fill="#fff"/></svg>')).png().toBuffer()
  const form = new FormData()
  form.set('text', 'open the shutter')
  form.set('area', new File([new Uint8Array(spot)], 'endroit.png', { type: 'image/png' }))
  await call('POST', `/projects/${id}/photos/${root}/retouches`, form)
  const p = await until(id, (p) => !isBusy(p.views[0].retouches[0].status))
  const [r] = p.views[0].retouches
  assert.equal(r.status, 'done', r.error)
  const pixels = async (file: string) => sharp(Buffer.from(await (await fetch(`${url}/files/${id}/${file}`)).arrayBuffer())).raw().toBuffer()
  const [before, after] = [await pixels(r.from.file), await pixels(r.picture!.file)]
  const moved = (x: number, y: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(before[(y * 900 + x) * 3 + c] - after[(y * 900 + x) * 3 + c])))
  assert.ok(moved(600, 300) > 40, 'the spot has changed')
  for (const [x, y] of [[600, 150], [450, 300], [100, 500]]) assert.ok(moved(x, y) < 6, `${x}, ${y} has changed`)
})

/** Two roofs side by side above one wall. `left` and `right` are the numbers of the roofs, and `cut` is where they meet. */
const twoRoofs = async (left: number, right: number, cut = 450) => {
  const pans = emptyPans({ width: 900, height: 600 })
  const wall = 1 + Math.max(left, right)
  for (const [id, zone] of [[left, 'toit'], [right, 'toit'], [wall, 'mur']] as const) pans.zones[id] = zoneCode(zone)
  for (let y = 100; y < 500; y++) for (let x = 0; x < 900; x++) pans.ids[y * 900 + x] = y >= 250 ? wall : x < cut ? left : right
  const form = new FormData()
  form.set('calque', new File([new Uint8Array(await sharp(toPixels(pans), { raw: { width: 900, height: 600, channels: 3 } }).png().toBuffer())], 'zones.png'))
  return form
}
const answer = (more: object) => fs.writeFileSync(path.join(data, 'answer'), JSON.stringify(more))

test('two buildings carry different roofs, on the photo, in the town hall file and on the next photo', async () => {
  // What Codex draws: green everywhere.
  await sharp({ create: { width: 900, height: 600, channels: 3, background: '#0a0' } }).png().toFile(path.join(data, 'map.png'))
  const { id } = await call('POST', '/projects', { name: 'Farm' })
  const roots: string[] = []
  for (const name of ['a.jpg', 'b.jpg']) roots.push((await call('POST', `/projects/${id}/photos`, await photo(name))).photos.at(-1)!.id)
  const [a, b] = roots
  let p = await call('PUT', `/projects/${id}/photos/${a}/layer`, await twoRoofs(1, 2))
  assert.deepEqual(layersOf(p)[0].pans!.map((x) => [x.id, x.zone]), [[1, 'toit'], [2, 'toit'], [3, 'mur']])
  const material = (await call('POST', `/projects/${id}/materials`, { surface: 'toit', name: 'Slate' })).materials[0].id
  const ask = (pan: number, status?: number) => call('POST', `/projects/${id}/renders`, { wanted: [{ photoId: a, materialId: material, zone: 'toit', pan }], count: 1 }, status)
  await ask(7, 409)
  await ask(3, 409)

  const work = (root = a) => p.views[0].works[root]
  const parts = (root = a) => { const { view, base, work } = angleOf(p, root)!; return partsOf(p, view, base, work).map((x) => [x.zone, x.where, x.render ? 'render' : x.tint!.to]) }
  await ask(1)
  p = await until(id, (p) => p.renders.every((r) => !isBusy(r.status)))
  assert.equal(p.renders[0].status, 'done', p.renders[0].error)
  assert.deepEqual([work().picks, work().own], [{}, { 1: { zone: 'toit', pick: p.renders[0].id } }])
  p = await call('PATCH', `/projects/${id}/photos/${a}`, { own: { ...work().own, 2: { zone: 'toit', tint: { to: '#1b588f', name: 'Blue' } }, 9: { zone: 'toit', tint: { to: '#1b588f', name: 'Blue' } } } })
  assert.deepEqual(parts(), [['toit', 'à gauche', 'render'], ['toit', 'à droite', '#1b588f']], 'and a part that does not exist is forgotten')

  const { view, base } = angleOf(p, a)!
  const raw = await sharp(Buffer.from(await (await fetch(url + montage(p, view, base, work()))).arrayBuffer())).resize(900, 600).raw().toBuffer()
  const colour = (x: number, y: number) => [...raw.subarray((y * 900 + x) * 3, (y * 900 + x) * 3 + 3)]
  const strongest = (x: number, y: number) => { const c = colour(x, y); return c.indexOf(Math.max(...c)) }
  assert.deepEqual([strongest(200, 180), strongest(700, 180), strongest(450, 400)], [1, 2, 0], 'green on the left, blue on the right, the wall as it was')

  // Kept, then changed: the town hall file still shows the version that was kept, and says so.
  p = await call('POST', `/projects/${id}/scenes`, { photoId: a })
  assert.match(describe(p), /toiture, à gauche : slate ; toiture, à droite : /)
  assert.deepEqual(outdated(p), [])
  p = await call('PATCH', `/projects/${id}/photos/${a}`, { own: { ...work().own, 2: { zone: 'toit', tint: { to: '#e3b23c', name: 'Yellow' } } } })
  assert.deepEqual(outdated(p).map((x) => [x.missing.length, x.gone.length]), [[1, 1]])
  p = await call('POST', `/projects/${id}/scenes`, { photoId: a, declare: true })
  assert.deepEqual([outdated(p), p.scenes.length, Object.values(p.filing!.scenes)], [[], 2, [p.scenes[1].id]])
  await call('POST', `/projects/${id}/scenes`, { photoId: a, declare: true })
  assert.equal((await call('GET', `/projects/${id}`)).scenes.length, 2, 'the same version is not kept twice')

  // The other photo is taken from behind: the first roof is now on the right.
  await call('PUT', `/projects/${id}/photos/${b}/layer`, await twoRoofs(1, 2))
  const copy = async () => {
    const before = callCount()
    await call('POST', `/projects/${id}/photos/${a}/copy`, { to: [b] })
    p = await until(id, (p) => !isBusy(p.views[0].works[b].copy!.status) && p.renders.every((r) => !isBusy(r.status)))
    assert.equal(work(b).copy!.status, 'done', work(b).copy!.error)
    return callCount() - before
  }
  answer({ paires: [{ photo1: 1, photo2: 12 }, { photo1: 2, photo2: 11 }, { photo1: 9, photo2: 11 }] })
  assert.equal(await copy(), 2, 'one question, and one image')
  assert.deepEqual(parts(b), [['toit', 'à gauche', '#e3b23c'], ['toit', 'à droite', 'render']])
  assert.equal(work(b).copy!.unsure, undefined)
  assert.ok(isSame(p, angleOf(p, a)!, angleOf(p, b)!))
  answer({ paires: [{ photo1: 1, photo2: 0 }] })
  assert.equal(await copy(), 1, 'the image is already there')
  assert.deepEqual(work(b).copy!.unsure, ['toit'], 'a roof nobody recognised is said to be so')
  fs.rmSync(path.join(data, 'answer'))
  assert.ok(!isSame(p, angleOf(p, a)!, angleOf(p, b)!), 'one roof everywhere is not one roof per building')

  // The zones are drawn again, with other numbers and another edge: each roof keeps its finish.
  p = await call('PUT', `/projects/${id}/photos/${a}/layer`, await twoRoofs(6, 4, 400))
  assert.deepEqual(parts().map(([, where, what]) => [where, what]).sort(), [['à droite', '#e3b23c'], ['à gauche', 'render']])
})

test('a photo taken indoors gets its own room, where only the walls change', async () => {
  const rect = (x: number, w: number, fill: string) => `<rect x="${x}" y="0" width="${w}" height="500" fill="${fill}"/>`
  await sharp(Buffer.from(`<svg width="900" height="600"><rect width="900" height="600" fill="#000"/>${rect(0, 450, '#f00')}${rect(450, 450, '#f0f')}</svg>`)).png().toFile(path.join(data, 'map.png'))
  const { id } = await call('POST', '/projects', { name: 'Flat' })
  const roots: string[] = []
  for (const name of ['a.jpg', 'b.jpg', 'street.jpg']) roots.push((await call('POST', `/projects/${id}/photos`, await photo(name))).photos.at(-1)!.id)
  const [a, b, street] = roots
  const detected = async (root: string) => {
    await call('POST', `/projects/${id}/photos/${root}/layer/detect`)
    const layer = (p: Project) => layersOf(p).find((l) => l.pictureId === root)!
    const p = await until(id, (p) => !isBusy(layer(p).status))
    assert.equal(layer(p).status, 'done', layer(p).error)
    return { p, zones: layer(p).pans!.map((x) => x.zone) }
  }

  // Searched before they were filed, the photos were taken for facades. In their room, their zones are to be found again.
  for (const root of [a, b]) assert.deepEqual((await detected(root)).zones, ['mur', 'mur'])
  let p = await call('POST', `/projects/${id}/views`, { photoIds: [a, b], inside: true })
  const room = () => p.views.find((v) => v.inside)!
  assert.deepEqual([room().name, room().photoIds], ['Nouvelle pièce', [a, b]])
  assert.ok(isMisread(room(), layersOf(p)[0]))
  const found = await detected(a)
  assert.deepEqual(found.zones, ['interieur', 'interieur'])

  // A stripe of wallpaper on one wall, a colour on the other: it takes a single image.
  const [left, right] = layersOf(found.p).find((l) => l.pictureId === a)!.pans!.sort((x, y) => x.x - y.x).map((x) => x.id)
  const lime = (await call('POST', `/projects/${id}/materials`, { catalogId: 'chaux-talochee' })).materials[0].id
  const paper = (await call('POST', `/projects/${id}/materials`, { catalogId: 'papier-rayures' })).materials.at(-1)!.id
  const lay = (photoId: string, materialId: string, zone: string, pan?: number, status?: number) => call('POST', `/projects/${id}/renders`, { wanted: [{ photoId, materialId, zone, pan }], count: 1 }, status)
  await lay(a, lime, 'interieur', undefined, 400)
  await lay(b, lime, 'mur', undefined, 400)
  await lay(street, paper, 'interieur', undefined, 400)
  const before = callCount()
  await lay(a, paper, 'interieur', left)
  p = await until(id, (p) => p.renders.every((r) => !isBusy(r.status)))
  assert.equal(p.renders[0].status, 'done', p.renders[0].error)
  p = await call('PATCH', `/projects/${id}/photos/${a}`, { own: { ...room().works[a]?.own, [left]: { zone: 'interieur', pick: p.renders[0].id }, [right]: { zone: 'interieur', tint: { to: '#22384d', name: 'bleu nuit' } } } })
  assert.equal(callCount() - before, 1)
  const names = (root: string) => { const { view, base, work } = angleOf(p, root)!; return partsOf(p, view, base, work).map((x) => [x.where, x.name]) }
  assert.deepEqual(names(a), [['à gauche', 'Papier peint à rayures, beige et blanc'], ['à droite', 'Peinture bleu nuit']])

  // The next photo of the room follows, once its own walls are found again. A facade cannot.
  await call('POST', `/projects/${id}/photos/${a}/copy`, { to: [street] }, 400)
  await call('POST', `/projects/${id}/photos/${a}/copy`, { to: [b] })
  p = await until(id, (p) => ['done', 'error'].includes(angleOf(p, b)!.work.copy?.status ?? '') && p.renders.every((r) => !isBusy(r.status)))
  assert.equal(angleOf(p, b)!.work.copy!.status, 'done', angleOf(p, b)!.work.copy!.error)
  assert.deepEqual(layersOf(p).find((l) => l.pictureId === b)!.pans!.map((x) => x.zone), ['interieur', 'interieur'])

  // A room is on the home page and in the boards, and has nothing to do with the town hall.
  p = await call('POST', `/projects/${id}/scenes`, { photoId: a })
  assert.deepEqual([describe(p), outdated(p)], ['', []])
  const [home] = await call<ProjectSummary[]>('GET', '/projects')
  assert.equal(home.sides[0].name, 'Nouvelle pièce')
  assert.equal((await fetch(`${url}/api/projects/${id}/export/pdf`)).status, 200)

  // The address of an image says everything it shows: browsers keep it for good, even when the folder changes its kind.
  const image = async (address: string) => Buffer.from(await (await fetch(url + address)).arrayBuffer())
  const { view, base, work } = angleOf(p, a)!
  const [painted, bare] = [montage(p, view, base, work), montage(p, view, base, { picks: {} })]
  p = await call('PATCH', `/projects/${id}/views/${view.id}`, { inside: false })
  assert.equal(p.views.some((v) => v.inside), false)
  const late = await image(painted)
  p = await call('PATCH', `/projects/${id}/views/${view.id}`, { inside: true })
  assert.ok(late.equals(await image(painted)) && !late.equals(await image(bare)))
})

/** A room: one wall, and if asked its ceiling and its floor, as Codex would paint them. */
const roomMap = (rest: boolean) => sharp(Buffer.from(`<svg width="900" height="600"><rect width="900" height="600" fill="#000"/>${rest ? '<rect width="900" height="96" fill="#00f"/><rect y="504" width="900" height="96" fill="#ff0"/>' : ''}<rect y="100" width="900" height="400" fill="#f00"/></svg>`)).png().toFile(path.join(data, 'map.png'))

test('a room gains its ceiling and its floor without losing its walls, and shares a colour in one go', async () => {
  await roomMap(false)
  const { id } = await call('POST', '/projects', { name: 'Flat' })
  const roots: string[] = []
  for (const name of ['a.jpg', 'b.jpg']) roots.push((await call('POST', `/projects/${id}/photos`, await photo(name))).photos.at(-1)!.id)
  const [a, b] = roots
  let p = await call('POST', `/projects/${id}/views`, { photoIds: roots, inside: true })
  const layer = (root: string) => layersOf(p).find((l) => l.pictureId === root)!
  const zones = (root: string) => layer(root).pans!.map((x) => x.zone)
  const detect = async (root: string, rest = '') => {
    await call('POST', `/projects/${id}/photos/${root}/layer/detect${rest}`)
    p = await until(id, (p) => !isBusy(layersOf(p).find((l) => l.pictureId === root)!.status))
    assert.equal(layer(root).status, 'done', layer(root).error)
  }
  for (const root of roots) await detect(root)
  assert.deepEqual([zones(a), layer(a).whole], [['interieur'], true])
  // As saved by an earlier version, which only looked for walls.
  await stop()
  const file = path.join(data, 'projets', id, 'projet.json')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(/"whole": true,\s*/g, ''))
  await start()
  p = await call('GET', `/projects/${id}`)
  assert.equal(layer(a).whole, undefined)

  await roomMap(true)
  const wall = layer(a).pans![0].id
  await detect(a, '?reste=1')
  assert.deepEqual([zones(a).sort(), layer(a).whole], [['interieur', 'plafond', 'plancher'], true])
  assert.equal(layer(a).pans!.find((x) => x.zone === 'interieur')!.id, wall, 'the wall is still the same part')

  // A blue ceiling asks for the ceiling of the other photo. Then a colour alone changes nothing else there.
  const tint = (to: string) => ({ to, name: to })
  p = await call('PATCH', `/projects/${id}/photos/${a}`, { tints: { interieur: tint('#98a68b'), plafond: tint('#cfdbe0') } })
  const copy = async (from: string, to: string) => {
    const before = callCount()
    await call('POST', `/projects/${id}/photos/${from}/copy`, { to: [to] })
    p = await until(id, (p) => !isBusy(angleOf(p, to)!.work.copy!.status))
    assert.equal(angleOf(p, to)!.work.copy!.status, 'done', angleOf(p, to)!.work.copy!.error)
    return callCount() - before
  }
  assert.equal(await copy(a, b), 1)
  assert.deepEqual(zones(b).sort(), ['interieur', 'plafond', 'plancher'])
  assert.equal(angleOf(p, b)!.work.tints!.plafond!.to, '#cfdbe0')
  p = await call('PATCH', `/projects/${id}/photos/${b}`, { tints: { ...angleOf(p, b)!.work.tints, plancher: tint('#7a5334') } })
  assert.ok(isSame(p, angleOf(p, a)!, angleOf(p, b)!), 'one photo of a room may show more than the other')
  p = await call('PATCH', `/projects/${id}/photos/${a}`, { tints: { interieur: tint('#22384d') } })
  assert.ok(!isSame(p, angleOf(p, a)!, angleOf(p, b)!))
  assert.equal(await copy(a, b), 0)
  assert.deepEqual(Object.entries(angleOf(p, b)!.work.tints!).map(([z, t]) => [z, t!.to]).sort(), [['interieur', '#22384d'], ['plafond', '#cfdbe0'], ['plancher', '#7a5334']])
})

test('what was chosen in 3D goes to the same buildings on the photos', async () => {
  await sharp({ create: { width: 900, height: 600, channels: 3, background: '#0a0' } }).png().toFile(path.join(data, 'map.png'))
  const { id } = await call('POST', '/projects', { name: 'Farm' })
  const root = (await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))).photos[0].id
  let p = await call('PUT', `/projects/${id}/maquette`, { ...maquette, looks: {} })
  const work = () => angleOf(p, root)!.work
  const send = (views: number, status?: number) => {
    const form = new FormData()
    form.set('to', JSON.stringify([root]))
    for (let i = 0; i < views; i++) form.append('vue', new File([jpg], `${i}.jpg`, { type: 'image/jpeg' }))
    return call('POST', `/projects/${id}/maquette/photos`, form, status)
  }
  const jpg = new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: '#888' } }).jpeg().toBuffer())
  await send(2, 400)
  p = await call('PATCH', `/projects/${id}/maquette`, { looks: { maison: { toit: { from: 'c:ardoise' } }, grange: { toit: { from: 'c:ardoise', tint: { to: '#7d4636', name: 'rouge vieilli' } }, mur: { tint: { to: '#ece6d8', name: 'blanc cassé' } } } } })
  await send(2, 400)
  await call('PUT', `/projects/${id}/photos/${root}/layer`, await twoRoofs(1, 2))
  await send(0, 400)

  // On this photo the barn is on the left, and its wall is not recognised.
  answer({ batiments: [{ numero: 1, lettre: 'B' }, { numero: 2, lettre: 'a' }, { numero: 3, lettre: '?' }] })
  const run = async (views: number) => {
    const before = callCount()
    p = await send(views)
    p = await until(id, (p) => !isBusy(angleOf(p, root)!.work.copy!.status))
    assert.equal(work().copy!.status, 'done', work().copy!.error)
    return callCount() - before
  }
  assert.equal(await run(2), 2, 'one question, and one image for both roofs')
  assert.deepEqual([p.materials.map((m) => m.name), p.maquette!.looks.maison.toit!.from], [['Ardoise naturelle'], `m:${p.materials[0].id}`], 'the catalogue finish joins the project')
  const { view, base } = angleOf(p, root)!
  assert.deepEqual(partsOf(p, view, base, work()).map((x) => [x.where, x.name]), [['à gauche', 'Ardoise naturelle, teinte rouge vieilli'], ['à droite', 'Ardoise naturelle']])
  assert.deepEqual(work().copy!.unsure, ['mur'])
  fs.rmSync(path.join(data, 'answer'))

  // The buildings of a photo are asked once, even if its zones are saved again. One left as it is stays so, and says it.
  const zones = new FormData()
  const drawn = Buffer.from(await (await fetch(`${url}/files/${id}/${layersOf(p)[0].file}`)).arrayBuffer())
  const { data: raw, info } = await sharp(drawn).raw().toBuffer({ resolveWithObject: true })
  const pans = fromPixels(raw, info.channels, info)
  pans.off[1] = 1
  zones.set('calque', new File([new Uint8Array(await sharp(toPixels(pans), { raw: { width: 900, height: 600, channels: 3 } }).png().toBuffer())], 'zones.png'))
  await call('PUT', `/projects/${id}/photos/${root}/layer`, zones)
  assert.equal(await run(0), 0)
  assert.deepEqual(work().copy!.left, ['toit'])
  p = await call('DELETE', `/projects/${id}/photos/${root}/copy`)
  assert.equal(work().copy, undefined)
})

test('the outline model is only served once it is the expected one, and nothing else is served there', async () => {
  const [{ sha }, other] = MODEL.files
  const { error } = await call<{ error: string }>('GET', `/touch/${sha}`, undefined, 502)
  assert.match(error, /Toucher/)
  assert.deepEqual(fs.readdirSync(path.join(data, 'modeles')), [], 'a wrong file is not kept')
  await call('GET', '/touch/..%2Freglages.json', undefined, 404)
  // Already there: no need for the network.
  fs.writeFileSync(path.join(data, 'modeles', other.sha), 'outlines')
  const r = await fetch(`${url}/api/touch/${other.sha}`)
  assert.equal(await r.text(), 'outlines')
  assert.match(r.headers.get('cache-control')!, /immutable/)
})
