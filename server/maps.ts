import sharp from 'sharp'
import { stretch, toMap } from '../shared/geo.ts'
import type { Parcel, Spot } from '../shared/types.ts'

/**
 * Cartes, adresses, cadastre et règles d'urbanisme viennent des services publics ouverts de l'IGN, sans clé.
 * Ils reçoivent l'adresse et la position du terrain, jamais les photos ni le nom du projet.
 */
const GEOPF = 'https://data.geopf.fr'
const CARTO = 'https://apicarto.ign.fr/api'

export class MapError extends Error {}

async function ask(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!res?.ok) throw new MapError("Le service de cartes de l'IGN ne répond pas. Vérifiez la connexion internet, puis réessayez.")
  return res
}

interface Feature {
  properties: Record<string, unknown>
  geometry: { type: string; coordinates: never }
}
const features = async (url: string) => ((await (await ask(url)).json()) as { features?: Feature[] }).features ?? []
const at = ({ lon, lat }: Spot) => encodeURIComponent(JSON.stringify({ type: 'Point', coordinates: [lon, lat] }))
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export async function findAddress(q: string): Promise<(Spot & { label: string; precise: boolean })[]> {
  const list = await features(`${GEOPF}/geocodage/search?limit=6&q=${encodeURIComponent(q)}`)
  return list.map(({ properties: x, geometry }) => {
    const [lon, lat] = geometry.coordinates as [number, number]
    return { lon, lat, label: str(x.label), precise: x.type === 'housenumber' }
  })
}

export async function parcelAt(spot: Spot): Promise<Parcel | null> {
  const [f] = await features(`${CARTO}/cadastre/parcelle?geom=${at(spot)}`)
  if (!f) return null
  const x = f.properties
  const polygons = (f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates]) as [number, number][][][]
  return {
    id: str(x.idu), prefix: str(x.com_abs), section: str(x.section), number: str(x.numero), area: Number(x.contenance) || 0, town: str(x.nom_com),
    shape: polygons.flat().map((ring) => ring.map(([lon, lat]) => [+lon.toFixed(7), +lat.toFixed(7)] as [number, number])),
  }
}

/** Servitudes de protection du patrimoine : elles font passer le dossier devant l'architecte des Bâtiments de France. */
const GUARDS: Record<string, string> = {
  AC1: 'Abords de monument historique',
  AC2: 'Site inscrit ou classé',
  AC4: 'Site patrimonial remarquable',
}

export async function rulesAt(spot: Spot): Promise<{ alerts: string[]; zone: string }> {
  const [zones, ...found] = await Promise.all([
    features(`${CARTO}/gpu/zone-urba?geom=${at(spot)}`),
    ...Object.keys(GUARDS).map((c) => features(`${CARTO}/gpu/assiette-sup-s?categorie=${c}&geom=${at(spot)}`)),
  ])
  const alerts = Object.values(GUARDS).filter((_, i) => found[i].length)
  const z = zones[0]?.properties
  return { alerts, zone: z ? [str(z.libelle), str(z.libelong)].filter(Boolean).join(', ') : '' }
}

const LAYERS = {
  plan: { name: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', type: 'image/png' },
  cadastre: { name: 'CADASTRALPARCELS.PARCELLAIRE_EXPRESS', type: 'image/png' },
}
const cache = new Map<string, Promise<Buffer>>()

/** Une carte centrée sur un point. Dimensions en mètres sur le terrain. */
export function mapImage(layer: keyof typeof LAYERS, center: Spot, width: number, height: number, px: number): Promise<Buffer> {
  const { x, y } = toMap(center)
  const k = stretch(center.lat) / 2
  const { name, type } = LAYERS[layer]
  const q = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: name, STYLES: '', CRS: 'EPSG:3857', FORMAT: type,
    BBOX: [x - width * k, y - height * k, x + width * k, y + height * k].map((n) => n.toFixed(2)).join(),
    WIDTH: String(px), HEIGHT: String(Math.round((px * height) / width)),
  })
  const url = `${GEOPF}/wms-r/wms?${q}`
  if (!cache.has(url)) {
    if (cache.size > 40) cache.clear()
    const image = ask(url).then(async (r) => {
      const data = Buffer.from(await r.arrayBuffer())
      // En cas d'erreur, ce service répond par du texte, avec un code de succès.
      return sharp(data).flatten({ background: '#fff' }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer().catch(() => { throw new MapError("L'IGN n'a pas renvoyé de carte pour cet endroit.") })
    })
    cache.set(url, image)
    image.catch(() => cache.delete(url))
  }
  return cache.get(url)!
}
