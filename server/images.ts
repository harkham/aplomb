import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { Picture } from '../shared/types.ts'
import { filePath, newId } from './store.ts'

const run = promisify(execFile)
const MAX_SIDE = 2048

/** Les photos HEIC d'iPhone ne sont pas lisibles par sharp : macOS sait les convertir, et libheif ailleurs. */
async function decodable(input: Buffer): Promise<Buffer> {
  try {
    await sharp(input).stats()
    return input
  } catch {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aplomb-'))
    try {
      const [from, to] = [path.join(dir, 'in.heic'), path.join(dir, 'out.jpg')]
      await fs.writeFile(from, input)
      if (process.platform === 'darwin') await run('sips', ['-s', 'format', 'jpeg', from, '--out', to])
      else await run('heif-convert', ['-q', '95', from, to])
      return await fs.readFile(to)
    } catch {
      throw new Error("Ce fichier n'est pas une image lisible. Utilisez du JPG, PNG, WebP ou HEIC.")
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }
}

/** Redresse, réduit et enregistre. Les métadonnées (dont la position GPS) ne sont pas conservées. */
export async function storePicture(projectId: string, input: Buffer, name: string, ratio?: number): Promise<Picture> {
  const id = newId()
  let img = sharp(await decodable(input)).rotate()
  if (ratio) {
    // Un rendu doit se superposer exactement à la photo de départ.
    const { width, height } = await sharp(input).metadata()
    const w = Math.min(width, Math.round(height * ratio))
    const h = Math.min(height, Math.round(width / ratio))
    img = img.resize(w, h, { fit: 'cover' })
  } else {
    img = img.resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
  }
  const file = `${id}.jpg`
  const thumb = `${id}-mini.webp`
  const { data, info } = await img
    .flatten({ background: '#fff' })
    .jpeg({ quality: 93, chromaSubsampling: '4:4:4' })
    .toBuffer({ resolveWithObject: true })
  await fs.writeFile(filePath(projectId, file), data)
  await sharp(data).resize(720, 720, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(filePath(projectId, thumb))
  return { id, file, thumb, width: info.width, height: info.height, name }
}

/** Une image plus grande n'aide pas Codex, elle consomme seulement davantage. */
export async function shrinkFor(source: string | Buffer, out: string, side: number) {
  const img = sharp(source).resize(side, side, { fit: 'inside', withoutEnlargement: true })
  await (out.endsWith('.png') ? img.png() : img.jpeg({ quality: 90 })).toFile(out)
  return out
}
