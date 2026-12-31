import type { Maquette } from './maquette.ts'
import type { Box, Quad } from './plan.ts'

export interface Picture {
  id: string
  /** Noms de fichiers servis sous /files/<projet>/ */
  file: string
  thumb: string
  width: number
  height: number
  name: string
  /** Pour une photo retouchée : l'id de la photo d'origine, au cadrage identique. */
  root?: string
  /** Éléments ajoutés sur cette image (porte de garage, fenêtre...), du premier au dernier. */
  elements?: Placement[]
  /** Avec des éléments ajoutés : l'image à montrer comme « aujourd'hui ». */
  today?: Picture
  /** Échantillon détouré : l'image montre l'objet seul, de face, bord à bord. */
  cutout?: boolean
}

export const todayOf = (x: Picture) => x.today ?? x

/** Dimensions en mètres. */
export interface Size {
  w: number
  h: number
}

/** Un élément posé sur la photo, à sa vraie taille. */
export interface Placement extends Size {
  materialId: string
  name: string
  /** Les coins sur l'image, de 0 à 1. */
  quad: Quad
  /** Créer un encadrement assorti aux autres ouvertures. */
  surround: boolean
  /** Là où l'IA l'a vraiment dessiné. */
  drawn?: Quad
}

/** Un pan de mur : sa place sur la photo (de 0 à 1) et sa taille réelle, en mètres. */
export interface Wall extends Size {
  quad: Quad
}

/** Une ouverture existante de taille connue : elle donne l'échelle du mur. Position de 0 à 1. */
export interface Gauge {
  x: number
  y: number
  width: number
  height: number
  /** Dimensions réelles, en mètres. La largeur est facultative. */
  w: number | null
  h: number
}

/** Deux images de même racine se superposent : les rendus de l'une servent à l'autre. */
export const rootOf = (x: Picture) => x.root ?? x.id

export type Status = 'queued' | 'running' | 'done' | 'error'

/** Les parties de la maison qu'on peut changer, dans l'ordre de leur code sur le calque (1, 2, 3...) : une nouvelle va à la fin. */
export const ZONES = ['mur', 'soubassement', 'toit', 'menuiserie', 'sol', 'interieur', 'plafond', 'plancher', 'boiserie'] as const
export type Zone = (typeof ZONES)[number]
/** Celles d'une pièce, photographiée du dedans. */
export const ROOM: Zone[] = ['interieur', 'plafond', 'plancher', 'boiserie']
export const isIndoor = (z: Zone | 'element') => ROOM.includes(z as Zone)
/** Celles qu'on voit du dehors. */
export const OUTSIDE = ZONES.filter((z) => !isIndoor(z))
/**
 * Un matériau va sur une famille de zones : un enduit convient au mur comme au soubassement, une peinture au mur comme au plafond.
 * « element » n'est pas une zone : c'est un objet qu'on place où l'on veut sur la photo.
 */
export type Surface = Exclude<Zone, 'soubassement' | 'plafond'> | 'element'
export const SURFACES: Surface[] = ['mur', 'toit', 'menuiserie', 'sol', 'element', 'interieur', 'plancher', 'boiserie']

export const surfaceOf = (z: Zone): Surface => (z === 'soubassement' ? 'mur' : z === 'plafond' ? 'interieur' : z)
export const zoneCode = (z: Zone) => ZONES.indexOf(z) + 1
/**
 * Écart entre deux codes dans le fichier du calque, pour qu'un arrondi ne change jamais une zone. Tout doit tenir sur un octet :
 * à partir du septième, les codes se glissent au milieu des premiers (20, 60, 100...). Il reste de la place pour trois.
 */
export const CODE_STEP = 40
const FULL = 6
export const shadeOf = (code: number) => (code > FULL ? (code - FULL) * CODE_STEP - CODE_STEP / 2 : code * CODE_STEP)
export const codeFrom = (shade: number) => {
  const half = Math.round((2 * shade) / CODE_STEP)
  return half % 2 ? FULL + (half + 1) / 2 : half / 2
}

export const ZONE_INFO: Record<Zone | 'element', { name: string; the: string; of: string; color: string }> = {
  mur: { name: 'Murs', the: 'les murs', of: 'des murs', color: '#e2603a' },
  soubassement: { name: 'Bas de mur', the: 'le bas de mur', of: 'du bas de mur', color: '#a24bc4' },
  toit: { name: 'Toiture', the: 'la toiture', of: 'de la toiture', color: '#2f86e8' },
  menuiserie: { name: 'Portes et volets', the: 'les portes et volets', of: 'des portes et volets', color: '#26a869' },
  sol: { name: 'Sol', the: 'le sol', of: 'du sol', color: '#e3b23c' },
  interieur: { name: 'Murs intérieurs', the: 'les murs intérieurs', of: 'des murs intérieurs', color: '#0f9fb0' },
  plafond: { name: 'Plafond', the: 'le plafond', of: 'du plafond', color: '#7c6fd6' },
  plancher: { name: 'Sol intérieur', the: 'le sol intérieur', of: 'du sol intérieur', color: '#c08a2e' },
  boiserie: { name: 'Portes et plinthes', the: 'les portes et plinthes', of: 'des portes et plinthes', color: '#3f9a63' },
  element: { name: 'Éléments ajoutés', the: 'les éléments ajoutés', of: 'des éléments ajoutés', color: '#d6336c' },
}

/** Recollage de plusieurs photos en une seule vue. */
export interface Assembly {
  id: string
  status: Status
  photoIds: string[]
  picture?: Picture
  error?: string
  startedAt?: number
}

/** Photo modifiée avant travaux : par une phrase (« enlève la voiture »), ou en y plaçant un élément. */
export interface Retouch {
  id: string
  status: Status
  /** L'image retouchée, figée au moment de la demande. */
  from: Picture
  /** La demande, ou de simples précisions s'il s'agit d'un élément. */
  text: string
  element?: Placement
  /** Id de la retouche dont celle-ci reprend l'élément à une autre place. */
  replaces?: string
  /** Id de la retouche d'une autre photo dont celle-ci reprend l'élément, au même endroit du mur. */
  like?: string
  /** Codex a dessiné l'élément à plus de 15 cm de la place demandée. */
  moved?: boolean
  /** Masque dessiné par l'utilisateur : seul cet endroit change. */
  area?: string
  /** Sans masque : ce que l'IA a compris de la demande, en fractions de l'image. */
  target?: Box[]
  picture?: Picture
  error?: string
  startedAt?: number
}

/** Une longueur connue, tracée sur l'image, d'où se déduisent les surfaces. Positions de 0 à 1. */
export interface Scale {
  x1: number
  y1: number
  x2: number
  y2: number
  meters: number
  /** Pente du toit en degrés : de face, un toit incliné paraît moins haut qu'il n'est. */
  pitch: number
}

/** Un pan du calque : un mur, le toit d'un bâtiment, une porte. Son numéro est celui qu'il a dans le fichier (voir pans.ts). */
export interface Pan {
  id: number
  zone: Zone
  /** Part de l'image qu'il couvre, de 0 à 1. */
  share: number
  /** Un point bien à l'intérieur, de 0 à 1 : de quoi dire où il est, et y écrire un numéro. */
  x: number
  y: number
  /** Laissé tel quel. */
  off?: boolean
  /** Le bâtiment de la maquette 3D qu'il montre. Absent : pas encore cherché. Vide : pas reconnu. */
  part?: string
}

/** Le calque des zones : pour chaque pixel d'une image, la zone à laquelle il appartient. */
export interface Layer {
  id: string
  pictureId: string
  status: Status
  /** Change de nom à chaque enregistrement. Absent tant que le premier repérage n'est pas fini. */
  file?: string
  /** Part de l'image couverte par chaque zone, de 0 à 1. */
  shares: Partial<Record<Zone, number>>
  /** Dans une pièce : le plafond, le sol et les portes ont été cherchés aussi. Absent sur les zones d'avant la 0.10, qui n'ont que les murs. */
  whole?: boolean
  /** Zones visibles sur la photo, mais entièrement laissées telles quelles : rien à voir avec une zone absente. */
  left?: Zone[]
  /** Absent sur le calque d'une ancienne version : il est complété à l'ouverture du projet (server/measure.ts). */
  pans?: Pan[]
  scale?: Scale
  auto?: AutoSize
  /** Quand les zones ont été corrigées à la main : les autres photos du dossier suivront ces choix. */
  checked?: number
  error?: string
  startedAt?: number
}

/** Les surfaces trouvées sans rien mesurer à la main. */
export interface AutoSize {
  /** De quoi elles dépendent : le calque et le repère. Un changement les fait recalculer. */
  key: string
  /** En m². */
  areas: Partial<Record<Zone, number>>
  /** La même chose, pan par pan. */
  pans?: Record<number, number>
  /** Part des portes et volets qui porte la peinture principale : ni les vitres, ni les cadres d'une autre couleur. */
  paint: number
  /** L'échelle vient d'une porte supposée de hauteur courante, pas d'une vraie mesure. */
  guess: boolean
}

/** Une partie repeinte sans Codex. Couleurs en #rrggbb. */
export interface Tint {
  to: string
  /** « RAL 5014, bleu pigeon », ou « ocre jaune ». */
  name: string
  /** La couleur à changer. Absente : la couleur principale de cette partie. */
  from?: string
}
export type Tints = Partial<Record<Zone, Tint>>

/** Ce qui est posé sur chaque zone : l'id d'un rendu. */
export type Picks = Partial<Record<Zone, string>>

/** Ce que porte un seul pan, quand il ne suit pas le reste de sa zone. Ni rendu ni teinte : il reste comme aujourd'hui. */
export interface Own {
  zone: Zone
  pick?: string
  tint?: Tint
}

/** L'aspect d'une façade : les rendus posés, et les parties repeintes par-dessus. */
export interface Look {
  picks: Picks
  tints?: Tints
  /** Par numéro de pan : l'ardoise sur la maison, une autre couverture sur la grange. Ils changent avec shared/looks.ts. */
  own?: Record<string, Own>
}

/** Les changements d'une autre photo, en train d'être repris sur celle-ci. */
export interface Copy {
  id: string
  status: Status
  /** La photo d'où ils viennent, ou la maquette 3D (`MODEL`, dans maquette.ts). */
  from: string
  /** Ce que cette photo ne montre pas : il n'y avait rien à y changer. */
  skipped: string[]
  /** Zones dont un bâtiment n'a pas été reconnu : il a reçu le matériau le plus présent, à vérifier. */
  unsure?: Zone[]
  /** Zones changées en 3D, mais laissées telles quelles sur cette photo : ce choix-là l'emporte. */
  left?: Zone[]
  /** Ce qu'on voyait avant, pour pouvoir y revenir. */
  before?: Pick<Work, 'picks' | 'tints' | 'own' | 'shown'>
  /** L'élément dont on cherche la place en ce moment, et depuis quand. Sans nom : on cherche quel bâtiment est lequel. */
  looking?: { name: string; startedAt: number }
  error?: string
  startedAt?: number
}

/** Où en est une photo. Chacune garde ses propres changements. */
export interface Work extends Look {
  /** Id de l'image montrée quand la photo a été retouchée. Absent : la photo elle-même. */
  shown?: string
  gauge?: Gauge
  copy?: Copy
}

/** Un dossier : les photos d'un même côté de la maison, ou d'une même pièce, prises sous plusieurs angles. */
export interface View {
  id: string
  name: string
  /** Une pièce, photographiée du dedans. Absent : un côté de la maison. */
  inside?: boolean
  /** Les photos pas encore rangées. Ce dossier-là se crée et disparaît tout seul. */
  loose?: boolean
  /** Une photo n'est que dans un seul dossier. */
  photoIds: string[]
  instructions: string
  assemblies: Assembly[]
  retouches: Retouch[]
  layers: Layer[]
  /** Par photo d'origine. */
  works: Record<string, Work>
}

export interface Material {
  id: string
  surface: Surface
  name: string
  /** Le nom a été trouvé par Aplomb en regardant la photo. */
  auto?: boolean
  /** Ce que Codex a vu sur la photo, sans connaître le nom : de quoi repérer un nom qui dit autre chose. */
  seen?: string
  notes: string
  photos: Picture[]
  /** Prix posé, en euros : par m², ou à l'unité pour un élément. */
  price: number | null
  /** Pour un élément : sa taille courante. */
  size?: Size
  surround?: boolean
  /** Quand sa photo a été remplacée : les rendus d'avant montrent un autre produit. */
  since?: number
}
/** Un rendu fait avec une photo que le matériau n'a plus. */
export const isDated = (m: Material | undefined, r: Render) => !!m?.since && (r.startedAt ?? 0) < m.since

/** Un matériau posé par Codex sur une zone d'une photo. Les zones s'assemblent ensuite sans Codex. */
export interface Render {
  id: string
  viewId: string
  zone: Zone
  materialId: string
  status: Status
  /** 1 = fidèle à l'échantillon, 2 = plus sobre, 3 = plus marquée. */
  variant: number
  label: string
  /** L'image de départ, figée au moment du rendu. */
  base: Picture
  /** L'image entière produite par Codex : seule la partie du calque est montrée. */
  picture?: Picture
  correction?: string
  /** Id du rendu d'une autre photo, dont celui-ci reprend l'aspect exact. */
  like?: string
  /** Masque dessiné par l'utilisateur : la correction ne touche que cet endroit. */
  area?: string
  parentId?: string
  error?: string
  startedAt?: number
  seconds?: number
}

/** Une version retenue : un choix pour chaque zone d'une façade. */
export interface Scene {
  id: string
  viewId: string
  name: string
  base: Picture
  picks: Picks
  tints?: Tints
  own?: Look['own']
  createdAt: number
  /** Retenue avec toute la maison : l'id de ce projet complet. */
  variantId?: string
}

/** Un projet pour toute la maison : un choix par partie, le même sur chaque façade. */
export interface Variant {
  id: string
  name: string
  materials: Partial<Record<Zone, string>>
  tints: Tints
}
/** Au-delà, les images deviennent trop petites pour se comparer. */
export const MAX_VARIANTS = 3

/** Un point sur la carte, en degrés. */
export interface Spot {
  lon: number
  lat: number
}

/** Une parcelle du cadastre. */
export interface Parcel {
  id: string
  prefix: string
  section: string
  number: string
  /** En m². */
  area: number
  town: string
  /** Ses contours : des suites de [longitude, latitude]. */
  shape: [number, number][][]
}

/** Une photo du dossier, et l'endroit d'où elle est prise : il doit figurer sur le plan. */
export interface Shot {
  picture: Picture
  from?: Spot
}

/** Le dossier de déclaration préalable, à déposer en mairie avant les travaux. */
export interface Filing {
  owner: string
  address: string
  place?: Spot
  parcels: Parcel[]
  /** Protections signalées par le Géoportail de l'urbanisme. Absent : pas encore cherché. */
  alerts?: string[]
  /** Zone du plan local d'urbanisme. */
  zone?: string
  /** Réponse de la mairie : le terrain est-il en secteur protégé ? */
  guarded: boolean | null
  /** Vide : le texte est rédigé d'après les versions choisies. */
  summary: string
  /** Comment les travaux seront faits, pour la notice des matériaux. */
  execution: string
  near?: Shot
  far?: Shot
  /** Pourquoi aucune photo de loin n'est possible. */
  noFar: string
  /** La version déposée pour chaque façade : un dossier ne montre qu'un seul projet. Vide : façade laissée de côté. */
  scenes: Record<string, string>
  /** Coins du mur corrigés à la main, par photo d'origine. */
  walls: Record<string, Quad>
}

/** Un avis laissé par quelqu'un qui a reçu le lien. */
export interface Remark {
  id: string
  /** L'id du projet complet ou de la version retenue dont il parle. */
  about: string
  name: string
  text: string
  /** « C'est mon préféré. » */
  liked: boolean
  at: number
  read: boolean
}

/** Le lien à envoyer : on y regarde et on y donne son avis, sans pouvoir rien changer. */
export interface Share {
  /** Impossible à deviner : le connaître suffit pour regarder. */
  token: string
  /** Montrer les surfaces et le budget. */
  figures: boolean
}

/** D'où l'on peut ouvrir le lien : partout, seulement chez soi, ou seulement sur cet ordinateur. */
export interface Reach {
  origin: string
  from: 'partout' | 'wifi' | 'ici'
}

export interface Brief {
  replace: string
  keep: string
}

export interface Project {
  version: 3
  id: string
  name: string
  createdAt: number
  /** Augmente à chaque modification : évite qu'une réponse ancienne écrase une récente. */
  rev: number
  brief: Brief
  photos: Picture[]
  views: View[]
  materials: Material[]
  renders: Render[]
  scenes: Scene[]
  variants?: Variant[]
  share?: Share
  remarks?: Remark[]
  filing?: Filing
  /** La maison en 3D. Absente : l'onglet n'apparaît pas. */
  maquette?: Maquette
}

/** Un côté de la maison, tel que l'accueil le montre. */
export interface SideSummary {
  /** Id de la photo d'origine : c'est elle qu'on ouvre. */
  root: string
  /** Le nom du dossier. Vide pour une photo pas encore rangée. */
  name: string
  /** Adresse d'une petite image, à voir en attendant les autres. */
  thumb: string
  ratio: number
  /** Adresses de l'image d'aujourd'hui et du projet, à compléter par « &mini=1 » ou « &moyen=1 ». Pas de projet : rien n'a changé. */
  today: string
  project: string | null
  parts: { zone: Zone | 'element'; where?: string; name: string }[]
}

export interface ProjectSummary {
  id: string
  name: string
  /** Dernier enregistrement : l'accueil commence par le projet en cours. */
  touchedAt: number
  photos: number
  scenes: number
  /** Avis pas encore lus. */
  news: number
  sides: SideSummary[]
}

/** Un projet supprimé et les copies de chaque jour se gardent ce temps-là. */
export const KEPT_DAYS = 30
/** Un projet tel qu'il était ce jour-là. */
export interface ProjectCopy {
  at: number
  photos: number
  renders: number
  scenes: number
}
export interface TrashedProject {
  id: string
  name: string
  /** Quand il a été supprimé. */
  at: number
  photos: number
}

export interface CodexModel {
  id: string
  name: string
  title: string
  hint: string
}

/** Part consommée (en %) d'une fenêtre de temps du compte ChatGPT. */
export type Quota = { used: number; minutes: number; resetsAt: number }[]

export interface CodexInfo {
  /** Vide si tout va bien. */
  message: string
  models: CodexModel[]
  model: string
  quota: Quota | null
}

export interface Company {
  name: string
  contact: string
  email: string
  /** Image en data URL. */
  logo: string
}

export interface Settings {
  /** Vide : le modèle le plus économe. */
  model: string
  company: Company
}

export const meters = (n: number) => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const sizeText = ({ w, h }: Size) => `${meters(w)} x ${meters(h)} m`
export const retouchName = (r: Retouch) => (r.element ? `${r.element.name}, ${sizeText(r.element)}` : r.text)

export const isBusy = (s?: Status) => s === 'queued' || s === 'running'

/** Tout ce que Codex peut être en train de faire dans un dossier. */
export const jobsOf = (v: View) => [...v.assemblies, ...v.retouches, ...v.layers, ...Object.values(v.works).flatMap((w) => w.copy ?? [])]
export const projectIsBusy = (p: Project) => [...p.renders, ...p.views.flatMap(jobsOf)].some((x) => isBusy(x.status))

/** Nombre d'images à montrer : rendus terminés et éléments intégrés. */
export const countResults = (p: Project) =>
  p.renders.filter((r) => r.status === 'done').length + p.views.flatMap((v) => v.retouches).filter((r) => r.element && r.picture).length

/** Une photo d'un dossier, ou une vue assemblée, telle qu'elle est maintenant. */
export interface Angle {
  view: View
  /** Id de la photo d'origine : il ne change pas quand on la retouche. */
  root: string
  photo: Picture
  /** L'image montrée : la photo, ou l'une de ses retouches. */
  base: Picture
  work: Work
}

/** Une photo et toutes ses retouches, de la plus ancienne à la plus récente. */
export const versionsOf = (v: View, photo: Picture): Picture[] => [photo, ...v.retouches.flatMap((r) => (r.picture && rootOf(r.picture) === photo.id ? [r.picture] : []))]

/** Les photos d'un dossier, dans l'ordre choisi, puis ses vues assemblées. */
export const anglesOf = (p: Project, view: View): Angle[] =>
  [...view.photoIds.flatMap((id) => p.photos.find((x) => x.id === id) ?? []), ...view.assemblies.flatMap((a) => a.picture ?? [])].map((photo) => {
    const work = view.works[photo.id] ?? { picks: {} }
    return { view, root: photo.id, photo, work, base: versionsOf(view, photo).find((x) => x.id === work.shown) ?? photo }
  })

export const angleOf = (p: Project, root: string | undefined): Angle | undefined => {
  for (const v of p.views) {
    const found = anglesOf(p, v).find((a) => a.root === root)
    if (found) return found
  }
}

export const layerOf = (v: View, base?: Picture): Layer | undefined => v.layers.find((l) => l.pictureId === base?.id)

/** Ce qui change sur une partie de la maison : un rendu posé, une nouvelle teinte, ou les deux. */
export interface Part {
  zone: Zone
  /** Les seuls pans concernés, et où ils sont : « à gauche ». Absents : toute la zone porte la même chose. */
  pans?: number[]
  where?: string
  name: string
  render?: Render & { picture: Picture }
  material?: Material
  tint?: Tint
}

/** Ici, changer la couleur, c'est peindre. Sur une façade ou un toit, le matériau reste et seule sa teinte change. */
export const isPainted = (zone: Zone) => zone === 'menuiserie' || zone === 'interieur' || zone === 'plafond' || zone === 'boiserie'

/** Rien d'autre qu'une peinture sur ce support. Sans matériau, la teinte en est une. */
export const isPaint = (material?: Pick<Material, 'name'>) => !material || /^(peinture|menuiseries)\b/i.test(material.name)

/** « Enduit gratté, blanc cassé » reteinté devient « Enduit gratté, teinte ocre jaune ». */
export function partName(zone: Zone, material?: Material, tint?: Tint) {
  if (!tint) return material!.name
  if (isPainted(zone) && isPaint(material)) return `Peinture ${tint.name}`
  return `${material ? material.name.split(',')[0] : ZONE_INFO[zone].name}, teinte ${tint.name}`
}

/** Les pans d'une zone à changer, de gauche à droite. */
export const pansOf = (layer: Layer | undefined, zone: Zone): Pan[] => layer?.pans?.filter((x) => x.zone === zone && !x.off).sort((a, b) => a.x - b.x) ?? []

const rank = (n: number) => (n === 1 ? '1er' : `${n}e`)
const listed = (words: string[]) => [words.slice(0, -1).join(', '), words.at(-1)].filter(Boolean).join(' et ')
/** « À gauche », « au milieu », « 4e en partant de la gauche ». Ce qu'on laisse tel quel compte aussi : on le voit sur la photo. */
export function whereOf(layer: Layer, zone: Zone, ids: number[]): string {
  // Un petit bout de toit laissé tel quel ne se remarque pas : il fausserait le compte.
  const all = (layer.pans ?? []).filter((x) => x.zone === zone && (!x.off || x.share > 0.003)).sort((a, b) => a.x - b.x)
  const [a, b] = all
  const places = all.length === 2 && Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) > Math.abs(a.x - b.x)
    ? all.map((x) => (x.y === Math.min(a.y, b.y) ? 'en haut' : 'en bas'))
    : all.length === 2 ? ['à gauche', 'à droite'] : all.length === 3 ? ['à gauche', 'au milieu', 'à droite'] : null
  const at = all.flatMap((x, i) => (ids.includes(x.id) ? [i] : []))
  if (places) return listed(at.map((i) => places[i]))
  if (at.length > 2 && at.length >= 0.6 * all.length) return 'presque partout'
  if (at.length === 1 && (at[0] === 0 || at[0] === all.length - 1)) return at[0] ? 'tout à droite' : 'tout à gauche'
  return `${listed(at.map((i) => rank(i + 1)))} en partant de la gauche`
}
/** « Toiture, à gauche » */
export const placeName = ({ zone, where }: { zone: Zone | 'element'; where?: string }) => [ZONE_INFO[zone].name, where].filter(Boolean).join(', ')

/**
 * Ce qu'on peut vraiment montrer : les rendus terminés faits sur cette photo, et les teintes des zones présentes sur le calque.
 * Une zone donne une seule partie, ou plusieurs si ses pans ne portent pas tous la même chose. Une façade classée par erreur dans
 * une pièce ne perd rien : ce qu'on y avait posé revient avec elle dehors.
 */
export function partsOf(p: Project, view: View, base: Picture, { picks, tints, own }: Look): Part[] {
  const layer = layerOf(view, base)
  const partFor = (zone: Zone, pick?: string, wanted?: Tint): Part | null => {
    const found = pick && p.renders.find((r) => r.id === pick && r.picture && r.status === 'done' && rootOf(r.base) === rootOf(base))
    const material = found ? p.materials.find((m) => m.id === found.materialId) : undefined
    const render = material && (found as Part['render'])
    const tint = layer?.file && layer.shares[zone] ? wanted : undefined
    return render || tint ? { zone, render, material, tint, name: partName(zone, material, tint) } : null
  }
  return zonesIn(view).flatMap((zone): Part[] => {
    const pans = pansOf(layer, zone)
    const mine = (x: Pan) => (own?.[x.id]?.zone === zone ? own[x.id] : undefined)
    if (!pans.some(mine)) {
      const part = partFor(zone, picks[zone], tints?.[zone])
      return part ? [part] : []
    }
    const groups = new Map<string, { part: Part | null; pans: number[] }>()
    for (const x of pans) {
      const o = mine(x)
      const part = o ? partFor(zone, o.pick, o.tint) : partFor(zone, picks[zone], tints?.[zone])
      const key = part ? [part.render?.id, part.tint?.to, part.tint?.from].join() : ''
      const group = groups.get(key) ?? { part, pans: [] }
      group.pans.push(x.id)
      groups.set(key, group)
    }
    return [...groups.values()].flatMap(({ part, pans }) => (!part ? [] : groups.size === 1 ? [part] : [{ ...part, pans, where: whereOf(layer!, zone, pans) }]))
  })
}
/** Une photo où quelque chose est posé, repeint ou ajouté. */
export const isChanged = (p: Project, { view, base, work }: Angle) => partsOf(p, view, base, work).length > 0 || !!base.elements?.length

/** La photo qui représente un dossier quand on parle de toute la maison : la première modifiée, sinon la première repérée. */
export const mainAngle = (p: Project, view: View): Angle | undefined => {
  const all = anglesOf(p, view)
  return all.find((a) => isChanged(p, a)) ?? all.find((a) => layerOf(view, a.base)?.file) ?? all[0]
}
/** Une photo par dossier, pièces comprises. Les photos pas encore rangées ne comptent que si on y a travaillé. */
export const mainAngles = (p: Project): Angle[] => p.views.flatMap((v) => {
  const main = mainAngle(p, v)
  return main && (!v.loose || isChanged(p, main)) ? [main] : []
})
/** Une photo par côté de la maison, vue du dehors. */
export const sidesOf = (p: Project): Angle[] => mainAngles(p).filter((a) => !a.view.inside)

/** Ce qui se change dans un dossier : une pièce, ou tout ce qu'on voit du dehors. */
export const zonesIn = (v: View): Zone[] => (v.inside ? ROOM : OUTSIDE)
/** Les zones de cette pièce datent d'avant la 0.10 : seuls ses murs ont été cherchés. */
export const lacksRest = (v: View, layer?: Layer) => !!v.inside && !!layer?.file && !layer.whole && !isMisread(v, layer)
/** Ces zones ont été cherchées comme si la photo était prise de l'autre côté du mur : il faut les chercher de nouveau. */
export const isMisread = (v: View, layer?: Layer) => !!layer?.file && !!layer.pans?.length && !layer.pans.some((x) => zonesIn(v).includes(x.zone))

/** Une surface debout, qu'une longueur connue suffit à mesurer. */
export const isFlat = (zone: Zone) => zone !== 'sol' && zone !== 'plafond' && zone !== 'plancher'

export const sameTint = (a?: Tint, b?: Tint) => a?.to === b?.to && a?.from === b?.from

/**
 * Surface d'une zone en m², ou de quelques-uns de ses pans, d'après la longueur mesurée à la main, sinon d'après une porte.
 * Un sol ou un plafond, vus en fuite, ne se mesurent pas ainsi.
 */
export function areaOf(layer: Layer | undefined, base: Picture, zone: Zone, pans?: number[]): number | null {
  const s = layer?.scale
  const share = pans ? layer?.pans?.reduce((sum, x) => sum + (pans.includes(x.id) ? x.share : 0), 0) : layer?.shares[zone]
  if (!layer || !share || !isFlat(zone)) return null
  if (!s) return (pans ? pans.reduce((sum, id) => sum + (layer.auto?.pans?.[id] ?? 0), 0) : layer.auto?.areas[zone]) || null
  const pixels = Math.hypot((s.x2 - s.x1) * base.width, (s.y2 - s.y1) * base.height)
  if (pixels < 5) return null
  const flat = share * base.width * base.height * (s.meters / pixels) ** 2
  return zone === 'toit' ? flat / Math.sin((s.pitch * Math.PI) / 180) : flat
}

/** Une estimation ne mérite pas de décimales : 2 chiffres significatifs, au m² près sous 10. */
export const roundArea = (m2: number) => {
  const step = m2 >= 100 ? 5 : 1
  return Math.max(1, Math.round(m2 / step) * step)
}
