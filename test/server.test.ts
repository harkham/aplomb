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
import { CODE_STEP, zoneCode, type Project } from '../shared/types.ts'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aplomb-test-'))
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
    env: { PATH: process.env.PATH, HOME: data, APLOMB_DATA: data, PORT: String(port), CODEX_BIN: path.join(data, 'no-codex') },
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
