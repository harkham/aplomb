import {
  BackSide, BoxGeometry, BufferGeometry, CanvasTexture, Color, CubeCamera, CylinderGeometry, DirectionalLight, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Fog, Group, HalfFloatType,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, Path, PCFShadowMap, PerspectiveCamera, Quaternion, Raycaster, RepeatWrapping, Scene, Shape, ShapeGeometry, SphereGeometry,
  SRGBColorSpace, TextureLoader, Vector2, Vector3, WebGLCubeRenderTarget, WebGLRenderer, type Material, type Texture,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { eaveOf, groundAt, lengthOf, outline, type Camera, type Dormer, type Maquette, type Opening, type Patch, type Side, type Volume } from '../../shared/maquette.ts'
import type { Zone } from '../../shared/types.ts'
import { Finish } from './finish.ts'
import { SkyLight } from './light.ts'
import { textureOf, type Source } from './skin.ts'

/** Une surface dont l'aspect peut changer. */
export interface Slot {
  /** La partie de la maison, ou le sol, dont elle suit les choix. */
  target: string
  zone: Zone
  /** L'aspect d'aujourd'hui. */
  base: Skin
  /** Un cadre de fenêtre : il ne suit que les finitions prévues pour toutes les menuiseries. */
  trim?: boolean
}
export interface Skin {
  source?: Source
  /** Teinte à donner à la source, ou couleur unie sans source. */
  tint?: string
}
export interface Hit {
  target: string
  zone: Zone
}

/** Le ciel est une vraie photo ; sa brume, à l'horizon, a cette couleur. */
const HAZE = new Color('#c6d3e2').multiplyScalar(1.25)
/** Où est le soleil dans la photo, de 0 à 1 dans sa largeur. */
const SUN_AT = 0.594
/** Vers le soleil : l'après-midi, depuis la route. */
const SUN = new Vector3(-25, 34, 28).normalize()
/** Images superposées quand rien ne bouge : les bords et les textures deviennent nets sans scintiller. */
const CALM = 20
const TURN: Record<Side, number> = { s: 0, n: Math.PI, e: Math.PI / 2, o: -Math.PI / 2 }
const UP = new Vector3(0, 1, 0)
const corner = (v: Volume, s: Side) => new Vector3(s === 's' || s === 'o' ? v.x[0] : v.x[1], v.base, s === 's' || s === 'e' ? v.z[1] : v.z[0])

/** Un polygone plat, tourné vers `toward`. Sa texture suit l'horizontale et la pente, en mètres. */
function facet(points: Vector3[], toward?: Vector3) {
  const n = new Vector3().crossVectors(points[1].clone().sub(points[0]), points[2].clone().sub(points[0])).normalize()
  if (toward && n.dot(toward) < 0) return facet([...points].reverse())
  const u = Math.abs(n.y) > 0.999 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0).cross(n).normalize()
  const v = n.clone().cross(u)
  const g = new BufferGeometry()
  const order = points.slice(2).flatMap((_, i) => [points[0], points[i + 1], points[i + 2]])
  g.setAttribute('position', new Float32BufferAttribute(order.flatMap((p) => p.toArray()), 3))
  g.setAttribute('normal', new Float32BufferAttribute(order.flatMap(() => n.toArray()), 3))
  g.setAttribute('uv', new Float32BufferAttribute(order.flatMap((p) => [p.dot(u), p.dot(v)]), 2))
  return g
}
const rect = (x: number, y: number, w: number, h: number) => new Shape([new Vector2(x, y), new Vector2(x + w, y), new Vector2(x + w, y + h), new Vector2(x, y + h)])
const hole = (x: number, y: number, w: number, h: number) => new Path([new Vector2(x, y), new Vector2(x, y + h), new Vector2(x + w, y + h), new Vector2(x + w, y)])

/**
 * Une variation lente de la clarté cache la répétition des textures sur les grands murs. Le relief se lit dans la texture
 * elle-même : ce qui est clair ressort.
 */
function weather(m: MeshStandardMaterial, amount: number, relief: number, loose = false) {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vPlace;
float hash3(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float slow(vec3 x) { vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z); }
// La texture, sans ses grandes taches : ce sont elles qui trahissent la répétition. Très loin, il ne reste que sa couleur.
vec4 even(sampler2D t, vec2 uv) {
  vec2 size = vec2(textureSize(t, 0));
  float top = log2(max(size.x, size.y));
  vec2 step_ = max(abs(dFdx(uv)), abs(dFdy(uv))) * size;
  vec3 mean = textureLod(t, uv, top).rgb;
  vec3 c = texture2D(t, uv).rgb * mix(vec3(1.0), mean / max(textureLod(t, uv, top - 2.0).rgb, 0.02), 0.85);
  return vec4(mix(c, mean, 0.95 * smoothstep(top - 5.6, top - 3.6, log2(max(step_.x, step_.y)))), 1.0); }`)
      .replace('#include <map_fragment>', `${loose ? `float other = smoothstep(0.44, 0.56, slow(vPlace * 0.9 + 7.0));
float third = smoothstep(0.46, 0.56, slow(vPlace * 1.3 + 31.0));
diffuseColor *= mix(mix(even(map, vMapUv), even(map, vMapUv + vec2(0.43, 0.59)), other), even(map, vMapUv + vec2(0.71, 0.27)), third);` : '#include <map_fragment>'}\ndiffuseColor.rgb *= ${(1 - amount / 2).toFixed(3)} + ${amount.toFixed(3)} * (0.45 * slow(vPlace * 0.55) + 0.3 * slow(vPlace * 1.7) + 0.25 * slow(vPlace * 0.09));
float high = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));`)
      .replace('#include <normal_fragment_maps>', `vec3 px = dFdx(vPlace), py = dFdy(vPlace);
vec3 wn = normalize(cross(px, py));
vec3 r1 = cross(py, wn), r2 = cross(wn, px);
float det = dot(px, r1);
// De loin, un pixel couvre plusieurs pierres : le relief n'y a plus de sens.
float close_ = ${relief.toFixed(4)} * smoothstep(0.06, 0.004, length(px) + length(py));
vec3 tilt = sign(det) * (dFdx(high) * r1 + dFdy(high) * r2) * close_ / max(abs(det), 1e-9);
normal = normalize(normal - mat3(viewMatrix) * clamp(tilt, -0.7, 0.7));`)
  }
  m.customProgramCacheKey = () => `weather${amount}${relief}${loose}`
  return m
}

const drawn = (w: number, h: number, draw: (c: OffscreenCanvasRenderingContext2D) => void): Texture => {
  const c = new OffscreenCanvas(w, h).getContext('2d')!
  draw(c)
  const t = new CanvasTexture(c.canvas)
  t.colorSpace = SRGBColorSpace
  return t
}

/** La part d'un contour comprise entre deux distances à la maison. */
function between(points: [number, number][], from: number, to: number) {
  const cut = (list: [number, number][], keep: (z: number) => boolean, edge: number) => list.flatMap((p, i): [number, number][] => {
    const q = list[(i + 1) % list.length]
    const cross: [number, number][] = keep(p[1]) === keep(q[1]) ? [] : [[p[0] + ((q[0] - p[0]) * (edge - p[1])) / (q[1] - p[1]), edge]]
    return [...(keep(p[1]) ? [p] : []), ...cross]
  })
  return cut(cut(points, (z) => z >= from, from), (z) => z <= to, to)
}

/** Suite de nombres toujours la même : les plantes ne bougent pas d'une visite à l'autre. */
const dice = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

export class Viewer {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera(42, 1, 0.2, 900)
  private controls: OrbitControls
  private slots: Mesh[] = []
  private green = new Group()
  private paints = new Map<string, Promise<MeshStandardMaterial>>()
  private plain = new Map<string, MeshStandardMaterial>()
  private round = 0
  private frame = 0
  private flight = 0
  private flashing: { mesh: Mesh; material: Material | Material[] }[] = []
  private still = 0
  private finish: Finish
  private sky: SkyLight
  private ready: Promise<unknown>
  private watch: ResizeObserver
  private stop = new AbortController()

  private box: HTMLElement
  private model: Maquette
  private sample: (id: string) => Source

  constructor(box: HTMLElement, model: Maquette, patchUrl: (p: Patch) => string, sample: (id: string) => Source, on: { pick: (h: Hit) => void; hover: (h: Hit | null) => void }) {
    this.box = box
    this.model = model
    this.sample = sample
    this.renderer = new WebGLRenderer({ antialias: false })
    // Les ombres et la lumière sont calculées sur des images à grande étendue de clarté.
    if (!this.renderer.extensions.has('EXT_color_buffer_float') && !this.renderer.extensions.has('EXT_color_buffer_half_float')) throw new Error('Carte graphique trop ancienne')
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    // Le soleil ne bouge pas : ses ombres ne se recalculent que si les plantes changent.
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = true
    this.finish = new Finish()
    const el = this.renderer.domElement
    box.append(el)

    this.scene.fog = new Fog(HAZE, 50, 480)
    // Avec le ciel, réglé pour qu'une façade au soleil ait la couleur de l'échantillon, à quelques pour cent près.
    const sun = new DirectionalLight('#fffaef', 4.77)
    sun.target.position.set(9, 0, 8)
    sun.position.copy(sun.target.position).addScaledVector(SUN, 50)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 26, bottom: -26, near: 5, far: 95 })
    sun.shadow.normalBias = 0.03
    this.scene.add(sun, sun.target)

    const patch = (id: string, loose = true): Skin => {
      const p = model.patches[id]
      return { source: { url: patchUrl(p), quad: p.picture ? undefined : p.quad, w: p.w, h: p.h, light: p.light, loose } }
    }
    for (const v of model.volumes) this.house(v, patch)
    this.outside(patch)
    this.plants()

    const solids: Mesh[] = []
    const leaves: InstancedMesh[] = []
    this.scene.traverse((o) => { if (o instanceof InstancedMesh) leaves.push(o); else if (o instanceof Mesh) solids.push(o) })
    this.sky = new SkyLight(solids, leaves, SUN, 1.7, new Color('#b9ac93').multiplyScalar(2.2))
    for (const m of [...solids, ...leaves]) this.lit(m.material as MeshStandardMaterial)
    this.ready = this.horizon()

    this.controls = new OrbitControls(this.camera, el)
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 2.5, maxDistance: 75, maxPolarAngle: Math.PI / 2 - 0.02, zoomToCursor: true })
    this.controls.addEventListener('change', () => this.draw())
    this.controls.addEventListener('start', () => { cancelAnimationFrame(this.flight) })

    const { signal } = this.stop
    let down: PointerEvent | null = null
    let waiting = false
    el.addEventListener('pointerdown', (e) => { down = e }, { signal })
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 6) return
      const hit = this.at(e)
      if (hit) on.pick(hit)
    }, { signal })
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || e.buttons || waiting) return
      waiting = true
      requestAnimationFrame(() => {
        waiting = false
        const hit = this.at(e)
        el.style.cursor = hit ? 'pointer' : 'grab'
        on.hover(hit)
      })
    }, { signal })
    el.addEventListener('pointerleave', () => on.hover(null), { signal })

    this.watch = new ResizeObserver(() => this.resize())
    this.watch.observe(box)
    this.resize()
    this.go(model.cameras[0], false)
  }

  dispose() {
    this.stop.abort()
    this.watch.disconnect()
    cancelAnimationFrame(this.frame)
    cancelAnimationFrame(this.flight)
    this.frame = -1
    this.controls.dispose()
    this.scene.traverse((o) => { if (o instanceof Mesh) o.geometry.dispose() })
    for (const m of this.paints.values()) m.then((x) => { x.map?.dispose(); x.dispose() }, () => {})
    this.sky.dispose()
    this.finish.dispose()
    this.mirrored?.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  /** On ne redessine que si quelque chose a bougé. */
  private draw() {
    this.still = 0
    this.plan()
  }
  private plan() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.controls.update()
      // Jamais sous le terrain.
      this.camera.position.y = Math.max(this.camera.position.y, groundAt(this.model, this.camera.position.z) + 0.5)
      if (this.sky.busy) {
        this.sky.step(this.renderer, this.sky.fair ? 12 : 48)
        this.still = 0
      }
      this.finish.render(this.renderer, this.scene, this.camera, this.still)
      if (++this.still < CALM || this.sky.busy) this.plan()
    })
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.box
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.finish.resize(this.renderer)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  go(c: Camera, smooth = true) {
    cancelAnimationFrame(this.flight)
    const to = new Vector3(...c.to)
    // Sur un écran étroit, on recule pour garder toute la largeur.
    const back = Math.min(1.9, Math.max(1, 1.5 / this.camera.aspect))
    const from = to.clone().add(new Vector3(...c.from).sub(to).multiplyScalar(back))
    const [a, b] = [this.camera.position.clone(), this.controls.target.clone()]
    const started = performance.now()
    const step = () => {
      const t = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? Math.min(1, (performance.now() - started) / 900) : 1
      const k = t * t * (3 - 2 * t)
      this.camera.position.lerpVectors(a, from, k)
      this.controls.target.lerpVectors(b, to, k)
      this.camera.lookAt(this.controls.target)
      this.draw()
      if (t < 1) this.flight = requestAnimationFrame(step)
    }
    step()
  }

  /** Deux vues, d'en haut et du ciel, où chaque bâtiment porte une lettre : de quoi le reconnaître ensuite sur une photo. */
  guides(letter: (part: string) => string): Promise<Blob[]> {
    const { camera, renderer, model, green } = this
    const el = renderer.domElement
    const [place, turn, shown] = [camera.position.clone(), camera.quaternion.clone(), green.visible]
    const [xs, zs] = [model.volumes.flatMap((v) => v.x), model.volumes.flatMap((v) => v.z)]
    const middle = new Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2)
    const spread = Math.max((Math.max(...xs) - Math.min(...xs)) / camera.aspect, Math.max(...zs) - Math.min(...zs)) + 6
    const height = spread / 2 / Math.tan((camera.fov * Math.PI) / 360) + 6
    const front = model.cameras[0]
    const back = Math.min(1.9, Math.max(1, 1.5 / camera.aspect))
    const target = new Vector3(...front.to)
    green.visible = false
    const shots = [
      { from: target.clone().add(new Vector3(...front.from).sub(target).multiplyScalar(back)), to: target },
      // Un peu au sud de la verticale : le nord reste en haut de l'image.
      { from: middle.clone().add(new Vector3(0, height, 0.05)), to: middle },
    ].map(({ from, to }) => {
      camera.position.copy(from)
      camera.lookAt(to)
      camera.updateMatrixWorld()
      this.finish.render(renderer, this.scene, camera, 0)
      // L'image s'efface dès que la page reprend la main : tout se copie d'un trait.
      const c = new OffscreenCanvas(el.width, el.height).getContext('2d')!
      c.drawImage(el, 0, 0)
      const r = Math.max(14, el.width / 48)
      Object.assign(c, { textAlign: 'center', textBaseline: 'middle', font: `700 ${r * 1.3}px sans-serif`, lineWidth: r / 6 })
      for (const v of model.volumes) {
        const at = new Vector3((v.x[0] + v.x[1]) / 2, v.base + v.ridge.h + 0.6, (v.z[0] + v.z[1]) / 2).project(camera)
        const [x, y] = [((at.x + 1) / 2) * el.width, ((1 - at.y) / 2) * el.height]
        c.beginPath()
        c.arc(x, y, r, 0, 7)
        Object.assign(c, { fillStyle: '#ffd400', strokeStyle: '#000' })
        c.fill()
        c.stroke()
        c.fillStyle = '#000'
        c.fillText(letter(v.part), x, y + r / 12)
      }
      return c.canvas
    })
    green.visible = shown
    camera.position.copy(place)
    camera.quaternion.copy(turn)
    this.draw()
    return Promise.all(shots.map((c) => c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })))
  }

  showPlants(on: boolean) {
    if (this.green.visible === on) return
    this.green.visible = on
    this.renderer.shadowMap.needsUpdate = true
    this.sky.restart(on)
    this.draw()
  }

  /** Habille chaque surface. `skinOf` renvoie null pour laisser l'aspect d'aujourd'hui. */
  async paint(skinOf: (s: Slot) => Skin | null) {
    const round = ++this.round
    this.unflash()
    let missing = 0
    await Promise.all(this.slots.map(async (mesh) => {
      const slot = mesh.userData.slot as Slot
      const skin = skinOf(slot) ?? slot.base
      const m = await this.material(skin).catch(() => {
        missing++
        return this.colored(skin.tint ?? '#9b8f7d')
      })
      if (round !== this.round || this.frame === -1) return
      mesh.material = m
      this.draw()
    }))
    await this.ready
    if (round === this.round && this.frame !== -1) this.reflect()
    return missing
  }

  /** Fait briller un instant ce qu'on vient de choisir. */
  flash(match: (h: Hit) => boolean) {
    this.unflash()
    for (const mesh of this.slots) {
      const slot = mesh.userData.slot as Slot
      if (!match(slot) || slot.trim) continue
      this.flashing.push({ mesh, material: mesh.material })
      const now = mesh.material as MeshStandardMaterial
      const m = now.clone()
      Object.assign(m, { onBeforeCompile: now.onBeforeCompile, customProgramCacheKey: now.customProgramCacheKey })
      m.emissive.set('#e3b23c')
      m.emissiveIntensity = 0.45
      mesh.material = m
    }
    this.draw()
    const now = this.flashing
    setTimeout(() => { if (this.flashing === now) this.unflash() }, 420)
  }
  private unflash() {
    for (const { mesh, material } of this.flashing) mesh.material = material
    this.flashing = []
    if (this.frame !== -1) this.draw()
  }

  private at(e: PointerEvent): Hit | null {
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera)
    // Une vitre ou une cheminée arrête le regard, mais ne se choisit pas.
    const slot = ray.intersectObjects(this.scene.children.filter((o) => o !== this.green), true)[0]?.object.userData.slot as Slot | undefined
    return slot?.target ? { target: slot.target, zone: slot.zone } : null
  }

  private material(skin: Skin) {
    if (!skin.source) return Promise.resolve(this.colored(skin.tint ?? '#9b8f7d'))
    const key = JSON.stringify(skin)
    if (!this.paints.has(key)) {
      const work = textureOf(skin.source, skin.tint).then((map) => {
        const loose = !!skin.source!.loose
        return this.lit(weather(new MeshStandardMaterial({ map, roughness: 0.95, side: DoubleSide }), 0.26, loose ? 0.05 : 0.03, loose))
      })
      this.paints.set(key, work)
      work.catch(() => this.paints.delete(key))
    }
    return this.paints.get(key)!
  }
  private colored(color: string, roughness = 0.85) {
    const key = `${color} ${roughness}`
    if (!this.plain.has(key)) this.plain.set(key, this.lit(new MeshStandardMaterial({ color, roughness, side: DoubleSide })))
    return this.plain.get(key)!
  }
  /** Toutes les matières lisent la lumière du ciel au même endroit. */
  private lit(m: MeshStandardMaterial) {
    m.lightMap = this.sky?.map ?? null
    return m
  }

  /** Le ciel, et des haies au loin. */
  private async horizon() {
    const photo = await new TextureLoader().loadAsync('/decor/ciel.jpg')
    photo.colorSpace = SRGBColorSpace
    photo.wrapS = RepeatWrapping
    // La photo ne montre que le ciel : sous l'horizon, sa dernière ligne se prolonge.
    photo.repeat.y = 2
    photo.offset.y = -1
    photo.anisotropy = 4
    const dome = new Mesh(new SphereGeometry(380, 64, 32), new MeshBasicMaterial({ map: photo, side: BackSide, fog: false, color: new Color(1.25, 1.25, 1.25) }))
    dome.rotation.y = Math.atan2(Math.sin(SUN_AT * 2 * Math.PI), -Math.cos(SUN_AT * 2 * Math.PI)) - Math.atan2(SUN.z, SUN.x)

    const next = dice(4021)
    const [W, H] = [4096, 128]
    const trees = drawn(W, H, (c) => {
      const clump = (x: number, y: number, r: number, l: number) => {
        c.fillStyle = `hsl(${72 + next() * 30} ${16 + next() * 14}% ${l}%)`
        for (const k of [-W, 0, W]) { c.beginPath(); c.arc(x + k, y, r, 0, 7); c.fill() }
      }
      for (let i = 0; i < 260; i++) {
        const [x, h, w] = [next() * W, 22 + next() ** 3 * 74, 14 + next() * 34]
        for (let j = 0; j < 170; j++) {
          const a = next() * Math.PI
          const k = Math.sqrt(next())
          const up = Math.sin(a) * k
          clump(x + Math.cos(a) * k * w, H - up * h, 1 + next() * 3.4, 20 + up * 16 + next() * 9)
        }
      }
      c.fillStyle = 'hsl(82 20% 23%)'
      c.fillRect(0, H - 14, W, 14)
    })
    trees.wrapS = RepeatWrapping
    trees.repeat.x = 2
    const hedge = new Mesh(new CylinderGeometry(175, 175, 16, 96, 1, true), new MeshBasicMaterial({ map: trees, side: BackSide, alphaTest: 0.4 }))
    hedge.position.y = 6
    this.scene.add(dome, hedge)
    this.draw()
  }

  private mesh(g: BufferGeometry, look: Slot | string, parent: Object3D, shadow = true) {
    const m = new Mesh(g, typeof look === 'string' ? this.colored(look) : this.colored(look.base.tint ?? '#a39a8b'))
    m.castShadow = shadow
    m.receiveShadow = true
    if (typeof look !== 'string') {
      m.userData.slot = look
      this.slots.push(m)
    }
    parent.add(m)
    return m
  }
  /** Pierre de taille ou ciment : une couleur, avec du grain. Ne se choisit pas. */
  private stone = (color: string): Slot => ({ target: '', zone: 'mur', base: { source: { ...this.sample('chaux-talochee'), loose: true }, tint: color } })
  private block(size: [number, number, number], at: [number, number, number], look: Slot | string, parent: Object3D) {
    const [w, h, d] = size
    const g = new BoxGeometry(w, h, d)
    // La texture suit les mètres, comme ailleurs.
    const uv = g.getAttribute('uv')
    const faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * faces[i >> 2][0], uv.getY(i) * faces[i >> 2][1])
    const m = this.mesh(g, look, parent)
    m.position.set(...at)
    return m
  }

  private house(v: Volume, patch: (id: string, loose?: boolean) => Skin) {
    const roof: Slot = { target: v.part, zone: 'toit', base: patch(v.roof, false) }
    for (const side of ['n', 's', 'e', 'o'] as Side[]) {
      const wall: Slot = { target: v.part, zone: 'mur', base: patch(v.sides?.[side] ?? v.wall) }
      const face = new Group()
      face.position.copy(corner(v, side))
      face.rotation.y = TURN[side]
      this.scene.add(face)
      const shape = new Shape(outline(v, side).map(([x, y]) => new Vector2(x, y)))
      const mine = v.openings.filter((o) => o.side === side)
      shape.holes.push(...mine.map((o) => hole(o.at, o.y, o.w, o.h)))
      this.mesh(new ShapeGeometry(shape), wall, face)
      for (const o of mine) this.opening(o, v.part, wall, face)
      const eave = eaveOf(v, side)
      if (eave !== null) this.slope(v, side, eave, roof, face)
    }
    // Le faîtage, en tuiles rondes scellées.
    const [start, end] = v.valley ?? [0, 0]
    const long = (v.axis === 'x' ? lengthOf(v, 's') : lengthOf(v, 'e')) + 0.2 + start + end
    const ridge = this.mesh(new CylinderGeometry(0.12, 0.12, long, 10, 1), '#8a6350', this.scene)
    ridge.rotation.set(v.axis === 'z' ? Math.PI / 2 : 0, 0, v.axis === 'x' ? Math.PI / 2 : 0)
    const mid = ((v.axis === 'x' ? v.x[0] + v.x[1] : v.z[0] + v.z[1]) + end - start) / 2
    ridge.position.set(v.axis === 'x' ? mid : v.ridge.at, v.base + v.ridge.h + 0.05, v.axis === 'x' ? v.ridge.at : mid)
  }

  /** Un pan de toit, sa gouttière, ses lucarnes et ses fenêtres de toit. */
  private slope(v: Volume, side: Side, eave: number, roof: Slot, face: Group) {
    const [lo, hi] = v.axis === 'x' ? v.z : v.x
    const run = side === 'n' || side === 'o' ? v.ridge.at - lo : hi - v.ridge.at
    const tan = (v.ridge.h - eave) / run
    const angle = Math.atan(tan)
    const len = lengthOf(v, side)
    const [verge, over] = [0.1, 0.3]
    const low = -over / Math.cos(angle)
    const dormers = (v.dormers ?? []).filter((d) => d.side === side).sort((a, b) => a.at - b.at)
    const [start, end] = v.valley ?? [0, 0]
    // Le début est à gauche pour qui regarde du sud ou de l'ouest.
    const [a, b] = side === 's' || side === 'o' ? [start, end] : [end, start]
    const tilted = new Group()
    tilted.position.y = eave
    tilted.rotation.x = angle - Math.PI / 2
    face.add(tilted)
    // Le débord est coupé devant les lucarnes, qui sont dans le plan du mur.
    const edge = dormers.flatMap((d) => [new Vector2(d.at, low), new Vector2(d.at, 0.4), new Vector2(d.at + d.w, 0.4), new Vector2(d.at + d.w, low)])
    const shape = new Shape([new Vector2(-verge, low), ...edge, new Vector2(len + verge, low), new Vector2(len + verge + b, run / Math.cos(angle)), new Vector2(-verge - a, run / Math.cos(angle))])
    this.mesh(new ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false }), roof, tilted)

    for (const s of (v.skylights ?? []).filter((x) => x.side === side)) {
      this.block([s.w + 0.16, s.h + 0.16, 0.12], [s.at + s.w / 2, s.up + s.h / 2, 0.14], '#4a5157', tilted)
      this.block([s.w - 0.06, s.h - 0.06, 0.02], [s.at + s.w / 2, s.up + s.h / 2, 0.205], '#2a343c', tilted).material = this.glazing()
    }

    const cuts = dormers.filter((d) => d.roof === 'rampante')
    let from = -verge
    for (const end of [...cuts.map((d) => [d.at, d.at + d.w]), [len + verge, 0]]) {
      const gutter = this.mesh(new CylinderGeometry(0.075, 0.075, end[0] - from, 8), '#8e989e', face)
      gutter.rotation.z = Math.PI / 2
      gutter.position.set((from + end[0]) / 2, eave - over * tan + 0.02, over + 0.05)
      from = end[1]
    }
    for (const d of dormers) this.dormer(d, eave, tan, roof, face)
  }

  private dormer(d: Dormer, eave: number, tan: number, roof: Slot, face: Group) {
    const depth = (y: number) => -(y - eave) / tan - 0.08
    const p = (x: number, y: number, z: number) => new Vector3(x, y, z)
    const [a, b, mid] = [d.at, d.at + d.w, d.at + d.w / 2]
    if (d.roof === 'rampante') {
      const back = depth(d.peak)
      for (const x of [a, b]) this.mesh(facet([p(x, eave, 0), p(x, d.top, 0), p(x, d.peak, back)], p(x - mid, 0, 0)), roof, face)
      const pitch = (d.peak - d.top) / -back
      const o = 0.28
      const slab = [p(a - 0.08, d.top - o * pitch, o), p(b + 0.08, d.top - o * pitch, o), p(b + 0.08, d.peak + 0.1, back), p(a - 0.08, d.peak + 0.1, back)]
      this.mesh(facet(slab, UP), roof, face)
      const gutter = this.mesh(new CylinderGeometry(0.075, 0.075, d.w + 0.2, 8), '#8e989e', face)
      gutter.rotation.z = Math.PI / 2
      gutter.position.set(mid, d.top - 0.1, o + 0.04)
      return
    }
    for (const x of [a, b]) this.mesh(facet([p(x, eave, 0), p(x, d.top, 0), p(x, d.top, depth(d.top))], p(x - mid, 0, 0)), this.stone('#7a6f63'), face)
    const [half, o, base] = [d.w / 2 + 0.16, 0.16, d.top - 0.04]
    const front = p(mid, d.peak, d.roof === 'croupe' ? -0.4 : o)
    const back = p(mid, d.peak, depth(d.peak))
    const [l, r] = [p(mid - half, base, o), p(mid + half, base, o)]
    const [l2, r2] = [p(mid - half, base, depth(base)), p(mid + half, base, depth(base))]
    this.mesh(facet([l2, l, front, back], UP), roof, face)
    this.mesh(facet([r, r2, back, front], UP), roof, face)
    if (d.roof === 'croupe') this.mesh(facet([l, r, front], UP), roof, face)
    else this.mesh(facet([p(a, base, 0.01), p(b, base, 0.01), p(mid, d.peak - 0.08, 0.01)], p(0, 0, 1)), this.stone('#7a6f63'), face)
  }

  private opening(o: Opening, part: string, wall: Slot, face: Group) {
    const g = new Group()
    g.position.set(o.at, o.y, 0)
    face.add(g)
    const { w, h } = o
    const deep = o.leaf === 'niche' ? 0.3 : 0.2
    // L'épaisseur du mur autour de l'ouverture.
    const p = (x: number, y: number, z: number) => new Vector3(x, y, z)
    for (const [x1, y1, x2, y2] of [[0, 0, 0, h], [0, h, w, h], [w, h, w, 0], [w, 0, 0, 0]]) this.mesh(facet([p(x1, y1, 0), p(x2, y2, 0), p(x2, y2, -deep), p(x1, y1, -deep)], p(w / 2 - (x1 + x2) / 2, h / 2 - (y1 + y2) / 2, 0)), o.frame ? this.stone(o.frame.color) : wall, g, false)
    if (o.frame) {
      const f = o.frame.w
      const bottom = o.y < 0.5 ? 0 : Math.min(f, 0.2)
      const shape = rect(-f, -bottom, w + 2 * f, h + f + bottom)
      shape.holes.push(hole(0, 0, w, h))
      this.mesh(new ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: false }), this.stone(o.frame.color), g)
    }
    const leaf: Slot | string = o.painted ? { target: part, zone: 'menuiserie', base: { source: this.sample('blanc'), tint: o.color } } : o.color
    const trim: Slot = { target: part, zone: 'menuiserie', trim: true, base: { tint: o.color } }
    const board = (x: number, y: number, bw: number, bh: number, look: Slot | string, z = -0.12) => {
      const m = this.mesh(new ShapeGeometry(rect(0, 0, bw, bh)), look, g)
      m.position.set(x, y, z)
    }
    const bar = (x: number, y: number, bw: number, bh: number, look: Slot | string = trim) => this.block([bw, bh, 0.06], [x + bw / 2, y + bh / 2, -0.12], look, g)
    const dark = () => board(0, 0, w, h, '#191d20', -deep)
    const glass = (x: number, y: number, bw: number, bh: number) => {
      const m = this.mesh(new ShapeGeometry(rect(0, 0, bw, bh)), '#3b4a56', g, false)
      m.position.set(x, y, -0.14)
      m.material = this.glazing()
    }
    /** Un vantail : son cadre, sa vitre, et un bas plein s'il descend au sol. */
    const pane = (x: number, y: number, bw: number, bh: number, solid = 0) => {
      const t = 0.07
      glass(x, y, bw, bh)
      if (solid) bar(x, y, bw, solid)
      for (const q of [[x, y, t, bh], [x + bw - t, y, t, bh], [x, y, bw, t], [x, y + bh - t, bw, t]]) bar(q[0], q[1], q[2], q[3])
    }
    switch (o.leaf) {
      case 'niche': return dark()
      case 'pleine': return board(0, 0, w, h, leaf)
      case 'coupee':
        dark()
        return board(0, 0, w, h * 0.55, leaf)
      case 'volet': {
        board(0, 0, w, h, trim)
        for (let y = 0.1; y < h - 0.05; y += 0.1) this.block([w, 0.008, 0.01], [w / 2, y, -0.115], '#c9cdcf', g)
        return
      }
      case 'demi': return pane(0, 0, w, h, h * 0.55)
      case 'carreaux': {
        pane(0, 0, w / 2, h)
        pane(w / 2, 0, w / 2, h)
        for (const k of [1, 2]) bar(0, (h * k) / 3 - 0.015, w, 0.03)
        return
      }
      default: {
        // Le coffre du volet roulant, puis deux vantaux.
        const roll = o.painted ? 0 : 0.18
        if (roll) this.block([w, roll, 0.14], [w / 2, h - roll / 2, -0.07], trim, g)
        const solid = o.leaf === 'vitree' ? 0.5 : 0
        pane(0, 0, w / 2, h - roll, solid)
        pane(w / 2, 0, w / 2, h - roll, solid)
      }
    }
  }
  private mirror?: MeshStandardMaterial
  private mirrored?: WebGLCubeRenderTarget
  /** Une vitre : sombre, avec le ciel et la cour en reflet. */
  private glazing() {
    return (this.mirror ??= new MeshStandardMaterial({ color: '#1c2328', roughness: 0.06, envMapIntensity: 7 }))
  }
  /** Ce que les vitres voient depuis le milieu de la cour. */
  private reflect() {
    if (!this.mirror) return
    this.mirrored ??= new WebGLCubeRenderTarget(256, { type: HalfFloatType })
    const eye = new CubeCamera(0.5, 900, this.mirrored)
    eye.position.set(...this.model.cameras[0].to)
    this.mirror.envMap = null
    eye.update(this.renderer, this.scene)
    this.mirror.envMap = this.mirrored.texture
    this.mirror.needsUpdate = true
    this.draw()
  }

  private outside(patch: (id: string) => Skin) {
    const m = this.model
    const y = (z: number) => groundAt(m, z)
    /** Pose un dessin à plat sur le terrain, en suivant sa pente. */
    const lay = (points: [number, number][], up: number, look: Slot | string) => {
      for (const band of [[-1e3, 0], [0, 24], [24, 1e3]]) {
        const part = between(points, band[0], band[1])
        if (part.length < 3) continue
        const g = new ShapeGeometry(new Shape(part.map(([x, z]) => new Vector2(x, -z))))
        const pos = g.getAttribute('position')
        for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i), y(-pos.getY(i)) + up, -pos.getY(i))
        g.computeVertexNormals()
        this.mesh(g, look, this.scene, false)
      }
    }
    // L'herbe : fine autour de la maison, d'un bloc au loin.
    const grass: Slot = { target: '', zone: 'sol', base: { source: { url: '/decor/herbe.jpg', w: 1.9, light: 0.4, loose: true }, tint: '#69744a' } }
    const [xs, zs] = [[-200, -24, 42, 200], [-200, -20, 40, 200]]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const from = this.slots.length
      lay([[xs[i], zs[j + 1]], [xs[i + 1], zs[j + 1]], [xs[i + 1], zs[j]], [xs[i], zs[j]]], -0.03, grass)
      if (i !== 1 || j !== 1) for (const m of this.slots.slice(from)) m.userData.far = true
    }
    m.floors.forEach((f, i) => {
      const skin: Skin = { source: this.sample(f.skin), tint: f.tint }
      const slot: Slot = { target: f.fixed ? '' : f.id, zone: 'sol', base: skin }
      lay(f.points, 0.01 + i * 0.012, slot)
    })
    for (const s of m.strips) {
      const pts = s.points.map(([x, z]) => new Vector2(x, z))
      const side = pts.map((_, i) => {
        const d = pts[Math.min(pts.length - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize()
        return new Vector2(-d.y, d.x).multiplyScalar(s.w / 2)
      })
      const line = [...pts.map((q, i) => q.clone().add(side[i])), ...pts.map((q, i) => q.clone().sub(side[i])).reverse()]
      lay(line.map((p) => [p.x, p.y]), 0.07, { target: '', zone: 'sol', base: { source: this.sample('paves-granit'), tint: '#8d8272' } })
    }
    for (const f of m.fences) for (let i = 1; i < f.points.length; i++) {
      const [[x1, z1], [x2, z2]] = [f.points[i - 1], f.points[i]]
      const long = Math.hypot(x2 - x1, z2 - z1)
      const g = new Group()
      g.position.set((x1 + x2) / 2, y((z1 + z2) / 2), (z1 + z2) / 2)
      g.rotation.y = Math.atan2(-(z2 - z1), x2 - x1)
      this.scene.add(g)
      if (f.wall) {
        for (const [z, turn] of [[f.w / 2, 0], [-f.w / 2, Math.PI]]) {
          const wall = this.mesh(new ShapeGeometry(rect(-long / 2, -0.6, long, f.h + 0.6)), { target: '', zone: 'mur', base: patch(f.wall) }, g)
          wall.position.z = z
          wall.rotation.y = turn
        }
        this.block([long + 0.1, 0.1, f.w + 0.08], [0, f.h, 0], this.stone('#9a9384'), g)
        for (const x of [-long / 2, long / 2]) this.block([0.06, f.h + 0.6, f.w], [x, f.h / 2 - 0.3, 0], '#8f8778', g)
      } else {
        this.block([long, f.h, f.w], [0, f.h / 2 + 0.05, 0], f.color ?? '#777', g)
      }
    }
    for (const c of m.chimneys) {
      const [w, d] = [c.x[1] - c.x[0], c.z[1] - c.z[0]]
      const [x, z] = [(c.x[0] + c.x[1]) / 2, (c.z[0] + c.z[1]) / 2]
      this.block([w, 5, d], [x, c.top - 2.5, z], this.stone(c.color), this.scene)
      this.block([w + 0.1, 0.1, d + 0.1], [x, c.top - 0.12, z], '#8f6d59', this.scene)
      const pipe = this.mesh(new CylinderGeometry(0.11, 0.11, 0.35, 10), '#33383b', this.scene)
      pipe.position.set(x, c.top + 0.17, z)
    }
  }

  private plants() {
    this.scene.add(this.green)
    /** Une feuille, d'après la moitié de son contour, un peu pliée le long de sa nervure. */
    const shape = (half: number[][]) => {
      const edge = [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => new Vector3(x, y, Math.abs(x) * 0.35))
      const g = new BufferGeometry().setFromPoints(edge.flatMap((q, i) => [new Vector3(0, -0.1, 0), q, edge[(i + 1) % edge.length]]))
      g.computeVertexNormals()
      return g
    }
    const [IVY, OVAL] = [[[0, -0.42], [0.26, -0.4], [0.22, -0.16], [0.46, 0.02], [0.18, 0.14], [0, 0.52]], [[0, -0.5], [0.22, -0.2], [0.24, 0.12], [0, 0.5]]]
    const leaves = (half: number[][], list: { at: Vector3; size: number; face: Vector3 }[], color: string, seed: number) => {
      const next = dice(seed)
      const mesh = new InstancedMesh(shape(half), new MeshStandardMaterial({ roughness: 0.8, side: DoubleSide }), list.length)
      const [m, q, tint] = [new Matrix4(), new Quaternion(), new Color()]
      list.forEach(({ at, size, face }, i) => {
        const aim = face.clone().add(new Vector3(next() - 0.5, next() - 0.3, next() - 0.5).multiplyScalar(1.5)).normalize()
        q.setFromUnitVectors(new Vector3(0, 0, 1), aim).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), next() * 6.3))
        const s = size * (0.6 + next() * 0.8)
        mesh.setMatrixAt(i, m.compose(at, q, new Vector3(s, s, s)))
        mesh.setColorAt(i, tint.set(color).multiplyScalar(0.55 + next() * 0.8))
      })
      mesh.castShadow = mesh.receiveShadow = true
      this.green.add(mesh)
    }
    this.model.ivy.forEach((v, n) => {
      const vol = this.model.volumes.find((x) => x.id === v.volume)
      if (!vol) return
      const next = dice(97 + n * 31)
      const [spin, from] = [new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), TURN[v.side]), corner(vol, v.side)]
      const out = new Vector3(0, 0, 1).applyQuaternion(spin)
      const list = Array.from({ length: v.n }, () => {
        // Plus serré au milieu qu'au bord, pour un contour irrégulier.
        const [a, b] = [(next() + next()) / 2, (next() + next()) / 2]
        const [x, y] = [v.x[0] + (v.x[1] - v.x[0]) * a, v.y[0] + (v.y[1] - v.y[0]) * b]
        const thick = 0.45 * (1 - Math.max(Math.abs(a - 0.5), Math.abs(b - 0.5)) * 1.7)
        return { at: new Vector3(x, y, 0.03 + next() * Math.max(0.05, thick)).applyQuaternion(spin).add(from), size: 0.13, face: out }
      })
      leaves(IVY, list, '#4c6039', 11 + n)
    })
    this.model.bushes.forEach((b, n) => {
      const next = dice(53 + n * 17)
      const base = groundAt(this.model, b.z)
      const count = Math.min(5200, Math.round(1500 * b.r * b.h + 700))
      const list = Array.from({ length: count }, () => {
        const dir = new Vector3(next() - 0.5, next() - 0.5, next() - 0.5).normalize()
        const k = 0.65 + next() * 0.35
        return { at: new Vector3(b.x + dir.x * b.r * k, base + b.h / 2 + (dir.y * b.h * k) / 2, b.z + dir.z * b.r * k), size: 0.055 + b.r * 0.095, face: dir }
      })
      leaves(OVAL, list, b.color, 200 + n)
      if (b.h > 3) {
        const trunk = this.mesh(new CylinderGeometry(0.14, 0.2, b.h / 2, 8), '#6a5a48', this.green)
        trunk.position.set(b.x, base + b.h / 4, b.z)
      }
    })
  }
}
