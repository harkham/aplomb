import fs from 'node:fs'
import path from 'node:path'
import type { Settings } from '../shared/types.ts'
import { DATA } from './paths.ts'

/** Réglages communs à tous les projets : modèle Codex et coordonnées de l'entreprise. */
const FILE = path.join(DATA, 'reglages.json')
const EMPTY: Settings = { model: '', company: { name: '', contact: '', email: '', logo: '' } }

let current: Settings = EMPTY
try {
  const saved = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Partial<Settings>
  current = { ...EMPTY, ...saved, company: { ...EMPTY.company, ...saved.company } }
} catch (e) {
  if ((e as { code?: string }).code !== 'ENOENT') console.error(`Réglages illisibles, ignorés : ${FILE}`, e)
}

export const settings = () => current

export function saveSettings(next: Settings): Settings {
  current = next
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(next, null, 2))
  fs.renameSync(`${FILE}.tmp`, FILE)
  return next
}
