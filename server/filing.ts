import { zipSync, type Zippable } from 'fflate'
import type { PDFPage } from 'pdf-lib'
import { describe, filedScenes, landArea, needsPlan, newFiling, parcelName, PIECES, piecesOf, type Piece, type PieceCode } from '../shared/filing.ts'
import { offset, toMap } from '../shared/geo.ts'
import { changesZone } from '../shared/looks.ts'
import {
  angleOf, layerOf, meters, placeName, roundArea, rootOf, sizeText, todayOf, ZONE_INFO,
  type Filing, type Picture, type Project, type Scene, type Shot, type Spot, type View, type Wall,
} from '../shared/types.ts'
import { DOOR, isGuess, knownSizes, measured, onRoof, placeOnWall, referenceOf, surroundings, wallOf, type Area, type Codes } from '../shared/wall.ts'
import { sheetsOf, today, toneOn, type Item, type Sheet } from './export.ts'
import { drawOutline, outlineOf, type Added, type Outline } from './drawing.ts'
import { mapImage } from './maps.ts'
import { smallCodes } from './measure.ts'
import { BLUE, hex, INK, LINE, openPdf, SLOPE, SOFT, WHITE, type Pen } from './pdf.ts'
import { filePath } from './store.ts'
import { straighten } from './warp.ts'

// A4 paysage, en points : tout le monde peut l'imprimer.
const W = 841.89
const H = 595.28
const M = 30
const TOP = H - M - 42
const BOTTOM = M + 20
const MM = 72 / 25.4

interface Job {
  p: Project
  f: Filing
  pen: Pen
  /** Ajoute une page de la pièce en cours, avec son en-tête. */
  newPage: (where?: string) => PDFPage
}

const VIRTUAL = "Image de synthèse réalisée à partir d'une photo de la maison."

/** Les pièces demandées, ou toutes celles qui sont prêtes. */
export async function buildFiling(p: Project, only?: PieceCode): Promise<Uint8Array> {
  const f = p.filing ?? newFiling()
  const pen = await openPdf(`${p.name} : déclaration préalable`)
  const sheets = await Promise.all(filedScenes(p).map(async ({ scene }) => (await sheetsOf(p, { scene: scene.id }))[0]))
  const filed = filedScenes(p).flatMap(({ view, scene }, i) => (sheets[i] ? [{ view, scene, sheet: sheets[i] }] : []))
  for (const piece of piecesOf(p).filter((x) => x.status === 'ready' && (!only || x.code === only))) {
    const pages: PDFPage[] = []
    const newPage = (where = '') => {
      const page = pen.pdf.addPage([W, H])
      pages.push(page)
      heading(pen, page, piece, where)
      return page
    }
    const job: Job = { p, f, pen, newPage }
    if (piece.code === 'DPC1') await situation(job)
    if (piece.code === 'DPC4') for (const x of filed) if (needsPlan(x.scene)) await facade(job, x.view, x.scene, x.sheet)
    if (piece.code === 'DPC5') for (const x of filed) await aspect(job, x.view, x.sheet)
    if (piece.code === 'DPC6') for (const x of filed) await insertion(job, x.view, x.sheet)
    if (piece.code === 'DPC7') await photo(job, f.near!, 'DPC7')
    if (piece.code === 'DPC8') await (f.far ? photo(job, f.far, 'DPC8') : reason(job))
    if (piece.code === 'DPC11') await notice(job, filed)
    pages.forEach((page, i) => footer(job, page, i + 1, pages.length))
  }
  return pen.pdf.save()
}

/** Chaque pièce dans son fichier, comme le demandent les guichets en ligne, et le tout en un seul PDF à imprimer. */
export async function buildFilingZip(p: Project): Promise<Uint8Array> {
  const files: Zippable = {
    'Dossier complet à imprimer.pdf': await buildFiling(p),
    'À recopier dans le formulaire.txt': Buffer.from(formNotes(p)),
  }
  for (const { code, title } of piecesOf(p).filter((x) => x.status === 'ready')) files[`${code} ${title}.pdf`] = await buildFiling(p, code)
  return zipSync(files, { level: 0 })
}

export const isPiece = (v: unknown): v is PieceCode => PIECES.includes(v as PieceCode)

const surface = (m2: number) => `${m2.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} m²`

function formNotes(p: Project): string {
  const f = p.filing ?? newFiling()
  return [
    'À recopier dans le formulaire Cerfa 16702 (déclaration préalable, constructions et travaux)', '',
    f.owner && `Déclarant : ${f.owner}`,
    f.address && `Adresse du terrain : ${f.address}`,
    ...f.parcels.map((x) => `Parcelle : préfixe ${x.prefix}, section ${x.section}, numéro ${x.number}, superficie ${surface(x.area)} (${x.town})`),
    f.parcels.length > 1 && `Superficie totale du terrain : ${surface(landArea(f))}`, '',
    'Nature des travaux : travaux sur une construction existante', '',
    'Courte description du projet :', f.summary.trim() || describe(p), '',
    `Pièces jointes : ${piecesOf(p).filter((x) => x.status === 'ready').map((x) => x.code).join(', ')}`, '',
  ].filter((x) => x !== false).join('\n')
}

function heading({ bold, title, body, fit }: Pen, page: PDFPage, piece: Piece, where: string) {
  const w = bold.widthOfTextAtSize(piece.code, 13) + 34
  page.drawSvgPath(`M0 0H${w}L${w - 26 * SLOPE} 26H0z`, { x: M, y: H - M, color: BLUE })
  page.drawText(piece.code, { x: M + 11, y: H - M - 18, size: 13, font: bold, color: WHITE })
  page.drawText(piece.title, { x: M + w + 6, y: H - M - 19, size: 17, font: title, color: INK })
  if (!where) return
  const s = fit(where, body, 11, W - 2 * M - w - title.widthOfTextAtSize(piece.title, 17) - 40)
  page.drawText(s, { x: W - M - body.widthOfTextAtSize(s, 11), y: H - M - 18, size: 11, font: body, color: SOFT })
}

function footer({ p, f, pen: { body, fit } }: Job, page: PDFPage, n: number, total: number) {
  page.drawLine({ start: { x: M, y: M + 12 }, end: { x: W - M, y: M + 12 }, thickness: 0.6, color: LINE })
  const right = `${today()}${total > 1 ? `, page ${n} sur ${total}` : ''}`
  const rw = body.widthOfTextAtSize(right, 8.5)
  const left = ['Déclaration préalable', f.owner, f.address || p.name].filter(Boolean).join('   |   ')
  page.drawText(fit(left, body, 8.5, W - 2 * M - rw - 20), { x: M, y: M, size: 8.5, font: body, color: SOFT })
  page.drawText(right, { x: W - M - rw, y: M, size: 8.5, font: body, color: SOFT })
}

/** Dessine une image dans un cadre, calée en haut à gauche. Renvoie la taille occupée. */
async function place({ pen }: Job, page: PDFPage, key: string, source: string | Buffer, size: { width: number; height: number }, x: number, top: number, w: number, h: number, max = 2048) {
  const k = Math.min(w / size.width, h / size.height)
  const [dw, dh] = [size.width * k, size.height * k]
  page.drawImage(await pen.embed(key, source, max), { x, y: top - dh, width: dw, height: dh })
  return { w: dw, h: dh }
}
const stored = (p: Project, pic: Picture) => [pic.id, filePath(p.id, pic.file), pic] as const

/** Barre d'échelle graduée : elle reste juste même si l'impression réduit la page. */
function scaleBar({ body }: Pen, page: PDFPage, x: number, y: number, pointsPerMeter: number, longest: number) {
  const length = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].findLast((n) => n * pointsPerMeter <= longest) ?? 1
  const w = length * pointsPerMeter
  page.drawRectangle({ x: x - 5, y: y - 5, width: w + 48, height: 20, color: WHITE, opacity: 0.85 })
  for (let i = 0; i < 4; i++) page.drawRectangle({ x: x + (i * w) / 4, y, width: w / 4, height: 4, color: i % 2 ? WHITE : INK, borderColor: INK, borderWidth: 0.6 })
  page.drawText(length >= 1000 ? `${length / 1000} km` : `${length} m`, { x: x + w + 6, y: y - 1, size: 8.5, font: body, color: INK })
}

/* DPC1 */

const SITE_SCALES = [500, 1000, 1500, 2000, 2500, 5000]

async function situation(job: Job) {
  const { f, pen, newPage } = job
  const page = newPage(f.address)
  const house = f.place!
  const gap = 18
  const w = (W - 2 * M - gap) / 2
  const h = TOP - BOTTOM - 98
  const shots = ([['DPC7', f.near], ['DPC8', f.far]] as [string, Shot | undefined][]).flatMap(([name, s]) => (s?.from ? [{ name, from: s.from }] : []))

  /** Une carte à l'échelle, et ce qui se trouve dessus. */
  const draw = async (layer: 'plan' | 'cadastre', x: number, scale: number, center: Spot, label: string) => {
    const k = (1000 / scale) * MM
    const image = await mapImage(layer, center, w / k, h / k, layer === 'plan' ? 1100 : 1500)
    const y = TOP - h
    page.drawImage(await pen.embed(`carte-${layer}`, image, 1600), { x, y, width: w, height: h })
    const at = (s: Spot) => {
      const { east, north } = offset(center, s)
      return { x: x + w / 2 + east * k, y: y + h / 2 + north * k }
    }
    const visible = (q: { x: number; y: number }, m = 14) => q.x > x + m && q.x < x + w - m && q.y > y + m && q.y < y + h - m
    for (const ring of f.parcels.flatMap((c) => c.shape)) {
      const points = ring.map(([lon, lat]) => at({ lon, lat }))
      if (!points.every((q) => visible(q, 0))) continue
      const path = points.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(2)} ${(H - q.y).toFixed(2)}`).join('')
      page.drawSvgPath(`${path}z`, { x: 0, y: H, color: BLUE, opacity: layer === 'plan' ? 0.35 : 0.16, borderColor: BLUE, borderWidth: layer === 'plan' ? 0.8 : 2 })
    }
    const c = at(house)
    if (layer === 'plan') {
      page.drawCircle({ x: c.x, y: c.y, size: 13, borderColor: WHITE, borderWidth: 5 })
      page.drawCircle({ x: c.x, y: c.y, size: 13, borderColor: hex('#a1321c'), borderWidth: 2.6 })
    }
    for (const s of shots) {
      const q = at(s.from)
      if (visible(q)) viewpoint(pen, page, q, Math.atan2(c.y - q.y, c.x - q.x), s.name)
    }
    page.drawRectangle({ x, y, width: w, height: h, borderColor: INK, borderWidth: 0.8 })
    north(pen, page, x + w - 20, TOP - 34)
    scaleBar(pen, page, x + 12, y + 12, k, 110)
    pen.caption(page, `${label}, échelle 1/${scale.toLocaleString('fr-FR').replace(/\s/g, ' ')}`, x, y, INK)
  }

  await draw('plan', M, 25_000, house, 'Situation dans la commune')
  // Le cadastre : au plus près, sans rien couper du terrain ni des points de vue proches.
  const corners = [house, ...f.parcels.flatMap((c) => c.shape.flat().map(([lon, lat]) => ({ lon, lat })))]
  const reach = (list: Spot[]) => {
    const pts = list.map(toMap)
    const [x0, x1, y0, y1] = [Math.min(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.x)), Math.min(...pts.map((q) => q.y)), Math.max(...pts.map((q) => q.y))]
    const [a, b] = [list[pts.findIndex((q) => q.x === x0)], list[pts.findIndex((q) => q.x === x1)]]
    const [c, d] = [list[pts.findIndex((q) => q.y === y0)], list[pts.findIndex((q) => q.y === y1)]]
    const center = { lon: (a.lon + b.lon) / 2, lat: (c.lat + d.lat) / 2 }
    const size = { w: offset(a, b).east, h: offset(c, d).north }
    return { center, scale: SITE_SCALES.find((s) => size.w < (0.86 * w * s) / 1000 / MM && size.h < (0.86 * h * s) / 1000 / MM) }
  }
  // Un point de vue trop éloigné se lit sur la première carte.
  const tries = [[...corners, ...shots.map((s) => s.from)], [...corners, ...shots.filter((s) => s.name === 'DPC7').map((s) => s.from)], corners].map(reach)
  const best = tries.find((t) => t.scale && t.scale <= 2500) ?? tries[2]
  await draw('cadastre', M + w + gap, best.scale ?? 5000, best.scale ? best.center : house, 'Extrait du plan cadastral')

  let y = TOP - h - 28
  const col = (label: string, text: string, x: number, width: number) => {
    const t = pen.write(page, label, x, y, width, { f: pen.bold, size: 9.5, color: BLUE })
    pen.write(page, text, x, t, width, { size: 10.5, bottom: BOTTOM + 12 })
  }
  const towns = [...new Set(f.parcels.map((x) => x.town))].join(', ')
  col('Adresse du terrain', f.address || 'Voir le plan', M, w)
  if (f.parcels.length) {
    col(f.parcels.length > 1 ? `Parcelles (${towns})` : `Parcelle (${towns})`, f.parcels.map((x) => `${parcelName(x)} : ${surface(x.area)}`).join('   |   ')
      + (f.parcels.length > 1 ? `\nSuperficie totale : ${surface(landArea(f))}` : ''), M + w + gap, w)
  }
  pen.write(page, `Fonds de carte : IGN, Plan IGN et Parcellaire Express, ${today()}.${shots.length ? ' Les flèches montrent le point et la direction de chaque photo.' : ''}`, M, BOTTOM + 13, W - 2 * M, { size: 8, color: SOFT })
}

function north({ bold }: Pen, page: PDFPage, x: number, y: number) {
  page.drawCircle({ x, y: y + 6, size: 16, color: WHITE, opacity: 0.85 })
  page.drawSvgPath('M0 -11L5.5 4L0 1L-5.5 4z', { x, y: y + 6, color: INK })
  page.drawText('N', { x: x - 3, y: y - 7, size: 8.5, font: bold, color: INK })
}

/** Le point de vue d'une photo : un cône ouvert vers la maison. */
function viewpoint({ bold }: Pen, page: PDFPage, q: { x: number; y: number }, angle: number, name: string) {
  const ray = (a: number, r: number) => `${(Math.cos(angle + a) * r).toFixed(2)} ${(-Math.sin(angle + a) * r).toFixed(2)}`
  page.drawSvgPath(`M0 0L${ray(0.45, 34)}L${ray(-0.45, 34)}z`, { x: q.x, y: q.y, color: hex('#a1321c'), opacity: 0.35, borderColor: hex('#a1321c'), borderWidth: 1 })
  page.drawCircle({ x: q.x, y: q.y, size: 3.6, color: hex('#a1321c'), borderColor: WHITE, borderWidth: 1 })
  const w = bold.widthOfTextAtSize(name, 8.5) + 8
  // L'étiquette se place du côté opposé à la vue.
  const [lx, ly] = [q.x - Math.cos(angle) * (w / 2 + 6) - w / 2, q.y - Math.sin(angle) * 14 - 6]
  page.drawRectangle({ x: lx, y: ly, width: w, height: 13, color: hex('#a1321c') })
  page.drawText(name, { x: lx + 4, y: ly + 3.4, size: 8.5, font: bold, color: WHITE })
}

/* DPC4 */

const PLAN_SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 500]

export interface Facade {
  wall: Wall
  area: Area
  openings: Area[]
  codes: Codes
  /** Le plan au trait de la façade d'aujourd'hui, si le calque est lisible. */
  outline: Outline | null
  /** L'échelle vient d'une porte supposée de hauteur courante. */
  guess: boolean
}

/** La façade redressée et mesurée, ou rien si aucune dimension n'est connue. */
export async function facadeOf(p: Project, view: View, base: Picture): Promise<Facade | null> {
  // Une image posée sur la même photo a le même calque, aux éléments près.
  const layer = layerOf(view, base) ?? layerOf(view, angleOf(p, rootOf(base))?.base)
  const codes = await smallCodes(p, layer, base)
  const root = rootOf(base)
  const known = knownSizes(view, base, layer)
  const ref = referenceOf(codes, known)
  if (!ref) return null
  const corrected = p.filing?.walls[root]
  const wall = corrected ? measured(corrected, ref, base.width / base.height) : wallOf(codes, ref)
  // Un élément ajouté laisse un trou dans son calque : les contours se relèvent sur celui d'avant.
  const old = layerOf(view, todayOf(base))
  const outline = outlineOf(old?.file && old !== layer ? await smallCodes(p, old, base) : codes, wall)
  return { wall, codes, outline, guess: isGuess(known), ...surroundings(codes, wall) }
}

/** Autant de détail que la photo en contient, sans alourdir le fichier. */
const densityOf = (area: Area) => Math.min(110, 2400 / area.w, 1600 / area.h)
export const straightFacade = (image: string | Buffer, { wall, area }: Facade) => straighten(image, wall, area, densityOf(area))

async function facade(job: Job, view: View, scene: Scene, sheet: Sheet) {
  const { p, pen, newPage } = job
  const { base } = scene
  const plan = await facadeOf(p, view, base)
  const before = filePath(p.id, todayOf(base).file)
  const list = sheet.items.filter((x) => x.zone === 'element' || x.zone === 'toit').map((x) => [x.zone === 'toit' && !x.name.startsWith('Toiture') ? `${placeName(x)} : ${x.name}` : x.name, x.size].filter(Boolean).join(', ')).join('   |   ')
  if (!plan) {
    const page = newPage(view.name)
    const h = (TOP - BOTTOM - 70) / 2
    const a = await place(job, page, `avant-${base.id}`, before, base, M, TOP, W - 2 * M, h)
    pen.caption(page, "Aujourd'hui", M, TOP - a.h)
    const b = await place(job, page, `version-${scene.id}`, await sheet.image(), base, M, TOP - a.h - 26, W - 2 * M, h)
    pen.caption(page, 'Projet', M, TOP - a.h - 26 - b.h)
    pen.write(page, `${list}. Sans échelle.`, M, BOTTOM + 26, W - 2 * M, { size: 9.5 })
    return
  }
  const { area, wall } = plan
  const side = 34
  const under = 34
  const width = W - 2 * M - side
  const room = TOP - BOTTOM - 30
  const scaleFor = (h: number) => PLAN_SCALES.find((s) => (area.w * 1000 * MM) / s <= width && (area.h * 1000 * MM) / s <= h) ?? 500
  // Les deux états se comparent mieux sur une même page. On les sépare s'ils y deviennent trop petits.
  const together = scaleFor(room / 2 - under)
  const alone = scaleFor(room - under)
  const split = together > 1.7 * alone
  const scale = split ? alone : together
  const k = (1000 * MM) / scale
  const [old, now] = await Promise.all([straightFacade(before, plan), sheet.image().then((x) => straightFacade(x, plan))])
  const size = { width: area.w, height: area.h }

  const x0 = M + side
  const ratio = base.width / base.height
  const added: Added[] = (base.elements ?? []).map((e) => {
    const roof = onRoof(plan.codes, e)
    const b = placeOnWall(wall, e, ratio)
    return { ...(roof ? b : settled(wall, b)), name: e.name, roof }
  })
  /** Un état de la façade : au trait sans image, sinon sur la photo redressée. */
  const state = async (page: PDFPage, name: 'Projet' | "Aujourd'hui", image: Buffer | null, top: number) => {
    const at = (x: number, y: number) => ({ x: x0 + (x - area.x) * k, y: top - (y - area.y) * k })
    if (image) await place(job, page, `${name}-${scene.id}`, image, size, x0, top, area.w * k, area.h * k, 2600)
    else drawOutline(page, plan.outline!, wall, at, name === 'Projet' ? added : [], name === 'Projet' && changesZone(scene, 'toit'))
    pen.caption(page, name, x0, top - area.h * k)
    vertical(pen, page, x0 - 12, at(0, 0).y, at(0, wall.h).y, wall.h, SOFT, x0)
    if (name === 'Projet') dimensions(pen, page, plan, base, at, top - area.h * k - 13, !image)
    return top - area.h * k - under
  }
  for (const drawn of plan.outline ? [true, false] : [false]) {
    const where = `${view.name}, ${drawn ? 'plan' : 'photo redressée'}, échelle 1/${scale}`
    const note = `${drawn ? 'Faîtage et cheminées à compléter.' : ''}${plan.guess ? ` Échelle estimée d'après une porte supposée haute de ${meters(DOOR)} m.` : ''}`.trim()
    let page = newPage(where)
    let y = await state(page, "Aujourd'hui", drawn ? null : old, TOP)
    if (split) {
      legend(pen, page, list, k, note)
      page = newPage(where)
      y = TOP
    }
    await state(page, 'Projet', drawn ? null : now, y)
    legend(pen, page, list, k, note)
  }
}

function legend(pen: Pen, page: PDFPage, list: string, k: number, note: string) {
  const width = W - 2 * M - 190
  const y = pen.write(page, list, M, BOTTOM + 28, width, { f: pen.bold, size: 9.5, bottom: BOTTOM + 14 })
  pen.write(page, "En bleu : dimensions du projet. En gris : mesures estimées d'après la photo redressée, à vérifier sur place. " + note, M, y, width, { size: 8.5, color: SOFT })
  scaleBar(pen, page, W - M - 170, BOTTOM + 8, k, 120)
}

type At = (x: number, y: number) => { x: number; y: number }

const pillWidth = ({ bold }: Pen, text: string) => bold.widthOfTextAtSize(text, 8.5) + 8
const pill = (pen: Pen, page: PDFPage, text: string, cx: number, cy: number, color: typeof INK) => {
  const w = pillWidth(pen, text)
  page.drawRectangle({ x: cx - w / 2, y: cy - 6.5, width: w, height: 13, color: WHITE, borderColor: color, borderWidth: 0.7 })
  page.drawText(text, { x: cx - w / 2 + 4, y: cy - 3, size: 8.5, font: pen.bold, color })
}
const line = (page: PDFPage, a: { x: number; y: number }, b: { x: number; y: number }, color: typeof INK, halo = false) => {
  if (halo) page.drawLine({ start: a, end: b, thickness: 3, color: WHITE, opacity: 0.8 })
  page.drawLine({ start: a, end: b, thickness: 0.9, color })
}
/** Trait oblique au bout d'une cote, comme sur un plan d'architecte. */
const tick = (page: PDFPage, x: number, y: number, color: typeof INK) => line(page, { x: x - 3, y: y - 3 }, { x: x + 3, y: y + 3 }, color)

function vertical(pen: Pen, page: PDFPage, x: number, top: number, foot: number, value: number, color: typeof INK, from?: number, halo = false) {
  line(page, { x, y: top }, { x, y: foot }, color, halo)
  for (const y of [top, foot]) {
    if (from) page.drawLine({ start: { x: x - 4, y }, end: { x: from, y }, thickness: 0.5, color })
    tick(page, x, y, color)
  }
  pill(pen, page, meters(value), x, (top + foot) / 2, color)
}

/** Sur le plan, une porte touche le sol, même si la photo la montre quelques centimètres plus haut. */
const settled = (wall: Wall, b: Area): Area => (Math.abs(wall.h - b.y - b.h) < 0.45 ? { ...b, y: wall.h - b.h } : b)

/** Les cotes de chaque élément ajouté, et sa distance aux ouvertures voisines. */
function dimensions(pen: Pen, page: PDFPage, { wall, codes, openings, area }: Facade, base: Picture, at: At, y: number, drawn: boolean) {
  const ratio = base.width / base.height
  const elements = (base.elements ?? []).map((e) => {
    const roof = onRoof(codes, e)
    const b = placeOnWall(wall, e, ratio)
    return { e, roof, b: drawn && !roof ? settled(wall, b) : b }
  })
  const onWall = elements.filter((x) => !x.roof).sort((a, b) => a.b.x - b.b.x)
  const apart = (a: Area, b: Area) => a.x + a.w <= b.x + 0.1 || b.x + b.w <= a.x + 0.1
  const others = [...openings.filter((o) => onWall.every((x) => apart(o, x.b))), ...onWall.map((x) => x.b)]
  const cotes: { a: number; b: number; value: number; color: typeof INK }[] = []
  for (const { e, b } of onWall) {
    cotes.push({ a: b.x, b: b.x + b.w, value: e.w, color: BLUE })
    // Seules les ouvertures du même niveau servent de point de départ.
    const level = others.filter((o) => o !== b && o.y < b.y + b.h && o.y + o.h > b.y)
    const left = Math.max(...level.filter((o) => o.x + o.w <= b.x + 0.1).map((o) => o.x + o.w))
    const right = Math.min(...level.filter((o) => o.x >= b.x + b.w - 0.1).map((o) => o.x))
    if (Number.isFinite(left) && b.x - left > 0.15) cotes.push({ a: left, b: b.x, value: b.x - left, color: SOFT })
    if (Number.isFinite(right) && right - b.x - b.w > 0.15 && !onWall.some((x) => x.b.x === right)) cotes.push({ a: b.x + b.w, b: right, value: right - b.x - b.w, color: SOFT })

    const [p, q] = [at(b.x, b.y), at(b.x + b.w, b.y + b.h)]
    for (const x of [p.x, q.x]) line(page, { x, y: q.y }, { x, y: y - 4 }, BLUE, true)
    page.drawRectangle({ x: p.x, y: q.y, width: q.x - p.x, height: p.y - q.y, borderColor: BLUE, borderWidth: 1.2 })
    // Du côté où il y a de la place, sans sortir de l'image.
    const next = right - b.x - b.w > 0.55 || !Number.isFinite(right) ? q.x + 13 : p.x - 13
    vertical(pen, page, next, p.y, q.y, e.h, BLUE, undefined, true)
    const sill = wall.h - b.y - b.h
    // Une porte touche le sol, même si celui-ci n'est pas tout à fait droit.
    if (sill > 0.45) vertical(pen, page, next, q.y, at(0, wall.h).y, sill, SOFT, undefined, true)
  }
  for (const c of cotes) {
    const [a, b] = [at(c.a, 0).x, at(c.b, 0).x]
    line(page, { x: a, y }, { x: b, y }, c.color)
    for (const x of [a, b]) {
      tick(page, x, y, c.color)
      if (c.color === SOFT) line(page, { x, y: y + 5 }, { x, y: y - 4 }, SOFT)
    }
  }
  // Les nombres en dernier, pour qu'aucun trait ne les barre. Trop serré : le nombre passe dessous.
  for (const c of cotes) {
    const [a, b] = [at(c.a, 0).x, at(c.b, 0).x]
    pill(pen, page, meters(c.value), (a + b) / 2, b - a > pillWidth(pen, meters(c.value)) + 4 ? y : y - 13, c.color)
  }
  for (const { e, b } of elements.filter((x) => x.roof)) {
    // Sur un toit en pente, la hauteur vue de face est plus courte que la vraie : la taille s'écrit en toutes lettres.
    const c = at(b.x + b.w / 2, b.y)
    pill(pen, page, `${sizeText(e)}, dans la pente du toit`, Math.min(Math.max(c.x, at(area.x, 0).x + 90), at(area.x + area.w, 0).x - 90), c.y + 14, BLUE)
  }
}

/* DPC5, DPC6 */

async function aspect(job: Job, view: View, sheet: Sheet) {
  const { p, pen, newPage } = job
  const page = newPage(view.name)
  const gap = 18
  const w = (W - 2 * M - gap) / 2
  const before = todayOf(sheet.base)
  const room = TOP - BOTTOM - 150
  const a = await place(job, page, ...stored(p, before), M, TOP, w, room, 1500)
  pen.caption(page, "Aujourd'hui", M, TOP - a.h)
  await place(job, page, `version-${view.id}`, await sheet.image(), sheet.base, M + w + gap, TOP, w, room, 2048)
  pen.caption(page, 'Projet', M + w + gap, TOP - a.h)
  const top = TOP - a.h - 34
  const cols = Math.max(2, Math.min(3, sheet.items.length))
  const cw = (W - 2 * M - (cols - 1) * gap) / cols
  for (const [i, x] of sheet.items.slice(0, cols * 2).entries()) {
    const rows = sheet.items.length > cols ? 2 : 1
    const rh = (top - BOTTOM - 16) / rows
    await material(job, page, x, M + (i % cols) * (cw + gap), top - Math.floor(i / cols) * rh, cw, rh - 8)
  }
  pen.write(page, VIRTUAL, M, BOTTOM + 11, W - 2 * M, { size: 8, color: SOFT })
}

/** Un matériau : son échantillon, sa place, sa teinte et ses détails. */
async function material({ p, pen }: Job, page: PDFPage, x: Item, left: number, top: number, w: number, h: number, extra = '') {
  const side = Math.min(74, h)
  if (x.photo) {
    const s = Math.min(side / x.photo.width, side / x.photo.height)
    page.drawImage(await pen.embed(x.photo.id, filePath(p.id, x.photo.file), 500), { x: left, y: top - x.photo.height * s, width: x.photo.width * s, height: x.photo.height * s })
  }
  if (x.color) {
    const s = x.photo ? Math.min(side / x.photo.width, side / x.photo.height) : 0
    toneOn(page, x.color, left, top, x.photo ? { w: x.photo.width * s, h: x.photo.height * s } : { w: side, h: side * 0.7 }, !x.photo)
  }
  const tx = left + (x.photo || x.color ? side + 10 : 0)
  const tw = w - (tx - left)
  page.drawSvgPath(`M${8 * SLOPE} 0h10L10 8H0z`, { x: tx, y: top - 3, color: hex(ZONE_INFO[x.zone].color) })
  let y = pen.write(page, placeName(x), tx + 20, top, tw - 20, { f: pen.bold, size: 9.5, color: BLUE })
  y = pen.write(page, x.name, tx, y, tw, { f: pen.bold, size: 11 })
  for (const t of [x.size, extra]) if (t) y = pen.write(page, t, tx, y, tw, { size: 9.5 })
  return Math.min(pen.write(page, x.notes, tx, y, tw, { size: 9, color: SOFT, bottom: top - h }), top - side)
}

async function insertion(job: Job, view: View, sheet: Sheet) {
  const page = job.newPage(view.name)
  const a = await place(job, page, `version-${view.id}`, await sheet.image(), sheet.base, M, TOP, W - 2 * M, TOP - BOTTOM - 40, 2048)
  job.pen.caption(page, 'Projet', M, TOP - a.h)
  job.pen.write(page, VIRTUAL, M, TOP - a.h - 24, W - 2 * M, { size: 9, color: SOFT })
}

/* DPC7, DPC8 */

async function photo(job: Job, shot: Shot, code: string) {
  const page = job.newPage()
  const a = await place(job, page, ...stored(job.p, shot.picture), M, TOP, W - 2 * M, TOP - BOTTOM - 26, 2048)
  job.pen.write(page, `Point de vue : flèche ${code} sur le plan de situation (DPC1).`, M, TOP - a.h - 6, W - 2 * M, { size: 10 })
}

function reason({ f, pen, newPage }: Job) {
  const page = newPage()
  const y = pen.write(page, "Aucune photographie du terrain dans le paysage lointain n'est possible, pour la raison suivante :", M, TOP - 10, 560, { size: 12 })
  pen.write(page, f.noFar.trim(), M, y - 8, 560, { f: pen.bold, size: 12, bottom: BOTTOM })
}

/* DPC11 */

async function notice(job: Job, filed: { view: View; scene: Scene; sheet: Sheet }[]) {
  const { f, p, pen, newPage } = job
  // Un même matériau posé sur plusieurs façades ne se décrit qu'une fois.
  const all = new Map<string, { item: Item; places: string[]; m2: number }>()
  for (const { view, sheet } of filed) {
    for (const item of sheet.items) {
      const key = `${item.zone}-${item.id}`
      const known = all.get(key) ?? { item: { ...item, where: undefined }, places: [], m2: 0 }
      known.places.push(item.where ? `${view.name} (${item.where})` : view.name)
      if (item.zone !== 'element') known.m2 += item.area ?? 0
      all.set(key, known)
    }
  }
  let page = newPage()
  let y = TOP - 4
  const w = 560
  const room = (need: number) => {
    if (y - need > BOTTOM) return
    page = newPage()
    y = TOP - 4
  }
  for (const { item, places, m2 } of all.values()) {
    const lines = pen.wrap(item.notes, pen.body, 9, w - 84).length
    const h = Math.max(74, 62 + lines * 12.5)
    room(h + 14)
    y = (await material(job, page, item, M, y, w, h, [places.join(', '), m2 ? `environ ${roundArea(m2)} m²` : ''].filter(Boolean).join(' : '))) - 16
  }
  for (const [label, text] of [['Mise en œuvre', f.execution], ['Ce qui est conservé', p.brief.keep]]) {
    if (!text.trim()) continue
    room(24 + pen.wrap(text.trim(), pen.body, 10.5, w).length * 14.5)
    y = pen.write(page, label, M, y, w, { f: pen.bold, size: 11, color: BLUE })
    y = pen.write(page, text.trim(), M, y - 1, w, { bottom: BOTTOM }) - 14
  }
}
