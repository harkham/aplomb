// Une maison inventée pour essayer la vue 3D : un corps de ferme et sa grange, autour d'une cour. Tout est en mètres ; le
// format est décrit dans shared/maquette.ts. Pour l'envoyer à un projet (son identifiant est dans l'adresse de la page) :
//   node examples/maison-3d.ts http://localhost:4173 <id du projet>
import { readFile } from 'node:fs/promises'
import type { Leaf, Maquette, Opening, Patch, Side } from '../shared/maquette.ts'

const BLEU = '#4f7699', BLANC = '#eef0f1', PIERRE = '#b3aa9c'
const cadre = (w: number) => ({ w, color: PIERRE })
/** Une ouverture : côté du bâtiment, distance au coin gauche, hauteur du bas, largeur, hauteur. */
const fenetre = (side: Side, at: number, y = 0.95, w = 1, h = 1.3): Opening => ({ side, at, y, w, h, leaf: 'carreaux', color: BLANC, frame: cadre(0.16) })
const porte = (side: Side, at: number, w = 1, h = 2.1, leaf: Leaf = 'pleine', y = 0.05): Opening => ({ side, at, y, w, h, leaf, color: BLEU, frame: cadre(0.18), painted: true })
/** Les murs et les toits prennent ici un échantillon du catalogue. Pour une vraie maison : un pan de mur bien à plat sur une photo du projet. */
const matiere = (w: number, light: number): Patch => ({ photo: '', quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], w, h: w, light })
const ECHANTILLONS = { mur: 'rejointoiement', toit: 'ardoise' }

export const maquette: Maquette = {
  note: "Cette maison est inventée : elle sert d'exemple.",
  slope: 0.02,
  parts: [{ id: 'maison', name: 'Maison' }, { id: 'grange', name: 'Grange' }],
  patches: { mur: matiere(1.05, 0.46), toit: matiere(0.8, 0.2) },
  volumes: [
    {
      id: 'maison', part: 'maison', axis: 'x', x: [0, 13], z: [-6.6, 0], base: 0, ridge: { at: -3.3, h: 7.6 }, eaves: [3.6, 3.6], wall: 'mur', roof: 'toit',
      dormers: [2.55, 9.15].map((at) => ({ side: 's' as const, at, w: 1.3, top: 4.6, peak: 5.4, roof: 'pignon' as const })),
      openings: [
        fenetre('s', 1.2), fenetre('s', 3.9), porte('s', 6, 1.05, 2.15), fenetre('s', 8.1), fenetre('s', 10.8),
        fenetre('s', 2.75, 3.1, 0.9, 1.25), fenetre('s', 9.35, 3.1, 0.9, 1.25),
        fenetre('o', 2.8, 3.9, 0.9, 1.1), fenetre('n', 2.5), fenetre('n', 9.5),
      ],
    },
    {
      id: 'grange', part: 'grange', axis: 'z', x: [13.6, 20], z: [-1.5, 10.5], base: -0.05, ridge: { at: 16.8, h: 6.4 }, eaves: [3.1, 3.1], wall: 'mur', roof: 'toit',
      openings: [porte('o', 2.2, 2.6, 2.5), porte('o', 6.6), porte('o', 9.2, 1.1, 2, 'coupee'), porte('s', 2.7, 1, 1.5, 'pleine', 3)],
    },
  ],
  chimneys: [{ x: [0.25, 1.05], z: [-3.75, -2.85], top: 8.8, color: '#a0968a' }, { x: [11.95, 12.75], z: [-3.75, -2.85], top: 8.8, color: '#a0968a' }],
  floors: [
    { id: 'cour', name: 'Cour', skin: 'gravier', tint: '#a09581', points: [[0, 0], [13.6, 0], [13.6, 10.5], [20, 10.5], [20, 13.6], [6.4, 13.6], [2.4, 9.4], [0, 4.6]] },
    { id: 'route', name: 'Route', skin: 'enrobe', tint: '#6b6c6c', fixed: true, points: [[-80, 14.6], [100, 14.6], [100, 19.4], [-80, 19.4]] },
  ],
  strips: [{ w: 0.4, points: [[0, 0.3], [0, 4.6], [2.4, 9.4], [6.4, 13.4]] }],
  fences: [{ points: [[-6, 13.9], [6.4, 13.9]], h: 0.9, w: 0.4, wall: 'mur' }],
  ivy: [{ volume: 'grange', side: 'o', x: [10.6, 12], y: [0, 2.8], n: 900 }],
  bushes: [
    ...[1.7, 4.4, 8.6, 11.3].map((x) => ({ x, z: 0.65, r: 0.4, h: 0.7, color: '#7a6a8c' })),
    { x: -4, z: 3, r: 1.8, h: 4, color: '#647645' }, { x: -7.5, z: -5, r: 2.8, h: 6.5, color: '#5d7040' },
    { x: 24, z: -4, r: 3, h: 7, color: '#5d7040' }, { x: -2, z: 11.4, r: 0.8, h: 1.1, color: '#6f7d45' },
  ],
  cameras: [
    { name: "Vue d'ensemble", from: [-5, 7.5, 24], to: [9.6, 2.4, 1] },
    { name: 'Depuis la route', from: [3, 1.6, 17.5], to: [9, 2.7, 0] },
    { name: 'La grange', from: [3.5, 1.7, 7.5], to: [15, 2.2, 4.6] },
    { name: 'Du ciel', from: [9, 34, 9], to: [9, 0, 3] },
  ],
  looks: {},
}

const [url, id] = process.argv.slice(2)
if (url && id) {
  const send = async (path: string, body: string | FormData, headers?: Record<string, string>) => {
    const r = await fetch(`${url}/api/projects/${id}/maquette${path}`, { method: 'PUT', headers: { Origin: url, ...headers }, body })
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  }
  await send('', JSON.stringify(maquette), { 'Content-Type': 'application/json' })
  for (const [key, sample] of Object.entries(ECHANTILLONS)) {
    const form = new FormData()
    form.set('photo', new File([await readFile(new URL(`../web/public/catalogue/${sample}.jpg`, import.meta.url))], `${sample}.jpg`, { type: 'image/jpeg' }))
    await send(`/patches/${key}`, form)
  }
  console.log(`Maquette envoyée : ${url}/#/${id}/maquette`)
}
