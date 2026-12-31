import { changesZone, picksIn } from './looks.ts'
import { montage } from './montage.ts'
import { anglesOf, meters, partsOf, placeName, rootOf, type Angle, type Filing, type Look, type Material, type Picture, type Project, type Scene, type View, type Zone } from './types.ts'

/** Règles du dossier de déclaration préalable, d'après le bordereau du formulaire Cerfa 16702*03. */

export const newFiling = (): Filing => ({ owner: '', address: '', parcels: [], guarded: null, summary: '', execution: '', noFar: '', scenes: {}, walls: {} })

export const PIECES = ['DPC1', 'DPC2', 'DPC3', 'DPC4', 'DPC5', 'DPC6', 'DPC7', 'DPC8', 'DPC11'] as const
export type PieceCode = (typeof PIECES)[number]

export interface Piece {
  code: PieceCode
  title: string
  /** ready : dans le dossier. missing : il manque quelque chose. skip : pas demandée pour ces travaux. */
  status: 'ready' | 'missing' | 'skip'
  note: string
}

/** Les façades du dossier (la mairie ne regarde pas l'intérieur), chacune avec la version retenue qu'on y montre : la dernière, sauf autre choix. */
export function filedScenes(p: Project): { view: View; scene: Scene }[] {
  return p.views.filter((v) => !v.inside).flatMap((view) => {
    const mine = p.scenes.filter((s) => s.viewId === view.id)
    const wanted = p.filing?.scenes[view.id]
    const scene = wanted === '' ? undefined : (mine.find((s) => s.id === wanted) ?? mine.at(-1))
    return scene ? [{ view, scene }] : []
  })
}

export const isGuarded = (f: Filing) => f.guarded ?? !!f.alerts?.length

/** Un ravalement seul ne demande pas de plan de façade. Une ouverture ou une nouvelle toiture, si. */
export const needsPlan = (s: Scene) => !!s.base.elements?.length || changesZone(s, 'toit')

/** Les matériaux que le dossier nomme : ce qu'on y lit doit correspondre à ce que montre leur photo. */
export function filedMaterials(p: Project): Material[] {
  const ids = new Set(filedScenes(p).flatMap(({ view, scene }) => [...partsOf(p, view, scene.base, scene).map((x) => x.material?.id), ...(scene.base.elements ?? []).map((e) => e.materialId)]))
  return p.materials.filter((m) => ids.has(m.id))
}

/** Comment Codex a décrit l'image déclarée : le seul indice, tant qu'il n'a pas dit ce qu'il voit sur l'échantillon (voir `seenAs`). */
export const describedAs = (p: Project, m: Material): string | undefined =>
  filedScenes(p).flatMap(({ scene }) => picksIn(scene)).map((id) => p.renders.find((r) => r.id === id)).find((r) => r?.materialId === m.id)?.label

/** Une ligne du dossier : un matériau posé quelque part, ou un élément ajouté. */
export interface Line {
  zone: Zone | 'element'
  where?: string
  name: string
}
const linesOf = (p: Project, view: View, base: Picture, look: Look): Line[] => [
  ...partsOf(p, view, base, look).map(({ zone, where, name }) => ({ zone, where, name })),
  ...(base.elements ?? []).map(({ name }) => ({ zone: 'element' as const, name })),
]

/** Un côté de la maison où les photos ne disent plus la même chose que le dossier. */
export interface Outdated {
  view: View
  /** La photo à déclarer. */
  angle: Angle
  /** Ce qui est déclaré aujourd'hui. Absent : rien. */
  scene?: Scene
  /** Ce que la photo montre, et que le dossier ne dit pas. */
  missing: Line[]
  /** Ce que le dossier déclare, et que la photo ne montre pas. */
  gone: Line[]
}

/**
 * Le dossier garde des versions figées : un toit changé après coup n'y entre pas tout seul, et personne ne s'en apercevait. On
 * le signale, sans rien changer : c'est peut-être voulu. Une version retenue à part, ou un côté laissé de côté, est un choix fait.
 */
export function outdated(p: Project): Outdated[] {
  const filed = filedScenes(p)
  return p.views.filter((v) => !v.inside).flatMap((view) => {
    const scene = filed.find((x) => x.view === view)?.scene
    // Un projet pour toute la maison ne se voit pas sur les photos.
    if (p.filing?.scenes[view.id] === '' || scene?.variantId || (view.loose && !scene)) return []
    const kept = p.scenes.filter((s) => s.viewId === view.id).map((s) => montage(p, view, s.base, s))
    const declared = scene ? linesOf(p, view, scene.base, scene) : []
    const found = anglesOf(p, view).flatMap((angle) => {
      const now = linesOf(p, view, angle.base, angle.work)
      if (!now.length || kept.includes(montage(p, view, angle.base, angle.work))) return []
      const same = scene && rootOf(scene.base) === angle.root
      // Vu d'ailleurs, le toit de gauche peut être à droite : seul le nom compte.
      const key = (x: Line) => `${same ? placeName(x) : x.zone} ${x.name}`
      const less = (list: Line[], known: Line[]) => list.filter((x) => !known.some((y) => key(y) === key(x)))
      return [{ same, stale: { view, angle, scene, missing: less(now, declared), gone: less(declared, now) } }]
    })
    const mine = found.find((x) => x.same)
    const others = found.filter((x) => x.stale.missing.length).sort((a, b) => b.stale.missing.length - a.stale.missing.length)
    const best = mine?.stale.missing.length ? mine : (others[0] ?? mine)
    return best ? [best.stale] : []
  })
}

export function piecesOf(p: Project): Piece[] {
  const f = p.filing ?? newFiling()
  const scenes = filedScenes(p)
  const plans = scenes.some((x) => needsPlan(x.scene))
  const vague = filedMaterials(p).filter((m) => !m.notes.trim()).map((m) => m.name)
  const none = 'Retenez une version dans Modifier.'
  const piece = (code: PieceCode, title: string, status: Piece['status'], note: string): Piece => ({ code, title, status, note })
  const shown = (code: PieceCode, title: string, note: string) => piece(code, title, scenes.length ? 'ready' : 'missing', scenes.length ? note : none)
  const photo = (code: PieceCode, title: string, shot: Filing['near'], missing: string) =>
    piece(code, title, shot?.from ? 'ready' : 'missing', shot ? (shot.from ? 'Point de vue reporté sur le plan de situation.' : "Montrez sur la carte d'où elle est prise.") : missing)
  return [
    piece('DPC1', 'Plan de situation du terrain', f.place ? 'ready' : 'missing', f.place ? "Cartes de l'IGN et du cadastre." : 'Indiquez où se trouve la maison.'),
    piece('DPC2', 'Plan de masse', 'skip', 'Seulement si le volume de la maison change.'),
    piece('DPC3', 'Plan en coupe', 'skip', 'Seulement si le terrain est creusé ou remblayé.'),
    scenes.length && !plans
      ? piece('DPC4', 'Plan des façades et des toitures', 'skip', 'Inutile pour un simple ravalement de façade.')
      : shown('DPC4', 'Plan des façades et des toitures', "Façade redressée, à l'échelle et cotée, avant et après."),
    shown('DPC5', "Représentation de l'aspect extérieur", vague.length ? `Précisez la teinte et la finition de ${vague.map((m) => `«\u00a0${m}\u00a0»`).join(', ')} dans « Les matériaux du dossier » : la mairie les regarde.` : 'Avant, après, et les matériaux.'),
    shown('DPC6', 'Insertion du projet dans son environnement', 'La maison après les travaux.'),
    photo('DPC7', "Photographie dans l'environnement proche", f.near, 'Choisissez une photo de la maison et de ses abords immédiats.'),
    !f.far && f.noFar.trim()
      ? piece('DPC8', 'Photographie dans le paysage lointain', 'ready', 'Remplacée par votre explication.')
      : photo('DPC8', 'Photographie dans le paysage lointain', f.far, 'Prenez la maison depuis la route ou le chemin, avec le paysage autour.'),
    isGuarded(f)
      ? shown('DPC11', 'Notice des matériaux', 'Demandée en secteur protégé.')
      : piece('DPC11', 'Notice des matériaux', 'skip', 'Seulement en secteur protégé.'),
  ]
}

/** « Courte description de votre projet ou de vos travaux », à recopier dans le formulaire. */
export function describe(p: Project): string {
  const lower = (s: string) => (/^[A-ZÀ-Ý][a-zà-ÿ' ]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s)
  return filedScenes(p).map(({ view, scene }) => {
    const parts = [
      ...(scene.base.elements ?? []).map((e) => `pose de «\u00a0${lower(e.name)}\u00a0», largeur ${meters(e.w)} m, hauteur ${meters(e.h)} m`),
      ...partsOf(p, view, scene.base, scene).map((x) => `${placeName(x).toLowerCase()} : ${lower(x.name)}`),
    ]
    return `${view.name} : ${parts.join(' ; ')}.`
  }).join('\n')
}

export const parcelName = (x: { prefix: string; section: string; number: string }) => [x.prefix !== '000' && x.prefix, x.section, x.number].filter(Boolean).join(' ')
export const landArea = (f: Filing) => f.parcels.reduce((s, x) => s + x.area, 0)
