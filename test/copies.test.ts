// The daily copies and the trash, on throwaway data and without the server.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import type { Picture } from '../shared/types.ts'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aplomb-copies-'))
process.env.APLOMB_DATA = data
const { createProject, dropFile, filePath, getProject, save } = await import('../server/store.ts')
const { copiesOf, emptyTrash, keepCopies, listTrash, restoreCopy, restoreTrash, trashProject } = await import('../server/copies.ts')
after(() => fs.rmSync(data, { recursive: true, force: true }))

const DAY = 24 * 3600_000
const copyDir = (id: string, at: number) => path.join(data, 'copies', id, String(at))
const house = () => {
  const p = createProject('House')
  p.photos.push({ id: 'a', name: 'a.jpg', file: 'a.jpg', thumb: 'a.webp', width: 9, height: 6 } as Picture)
  fs.writeFileSync(filePath(p.id, 'a.jpg'), 'the photo')
  return save(p)
}
/** As if the copy had been made on another day. */
const age = (id: string, at: number, days: number) => { fs.renameSync(copyDir(id, at), copyDir(id, at - days * DAY)); return at - days * DAY }

test('a project is copied once a day, only if it changed, and old copies go away except the last one', () => {
  const empty = createProject('Empty')
  const p = house()
  keepCopies()
  keepCopies()
  assert.equal(copiesOf(empty.id).length, 0, 'nothing to keep yet')
  assert.deepEqual(copiesOf(p.id).map((x) => x.photos), [1])
  const old = age(p.id, copiesOf(p.id)[0].at, 40)
  // Untouched since: yesterday's copy says it all.
  fs.utimesSync(path.join(data, 'projets', p.id, 'projet.json'), new Date(), new Date())
  const first = age(p.id, old, -45)
  keepCopies()
  assert.deepEqual(copiesOf(p.id).map((x) => x.at), [first], 'a copy made after the last change is enough')
  age(p.id, first, 45)
  keepCopies()
  assert.equal(copiesOf(p.id).length, 1, 'it changed since: a new copy, and the old one is too old')
  assert.ok(copiesOf(p.id)[0].at > old)
  age(p.id, copiesOf(p.id)[0].at, 1)
  keepCopies()
  assert.equal(copiesOf(p.id).length, 2)
})

test('going back to a copy brings back what was deleted, and can itself be undone', () => {
  let p = house()
  p.share = { token: 'old-link', figures: false }
  save(p)
  keepCopies()
  const { at } = copiesOf(p.id)[0]
  delete p.share
  p.photos = []
  p.name = 'Emptied by mistake'
  save(p)
  dropFile(p, 'a.jpg')
  const before = p
  p = restoreCopy(p, at)!
  assert.deepEqual([p.name, p.photos.length, fs.readFileSync(filePath(p.id, 'a.jpg'), 'utf8')], ['House', 1, 'the photo'])
  assert.equal(p.share, undefined, 'a link that was stopped does not work again')
  assert.ok(p.rev > before.rev, 'an open page takes it for the latest state')

  // A job that ends late still holds the project as it was.
  before.name = 'Ghost'
  save(before)
  dropFile(before, 'a.jpg')
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'projets', p.id, 'projet.json'), 'utf8')).name, 'House')
  assert.ok(fs.existsSync(filePath(p.id, 'a.jpg')))

  assert.deepEqual(copiesOf(p.id).map((x) => x.photos), [0, 1])
  p = restoreCopy(p, copiesOf(p.id)[0].at)!
  assert.equal(p.name, 'Emptied by mistake')
  assert.equal(restoreCopy(p, 12), null)
  assert.equal(getProject(p.id), p)
})

test('a copy that cannot be read never replaces the project', () => {
  const p = house()
  keepCopies()
  const { at } = copiesOf(p.id)[0]
  fs.writeFileSync(path.join(copyDir(p.id, at), 'projet.json'), '{')
  assert.equal(restoreCopy(p, at), null)
  assert.equal(getProject(p.id)?.name, 'House')
  assert.equal(fs.readFileSync(filePath(p.id, 'a.jpg'), 'utf8'), 'the photo')
})

test('a deleted project waits 30 days in the trash, then goes away with its copies', () => {
  const p = house()
  keepCopies()
  trashProject(p.id)
  assert.equal(getProject(p.id), undefined)
  assert.deepEqual(listTrash().map((x) => [x.id, x.name, x.photos]), [[p.id, 'House', 1]])
  assert.equal(restoreTrash(p.id)?.name, 'House')
  assert.equal(fs.readFileSync(filePath(p.id, 'a.jpg'), 'utf8'), 'the photo')
  assert.deepEqual([listTrash(), restoreTrash(p.id)], [[], undefined])

  trashProject(p.id)
  keepCopies(Date.now() + 29 * DAY)
  assert.equal(listTrash().length, 1)
  keepCopies(Date.now() + 31 * DAY)
  assert.equal(listTrash().length, 0)
  assert.ok(!fs.existsSync(path.join(data, 'copies', p.id)))

  const q = house()
  trashProject(q.id)
  emptyTrash('../projets')
  emptyTrash(q.id)
  assert.equal(listTrash().length, 0)
  assert.ok(fs.existsSync(path.join(data, 'projets')))
})
