import fs from 'node:fs'
import path from 'node:path'

export const DATA = path.resolve(process.env.APLOMB_DATA ?? path.join(import.meta.dirname, '../data'))
export const PROJECTS = path.join(DATA, 'projets')
fs.mkdirSync(PROJECTS, { recursive: true })
