import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { maquette } from '../examples/maison-3d.ts'
import { CATALOG } from '../shared/catalog.ts'
import { offset, shift } from '../shared/geo.ts'
import { eaveOf, isMaquette, outline, SAMPLE_WIDTH } from '../shared/maquette.ts'
import { codeOf, copyPans, emptyPans, encircle, fromPixels, pansOfCodes, remember, snap, split, toPixels, upright } from '../shared/pans.ts'
import { apply, invert, isClean, nearestPoint, plane, type Quad } from '../shared/plan.ts'
import { totalOf, usualPrice } from '../shared/prices.ts'
import { markOf } from '../shared/spot.ts'
import { CODE_STEP, zoneCode } from '../shared/types.ts'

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

/** Two walls side by side, meeting at x = 40, seen by the zones as a single patch. */
const [W, H, WALL] = [120, 80, zoneCode('mur')]
const twoWalls = () => pansOfCodes(Uint8Array.from({ length: W * H }, (_, i) => (Math.floor(i / W) >= 10 && Math.floor(i / W) < 70 ? WALL : 0)), { width: W, height: H })
const at = (p: { ids: Uint8Array }, x: number, y: number) => p.ids[y * W + x]

test('a wall splits along a line that does not reach its edges, and the smaller side is the new part', () => {
  const p = twoWalls()
  const wall = at(p, 5, 40)
  const part = split(p, wall, { x: 40, y: 30 }, { x: 40, y: 50 })
  assert.ok(part && part !== wall)
  assert.deepEqual([at(p, 20, 12), at(p, 20, 68), at(p, 60, 12), at(p, 60, 68)], [part, part, wall, wall])
  assert.equal(p.ids.filter((id) => !id).length, W * 20, 'the cut leaves no hole')
  assert.equal(split(p, wall, { x: 10, y: 2 }, { x: 60, y: 2 }), 0, 'a line outside the wall separates nothing')
})

test('a cut snaps to the corner of the wall, but not to a door frame beside it', () => {
  // A smooth light wall, then a dark rough one. The door frame at x = 30 is sharper, and is not wall.
  const data = new Uint8Array(W * H * 3)
  for (let i = 0; i < W * H; i++) {
    const x = i % W
    data.fill(x >= 28 && x < 31 ? 255 : x < 40 ? 170 : 90 + ((i * 7919) % 50), i * 3, i * 3 + 3)
  }
  const [a, b] = snap({ data, channels: 3, width: W, height: H }, [{ x: 35, y: 10 }, { x: 44, y: 70 }], 14, (x) => x < 28 || x >= 31)
  close(a.x, 40, 2)
  close(b.x, 40, 2)
  const p = twoWalls()
  assert.deepEqual(upright(p, at(p, 5, 40), { x: 40, y: 33 })!.map((q) => Math.round(q.y / 10)), [1, 7], 'one touch gives a full height line')
})

test('circling a part detaches it', () => {
  const p = twoWalls()
  const part = encircle(p, [{ x: -5, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 80 }, { x: -5, y: 80 }])
  assert.equal(at(p, 10, 40), part)
  assert.notEqual(at(p, 50, 40), part)
})

test('the hand takes the nearest point of a contour, or none if they are all too far', () => {
  const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]
  assert.equal(nearestPoint(points, { x: 7, y: 1 }, 14), 1)
  assert.equal(nearestPoint(points, { x: 40, y: 40 }, 14), -1)
  assert.equal(nearestPoint([], { x: 0, y: 0 }, 14), -1)
})

test('placing many points does not make older drawings impossible to undo', () => {
  const drawings = [1, 2, 3].map(() => emptyPans({ width: 1, height: 1 }))
  const point = (pans: (typeof drawings)[0], n: number) => ({ pans, n })
  let steps = [point(drawings[0], 0)]
  for (let n = 1; n <= 100; n++) steps = remember(steps, point(drawings[1], n), 2)
  assert.equal(steps.length, 101)
  steps = remember(steps, point(drawings[2], 101), 2)
  assert.deepEqual([steps[0].n, steps.length], [1, 101], 'only the oldest drawing is forgotten')
})

test('a wall left as it is stays known after saving, and can be taken back', () => {
  const p = copyPans(twoWalls())
  const part = split(p, at(p, 5, 40), { x: 40, y: 12 }, { x: 40, y: 66 })
  p.off[part] = 1
  const rgb = toPixels(p)
  assert.equal(rgb[(40 * W + 10) * 3], 0, 'whoever only reads the zones sees nothing to change there')
  const again = fromPixels(rgb, 3, p)
  assert.deepEqual(again.ids, p.ids)
  assert.equal(codeOf(again, part), 0)
  assert.equal(again.zones[part], WALL)
})

test('zones saved by an older version still open: each patch becomes a part, crumbs join the nearest one', () => {
  const grey = new Uint8Array(W * H)
  const fill = (x0: number, x1: number, y0: number, y1: number, code: number) => { for (let y = y0; y < y1; y++) grey.fill(code * CODE_STEP, y * W + x0, y * W + x1) }
  fill(0, 40, 0, 60, WALL)
  fill(80, 120, 0, 60, WALL)
  fill(76, 78, 5, 7, WALL)
  const p = fromPixels(grey, 1, { width: W, height: H })
  assert.notEqual(at(p, 5, 5), at(p, 100, 5))
  assert.equal(at(p, 77, 6), at(p, 100, 5))
  assert.equal(codeOf(p, at(p, 5, 5)), WALL)
  assert.deepEqual(fromPixels(toPixels(emptyPans(p)), 3, p).ids, new Uint8Array(W * H))
})

test('on the photo, a loop shows what it surrounds, a line what it follows, and a click nothing', () => {
  const ratio = 3 / 2
  const arc = (turn: number) => Array.from({ length: 25 }, (_, i) => ({ x: 0.5 + 0.1 * Math.cos((i / 24) * turn), y: 0.5 + 0.1 * Math.sin((i / 24) * turn) }))
  assert.equal(markOf(arc(1.8 * Math.PI), ratio)?.closed, true, 'nobody closes a loop exactly')
  assert.equal(markOf(arc(Math.PI), ratio)?.closed, false, 'a hanging cable is not a loop')
  assert.equal(markOf([{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.35 }], ratio)?.closed, false)
  assert.equal(markOf([{ x: 0.2, y: 0.3 }], ratio), null)
  assert.equal(markOf([{ x: 0.2, y: 0.3 }, { x: 0.203, y: 0.302 }], ratio), null, 'the hand only shook')
})
