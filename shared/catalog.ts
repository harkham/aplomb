import { ZONE_INFO, type Material, type Picture, type Size, type Surface } from './types.ts'

export interface CatalogItem {
  /** Aussi le nom de l'image dans web/public/catalogue/. */
  id: string
  surface: Surface
  name: string
  notes: string
  size?: Size
  /** Faut-il créer un encadrement autour, comme pour une ouverture percée dans un mur ? */
  surround?: boolean
}

const list = (surface: Surface, items: [id: string, name: string, notes: string][]): CatalogItem[] =>
  items.map(([id, name, notes]) => ({ id, surface, name, notes }))

const elements = (items: [id: string, name: string, w: number, h: number, notes: string, surround?: boolean][]): CatalogItem[] =>
  items.map(([id, name, w, h, notes, surround = true]) => ({ id, surface: 'element', name, notes, size: { w, h }, surround }))

/** Finitions et ouvertures prêtes à essayer. Les échantillons sont des images de synthèse. */
export const CATALOG: CatalogItem[] = [
  ...list('mur', [
    ['pierres-vues', 'Enduit à pierres vues, sable', 'Enduit à la chaux ton sable, à fleur de pierre : une partie des pierres reste visible.'],
    ['chaux-talochee', 'Enduit à la chaux taloché, sable', 'Enduit à la chaux couvrant, finition talochée, ton sable chaud. Aucune pierre visible.'],
    ['gratte-blanc', 'Enduit gratté, blanc cassé', 'Enduit couvrant, finition grattée à grain fin, blanc cassé.'],
    ['gratte-gris', 'Enduit gratté, gris clair', 'Enduit couvrant, finition grattée à grain fin, gris clair.'],
    ['rejointoiement', 'Pierre rejointoyée, joints clairs', 'Les pierres existantes restent entièrement visibles, nettoyées, avec des joints neufs beige clair.'],
    ['bardage-meleze', 'Bardage bois vertical, mélèze', 'Lames verticales de mélèze naturel, ton miel, largeur environ 13 cm.'],
    ['bardage-noir', 'Bardage à claire-voie, noir', 'Lames verticales ajourées noir anthracite, largeur environ 7 cm.'],
    ['brique', 'Brique rouge', 'Briques de terre cuite traditionnelles (22 x 6 cm), joints clairs.'],
  ]),
  ...list('toit', [
    ['ardoise', 'Ardoise naturelle', 'Ardoise naturelle bleu-noir, 32 x 22 cm, pose au crochet.'],
    ['ardoise-fibre', 'Ardoise fibres-ciment', 'Ardoise fibres-ciment gris foncé, format régulier, aspect uniforme.'],
    ['tuile-plate', 'Tuile plate, rouge nuancé', 'Petites tuiles plates en terre cuite, 17 x 27 cm, tons rouges et bruns mélangés.'],
    ['tuile-mecanique', 'Tuile mécanique, rouge', 'Tuiles à emboîtement en terre cuite, rouge orangé uni.'],
    ['tuile-canal', 'Tuile canal, tons paille', 'Tuiles canal, mélange paille, rose et ocre.'],
    ['chaume', 'Chaume', 'Couverture en roseau, ton doré grisé, faîtage traditionnel.'],
    ['zinc', 'Zinc à joint debout', 'Bacs de zinc gris quartz, joints debout verticaux tous les 50 cm environ.'],
    ['bac-acier', 'Bac acier, anthracite', 'Tôle nervurée mate gris anthracite, nervures verticales.'],
  ]),
  ...list('menuiserie', [
    ['bleu-breton', 'Peinture bleu breton', 'Peinture satinée bleu breton vif sur les portes et volets pleins. Les vitrages et fenêtres blanches ne changent pas.'],
    ['bleu-gris', 'Peinture gris-bleu', 'Peinture satinée gris-bleu doux sur les portes et volets pleins. Les vitrages et fenêtres blanches ne changent pas.'],
    ['vert-sauge', 'Peinture vert sauge', 'Peinture satinée vert sauge sur les portes et volets pleins. Les vitrages et fenêtres blanches ne changent pas.'],
    ['vert-fonce', 'Peinture vert foncé', 'Peinture satinée vert très foncé sur les portes et volets pleins. Les vitrages et fenêtres blanches ne changent pas.'],
    ['rouge-basque', 'Peinture rouge basque', 'Peinture satinée rouge profond sur les portes et volets pleins. Les vitrages et fenêtres blanches ne changent pas.'],
    ['gris-anthracite', 'Menuiseries gris anthracite', 'Toutes les menuiseries, cadres de fenêtres compris, en gris anthracite RAL 7016.'],
    ['blanc', 'Menuiseries blanches', 'Toutes les menuiseries, cadres de fenêtres compris, en blanc satiné.'],
    ['chene', 'Chêne naturel huilé', 'Toutes les menuiseries, cadres de fenêtres compris, en chêne naturel, huile mate incolore.'],
  ]),
  ...list('sol', [
    ['paves-granit', 'Pavés de granit', 'Pavés de granit gris, joints clairs.'],
    ['schiste', 'Dalles de schiste', 'Opus de dalles de schiste sombre, formes irrégulières.'],
    ['gravier', 'Gravier beige', 'Gravier fin beige.'],
    ['beton-desactive', 'Béton désactivé', 'Béton désactivé à gravillons beiges.'],
    ['enrobe', 'Enrobé noir', 'Enrobé noir neuf, uniforme.'],
    ['terrasse-bois', 'Terrasse en bois', 'Lames de terrasse en bois brun naturel.'],
    ['calcaire', 'Dalles de calcaire', 'Grandes dalles de calcaire clair, joints fins.'],
    ['stabilise', 'Stabilisé', 'Sable stabilisé doré, compacté.'],
  ]),
  ...list('interieur', [
    ['peinture-mate', 'Peinture mate, blanc cassé', "Peinture mate unie, blanc cassé, deux couches. Elle cache entièrement ce qu'il y avait dessous : papier peint, joints, taches."],
    ['papier-lin', 'Papier peint uni, effet lin', 'Papier peint intissé uni, aspect toile de lin, beige clair.'],
    ['papier-rayures', 'Papier peint à rayures, beige et blanc', 'Papier peint à larges rayures verticales beige et blanc, environ 9 cm chacune.'],
    ['papier-fleurs', 'Papier peint à fleurs, style campagne', 'Papier peint à petits bouquets roses et verts sur fond crème. Un bouquet fait environ 10 cm.'],
    ['papier-feuillage', 'Papier peint feuillage, vert', 'Papier peint à grands feuillages verts sur fond clair. Une feuille fait environ 25 cm.'],
    ['toile-jouy', 'Toile de Jouy, bleue', "Papier peint à scènes champêtres dessinées en bleu sur fond blanc cassé. Une scène fait environ 35 cm."],
    ['lambris-blanc', 'Lambris bois peint, blanc', 'Lames de bois verticales peintes en blanc satiné, largeur environ 9 cm.'],
    ['chaux-lissee', 'Enduit à la chaux lissé, sable', 'Enduit à la chaux lissé à la lisseuse, ton sable, légers nuages, sans relief.'],
    ['carrelage-metro', 'Carrelage métro, blanc', 'Petits carreaux blancs brillants biseautés, 7,5 x 15 cm, posés en quinconce, joints gris clair.'],
  ]),
  ...list('plancher', [
    ['parquet-chene', 'Parquet chêne naturel', 'Parquet en lames de chêne naturel mat, largeur environ 14 cm, posé à l’anglaise.'],
    ['parquet-chevron', 'Parquet à chevrons, chêne', 'Parquet de chêne ciré posé à chevrons, bâtons de 9 x 60 cm.'],
    ['parquet-blanchi', 'Parquet chêne blanchi', 'Larges lames de chêne blanchi mat, largeur environ 19 cm.'],
    ['stratifie-gris', 'Sol stratifié, bois grisé', 'Lames imitation bois grisé, largeur environ 19 cm, aspect mat.'],
    ['tomettes', 'Tomettes en terre cuite', 'Tomettes hexagonales en terre cuite, 17 cm, rouge orangé nuancé, joints clairs.'],
    ['carreaux-ciment', 'Carreaux de ciment, gris et blanc', 'Carreaux de ciment 20 x 20 cm à motif géométrique gris et blanc, mats.'],
    ['carrelage-gris', 'Carrelage grand format, gris clair', 'Carreaux de grès cérame gris clair mat, 60 x 60 cm, joints fins ton sur ton.'],
    ['beton-cire', 'Béton ciré, gris', 'Béton ciré gris moyen satiné, sans joint, légers nuages.'],
  ]),
  ...list('boiserie', [
    ['portes-blanches', 'Peinture satinée, blanc cassé', "Peinture satinée unie, blanc cassé, sur les portes, leurs cadres et les plinthes. Elle cache entièrement l'ancienne couleur et le bois."],
    ['portes-chene', 'Bois naturel, chêne clair', 'Portes, cadres et plinthes en chêne clair naturel, finition mate.'],
  ]),
  ...elements([
    ['garage-anthracite', 'Porte de garage sectionnelle, anthracite', 2.4, 2, 'Quatre grands panneaux horizontaux rainurés, gris anthracite mat RAL 7016.'],
    ['garage-bois', 'Porte de garage battante, chêne', 2.4, 2, 'Deux vantaux en lames verticales de chêne naturel, pentures en fer forgé noir.'],
    ['garage-blanche', 'Porte de garage à hublots, blanche', 2.4, 2, 'Sectionnelle blanche à cassettes, une rangée de petits hublots en haut.'],
    ['baie', 'Baie vitrée coulissante', 2.4, 2.15, 'Deux vantaux coulissants, cadre fin en aluminium anthracite.'],
    ['porte-entree', "Porte d'entrée, gris-bleu", 0.9, 2.15, 'Lames verticales peintes en gris-bleu, petit vitrage en haut.'],
    ['fenetre', 'Fenêtre à petits bois, blanche', 1.1, 1.25, 'Deux vantaux en bois peint en blanc, trois carreaux par vantail.'],
    ['fenetre-toit', 'Fenêtre de toit', 0.78, 0.98, 'Fenêtre de toit à cadre anthracite, dans le plan de la couverture.', false],
    ['verriere', "Porte d'atelier vitrée, noire", 1.4, 2.15, 'Deux vantaux en acier noir à petits carreaux, bas plein.'],
  ]),
]

export const SAMPLE = 'Échantillon du catalogue'

/** Ce que peut montrer la photo d'un élément, avec une taille plausible à corriger ensuite. La première ligne qui convient l'emporte. */
export const KINDS: { name: string; word: RegExp; size: Size; surround: boolean }[] = [
  { name: 'Porte de garage', word: /garage/i, size: { w: 2.4, h: 2 }, surround: true },
  { name: 'Fenêtre de toit', word: /de toit|velux/i, size: { w: 0.78, h: 0.98 }, surround: false },
  { name: 'Fenêtre', word: /fen[êe]tre/i, size: { w: 1, h: 1.2 }, surround: true },
  { name: 'Baie vitrée', word: /baie/i, size: { w: 2.4, h: 2.15 }, surround: true },
  { name: 'Porte', word: /./, size: { w: 0.9, h: 2.15 }, surround: true },
]
export const kindOf = (name: string) => KINDS.find((k) => k.word.test(name)) ?? KINDS.at(-1)!

const OWN = "d'après votre photo"
/** Le nom d'attente d'un matériau dont on n'a que la photo. */
export const ownName = (surface: Surface, name = '') => `${surface === 'element' ? kindOf(name).name : ZONE_INFO[surface].name}, ${OWN}`
export const isUnnamed = (m: Material) => m.name.endsWith(OWN)

/**
 * Dès que l'utilisateur met sa propre photo sur un matériau du catalogue, c'est un autre produit : l'échantillon, son nom
 * et sa description diraient le contraire de la photo. Renvoie les photos à effacer.
 */
export function makeOwn(m: Material) {
  const own = m.photos.filter((x) => x.name !== SAMPLE)
  if (!own.length || !CATALOG.some((x) => x.surface === m.surface && (x.name === m.name || x.notes === m.notes))) return []
  const samples = m.photos.filter((x) => x.name === SAMPLE)
  if (CATALOG.some((x) => x.notes === m.notes)) m.notes = ''
  if (CATALOG.some((x) => x.name === m.name)) m.name = ownName(m.surface, m.name)
  m.photos = own
  m.since = Date.now()
  delete m.seen
  return samples
}

/**
 * Ce que Codex a vu sur les photos d'un matériau, quand le nom dit autre chose. Ce nom est écrit dans le dossier de la mairie, et
 * donne le prix courant : « Tuile » pour une tôle ferait déclarer et chiffrer un autre produit.
 */
export const seenAs = ({ name, photos, seen }: Material): string | undefined =>
  photos.length && !photos.some((x) => x.name === SAMPLE) && seen?.toLowerCase() !== name.toLowerCase() ? seen : undefined

/** Ajoute une photo d'exemple. Renvoie celles qu'elle remplace. */
export function addPhoto(m: Material, photo: Picture) {
  // Toutes ses photos avaient été retirées : ce n'est plus le même produit.
  if (!m.photos.length) {
    m.since = Date.now()
    delete m.seen
    if (m.auto) Object.assign(m, { name: ownName(m.surface, m.name), auto: undefined })
  }
  m.photos.push(photo)
  return makeOwn(m)
}
