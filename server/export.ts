import fs from 'node:fs/promises'
import path from 'node:path'
import type { PDFPage } from 'pdf-lib'
import { zipSync, type Zippable } from 'fflate'
import sharp from 'sharp'
import { amountOf, costOf, costText, elementCost, missingText, priceOf, rateText, totalOf, type Price } from '../shared/prices.ts'
import {
  angleOf, layerOf, partsOf, placeName, retouchName, roundArea, sizeText, todayOf, ZONE_INFO,
  type Look, type Part, type Picture, type Placement, type Project, type View, type Zone,
} from '../shared/types.ts'
import { facesOf } from '../shared/variants.ts'
import { compose } from './layers.ts'
import { BLUE, hex, INK, LINE, openPdf, SLOPE, SOFT, WHITE } from './pdf.ts'
import { buildPresentation } from './presentation.ts'
import { settings } from './settings.ts'
import { filePath } from './store.ts'

// A3 paysage, en points.
const W = 1190.55
const H = 841.89
const M = 34
const BLOCK_H = 58

/** Une ligne de la légende : un matériau posé sur une zone, ou un élément ajouté. */
export interface Item {
  zone: Zone | 'element'
  /** « à gauche », quand la zone ne porte pas partout la même chose. */
  where?: string
  id: string
  name: string
  notes: string
  photo?: Picture
  /** Teinte choisie dans le nuancier. */
  color?: string
  /** Dimensions d'un élément. */
  size?: string
  /** Surface estimée et prix, si on les connaît. */
  figures: string
  /** Surface en m², si on la connaît. */
  area: number | null
  cost: Price | null
  correction?: string
}

/** Une version à montrer : une façade et un choix par zone. */
export interface Sheet {
  view: View
  base: Picture
  name: string
  items: Item[]
  /** Change avec tout ce dont l'image dépend. */
  key: string
  /** Montée à la demande : une page peut s'afficher sans attendre vingt images. */
  image: () => Promise<Buffer>
}

/** Un projet complet. Son budget compte aussi les façades dont l'image n'est pas encore faite. */
export interface Whole {
  id: string
  name: string
  costs: { name: string; cost: Price | null }[]
}
export function wholeOf(p: Project, id?: string): Whole | undefined {
  const variant = p.variants?.find((x) => x.id === id)
  return variant && { id: variant.id, name: variant.name, costs: facesOf(p, variant).flatMap((f) => f.costs) }
}

export type Scope = { scene: string } | { photo: string } | { variant: string } | 'kept' | 'all'

export async function sheetsOf(p: Project, scope: Scope): Promise<Sheet[]> {
  const kept = p.scenes.map((s) => ({ viewId: s.viewId, base: s.base, name: s.name, look: s as Look }))
  let wanted = kept
  if (typeof scope === 'object') {
    if ('variant' in scope) {
      const variant = p.variants?.find((x) => x.id === scope.variant)
      wanted = variant ? facesOf(p, variant).map((f) => ({ viewId: f.view.id, base: f.base, name: variant.name, look: f.look })) : []
    } else if ('scene' in scope) {
      wanted = kept.filter((_, i) => p.scenes[i].id === scope.scene)
    } else {
      const a = angleOf(p, scope.photo)
      wanted = a ? [{ viewId: a.view.id, base: a.base, name: '', look: a.work }] : []
    }
  } else if (scope === 'all') {
    wanted = [
      ...kept,
      ...p.views.flatMap((v) => v.retouches.flatMap((r) => (r.element && r.picture ? [{ viewId: v.id, base: r.picture, name: retouchName(r), look: { picks: {} } }] : []))),
      ...p.renders.filter((r) => r.status === 'done').map((r) => ({ viewId: r.viewId, base: r.base, name: r.label, look: { picks: { [r.zone]: r.id } } })),
    ]
  }
  const sheets: Sheet[] = []
  // Dans l'ordre des dossiers.
  for (const view of p.views) {
    for (const w of wanted.filter((x) => x.viewId === view.id)) {
      const items = [...partsOf(p, view, w.base, w.look).map((x) => finish(x, amountOf(layerOf(view, w.base), w.base, x))), ...(w.base.elements ?? []).map((e) => added(p, e))]
      if (!items.length) continue
      const name = w.name || items.map((x) => x.name).join(' + ')
      const key = JSON.stringify([w.base.id, layerOf(view, w.base)?.file, w.look.picks, w.look.tints, w.look.own])
      sheets.push({ view, base: w.base, name, items, key, image: () => compose(p, view, w.base, w.look) })
    }
  }
  return sheets
}

/** « Environ 85 m², environ 5 900 € (70 €/m²) » */
function finish(part: Part, area: number | null): Item {
  const { zone, where, render, material: m, tint, name } = part
  const cost = costOf(area, part)
  return {
    zone, where, name, area, cost, id: tint ? `${m?.id ?? zone}-${tint.to}` : m!.id, photo: m?.photos[0], color: tint?.to, correction: render?.correction,
    notes: tint && m ? `Teinte retenue : ${tint.name}, à la place de celle de l'échantillon. ${m.notes}`.trim() : (m?.notes ?? ''),
    figures: area ? `Environ ${roundArea(area)} m²${cost ? `, ${costText(cost)}${m?.price ? ` (${rateText(priceOf(m)!, '/m²')})` : ''}` : ''}` : '',
  }
}

function added(p: Project, e: Placement): Item {
  const m = p.materials.find((x) => x.id === e.materialId)
  const cost = elementCost(p, e)
  return { zone: 'element', id: e.materialId, name: e.name, notes: m?.notes ?? '', photo: m?.photos[0], size: sizeText(e), area: null, cost, figures: cost ? `${rateText(cost)} posé` : '' }
}

export const safeName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'sans nom'

export const ESTIMATE = "Ordre de grandeur : surfaces estimées d'après la photo, prix courants pose comprise. Ce document n'est pas un devis."
/** « Entre 9 800 et 21 000 €. Sans compter : ... » */
export function budgetOf(items: Whole['costs']): string {
  const total = totalOf(items)
  return total ? [`${capital(costText(total))}.`, missingText(total.missing)].filter(Boolean).join(' ') : ''
}
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

export const today = () => new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

export async function buildPdf(p: Project, sheets: Sheet[], figures: boolean, whole?: Whole): Promise<Uint8Array> {
  const pen = await openPdf(`${p.name} : projet de travaux`)
  const { pdf, title, body, bold, embed, fit, caption } = pen
  /** Par défaut, le texte s'arrête au-dessus du cartouche. */
  const write: typeof pen.write = (page, text, x, top, width, o) => pen.write(page, text, x, top, width, { bottom: M + BLOCK_H + 14, ...o })

  /** Dessine une image dans un cadre, calée en haut à gauche. Renvoie la taille occupée. */
  const place = async (page: PDFPage, what: Picture | Sheet, x: number, top: number, w: number, h: number, max = 2048) => {
    const pic = 'image' in what ? what.base : what
    const s = Math.min(w / pic.width, h / pic.height)
    const [dw, dh] = [pic.width * s, pic.height * s]
    const img = await ('image' in what ? embed(`version-${sheets.indexOf(what)}`, await what.image(), max) : embed(pic.id, filePath(p.id, pic.file), max))
    page.drawImage(img, { x, y: top - dh, width: dw, height: dh })
    return { w: dw, h: dh }
  }

  const { company } = settings()
  const logo = await logoOf(company.logo).then((x) => (x ? pdf.embedPng(x) : null))
  const total = sheets.length + 1
  /** Cartouche en pied de planche, comme sur un plan. */
  const titleBlock = (page: PDFPage, cells: [string, string, number][], n: number) => {
    const by: typeof cells = company.name ? [['Établi par', company.name, 1.6]] : []
    const all: [string, string, number][] = [...cells, ...by, ['Date', today(), 1.1], ['Planche', `${n} / ${total}`, 0.6]]
    const sum = all.reduce((a, c) => a + c[2], 0)
    const width = W - 2 * M
    page.drawRectangle({ x: M, y: M, width, height: BLOCK_H - 16, borderColor: INK, borderWidth: 0.9 })
    let x = M
    all.forEach(([label, value, share], i) => {
      const w = (width * share) / sum
      if (i) page.drawLine({ start: { x, y: M }, end: { x, y: M + BLOCK_H - 16 }, thickness: 0.5, color: LINE })
      page.drawText(label, { x: x + 9, y: M + 27, size: 8, font: body, color: SOFT })
      page.drawText(fit(value, bold, 11.5, w - 18), { x: x + 9, y: M + 10, size: 11.5, font: bold, color: INK })
      x += w
    })
    page.drawText('Image de synthèse à valeur indicative. Teintes, textures et dimensions à valider sur échantillon et sur place.', {
      x: M, y: M - 14, size: 8, font: body, color: SOFT,
    })
  }

  // Planche 1 : sommaire
  {
    const page = pdf.addPage([W, H])
    const col = 330
    let y = H - M
    if (logo) {
      const k = Math.min(150 / logo.width, 56 / logo.height)
      page.drawImage(logo, { x: M, y: y - logo.height * k, width: logo.width * k, height: logo.height * k })
      y -= logo.height * k + 16
    }
    y = write(page, p.name, M, y, col, { f: title, size: 34 })
    y = write(page, 'Projet de travaux, images avant et après', M, y - 4, col, { size: 15, color: SOFT })
    if (company.name) {
      y = write(page, company.name, M, y - 10, col, { f: bold, size: 11 })
      y = write(page, [company.contact, company.email].filter(Boolean).join('\n'), M, y, col, { size: 10, color: SOFT })
    }
    y -= 20
    const block = (label: string, text: string) => {
      if (!text.trim()) return
      y = write(page, label, M, y, col, { f: bold, size: 11, color: BLUE })
      y = write(page, text.trim(), M, y - 1, col, { size: 11 }) - 13
    }
    const rooms = sheets.filter((s) => s.view.inside).length
    // Ces consignes parlent des façades.
    if (rooms < sheets.length) {
      block('Ce qui est remplacé', p.brief.replace)
      block('Ce qui est conservé', p.brief.keep)
    }
    // Une seule version par façade : c'est un projet entier, dont le total a un sens.
    if (figures && (whole || (sheets.length > 1 && new Set(sheets.map((s) => s.view.id)).size === sheets.length))) {
      const sum = budgetOf(whole?.costs ?? sheets.flatMap((s) => s.items))
      if (sum) block(`Budget indicatif, ${!rooms ? 'toutes façades' : rooms < sheets.length ? 'façades et pièces' : 'toutes pièces'}`, `${sum} ${ESTIMATE}`)
    }
    const materials = [...new Map(sheets.flatMap((s) => s.items).map((x) => [x.id, x])).values()]
    for (const m of materials) {
      if (y < M + BLOCK_H + 90) break
      const box = m.photo ? await place(page, m.photo, M, y, 92, 62, 500) : { w: 92, h: 50 }
      if (m.color) toneOn(page, m.color, M, y, box, !m.photo)
      const t = write(page, m.name, M + 104, y + 2, col - 104, { f: bold, size: 12 })
      write(page, m.notes, M + 104, t, col - 104, { size: 9.5, color: SOFT, bottom: y - 62 })
      y -= 76
    }
    // Vue d'ensemble des versions
    const gx = M + col + 36
    const gw = W - M - gx
    const gh = H - 2 * M - BLOCK_H
    const cols = sheets.length <= 2 ? 1 : sheets.length <= 6 ? 2 : sheets.length <= 12 ? 3 : 4
    const rows = Math.min(Math.ceil(sheets.length / cols), 5)
    const cw = (gw - (cols - 1) * 16) / cols
    const ch = gh / rows
    for (const [i, s] of sheets.slice(0, cols * rows).entries()) {
      const x = gx + (i % cols) * (cw + 16)
      const top = H - M - Math.floor(i / cols) * ch
      const box = await place(page, s, x, top, cw, ch - 40, cols === 1 ? 1600 : 900)
      page.drawText(fit(`${i + 2}. ${s.name}`, bold, 10, cw), { x, y: top - box.h - 14, size: 10, font: bold, color: INK })
      page.drawText(fit(s.view.name, body, 9, cw), { x, y: top - box.h - 26, size: 9, font: body, color: SOFT })
    }
    titleBlock(page, [['Projet', p.name, 3]], 1)
  }

  for (const [i, sheet] of sheets.entries()) {
    const { view, items } = sheet
    const base = todayOf(sheet.base)
    const page = pdf.addPage([W, H])
    const side = 262
    const mainW = W - 2 * M - side - 26
    const mainH = H - 2 * M - BLOCK_H
    const sx = W - M - side
    const wide = base.width / base.height > 1.75
    let y = H - M
    if (wide) {
      // Façade allongée : avant et après l'un sous l'autre, à la même échelle.
      const half = (mainH - 44) / 2
      const a = await place(page, sheet, M, H - M, mainW, half)
      caption(page, 'Projet', M, H - M - a.h)
      const b = await place(page, base, M, H - M - a.h - 26, mainW, half)
      caption(page, "Aujourd'hui", M, H - M - a.h - 26 - b.h)
    } else {
      const a = await place(page, sheet, M, H - M, mainW, mainH - 16)
      caption(page, 'Projet', M, H - M - a.h)
      const b = await place(page, base, sx, y, side, 190, 1200)
      caption(page, "Aujourd'hui", sx, y - b.h)
      y -= b.h + 34
    }
    y = write(page, sheet.name, sx, y, side, { f: title, size: 19 }) - 10
    const bottom = M + BLOCK_H + 50
    for (const x of items) {
      if (y < bottom + 40) break
      const { photo } = x
      const box = photo ? await place(page, photo, sx, y, 74, 74, 500) : { w: x.color ? 74 : 0, h: x.color ? 50 : 0 }
      if (x.color) toneOn(page, x.color, sx, y, box, !photo)
      const tx = sx + (box.w ? 84 : 0)
      const tw = side - (tx - sx)
      page.drawSvgPath(`M${8 * SLOPE} 0h10L10 8H0z`, { x: tx, y: y - 1.5, color: hex(ZONE_INFO[x.zone].color) })
      let t = write(page, placeName(x), tx + 20, y + 2, tw - 20, { f: bold, size: 9.5, color: BLUE })
      t = write(page, x.name, tx, t, tw, { f: bold, size: 11 })
      for (const line of [x.size, figures && x.figures]) if (line) t = write(page, line, tx, t, tw, { size: 9.5 })
      t = write(page, x.notes, tx, t, tw, { size: 9, color: SOFT, bottom: Math.max(bottom, y - 118) })
      y = Math.min(t, y - box.h) - 12
    }
    const block = (label: string, text?: string) => {
      if (!text?.trim() || y < bottom) return
      y = write(page, label, sx, y, side, { f: bold, size: 9.5, color: BLUE })
      y = write(page, text.trim(), sx, y, side, { size: 9.5 }) - 9
    }
    const sum = figures ? budgetOf(items) : ''
    if (sum) block('Budget indicatif', `${sum} ${ESTIMATE}`)
    else if (figures && items.some((x) => x.area)) block('À noter', ESTIMATE)
    block(view.inside ? 'Consignes pour cette pièce' : 'Consignes pour ce côté de la maison', view.instructions)
    block('Corrections demandées', items.flatMap((x) => x.correction ?? []).join('\n'))
    if (!view.inside) {
      block('Ce qui est remplacé', p.brief.replace)
      block('Ce qui est conservé', p.brief.keep)
    }
    titleBlock(page, [['Projet', p.name, 2], [view.inside ? 'Pièce' : 'Façade', view.name, 2], ['Version', sheet.name, 2]], i + 2)
  }
  return pdf.save()
}

/** La teinte choisie : en grand sans échantillon, sinon dans son coin. */
export function toneOn(page: PDFPage, color: string, x: number, top: number, { w, h }: { w: number; h: number }, alone = false) {
  const [tw, th] = alone ? [w, h] : [w * 0.42, h * 0.42]
  page.drawRectangle({ x: x + w - tw, y: top - h, width: tw, height: th, color: hex(color), borderColor: alone ? hex(color) : WHITE, borderWidth: alone ? 0 : 1.5 })
}

/** Le logo peut être de n'importe quel format d'image : le PDF n'accepte que du PNG ou du JPG. */
async function logoOf(dataUrl: string): Promise<Buffer | null> {
  const data = /^data:image\/[\w.+-]+;base64,(.+)$/s.exec(dataUrl)?.[1]
  return data ? sharp(Buffer.from(data, 'base64')).png().toBuffer().catch(() => null) : null
}

export async function buildZip(p: Project, sheets: Sheet[], figures: boolean, whole?: Whole): Promise<Uint8Array> {
  const files: Zippable = { 'Planches.pdf': await buildPdf(p, sheets, figures, whole), 'Présentation.html': Buffer.from(await buildPresentation(p, sheets, figures, whole)) }
  const add = (name: string, data: Buffer) => {
    let unique = `${name}.jpg`
    for (let n = 2; files[unique]; n++) unique = `${name} (${n}).jpg`
    files[unique] = data
  }
  const bases = new Set<string>()
  for (const { view, name, image, ...sheet } of sheets) {
    const base = todayOf(sheet.base)
    const dir = safeName(view.name)
    if (!bases.has(view.id + base.id)) {
      bases.add(view.id + base.id)
      add(path.posix.join(dir, "Aujourd'hui"), await fs.readFile(filePath(p.id, base.file)))
    }
    add(path.posix.join(dir, safeName(name)), await image())
  }
  // Les images sont déjà compressées.
  return zipSync(files, { level: 0 })
}
