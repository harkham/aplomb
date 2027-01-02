import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { MODEL } from '../shared/touch.ts'
import { DATA } from './paths.ts'

/**
 * Le modèle de « Toucher », que les navigateurs prennent ici. Il est téléchargé une seule fois, au premier usage : 56 Mo que ceux
 * qui n'utilisent pas l'outil n'ont pas à porter. Les photos n'y vont jamais.
 */
const DIR = path.join(DATA, 'modeles')
const FROM = process.env.APLOMB_MODEL_URL ?? MODEL.from
const LIMIT = 10 * 60_000

/** Deux appareils peuvent le demander en même temps : un seul téléchargement leur sert. */
const coming = new Map<string, Promise<string>>()

/** Le chemin d'un fichier du modèle, téléchargé au besoin. Rien si cette empreinte n'est pas l'une des nôtres. */
export async function modelFile(sha: string): Promise<{ file: string; size: number } | undefined> {
  const known = MODEL.files.find((f) => f.sha === sha)
  if (!known) return
  const file = path.join(DIR, sha)
  if (!fs.existsSync(file)) {
    if (!coming.has(sha)) coming.set(sha, download(known.name, sha, file).finally(() => coming.delete(sha)))
    await coming.get(sha)
  }
  return { file, size: fs.statSync(file).size }
}

async function download(name: string, sha: string, file: string): Promise<string> {
  fs.mkdirSync(DIR, { recursive: true })
  const part = `${file}.tmp`
  try {
    const r = await fetch(`${FROM}/${name}`, { signal: AbortSignal.timeout(LIMIT) })
    if (!r.ok || !r.body) throw new Error(`réponse ${r.status}`)
    const hash = createHash('sha256')
    const check = new Transform({ transform(chunk, _, done) { hash.update(chunk); done(null, chunk) } })
    await pipeline(Readable.fromWeb(r.body as import('node:stream/web').ReadableStream), check, fs.createWriteStream(part))
    // Un fichier coupé ou remplacé en route ne doit jamais servir.
    if (hash.digest('hex') !== sha) throw new Error('empreinte inattendue')
    fs.renameSync(part, file)
    return file
  } catch (e) {
    fs.rmSync(part, { force: true })
    console.error(`Modèle de « Toucher » : ${name} n'a pas pu être téléchargé.`, e)
    throw e
  }
}
