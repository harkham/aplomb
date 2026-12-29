import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import type { CodexInfo, CodexModel, Quota } from '../shared/types.ts'
import { settings } from './settings.ts'

const BIN = process.env.CODEX_BIN ?? 'codex'
const CODEX_HOME = process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex')
/**
 * Une image prend de 35 à 71 secondes (20 mesurées en décembre 2026). Bien au-delà, la connexion est restée muette : une question
 * sans réponse après six minutes en a reçu une en treize secondes, une fois reposée. CODEX_LIMIT, en secondes, laisse plus de temps.
 */
const LIMIT = (Number(process.env.CODEX_LIMIT) || 120) * 1000
const PARALLEL = 3
const SIGN_IN = process.env.APLOMB_URL ? 'Depuis votre ordinateur, lancez deploy/connect-codex.sh (ou, avec Docker, « docker compose exec aplomb codex login --device-auth »)' : 'Lancez « codex login » dans un terminal'

/**
 * Codex ne sert ici qu'à regarder et produire des images. On coupe tout le reste (terminal, web,
 * applications connectées) : un texte saisi dans l'interface ne peut donc rien exécuter sur la machine.
 */
const LOCKDOWN = [
  '--ignore-user-config',
  '--ignore-rules',
  '--ephemeral',
  '--skip-git-repo-check',
  '--sandbox', 'read-only',
  '--web-search', 'disabled',
  '--no-subagents',
  '-c', 'approval_policy="never"',
  ...['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use'].flatMap((f) => ['--disable', f]),
]

export interface CodexResult {
  text: string
  image: Buffer | null
}

/** Rien n'est venu dans le temps prévu. */
export class NoAnswer extends Error {}

let active = 0
const waiting: (() => void)[] = []

async function slot<T>(signal: AbortSignal, onStart: () => void, work: () => Promise<T>): Promise<T> {
  if (active >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
  else active++
  try {
    signal.throwIfAborted()
    onStart()
    return await work()
  } finally {
    // La place est transmise directement au suivant, sinon elle est libérée.
    const next = waiting.shift()
    if (next) next()
    else active--
  }
}

interface Request {
  prompt: string
  images: string[]
  schema: object
  /** Un travail où il faut reconnaître ce que montrent les photos. */
  look?: boolean
  signal: AbortSignal
  onStart: () => void
}

/**
 * Une demande ne dure jamais plus de LIMIT, second essai compris. Une question ne coûte presque rien : on la repose à mi-temps.
 * Une image pèse sur le quota, même arrêtée en route : la redemander reste un choix de l'utilisateur.
 *
 * Le petit modèle répond parfois « ok » sans avoir rien dessiné, et recommence si on lui repose la même question. On redemande
 * donc une fois, à celui qui a meilleur œil. La première réponse n'a presque rien coûté : c'est l'image qui pèse.
 */
export const askCodex = (req: Request) => slot(req.signal, req.onStart, async () => {
  if (req.look) {
    return exec(req, LIMIT / 2).catch((e: Error) => {
      if (!(e instanceof NoAnswer)) throw e
      console.error('[codex] question sans réponse, on la repose.')
      return exec(req, LIMIT / 2)
    })
  }
  const end = Date.now() + LIMIT
  const first = await exec(req, LIMIT)
  if (first.image) return first
  console.error('[codex] aucune image, on redemande. Réponse :', first.text)
  return exec({ ...req, look: true, prompt: `You must call the image_gen tool before answering: an answer without an image is useless.\n\n${req.prompt}` }, Math.max(1000, end - Date.now()))
})

async function exec({ prompt, images, schema, look, signal }: Request, limit: number): Promise<CodexResult> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'aplomb-codex-'))
  const model = await chosenModel(look)
  let threadId = ''
  try {
    const schemaFile = path.join(cwd, 'schema.json')
    await fs.writeFile(schemaFile, JSON.stringify(schema))
    const args = ['exec', ...images.flatMap((f) => ['--image', f]), '--json', ...LOCKDOWN, ...(model ? ['--model', model] : []), '--effort', 'low', '--output-schema', schemaFile, '-']

    let text = ''
    let failure = ''
    const onLine = (line: string) => {
      if (!line.startsWith('{')) return
      const e = JSON.parse(line)
      if (e.type === 'thread.started') threadId = e.thread_id
      if (e.type === 'item.completed' && e.item?.type === 'agent_message') text = e.item.text
      if (e.type === 'turn.completed') {
        // Les coupures d'avant (« Reconnecting... 2/5 ») se sont donc arrangées toutes seules.
        failure = ''
        if (e.usage) console.log(`[codex] ${model || 'modèle par défaut'}, jetons :`, JSON.stringify(e.usage))
      }
      if (e.type === 'error') failure = e.message ?? failure
      if (e.type === 'turn.failed') failure = e.error?.message ?? failure
    }

    const { code, stderr } = await new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
      const child = spawn(BIN, args, { cwd, signal: AbortSignal.any([signal, AbortSignal.timeout(limit)]) })
      let buffer = ''
      let stderr = ''
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        buffer += chunk
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        lines.forEach(onLine)
      })
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)))
      child.on('error', reject)
      child.on('close', (code) => resolve({ code, stderr }))
      child.stdin.on('error', () => {}) // Codex a pu s'arrêter avant d'avoir tout lu.
      child.stdin.end(prompt)
    })

    if (code !== 0 || failure) {
      console.error('[codex]', failure || stderr)
      throw new Error(explain(failure || stderr))
    }
    return { text, image: await takeImage(threadId) }
  } catch (e) {
    const err = e as Error & { code?: string }
    // L'image peut être prête alors que la fin de la réponse s'est perdue : elle est déjà décomptée du quota, on la garde.
    const image = threadId && !signal.aborted ? await takeImage(threadId) : null
    if (image) return { text: '', image }
    if (err.name === 'AbortError' && !signal.aborted) throw new NoAnswer(`Codex n'a pas répondu en ${LIMIT / 1000} secondes, Aplomb a arrêté d'attendre. Relancez.`)
    if (err.code === 'ENOENT') throw new Error("Codex n'est pas installé sur cet ordinateur.")
    throw e
  } finally {
    await fs.rm(cwd, { recursive: true, force: true })
    if (threadId) await fs.rm(path.join(CODEX_HOME, 'generated_images', threadId), { recursive: true, force: true })
  }
}

/** Codex dépose ses images dans un dossier au nom de la conversation : on prend la dernière. */
async function takeImage(threadId: string): Promise<Buffer | null> {
  const dir = path.join(CODEX_HOME, 'generated_images', threadId)
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
  if (!names.length) return null
  const dated = await Promise.all(names.map(async (f) => ({ f, t: (await fs.stat(path.join(dir, f))).mtimeMs })))
  dated.sort((a, b) => b.t - a.t)
  return fs.readFile(path.join(dir, dated[0].f))
}

function explain(raw: string): string {
  if (/usage limit|rate limit|quota|429/i.test(raw)) return "Le quota Codex est atteint pour l'instant. Réessayez plus tard."
  if (/401|unauthorized|not logged in|login/i.test(raw)) return `Codex n'est plus connecté. ${SIGN_IN}.`
  if (/network|connect|dns|offline/i.test(raw)) return "Codex n'arrive pas à joindre internet. Vérifiez la connexion."
  return 'La création a échoué. Relancez.'
}

async function status(): Promise<string> {
  try {
    await promisify(execFile)(BIN, ['login', 'status'], { timeout: 15_000 })
    return ''
  } catch (e) {
    return (e as { code?: string }).code === 'ENOENT'
      ? "Codex n'est pas installé sur cet ordinateur : les rendus ne peuvent pas être créés."
      : `Codex n'est pas connecté. ${SIGN_IN}, puis rechargez la page.`
  }
}

/**
 * Quatre modèles comparés le 28 décembre 2026 sur la même maison (24 images, 12 tris). Le générateur d'images est le même pour
 * tous, et pèse l'essentiel de la consommation : le modèle ne fait que lui transmettre la demande, le plus petit suffit.
 * Reconnaître ce que montrent les photos est autre chose : Luna s'y est trompé à chaque fois, Terra jamais.
 */
const FAMILIES: Record<string, { title: string; hint: string; rank: number }> = {
  luna: { title: 'Recommandé', hint: 'Des images aussi fidèles que les autres, pour la plus petite consommation.', rank: 0 },
  terra: { title: 'Bon coup d’œil', hint: 'Reconnaît mieux ce que montrent les photos. Aplomb s’en sert déjà pour y chercher un endroit.', rank: 1 },
  sol: { title: 'Polyvalent', hint: 'Prend les précisions au pied de la lettre. Consomme environ 20 % de plus.', rank: 2 },
  astra: { title: 'Le plus puissant', hint: 'Consomme presque deux fois plus, sans gain visible sur nos essais.', rank: 3 },
}

let known: Promise<CodexModel[]> | null = null
/** Les modèles de ce compte : le plus récent de chaque famille, du plus économe au plus gourmand. */
export function models(): Promise<CodexModel[]> {
  known ??= promisify(execFile)(BIN, ['debug', 'models'], { timeout: 20_000, maxBuffer: 32 * 1024 * 1024 })
    .then(({ stdout }) => {
      const list = (JSON.parse(stdout).models as { slug: string; display_name: string; visibility: string; priority: number; input_modalities?: string[] }[])
        .filter((m) => m.visibility === 'list' && (m.input_modalities ?? ['image']).includes('image'))
        .sort((a, b) => a.priority - b.priority)
      return Object.entries(FAMILIES)
        .sort(([, a], [, b]) => a.rank - b.rank)
        .flatMap(([family, { title, hint }]) => {
          const m = list.find((x) => x.slug.endsWith(`-${family}`))
          return m ? [{ id: m.slug, name: m.display_name, title, hint }] : []
        })
    })
    .catch((e: Error) => {
      console.error('[codex] liste des modèles illisible', e.message)
      known = null
      return []
    })
  return known
}

/** Le modèle réglé, sinon le plus économe. Vide : Codex choisit, si la liste est illisible ou a changé. */
async function chosenModel(look = false): Promise<string> {
  const list = await models()
  const chosen = list.find((m) => m.id === settings().model) ?? list[0]
  const sharper = look && chosen?.id.endsWith('-luna') ? list.find((m) => m.id.endsWith('-terra')) : undefined
  return (sharper ?? chosen)?.id ?? ''
}

/** Lit la consommation du compte. Ne coûte rien : aucun modèle n'est appelé. */
function quota(): Promise<Quota | null> {
  return new Promise((resolve) => {
    const child = spawn(BIN, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], signal: AbortSignal.timeout(12_000) })
    const send = (o: object) => child.stdin.write(`${JSON.stringify(o)}\n`)
    let buffer = ''
    child.on('error', () => resolve(null))
    child.on('close', () => resolve(null))
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('{')) continue
        const m = JSON.parse(line)
        if (m.id === 1) {
          send({ method: 'initialized' })
          send({ id: 2, method: 'account/rateLimits/read' })
        }
        if (m.id !== 2) continue
        const limits = m.result?.rateLimits
        resolve([limits?.primary, limits?.secondary].flatMap((w) =>
          w ? [{ used: Math.round(w.usedPercent), minutes: w.windowDurationMins ?? 0, resetsAt: (w.resetsAt ?? 0) * 1000 }] : []))
        child.kill()
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'aplomb', version: '2.0.0' } } })
  })
}

export async function codexInfo(): Promise<CodexInfo> {
  const [message, list, model, used] = await Promise.all([status(), models(), chosenModel(), quota()])
  return { message, models: list, model, quota: used }
}
