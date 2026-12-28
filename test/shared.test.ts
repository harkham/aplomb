import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { maquette } from '../examples/maison-3d.ts'
import { CATALOG } from '../shared/catalog.ts'
import { offset, shift } from '../shared/geo.ts'
import { eaveOf, isMaquette, outline, SAMPLE_WIDTH } from '../shared/maquette.ts'
import { apply, invert, isClean, plane, type Quad } from '../shared/plan.ts'
import { totalOf, usualPrice } from '../shared/prices.ts'

const close = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not close to ${b}`)

test('every finish of the catalogue has its sample, and a scale for the 3D view', () => {
  assert.equal(new Set(CATALOG.map((x) => x.id)).size, CATALOG.length)
  for (const { id, surface, size } of CATALOG) {
    assert.ok(fs.existsSync(new URL(`../web/public/catalogue/${id}.jpg`, import.meta.url)), `${id}.jpg is missing`)
    if (surface === 'element') assert.ok(size && size.w > 0 && size.h > 0, `${id} has no size`)
    else assert.ok(SAMPLE_WIDTH[id] > 0, `${id} has no scale`)
  }
})

test('a wall seen at an angle turns into meters and back', () => {
  const wall: Quad = [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.3 }, { x: 0.82, y: 0.7 }, { x: 0.12, y: 0.9 }]
  assert.ok(isClean(wall))
  assert.ok(!isClean([wall[1], wall[0], wall[2], wall[3]]), 'crossed corners are refused')
  const toPhoto = plane(wall, 8, 3)
  const corner = apply(toPhoto, { x: 8, y: 3 })
  close(corner.x, 0.82)
  close(corner.y, 0.7)
  const back = apply(invert(toPhoto), apply(toPhoto, { x: 2.5, y: 1.2 }))
  close(back.x, 2.5)
  close(back.y, 1.2)
})

test('distances on the map are real meters', () => {
  const from = { lon: 2.3, lat: 48.8 }
  const { east, north } = offset(from, shift(from, 120, -45))
  close(east, 120, 0.05)
  close(north, -45, 0.05)
})

test('usual prices: the most precise line wins, and an unknown price is said to be missing', () => {
  assert.deepEqual(usualPrice({ surface: 'mur', name: 'Enduit à pierres vues, sable' }), { low: 50, high: 120 })
  assert.deepEqual(usualPrice({ surface: 'mur', name: 'Enduit gratté, gris clair' }), { low: 35, high: 80 })
  assert.equal(usualPrice({ surface: 'toit', name: 'Ardoise fibres-ciment' }), null)
  assert.deepEqual(totalOf([{ name: 'Enduit', cost: { low: 3500, high: 8000 } }, { name: 'Brique', cost: null }]), { low: 3500, high: 8000, missing: ['Brique'] })
  assert.equal(totalOf([{ name: 'Brique', cost: null }]), null)
})

test('the example of the 3D view is valid, and a broken model is refused', () => {
  assert.ok(isMaquette(maquette))
  assert.ok(!isMaquette({ ...maquette, cameras: [] }))
  assert.ok(!isMaquette({ ...maquette, patches: {} }), 'a wall without its texture')
  assert.ok(!isMaquette(null))
})

test('in 3D, a gable goes up to the ridge and a dormer above the gutter', () => {
  const house = maquette.volumes[0]
  const top = (side: 's' | 'o') => Math.max(...outline(house, side).map(([, y]) => y))
  assert.equal(eaveOf(house, 'o'), null)
  assert.equal(top('o'), house.ridge.h)
  assert.equal(top('s'), 4.6)
})
