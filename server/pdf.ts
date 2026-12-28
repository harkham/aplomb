import fs from 'node:fs/promises'
import path from 'node:path'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import sharp from 'sharp'

const font = (name: string) => fs.readFile(path.join(import.meta.dirname, 'fonts', `${name}.ttf`))

export const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255)
// Mêmes couleurs que l'interface : ardoise pour aujourd'hui, bleu pour le projet.
export const INK = hex('#202c35')
export const SOFT = hex('#51616b')
export const LINE = hex('#b6c1c6')
export const BLUE = hex('#1b588f')
export const WHITE = hex('#ffffff')
/** Pente des jambes du A du logo : les étiquettes et les pastilles la reprennent. */
export const SLOPE = 0.52

export type Pen = Awaited<ReturnType<typeof openPdf>>

/** Un PDF prêt à écrire : polices, images et mise en page du texte. */
export async function openPdf(name: string) {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  pdf.setTitle(name)
  pdf.setLanguage('fr-FR')
  const [title, body, bold] = await Promise.all(
    // Pas de `subset` : fontkit y lève des erreurs hors de toute promesse, qui arrêtent le serveur.
    ['national-park-600', 'atkinson-hyperlegible-next-400', 'atkinson-hyperlegible-next-600'].map(async (f) => pdf.embedFont(await font(f))),
  )

  const cache = new Map<string, Promise<PDFImage>>()
  /** Une même image, demandée deux fois à la même taille, n'est enregistrée qu'une fois. */
  const embed = (key: string, source: string | Buffer, max: number) => {
    if (!cache.has(`${key}-${max}`)) {
      const jpg = sharp(source).resize(max, max, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
      cache.set(`${key}-${max}`, jpg.then((x) => pdf.embedJpg(x)))
    }
    return cache.get(`${key}-${max}`)!
  }

  const wrap = (text: string, f: PDFFont, size: number, width: number) =>
    text.split(/\r?\n/).flatMap((para) => {
      const lines: string[] = []
      let line = ''
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word
        if (line && f.widthOfTextAtSize(next, size) > width) {
          lines.push(line)
          line = word
        } else line = next
      }
      return [...lines, line]
    })

  /** Écrit un paragraphe sous `top`, sans dépasser `bottom`. Renvoie la nouvelle position. */
  const write = (page: PDFPage, text: string, x: number, top: number, width: number, o: { f?: PDFFont; size?: number; color?: typeof INK; bottom?: number } = {}) => {
    const { f = body, size = 10.5, color = INK, bottom = 0 } = o
    const lh = size * 1.38
    let y = top
    for (const line of wrap(text, f, size, width)) {
      if (y - lh < bottom) break
      page.drawText(line, { x, y: y - size, size, font: f, color })
      y -= lh
    }
    return y
  }

  const fit = (text: string, f: PDFFont, size: number, width: number) => {
    if (f.widthOfTextAtSize(text, size) <= width) return text
    let s = text
    while (s && f.widthOfTextAtSize(`${s}…`, size) > width) s = s.slice(0, -1)
    return `${s.trimEnd()}…`
  }

  /** Étiquette accrochée sous une image, sans rien en cacher. */
  const caption = (page: PDFPage, text: string, x: number, y: number, color = text === 'Projet' ? BLUE : INK) => {
    const w = bold.widthOfTextAtSize(text, 9.5) + 26
    page.drawSvgPath(`M0 0H${w}L${w - 17 * SLOPE} 17H0z`, { x, y, color })
    page.drawText(text, { x: x + 9, y: y - 12, size: 9.5, font: bold, color: WHITE })
  }

  return { pdf, title, body, bold, embed, wrap, write, fit, caption }
}
