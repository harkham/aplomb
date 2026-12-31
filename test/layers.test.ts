// The zones as the server handles them, on throwaway data and without Codex.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { CODE_STEP, zoneCode, type Layer, type Picture } from '../shared/types.ts'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aplomb-layers-'))
process.env.APLOMB_DATA = data
const { listLayer, pansFromSegments, segmentsOf, writeLayer } = await import('../server/layers.ts')
const { filePath } = await import('../server/store.ts')
after(() => fs.rmSync(data, { recursive: true, force: true }))

const [width, height] = [900, 600]
const map = (...shapes: string[]) => sharp(Buffer.from(`<svg width="${width}" height="${height}"><rect width="900" height="600" fill="#000"/>${shapes.join('')}</svg>`)).png().toBuffer()
const shape = (points: string, fill: string) => `<polygon points="${points}" fill="${fill}"/>`

test('two roofs that Codex paints the same are told apart by their height', async () => {
  const pans = await pansFromSegments(await map(shape('50,100 450,100 450,180 850,180 850,300 450,300 450,240 50,240', '#00f')), { width, height })
  const at = (x: number, y: number) => pans.ids[y * width + x]
  assert.ok(at(200, 200) && at(700, 250))
  assert.notEqual(at(200, 200), at(700, 250))
})

test('with more roofs than colours, the one that changes keeps its colour in the model for the other photos', async () => {
  // Five roofs apart from each other: the smallest is the only one to change.
  const roofs = [0, 1, 2, 3, 4].map((n) => { const x = 20 + n * 176; return shape(`${x},100 ${x + 150},100 ${x + 150},${n === 4 ? 150 : 300} ${x},${n === 4 ? 150 : 300}`, ['#00f', '#0ff', '#8000ff', '#6090c0', '#00f'][n]) })
  const pans = await pansFromSegments(await map(...roofs), { width, height })
  const middle = (n: number) => 125 * width + 20 + n * 176 + 75
  for (let n = 0; n < 4; n++) pans.off[pans.ids[middle(n)]] = 1
  fs.mkdirSync(path.dirname(filePath('house', 'x')), { recursive: true })
  const layer: Layer = { id: 'zones', pictureId: 'photo', status: 'done', ...(await writeLayer('house', pans)) }
  const { image, off } = await segmentsOf('house', layer, { id: 'photo', width, height } as Picture)
  const raw = await sharp(image).raw().toBuffer()
  const colour = (n: number) => [...raw.subarray(middle(n) * 3, middle(n) * 3 + 3)].join()
  assert.notEqual(colour(4), '0,0,0', 'black would mean: leave it')
  assert.ok([0, 1, 2, 3].every((n) => colour(n) !== colour(4)), 'nor does it share the colour of a roof left as it is')
  assert.equal(off.length, 4, 'the roofs left as they are share what remains')
})

test('in a room, only the walls count: one part per face, whole behind a sofa', async () => {
  const walls = [shape('0,50 500,50 500,550 0,550', '#f00'), shape('500,50 900,50 900,550 500,550', '#f0f')]
  // A sofa hides the foot of the first wall from side to side, and a door goes up to its ceiling. The floor is not black, as it should be.
  const rest = [shape('200,50 330,50 330,600 200,600', '#000'), shape('0,560 900,560 900,600 0,600', '#ff0')]
  const pans = await pansFromSegments(await map(...walls, ...rest), { width, height }, { room: true })
  const at = (x: number, y: number) => pans.ids[y * width + x]
  assert.deepEqual([at(100, 300), at(700, 300)].map((id) => pans.zones[id]), [zoneCode('interieur'), zoneCode('interieur')])
  assert.equal(at(100, 300), at(420, 300), 'one wall on both sides of the door')
  assert.notEqual(at(100, 300), at(700, 300))
  assert.ok(!at(265, 300) && !at(450, 590), 'neither the door nor the floor')

  pans.off[at(700, 300)] = 1
  fs.mkdirSync(path.dirname(filePath('room', 'x')), { recursive: true })
  const layer: Layer = { id: 'zones', pictureId: 'photo', status: 'done', ...(await writeLayer('room', pans)) }
  const model = await segmentsOf('room', layer, { id: 'photo', width, height } as Picture, true)
  const again = await pansFromSegments(model.image, { width, height }, { ...model, room: true })
  assert.deepEqual([100, 700].map((x) => again.off[again.ids[300 * width + x]]), [0, 1], 'the wall left as it is stays so on the next photo')
})

test('zones saved before each building had its number get one, in a new file', async () => {
  // As the first versions saved them: a shade of grey per kind of zone.
  const grey = (zone: 'toit' | 'mur') => { const v = zoneCode(zone) * CODE_STEP; return `rgb(${v},${v},${v})` }
  fs.mkdirSync(path.dirname(filePath('house', 'x')), { recursive: true })
  fs.writeFileSync(filePath('house', 'old.png'), await map(shape('50,100 400,100 400,240 50,240', grey('toit')), shape('500,100 850,100 850,240 500,240', grey('toit')), shape('50,240 850,240 850,500 50,500', grey('mur'))))
  const next = await listLayer('house', 'old.png', { width, height })
  assert.deepEqual(next.pans!.map((x) => x.zone).sort(), ['mur', 'toit', 'toit'])
  assert.ok(next.file && next.file !== 'old.png')
  assert.deepEqual(Object.keys(await listLayer('house', next.file, { width, height })), ['pans'], 'only once')
})
