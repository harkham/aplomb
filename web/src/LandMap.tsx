import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { shift } from '../../shared/geo.ts'
import type { Filing, Spot } from '../../shared/types.ts'

const tiles = (layer: string, format: string) =>
  `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=normal&FORMAT=image/${format}&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`
const FRANCE: L.LatLngTuple = [46.6, 2.4]
const ll = ({ lat, lon }: Spot): L.LatLngTuple => [lat, lon]
const spot = ({ lat, lng }: L.LatLng): Spot => ({ lon: +lng.toFixed(6), lat: +lat.toFixed(6) })

const icon = (kind: string, label: string) => L.divIcon({ className: `pin ${kind}`, html: `<b>${label}</b><i></i>`, iconSize: [0, 0] })

/** Le terrain sur les cartes de l'IGN : la maison, les parcelles et le point de vue des deux photos. */
export default function LandMap({ filing: f, center, onPlace, onParcel, onShot }: {
  filing: Filing
  /** Endroit trouvé par la recherche d'adresse : la carte s'y rend. */
  center?: Spot
  onPlace: (s: Spot) => void
  onParcel: (s: Spot) => void
  onShot: (which: 'near' | 'far', s: Spot) => void
}) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const drawn = useRef<L.LayerGroup>(null)
  const base = useRef<Record<'photo' | 'plan', L.TileLayer>>(null)
  const [aerial, setAerial] = useState(true)
  const latest = useRef({ f, onPlace, onParcel, onShot })
  latest.current = { f, onPlace, onParcel, onShot }

  useEffect(() => {
    const m = L.map(el.current!, { maxZoom: 20, attributionControl: true }).setView(f.place ? ll(f.place) : FRANCE, f.place ? 18 : 6)
    m.attributionControl.setPrefix(false)
    const attribution = 'Cartes : <a href="https://geoservices.ign.fr/" target="_blank" rel="noreferrer">IGN</a>'
    base.current = {
      photo: L.tileLayer(tiles('ORTHOIMAGERY.ORTHOPHOTOS', 'jpeg'), { maxZoom: 20, maxNativeZoom: 19, attribution }).addTo(m),
      plan: L.tileLayer(tiles('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'png'), { maxZoom: 20, maxNativeZoom: 19, attribution }),
    }
    // De loin, le cadastre n'est qu'un gribouillis.
    L.tileLayer(tiles('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'png'), { minZoom: 16, maxZoom: 20, maxNativeZoom: 19, opacity: 0.75, zIndex: 5 }).addTo(m)
    L.control.scale({ imperial: false }).addTo(m)
    drawn.current = L.layerGroup().addTo(m)
    m.on('click', (e) => {
      const { f, onPlace, onParcel } = latest.current
      if (f.place) onParcel(spot(e.latlng))
      else if (m.getZoom() >= 15) onPlace(spot(e.latlng))
      else m.setView(e.latlng, m.getZoom() + 3)
    })
    map.current = m
    return () => { m.remove() }
  }, [])

  useEffect(() => {
    if (center) map.current?.setView(ll(center), 18)
  }, [center])
  useEffect(() => {
    const { photo, plan } = base.current!
    ;(aerial ? plan : photo).remove()
    ;(aerial ? photo : plan).addTo(map.current!)
  }, [aerial])

  useEffect(() => {
    const g = drawn.current!
    g.clearLayers()
    for (const parcel of f.parcels) {
      L.polygon(parcel.shape.map((ring) => ring.map(([lon, lat]) => [lat, lon] as L.LatLngTuple)), { color: '#e3b23c', weight: 4, fillOpacity: 0.12, interactive: false }).addTo(g)
    }
    if (!f.place) return
    const house = f.place
    L.marker(ll(house), { icon: icon('pin-house', 'La maison'), draggable: true, title: 'Faites glisser sur la maison', zIndexOffset: 100 })
      .on('dragend', (e) => latest.current.onPlace(spot((e.target as L.Marker).getLatLng()))).addTo(g)
    for (const [which, label, east] of [['near', 'Photo de près', -30], ['far', 'Photo de loin', 60]] as const) {
      const shot = f[which]
      if (!shot) continue
      const from = shot.from ?? shift(house, east, -30)
      const ray = L.polyline([ll(from), ll(house)], { color: shot.from ? '#a1321c' : '#fff', weight: 3, dashArray: shot.from ? undefined : '6 6', interactive: false }).addTo(g)
      L.marker(ll(from), { icon: icon(shot.from ? '' : 'pin-todo', shot.from ? label : `${label} : à placer`), draggable: true, title: "Faites glisser à l'endroit d'où la photo est prise" })
        .on('drag', (e) => ray.setLatLngs([(e.target as L.Marker).getLatLng(), ll(house)]))
        .on('dragend', (e) => latest.current.onShot(which, spot((e.target as L.Marker).getLatLng()))).addTo(g)
    }
  }, [f.place, f.parcels, f.near, f.far])

  return (
    <div className="land">
      <div className="land-map" ref={el} />
      <div className="segmented" role="group" aria-label="Fond de carte">
        <button type="button" aria-pressed={aerial} onClick={() => setAerial(true)}>Vue aérienne</button>
        <button type="button" aria-pressed={!aerial} onClick={() => setAerial(false)}>Plan</button>
      </div>
    </div>
  )
}
