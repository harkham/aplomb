import {
  HalfFloatType, LinearFilter, LinearMipmapLinearFilter, ShaderMaterial, Vector2, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'

/** Nombres répartis entre 0 et 1, pour décaler chaque image d'une fraction de pixel. */
const spread = (i: number, base: number) => {
  let [f, r] = [1, 0]
  for (; i; i = Math.floor(i / base)) r += (f /= base) * (i % base)
  return r
}

/**
 * La finition, comme au développement d'une photo. La maquette est dessinée avec toute son étendue de clarté, puis :
 * les hautes lumières s'arrondissent, les zones claires débordent un peu, les coins s'assombrissent, un grain très fin.
 * Quand rien ne bouge, les images s'ajoutent, décalées de moins d'un pixel.
 */
export class Finish {
  private shot = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, minFilter: LinearFilter, magFilter: LinearFilter })
  private sum = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter })
  private add = new FullScreenQuad(new ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, vertexShader,
    uniforms: { map: { value: this.shot.texture }, share: { value: 1 } },
    fragmentShader: 'uniform sampler2D map; uniform float share; varying vec2 vUv; void main() { gl_FragColor = vec4(min(texture2D(map, vUv).rgb, vec3(8.0)), share); }',
  }))
  private develop = new FullScreenQuad(new ShaderMaterial({
    depthTest: false, depthWrite: false, vertexShader,
    uniforms: { map: { value: this.sum.texture } },
    fragmentShader: `uniform sampler2D map; varying vec2 vUv;
void main() {
  vec3 c = texture2D(map, vUv).rgb;
  vec3 glow = (textureLod(map, vUv, 2.5).rgb + textureLod(map, vUv, 4.0).rgb + textureLod(map, vUv, 5.5).rgb) / 3.0;
  c = mix(c, glow, 0.06);
  vec2 off = vUv - 0.5;
  c *= 1.0 - 0.34 * dot(off, off);
  // En dessous de 0,75, la couleur de l'échantillon reste exactement la sienne.
  float peak = max(c.r, max(c.g, c.b));
  if (peak > 0.75) {
    float top = 1.0 - 0.0625 / (peak - 0.5);
    c = mix(c * top / peak, vec3(top), 1.0 - 1.0 / (0.15 * (peak - top) + 1.0));
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.014;
}`,
  }))

  resize(renderer: WebGLRenderer) {
    const { x, y } = renderer.getDrawingBufferSize(new Vector2())
    this.shot.setSize(x, y)
    this.sum.setSize(x, y)
  }

  /** `still` : nombre d'images déjà ajoutées depuis le dernier mouvement. */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, still: number) {
    const { width: w, height: h } = this.shot
    if (still) camera.setViewOffset(w, h, spread(still, 2) - 0.5, spread(still, 3) - 0.5, w, h)
    renderer.setRenderTarget(this.shot)
    renderer.render(scene, camera)
    if (still) camera.clearViewOffset()
    renderer.autoClear = false
    ;(this.add.material as ShaderMaterial).uniforms.share.value = 1 / (still + 1)
    renderer.setRenderTarget(this.sum)
    this.add.render(renderer)
    renderer.setRenderTarget(null)
    this.develop.render(renderer)
    renderer.autoClear = true
  }

  dispose() {
    for (const x of [this.shot, this.sum, this.add, this.develop, this.add.material as ShaderMaterial, this.develop.material as ShaderMaterial]) x.dispose()
  }
}
