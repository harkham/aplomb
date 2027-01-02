import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { maquette } from '../examples/maison-3d.ts'
import { areasOf3d, budget3d } from '../shared/areas3d.ts'
import { CATALOG, seenAs } from '../shared/catalog.ts'
import { filedScenes } from '../shared/filing.ts'
import { offset, shift } from '../shared/geo.ts'
import { carry, finishOf, isMixed, paint, put, tidy } from '../shared/looks.ts'
import { eaveOf, isMaquette, outline, SAMPLE_WIDTH } from '../shared/maquette.ts'
import { codeOf, copyPans, emptyPans, encircle, fromPixels, insidePolygon, level, pansOfCodes, remember, snap, split, toPixels, upright } from '../shared/pans.ts'
import { apply, invert, isClean, nearestPoint, plane, type Quad } from '../shared/plan.ts'
import { costOf, totalOf, usualPrice } from '../shared/prices.ts'
import { canCopy, imagesFor } from '../shared/same.ts'
import { markOf } from '../shared/spot.ts'
import { coat, repaint } from '../shared/tint.ts'
import { choicesOf, clean, enlarge, fit, lay, promptOf, zoneUnder } from '../shared/touch.ts'
import {
  areaOf, CODE_STEP, codeFrom, isIndoor, isMisread, mainAngles, OUTSIDE, partName, partsOf, shadeOf, sidesOf, whereOf, zoneCode, ZONES,
  type Angle, type Layer, type Look, type Material, type Pan, type Picture, type Project, type Scene, type View, type Zone,
} from '../shared/types.ts'
import { costsOf, facesOf } from '../shared/variants.ts'

const close = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not close to ${b}`)

test('every finish of the catalogue has its sample, and a scale for the 3D view', () => {
  assert.equal(new Set(CATALOG.map((x) => x.id)).size, CATALOG.length)
  for (const { id, surface, size } of CATALOG) {
    assert.ok(fs.existsSync(new URL(`../web/public/catalogue/${id}.jpg`, import.meta.url)), `${id}.jpg is missing`)
    if (surface === 'element') assert.ok(size && size.w > 0 && size.h > 0, `${id} has no size`)
    // The 3D view only shows the outside.
    else if (!isIndoor(surface)) assert.ok(SAMPLE_WIDTH[id] > 0, `${id} has no scale`)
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
  const metal = usualPrice({ surface: 'toit', name: 'Bac acier' })
  for (const name of ['Bac acier imitation tuile', 'Plaque métallique imitation tuile, gris', 'Tuile métal', 'Tôle ondulée']) assert.deepEqual(usualPrice({ surface: 'toit', name }), metal, name)
  assert.notDeepEqual(usualPrice({ surface: 'toit', name: 'Tuile plate' }), metal)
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

/** Paints zones on a black photo, from polygons. */
const [ROOF, SIDE] = [zoneCode('toit'), { width: 400, height: 200 }]
function scene(...shapes: [code: number, ...corners: [number, number][]][]) {
  const codes = new Uint8Array(SIDE.width * SIDE.height)
  for (const [code, ...corners] of shapes) insidePolygon(SIDE, corners.map(([x, y]) => ({ x, y })), (from, to) => codes.fill(code, from, to))
  return codes
}
const partAt = (p: { ids: Uint8Array }, x: number, y: number) => p.ids[y * SIDE.width + x]
const partsIn = (p: ReturnType<typeof level>, code: number) => new Set([...p.ids].filter((id) => p.zones[id] === code)).size

/** A tall house with a chimney, a dormer and a roof window, then a lower one, under roofs seen as a single patch. */
const attached = () => scene(
  [WALL, [20, 90], [200, 90], [200, 120], [380, 120], [380, 180], [20, 180]],
  [ROOF, [20, 40], [200, 40], [200, 70], [380, 70], [380, 118], [200, 118], [200, 88], [20, 88]],
  [0, [100, 30], [112, 30], [112, 52], [100, 52]],
  [0, [260, 85], [285, 85], [285, 100], [260, 100]],
  [WALL, [50, 70], [80, 70], [80, 92], [50, 92]],
)

test('two attached houses of different heights are two roofs and two walls', () => {
  const p = level(pansOfCodes(attached(), SIDE))
  assert.equal(partsIn(p, ROOF), 2, 'neither the chimney nor the roof window makes a third roof')
  assert.equal(partsIn(p, WALL), 2, 'the dormer does not cut the wall below its roof')
  assert.notEqual(partAt(p, 150, 60), partAt(p, 300, 110))
  assert.equal(partAt(p, 30, 80), partAt(p, 195, 45))
  assert.equal(partAt(p, 205, 75), partAt(p, 375, 115), 'the cut follows the edge of the taller roof')
  assert.notEqual(partAt(p, 190, 150), partAt(p, 210, 150))
  assert.equal(partAt(p, 65, 80), partAt(p, 190, 150))
})

test('a roof seen at an angle is cut along its sloping edge, and one level stays one part', () => {
  // The edge of the near roof goes down to the left, in front of the ridge of the far one.
  const p = level(pansOfCodes(scene([ROOF, [10, 60], [220, 60], [260, 20], [390, 20], [390, 130], [150, 130], [155, 120], [10, 120]]), SIDE))
  assert.equal(partsIn(p, ROOF), 2)
  assert.equal(partAt(p, 180, 115), partAt(p, 350, 60), 'right of the edge')
  assert.equal(partAt(p, 180, 80), partAt(p, 30, 100), 'left of the edge')
  const single = level(pansOfCodes(scene([ROOF, [30, 40], [360, 55], [390, 120], [10, 120]]), SIDE))
  assert.equal(partsIn(single, ROOF), 1)
})

test('two walls that meet at a corner of the house are cut there, even under one roof', () => {
  const p = level(pansOfCodes(scene([WALL, [40, 60], [150, 100], [370, 50], [370, 190], [150, 160], [40, 180]]), SIDE))
  assert.notEqual(partAt(p, 140, 130), partAt(p, 160, 130))
})

test('zones saved before the levels are cut when they open, and never again once saved', () => {
  const grey = attached().map((code) => code * CODE_STEP)
  const opened = fromPixels(grey, 1, SIDE)
  assert.equal(partsIn(opened, ROOF), 2)
  // What the user joins back, or draws, is theirs.
  const [tall, low] = [partAt(opened, 150, 60), partAt(opened, 300, 110)]
  const joined = { ...opened, ids: opened.ids.map((id) => (id === low ? tall : id)) }
  assert.deepEqual(fromPixels(toPixels(joined), 3, SIDE).ids, joined.ids)
  // The previous format knew its parts, but not their levels. A roof left as it is stays so, on both sides.
  joined.off[tall] = 1
  const before = toPixels(joined).map((v, i) => (i % 3 === 2 ? v - 20 : v))
  const again = fromPixels(before, 3, SIDE)
  assert.equal(partsIn(again, ROOF), 2)
  assert.deepEqual([codeOf(again, partAt(again, 150, 60)), codeOf(again, partAt(again, 300, 110))], [0, 0])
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

const roofs = (...shares: number[]): Layer => ({
  id: 'zones', pictureId: 'photo', status: 'done', file: 'zones.png', shares: { toit: shares.reduce((a, b) => a + b, 0) },
  pans: shares.map((share, i): Pan => ({ id: i + 1, zone: 'toit', share, x: (i + 0.5) / shares.length, y: 0.3 })),
})

test('a finish goes on the whole roof or on one building, and is written only where it differs', () => {
  const layer = roofs(0.4, 0.2, 0.1)
  const slate = put({ picks: { mur: 'lime' } }, layer, 'toit', undefined, { pick: 'slate' })
  assert.deepEqual(slate, { picks: { mur: 'lime', toit: 'slate' }, tints: {}, own: {} })
  const mixed = put(slate, layer, 'toit', 2, { pick: 'metal' })
  assert.deepEqual([mixed.picks.toit, mixed.own], ['slate', { 2: { zone: 'toit', pick: 'metal' } }])
  assert.ok(isMixed(mixed, layer, 'toit') && !isMixed(slate, layer, 'toit'))
  assert.deepEqual(put(mixed, layer, 'toit', 2, { pick: 'slate' }).own, {}, 'the same everywhere again')
  assert.deepEqual(put(mixed, layer, 'toit', undefined, {}), { picks: { mur: 'lime' }, tints: {}, own: {} }, 'everything as today')

  const blue = { to: '#1b588f', name: 'Blue' }
  const painted = paint(mixed, layer, 'toit', undefined, blue)
  assert.deepEqual([finishOf(painted, 'toit', 1), finishOf(painted, 'toit', 2)], [{ pick: 'slate', tint: blue }, { pick: 'metal', tint: blue }], 'each building keeps its material')

  // Once every building has its own finish, the most present one stands for the roof.
  const each = [1, 2, 3].reduce<Required<Look>>((look, id) => put(look, layer, 'toit', id, { pick: id === 1 ? 'zinc' : 'tile' }), slate)
  assert.deepEqual([each.picks.toit, each.own], ['zinc', { 2: { zone: 'toit', pick: 'tile' }, 3: { zone: 'toit', pick: 'tile' } }])
  assert.deepEqual(carry(each.own, new Map([[7, 2], [8, 1]])), { 7: { zone: 'toit', pick: 'tile' } })
  assert.deepEqual(tidy({ picks: {}, own: { 9: { zone: 'toit', pick: 'tile' }, 1: { zone: 'mur', pick: 'lime' } } }, layer.pans).own, {}, 'no such roof')
})

test('a building is named by where it stands on the photo', () => {
  assert.equal(whereOf(roofs(0.2, 0.2), 'toit', [2]), 'à droite')
  assert.equal(whereOf(roofs(0.2, 0.2, 0.2), 'toit', [2]), 'au milieu')
  const five = roofs(0.1, 0.1, 0.1, 0.1, 0.1)
  assert.deepEqual([[1], [2], [5]].map((ids) => whereOf(five, 'toit', ids)), ['tout à gauche', '2e en partant de la gauche', 'tout à droite'])
  assert.equal(whereOf(five, 'toit', [1, 2, 4]), 'presque partout')
  const crumb = roofs(0.2, 0.2, 0.001)
  crumb.pans![2].off = true
  assert.equal(whereOf(crumb, 'toit', [2]), 'à droite', 'a crumb left as it is does not count')
})

test('one building is measured on its own', () => {
  const photo = { id: 'photo', width: 1000, height: 1000 } as Picture
  const layer = { ...roofs(0.3, 0.1), auto: { key: '', areas: { toit: 80 }, pans: { 1: 62, 2: 18 }, paint: 1, guess: true } } as Layer
  assert.deepEqual([areaOf(layer, photo, 'toit'), areaOf(layer, photo, 'toit', [2])], [80, 18])
  // A length drawn by hand: 100 pixels are one meter, and a slope of 30° is twice as large as it looks from the front.
  layer.scale = { x1: 0, y1: 0, x2: 0.1, y2: 0, meters: 1, pitch: 30 }
  close(areaOf(layer, photo, 'toit', [2])!, 20)
})

test('a room is changed like a side of the house, but stays out of what concerns the outside', () => {
  const photos = ['street', 'lounge'].map((id) => ({ id, name: `${id}.jpg`, file: `${id}.jpg`, thumb: '', width: 900, height: 600 }) as Picture)
  const view = (root: string, zone: Zone, inside?: boolean) => ({
    id: root, name: root, inside, photoIds: [root], instructions: '', assemblies: [], retouches: [],
    layers: [{ id: root, pictureId: root, status: 'done', file: 'zones.png', shares: { [zone]: 0.4 }, pans: [{ id: 1, zone, share: 0.4, x: 0.5, y: 0.5 }] }],
    works: { [root]: { picks: {}, tints: { [zone]: { to: '#1b588f', name: 'bleu' } } } },
  }) as unknown as View
  const [street, lounge] = [view('street', 'mur'), view('lounge', 'interieur', true)]
  const scenes = photos.map((base) => ({ id: base.id, viewId: base.id, name: '', base, ...(base.id === 'street' ? street : lounge).works[base.id] }) as unknown as Scene)
  const p = { id: 'p', photos, views: [street, lounge], materials: [], renders: [], scenes, variants: [] } as unknown as Project
  assert.deepEqual(mainAngles(p).map((a) => a.root), ['street', 'lounge'])
  assert.deepEqual(sidesOf(p).map((a) => a.root), ['street'])
  assert.deepEqual(filedScenes(p).map((x) => x.view.id), ['street'], 'the town hall only looks at the outside')
  assert.deepEqual(facesOf(p, { id: 'x', name: '', materials: {}, tints: {} }).map((f) => f.view.id), ['street'])
  assert.ok(!canCopy(street, lounge) && !canCopy(lounge, street) && canCopy(lounge, lounge))
  assert.deepEqual(partsOf(p, lounge, photos[1], lounge.works.lounge).map((x) => x.name), ['Peinture bleu'])

  // Filed as a room by mistake, a facade hides its changes, asks for its zones again, and loses nothing.
  const mistaken = { ...street, inside: true }
  assert.deepEqual([partsOf(p, mistaken, photos[0], street.works.street).length, isMisread(mistaken, street.layers[0]), isMisread(street, street.layers[0])], [0, true, false])
  const seen = { view: lounge, base: photos[1], root: 'lounge', work: lounge.works.lounge } as Angle
  const cost = (view: View) => imagesFor(p, seen, { view, base: photos[0], root: 'street', work: { picks: {} } } as Angle)
  assert.deepEqual([cost(mistaken), cost({ ...lounge, layers: [{ ...lounge.layers[0], pictureId: 'street' }] })], [1, 0], 'finding the walls again takes an image')
})

test('inside, a colour alone is a paint, and wallpaper has its own price', () => {
  const codes = [0, ...ZONES.map(zoneCode)]
  assert.deepEqual(codes.map(shadeOf).map(codeFrom), codes, 'each zone has its own shade in the file')
  assert.deepEqual([...new Set(codes.map(shadeOf))].filter((v) => v >= 0 && v <= 255).length, codes.length, 'and it fits in one byte')
  assert.deepEqual(OUTSIDE.map((z) => shadeOf(zoneCode(z))), [40, 80, 120, 160, 200], 'zones already saved keep theirs')
  assert.equal(partName('interieur', undefined, { to: '#8ba5b3', name: 'bleu gris' }), 'Peinture bleu gris')
  assert.equal(partName('interieur', { name: 'Papier peint à fleurs, rose' } as Material, { to: '#8ba5b3', name: 'bleu gris' }), 'Papier peint à fleurs, teinte bleu gris')
  assert.deepEqual(costOf(30, { zone: 'interieur', name: 'Peinture bleu gris' }), { low: 600, high: 1500 })
  const price = (name: string) => usualPrice({ surface: 'interieur', name })
  assert.deepEqual([price('Papier peint à fleurs'), price('Toile de Jouy, bleue')], [{ low: 15, high: 55 }, { low: 15, high: 55 }])
  assert.notDeepEqual(price('Peinture à la chaux, sable'), price('Enduit à la chaux lissé, sable'))
  assert.equal(price('Liège'), null)
})

test('paint covers an old wall entirely, while a new wallpaper keeps its pattern when its background changes', () => {
  // A cream wall with red flowers, beside a white door.
  const [width, height] = [60, 40]
  const data = new Uint8Array(width * height * 3)
  const codes = new Uint8Array(width * height)
  const flower = (x: number, y: number) => x % 10 < 3 && y % 10 < 3
  for (let i = 0; i < codes.length; i++) {
    const [x, y] = [i % width, Math.floor(i / width)]
    codes[i] = x < 50 ? zoneCode('interieur') : 0
    data.set(x >= 50 ? [235, 235, 235] : flower(x, y) ? [170, 40, 50] : [230, 215, 180], i * 3)
  }
  const after = (laid: boolean) => {
    const out = data.slice()
    repaint({ data: out, channels: 3 }, coat({ data, channels: 3 }, codes, width, height, 'interieur', undefined, undefined, laid)!, '#2f5d6b')
    return (x: number, y: number) => [...out.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)]
  }
  const [bare, paper] = [after(false), after(true)]
  for (const at of [bare, paper]) {
    const [r, g, b] = at(6, 6)
    assert.ok(b > g && g > r, `the background is blue: ${[r, g, b]}`)
    assert.deepEqual(at(55, 20), [235, 235, 235], 'the door does not change')
  }
  assert.ok(bare(11, 11)[2] > bare(11, 11)[0], 'no red left under the paint')
  assert.ok(paper(11, 11)[0] > 2 * paper(11, 11)[2], 'the flowers are still red')
})

test('a material whose photo shows something else than its name is pointed out', () => {
  const metal = { name: 'Flat tile', surface: 'toit', photos: [{ id: 'x', name: 'roof.jpg' }], seen: 'Metal sheet' } as unknown as Material
  assert.equal(seenAs(metal), 'Metal sheet')
  assert.equal(seenAs({ ...metal, name: 'metal sheet' }), undefined)
  assert.equal(seenAs({ ...metal, photos: [] }), undefined, 'without a photo, only the name is known')
})

test('the 3D model measures both slopes of a roof, and nothing that another building hides', () => {
  const areas = areasOf3d(maquette)
  // By hand: 13 m and its verges, twice a slope of 3.3 m and its eaves at 50 degrees; four walls and two dormers, less the openings.
  close(areas.maison.toit!, 149, 2)
  close(areas.maison.mur!, 157, 4)
  close(areas.grange.menuiserie!, 2.6 * 2.5 + 2.1 + 2.2 + 1.5, 0.01)
  assert.equal(areas.route, undefined, 'a floor nobody can change')

  // The same house, cut in two by a wall nobody sees: neither the inner walls nor the roof count twice.
  const house = { ...maquette, parts: [{ id: 'maison', name: 'House' }], volumes: [{ ...maquette.volumes[0], openings: [], dormers: [] }], floors: [] }
  const [whole] = house.volumes
  const halves = { ...house, volumes: [{ ...whole, id: 'left', x: [0, 6.5] as [number, number] }, { ...whole, id: 'right', x: [6.5, 13] as [number, number] }] }
  const [one, two] = [areasOf3d(house).maison, areasOf3d(halves).maison]
  close(one.mur!, two.mur!, 1.5)
  close(one.toit!, two.toit!, 1.5)
})

test('the budget of the 3D view names each material once, with its buildings and its price', () => {
  const slate = { id: 's', surface: 'toit', name: 'Ardoise naturelle', photos: [], notes: '', price: 100 } as unknown as Material
  const p = { materials: [slate], renders: [], scenes: [], photos: [], views: [], variants: [] } as unknown as Project
  const areas = { maison: { toit: 150, mur: 160 }, grange: { toit: 120 } }
  const looks = { maison: { toit: { from: 'm:s' }, mur: { tint: { to: '#ece6d8', name: 'blanc cassé' } } }, grange: { toit: { from: 'c:bac-acier' } } }
  const lines = budget3d(p, { ...maquette, looks }, areas)
  assert.deepEqual(lines.map((x) => [x.name, x.places, x.m2, x.cost]), [
    ['Ardoise naturelle', ['Maison'], 150, { low: 15000, high: 15000 }],
    ['Murs, teinte blanc cassé', ['Maison'], 160, null],
    ['Bac acier, anthracite', ['Grange'], 120, { low: 3600, high: 16000 }],
  ])
  assert.deepEqual(budget3d(p, { ...maquette, looks: { ...looks, grange: looks.maison } }, areas)[0].places, ['Maison', 'Grange'])

  // A whole-house project counts the slope that no photo shows.
  const variant = { id: 'v', name: 'V', materials: { toit: 's' }, tints: {} }
  assert.equal(costsOf(p, variant).roof, undefined)
  const { costs, roof } = costsOf({ ...p, maquette }, variant)
  close(roof!, 271, 3)
  assert.deepEqual(costs.map((x) => [x.name, x.cost!.low]), [['Ardoise naturelle', 27000]])
})

/** A mask, or a layer, drawn with rectangles. */
const rects = (width: number, height: number, list: [value: number, x0: number, y0: number, x1: number, y1: number][]) => {
  const out = new Uint8Array(width * height)
  for (const [value, x0, y0, x1, y1] of list) for (let y = y0; y < y1; y++) out.fill(value, y * width + x0, y * width + x1)
  return out
}
const count = (mask: Uint8Array, value = 1) => mask.reduce((sum, v) => sum + +(v === value), 0)

test('what is touched reaches the outline model in its own square', () => {
  const { points, labels, box } = promptOf({ points: [{ x: 100, y: 50 }, { x: 200, y: 100, out: true }], box: { x0: 0, y0: 25, x1: 200, y1: 100 } }, { width: 200, height: 100 })
  assert.deepEqual([...points], [512, 512, 1024, 1024])
  assert.deepEqual([...labels], [1n, 0n])
  assert.deepEqual([...box], [0, 256, 1024, 1024])
  assert.equal(promptOf({ points: [] }, { width: 200, height: 100 }).box.length, 0)
})

test('an outline is enlarged to the photo without steps, and its crumbs are dropped unless they were touched', () => {
  const side = 64
  // The left half, with a hole in it, and a speck on the right.
  const grid = Float32Array.from(rects(side, side, [[1, 0, 0, 32, side], [0, 10, 10, 11, 11], [1, 50, 50, 51, 51]]), (v) => (v ? 4 : -4))
  const tidy = clean(grid, [], side)
  assert.ok(tidy[10 * side + 10] > 0, 'the hole is filled')
  assert.ok(tidy[50 * side + 50] < 0, 'the speck is gone')
  assert.ok(clean(grid, [50 * side + 50], side)[50 * side + 50] > 0, 'a speck that was touched stays')
  const mask = enlarge(tidy, { width: 200, height: 100 }, side)
  close(count(mask) / mask.length, 0.5, 0.01)
  assert.equal(mask[50 * 200 + 98], 1)
  assert.equal(mask[50 * 200 + 102], 0)
})

test('the sizes offered go from the smallest to the largest, without empty ones or repeats', () => {
  const side = 32
  const square = (n: number) => Float32Array.from(rects(side, side, [[1, 0, 0, n, n]]), (v) => (v ? 3 : -3))
  const { choices, best } = choicesOf([square(28), square(0), square(8), square(28)], [0.6, 0.99, 0.9, 0.5], { width: 64, height: 64 }, [], side)
  assert.equal(choices.length, 2)
  assert.ok(count(choices[0].mask) < count(choices[1].mask))
  assert.equal(best, 0, 'the one the model prefers')
  assert.deepEqual(choicesOf([square(0)], [1], { width: 64, height: 64 }, [], side), { choices: [], best: 0 })
})

test('a wall selected with its door leaves the door alone, unless the door was touched', () => {
  const [w, h] = [200, 100]
  const p = { ...emptyPans({ width: w, height: h }), ids: rects(w, h, [[1, 60, 40, 80, 90]]) }
  p.zones[1] = zoneCode('menuiserie')
  const wall = rects(w, h, [[1, 20, 10, 180, 90]])
  const kept = fit(p, wall, zoneCode('mur'), [{ x: 120, y: 50 }])
  assert.equal(count(kept), 160 * 80 - 20 * 50)
  assert.equal(count(fit(p, wall, zoneCode('mur'), [{ x: 70, y: 60 }])), 160 * 80)
  assert.equal(count(fit(p, wall, 0, [{ x: 120, y: 50 }])), 160 * 80 - 20 * 50, 'nor when the wall is removed')
  const half = fit(p, rects(w, h, [[1, 20, 10, 180, 60]]), zoneCode('mur'), [{ x: 120, y: 50 }])
  assert.equal(count(half), 160 * 50 - 20 * 20, 'a door the outline only half covers is not cut in two')
  const { pans, id } = lay(p, kept, zoneCode('mur'))
  assert.equal(pans.ids[50 * w + 70], 1)
  assert.equal(codeOf(pans, id), zoneCode('mur'))
  assert.equal(p.ids[50 * w + 120], 0, 'the layer it started from is untouched')
})

test('a surface drawn again keeps its number, and takes the thin edge of its old outline with it', () => {
  const [w, h] = [400, 200]
  const roof = zoneCode('toit')
  const p = { ...emptyPans({ width: w, height: h }), ids: rects(w, h, [[3, 20, 20, 380, 120], [4, 100, 40, 140, 60]]) }
  p.zones.fill(roof, 3, 5)
  const again = fit(p, rects(w, h, [[1, 23, 22, 378, 118]]), roof, [{ x: 200, y: 100 }])
  const { pans, id } = lay(p, again, roof)
  assert.equal(id, 3)
  assert.equal(count(pans.ids, 3), 360 * 100 - 40 * 20, 'no trace of the old edge')
  assert.equal(count(pans.ids, 4), 40 * 20, 'a part that someone separated stays separate')
  assert.equal(zoneUnder(p, again), roof)
  // Removing it leaves no edge behind either.
  assert.equal(count(lay(p, fit(p, rects(w, h, [[1, 23, 22, 378, 118]]), 0), 0).pans.ids, 3), 0)
})

test('one roof touched among two that shared a zone becomes a roof of its own', () => {
  const [w, h] = [400, 200]
  const roof = zoneCode('toit')
  const p = { ...emptyPans({ width: w, height: h }), ids: rects(w, h, [[1, 20, 20, 380, 120]]) }
  p.zones[1] = roof
  const { pans, id } = lay(p, fit(p, rects(w, h, [[1, 22, 21, 180, 119]]), roof, [{ x: 100, y: 60 }]), roof)
  assert.notEqual(id, 1)
  assert.equal(codeOf(pans, id), roof)
  assert.equal(count(pans.ids, 1), 200 * 100, 'the other one is whole')
  assert.equal(count(pans.ids, id), 160 * 100)
})
