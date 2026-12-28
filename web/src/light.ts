import {
  BufferGeometry, Color, DepthTexture, DoubleSide, Float32BufferAttribute, HalfFloatType, InstancedBufferAttribute, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, Points, Scene, ShaderMaterial, Sphere, UnsignedIntType, Vector3, WebGLRenderTarget, type WebGLRenderer,
} from 'three'

/** Pixels par mètre sur les murs ; moins sur les grandes surfaces. */
const FINE = 20
const WIDTH = 2048
/** Directions du ciel essayées. */
const RAYS = 224
/** Largeur en pixels de l'ombre portée par le ciel dans une direction. */
const DEPTH = 2048

/** Un morceau de surface plane, posé à plat dans l'image de la lumière. */
interface Chart {
  mesh: Mesh
  /** Numéros des sommets. */
  points: number[]
  n: Vector3
  u: Vector3
  v: Vector3
  min: [number, number]
  size: [number, number]
  d: number
  x: number
  y: number
}

/** Découpe un objet en facettes planes et les mesure. `far` : trop loin pour recevoir une ombre du ciel, un point suffit. */
function unfold(mesh: Mesh): Chart[] {
  if (mesh.geometry.index) mesh.geometry = mesh.geometry.toNonIndexed()
  mesh.updateWorldMatrix(true, false)
  const pos = mesh.geometry.getAttribute('position')
  const at = Array.from({ length: pos.count }, (_, i) => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld))
  const charts = new Map<string, Chart>()
  for (let i = 0; i < at.length; i += 3) {
    const n = new Vector3().crossVectors(at[i + 1].clone().sub(at[i]), at[i + 2].clone().sub(at[i])).normalize()
    const key = [n.x, n.y, n.z, n.dot(at[i])].map((k) => Math.round(k * 50)).join()
    const u = Math.abs(n.y) > 0.999 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0).cross(n).normalize()
    if (!charts.has(key)) charts.set(key, { mesh, points: [], n, u, v: n.clone().cross(u), min: [0, 0], size: [0, 0], d: 1, x: 0, y: 0 })
    charts.get(key)!.points.push(i, i + 1, i + 2)
  }
  for (const c of charts.values()) {
    const [us, vs] = [c.u, c.v].map((axis) => c.points.map((i) => at[i].dot(axis)))
    c.min = [Math.min(...us), Math.min(...vs)]
    const [w, h] = [Math.max(...us) - c.min[0], Math.max(...vs) - c.min[1]]
    c.d = mesh.userData.far ? 0 : FINE * Math.min(1, 30 / Math.max(w, h))
    // Un pixel de marge tout autour : rien ne déborde d'une facette sur l'autre.
    c.size = [Math.ceil(w * c.d) + 3, Math.ceil(h * c.d) + 3]
  }
  return [...charts.values()]
}

/** Suite de directions bien réparties sur le ciel, quel que soit l'endroit où l'on s'arrête. */
const ray = (i: number) => {
  const [a, y] = [2 * Math.PI * ((0.5 + i * 0.7548776662) % 1), (0.5 + i * 0.5698402910) % 1]
  const r = Math.sqrt(1 - y * y)
  return new Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
}

const ZENITH = new Color(0.62, 0.8, 1.12)
const HORIZON = new Color(1.02, 1.04, 1.06)
/** Le ciel est plus clair autour du soleil. */
const GLOW = new Color(0.7, 0.62, 0.5)

/**
 * La lumière du ciel. Chaque point de la maison en reçoit selon la part de ciel qu'il voit : moins sous une gouttière, dans
 * un angle ou au fond d'une fenêtre. Rien ne bouge dans la maquette, alors on la calcule une fois, en regardant la maison
 * depuis plus de deux cents directions, et on la garde dans une image que toutes les matières partagent.
 */
export class SkyLight {
  private target: WebGLRenderTarget
  private depth: WebGLRenderTarget
  private blockers = new Scene()
  private leaves: Mesh[] = []
  private receivers = new Scene()
  private eye: OrthographicCamera
  private middle = new Vector3()
  private gather: ShaderMaterial
  private sun: Vector3
  private power: number
  private done = 0

  /** `power` : clarté du ciel sur un sol dégagé, `ground` : lumière renvoyée par le sol, `sun` : direction du soleil. */
  constructor(solids: Mesh[], leaves: InstancedMesh[], sun: Vector3, power: number, ground: Color) {
    this.sun = sun
    this.power = power
    const charts = solids.flatMap(unfold).sort((a, b) => b.size[1] - a.size[1])
    let [x, y, row] = [0, 0, 0]
    const place = (w: number, h: number) => {
      if (x + w > WIDTH) [x, y, row] = [0, y + row, 0]
      const at = [x, y] as const
      x += w
      row = Math.max(row, h)
      return at
    }
    for (const c of charts) [c.x, c.y] = place(...c.size)
    const spots = leaves.map((mesh) => Array.from({ length: mesh.count }, () => place(1, 1)))
    const height = y + row

    // Où lire la lumière, pour chaque sommet.
    const uvs = new Map(solids.map((m) => [m, new Float32Array(m.geometry.getAttribute('position').count * 2)]))
    const [clip, world, normal, index] = [[], [], [], []] as number[][]
    const blocks: number[] = []
    const p = new Vector3()
    for (const c of charts) {
      const uv = uvs.get(c.mesh)!
      const pos = c.mesh.geometry.getAttribute('position')
      const away = new Vector3()
      for (const i of c.points) {
        p.fromBufferAttribute(pos, i).applyMatrix4(c.mesh.matrixWorld)
        away.copy(c.n).multiplyScalar(p.dot(c.n))
        uv[i * 2] = (c.x + 1.5 + (p.dot(c.u) - c.min[0]) * c.d) / WIDTH
        uv[i * 2 + 1] = (c.y + 1.5 + (p.dot(c.v) - c.min[1]) * c.d) / height
        if (c.mesh.castShadow) blocks.push(p.x, p.y, p.z)
      }
      const first = clip.length / 3
      for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const [px, py] = [i * c.size[0], j * c.size[1]]
        clip.push(((c.x + px) / WIDTH) * 2 - 1, ((c.y + py) / height) * 2 - 1, 0)
        const [a, b] = c.d ? [c.min[0] + (px - 1.5) / c.d, c.min[1] + (py - 1.5) / c.d] : [1e4, 1e4]
        p.copy(away).addScaledVector(c.u, a).addScaledVector(c.v, b)
        world.push(p.x, p.y, p.z)
        normal.push(c.n.x, c.n.y, c.n.z)
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3)
    }
    for (const [m, uv] of uvs) m.geometry.setAttribute('uv1', new Float32BufferAttribute(uv, 2))

    this.gather = new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: DoubleSide,
      uniforms: { view: { value: new Matrix4() }, dir: { value: new Vector3() }, sky: { value: new Color() }, ground: { value: ground }, share: { value: 1 }, seen: { value: null } },
      vertexShader: `attribute vec3 place; varying vec3 vAt; varying vec3 vN;
void main() { vAt = place; vN = normal; gl_Position = vec4(position.xy, 0.0, 1.0); gl_PointSize = 1.0; }`,
      fragmentShader: `uniform mat4 view; uniform vec3 dir; uniform vec3 sky; uniform vec3 ground; uniform float share; uniform sampler2D seen;
varying vec3 vAt; varying vec3 vN;
void main() {
  vec3 q = (view * vec4(vAt + vN * 0.045 + dir * 0.02, 1.0)).xyz * 0.5 + 0.5;
  bool out_ = any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)));
  float open = out_ ? 1.0 : step(q.z, texture2D(seen, q.xy).r);
  // Un recoin sombre reçoit encore ce que renvoient les murs voisins.
  vec3 light = sky * max(0.0, dot(vN, dir)) * mix(0.14, 1.0, open) + ground * (0.5 - 0.5 * vN.y) * mix(0.35, 1.0, open);
  gl_FragColor = vec4(light, share);
}`,
    })
    const quads = new BufferGeometry()
    quads.setAttribute('position', new Float32BufferAttribute(clip, 3))
    quads.setAttribute('place', new Float32BufferAttribute(world, 3))
    quads.setAttribute('normal', new Float32BufferAttribute(normal, 3))
    quads.setIndex(index)
    const sheet = new Mesh(quads, this.gather)
    sheet.frustumCulled = false
    this.receivers.add(sheet)

    const black = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide })
    const solid = new BufferGeometry()
    solid.setAttribute('position', new Float32BufferAttribute(blocks, 3))
    this.blockers.add(new Mesh(solid, black))

    const m = new Matrix4()
    leaves.forEach((mesh, k) => {
      const uv = new Float32Array(mesh.count * 2)
      const [dots, from, facing] = [[], [], []] as number[][]
      const face = new Vector3()
      spots[k].forEach(([px, py], i) => {
        uv.set([(px + 0.5) / WIDTH, (py + 0.5) / height], i * 2)
        mesh.getMatrixAt(i, m)
        p.setFromMatrixPosition(m)
        // Une feuille laisse passer la lumière : celle du ciel compte plus que son orientation.
        face.setFromMatrixColumn(m, 2).normalize().add(new Vector3(0, 0.6, 0)).normalize()
        dots.push(((px + 0.5) / WIDTH) * 2 - 1, ((py + 0.5) / height) * 2 - 1, 0)
        from.push(p.x, p.y, p.z)
        facing.push(face.x, face.y, face.z)
      })
      mesh.geometry.setAttribute('uv1', new InstancedBufferAttribute(uv, 2))
      const g = new BufferGeometry()
      g.setAttribute('position', new Float32BufferAttribute(dots, 3))
      g.setAttribute('place', new Float32BufferAttribute(from, 3))
      g.setAttribute('normal', new Float32BufferAttribute(facing, 3))
      const points = new Points(g, this.gather)
      points.frustumCulled = false
      this.receivers.add(points)
      const shade = new InstancedMesh(mesh.geometry, black, mesh.count)
      shade.instanceMatrix = mesh.instanceMatrix
      shade.frustumCulled = false
      this.leaves.push(shade)
      this.blockers.add(shade)
    })

    solid.computeBoundingSphere()
    const { center, radius } = solid.boundingSphere ?? new Sphere(new Vector3(), 1)
    this.middle.copy(center)
    const r = radius + 4
    this.eye = new OrthographicCamera(-r, r, r, -r, 1, 2 * r + 20)

    this.target = new WebGLRenderTarget(WIDTH, height, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter })
    this.target.texture.channel = 1
    this.depth = new WebGLRenderTarget(DEPTH, DEPTH, { minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(DEPTH, DEPTH, UnsignedIntType) })
    this.gather.uniforms.seen.value = this.depth.depthTexture
  }

  get map() { return this.target.texture }
  /** Assez de directions pour être montrée. */
  get fair() { return this.done >= 48 }
  get busy() { return this.done < RAYS }

  restart(leaves: boolean) {
    for (const m of this.leaves) m.visible = leaves
    this.done = 0
  }

  /** Ajoute quelques directions à la moyenne. */
  step(renderer: WebGLRenderer, count: number) {
    const { eye, gather } = this
    const clear = renderer.autoClear
    const u = gather.uniforms
    for (const end = Math.min(RAYS, this.done + count); this.done < end; this.done++) {
      const d = ray(this.done)
      eye.position.copy(this.middle).addScaledVector(d, eye.right + 10)
      eye.up.set(0, d.y > 0.99 ? 0 : 1, d.y > 0.99 ? 1 : 0)
      eye.lookAt(this.middle)
      eye.updateMatrixWorld()
      renderer.autoClear = true
      renderer.setRenderTarget(this.depth)
      renderer.render(this.blockers, eye)
      u.view.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse)
      u.dir.value.copy(d)
      const near = Math.max(0, d.dot(this.sun))
      // Le facteur 2 : en moyenne, une direction éclaire à moitié un sol dégagé.
      u.sky.value.copy(HORIZON).lerp(ZENITH, Math.sqrt(d.y)).add(GLOW.clone().multiplyScalar(near ** 6)).multiplyScalar(2 * this.power)
      u.share.value = 1 / (this.done + 1)
      renderer.autoClear = false
      renderer.setRenderTarget(this.target)
      renderer.render(this.receivers, eye)
    }
    renderer.setRenderTarget(null)
    renderer.autoClear = clear
  }

  dispose() {
    this.target.dispose()
    this.depth.dispose()
    this.depth.depthTexture?.dispose()
    this.gather.dispose()
    for (const s of [this.receivers, this.blockers]) s.traverse((o) => { if (o instanceof Mesh || o instanceof Points) o.geometry.dispose() })
  }
}
