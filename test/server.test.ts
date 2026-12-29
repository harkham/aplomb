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
import { codeOf, fromPixels, toPixels, type Pans } from '../shared/pans.ts'
import { CODE_STEP, isBusy, zoneCode, type Layer, type Project } from '../shared/types.ts'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aplomb-test-'))
/**
 * Paints `map.png`, or the map it is told to follow, whatever the photo. As the real one sometimes does, its first answer
 * has no picture, and it reports a lost connection before it ends well.
 */
const codex = path.join(data, 'codex')
let server: ChildProcess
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
    env: { PATH: process.env.PATH, HOME: data, APLOMB_DATA: data, PORT: String(port), CODEX_BIN: codex, CODEX_HOME: data },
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
  if (n) {
    fs.mkdirSync(path.join(home, 'generated_images', id), { recursive: true })
    fs.copyFileSync(images[2] ?? path.join(home, 'map.png'), path.join(home, 'generated_images', id, 'a.png'))
  }
  for (const e of [{ type: 'thread.started', thread_id: id }, { type: 'error', message: 'Reconnecting... 1/5' }, { type: 'item.completed', item: { type: 'agent_message', text: '{"libelle":"ok"}' } }, { type: 'turn.completed' }]) console.log(JSON.stringify(e))
})
`, { mode: 0o755 })
  port = await freePort()
  url = `http://localhost:${port}`
  await start()
})
after(async () => {
  await stop()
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

test('without zones, a material does not land just anywhere', async () => {
  const { id } = await call('POST', '/projects', { name: 'House' })
  const { photos } = await call('POST', `/projects/${id}/photos`, await photo('a.jpg'))
  const { materials } = await call('POST', `/projects/${id}/materials`, { catalogId: 'ardoise' })
  await call('POST', `/projects/${id}/renders`, { wanted: [{ photoId: photos[0].id, materialId: materials[0].id, zone: 'mur' }] }, 400)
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
