// Imperative WebGL2 owner of the whole simulation. React never touches GL
// state: it constructs this class with a canvas, pushes config patches, and
// disposes it on unmount.

import {
  createDoubleFBO,
  createFBO,
  createGLContext,
  destroyDoubleFBO,
  destroyFBO,
  getExtensions,
  Program,
  type DoubleFBO,
  type FBO,
  type GLExtensions,
  type TextureFormat,
} from './gl'
import * as shaders from './shaders'
import { generateColor } from './palettes'
import type { FluidConfig } from './config'

interface Pointer {
  x: number
  y: number
  dx: number
  dy: number
  moved: boolean
  color: [number, number, number]
}

interface SimTargets {
  dye: DoubleFBO
  velocity: DoubleFBO
  pressure: DoubleFBO
  divergence: FBO
  curl: FBO
  velocityTemp: FBO
  bloom: FBO
  bloomFramebuffers: FBO[]
}

const DIFFUSION_ITERATIONS = 8
const PRESSURE_DAMPING = 0.8
const BLOOM_ITERATIONS = 7
const BLOOM_RESOLUTION = 256
const BLOOM_THRESHOLD = 0.6
const BLOOM_SOFT_KNEE = 0.7
const BLOOM_INTENSITY = 0.7
const DEMO_DURATION = 4.2

export class FluidSimulation {
  private canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private ext: GLExtensions
  private config: FluidConfig

  private copyProgram!: Program
  private clearProgram!: Program
  private splatProgram!: Program
  private advectionProgram!: Program
  private diffusionProgram!: Program
  private divergenceProgram!: Program
  private curlProgram!: Program
  private vorticityProgram!: Program
  private pressureProgram!: Program
  private gradientSubtractProgram!: Program
  private bloomPrefilterProgram!: Program
  private bloomBlurProgram!: Program
  private displayProgram!: Program
  private vectorsProgram!: Program
  private allPrograms: Program[] = []

  private targets: SimTargets | null = null

  private quadVao: WebGLVertexArrayObject | null = null
  private quadVbo: WebGLBuffer | null = null
  private quadIbo: WebGLBuffer | null = null
  private emptyVao: WebGLVertexArrayObject | null = null

  private pointers = new Map<number, Pointer>()
  private raf = 0
  private running = false
  private disposed = false
  private contextLost = false
  private kickstarted = false
  private lastTime = 0
  private time = 0

  private demoActive = true
  private demoTime = 0
  private demoPrev: { x: number; y: number } | null = null

  constructor(canvas: HTMLCanvasElement, config: FluidConfig) {
    this.canvas = canvas
    this.config = { ...config }
    this.gl = createGLContext(canvas)
    this.ext = getExtensions(this.gl)
    this.resizeCanvas()
    this.initGLResources()
    this.attachEvents()
  }

  // ---------------------------------------------------------------- public

  start() {
    if (this.running || this.disposed || this.contextLost) return
    this.running = true
    this.lastTime = performance.now()
    if (!this.kickstarted) {
      // A few soft splats so the very first frame already looks alive.
      this.kickstarted = true
      this.randomSplats(4)
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  setConfig(patch: Partial<FluidConfig>) {
    const prevSim = this.config.simResolution
    const prevDye = this.config.dyeResolution
    Object.assign(this.config, patch)
    if (
      this.targets &&
      !this.contextLost &&
      (this.config.simResolution !== prevSim || this.config.dyeResolution !== prevDye)
    ) {
      this.initFramebuffers()
    }
  }

  reset() {
    const targets = this.targets
    if (!targets || this.disposed || this.contextLost) return
    const gl = this.gl
    const clearTargets = [
      targets.dye.read,
      targets.dye.write,
      targets.velocity.read,
      targets.velocity.write,
      targets.pressure.read,
      targets.pressure.write,
      targets.divergence,
      targets.curl,
      targets.velocityTemp,
    ]
    gl.clearColor(0, 0, 0, 0)
    for (const target of clearTargets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  randomSplats(count = 12) {
    if (!this.targets || this.disposed || this.contextLost) return
    for (let i = 0; i < count; i++) {
      const color = generateColor(this.config.palette, Math.random() * 10, Math.random() * 0.03)
      const x = 0.1 + Math.random() * 0.8
      const y = 0.1 + Math.random() * 0.8
      const dx = (Math.random() - 0.5) * 1600
      const dy = (Math.random() - 0.5) * 1600
      this.splat(x, y, dx, dy, color)
    }
  }

  // Renders a fresh frame and reads it back in the same task, so the export
  // works without preserveDrawingBuffer.
  exportPNG() {
    if (!this.targets || this.disposed || this.contextLost) return
    this.render()
    this.canvas.toBlob(blob => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `stable-fluids-${Date.now()}.png`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'image/png')
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.running = false
    cancelAnimationFrame(this.raf)

    const canvas = this.canvas
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointercancel', this.onPointerUp)
    canvas.removeEventListener('webglcontextlost', this.onContextLost)
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored)

    const gl = this.gl
    this.destroyTargets()
    for (const program of this.allPrograms) program.dispose()
    this.allPrograms = []
    if (this.quadVbo) gl.deleteBuffer(this.quadVbo)
    if (this.quadIbo) gl.deleteBuffer(this.quadIbo)
    if (this.quadVao) gl.deleteVertexArray(this.quadVao)
    if (this.emptyVao) gl.deleteVertexArray(this.emptyVao)
    this.quadVbo = null
    this.quadIbo = null
    this.quadVao = null
    this.emptyVao = null
  }

  // ------------------------------------------------------------ life cycle

  private initGLResources() {
    this.initBlit()
    this.initPrograms()
    this.initFramebuffers()
  }

  private initBlit() {
    const gl = this.gl
    this.quadVao = gl.createVertexArray()
    gl.bindVertexArray(this.quadVao)
    this.quadVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW)
    this.quadIbo = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.quadIbo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.enableVertexAttribArray(0)
    gl.bindVertexArray(null)

    // Bound while drawing the vector overlay, which generates its geometry
    // from gl_VertexID and must not read the quad attribute arrays.
    this.emptyVao = gl.createVertexArray()
  }

  private initPrograms() {
    const gl = this.gl
    this.allPrograms = []
    const make = (fragmentSource: string, vertexSource = shaders.baseVertexShader) => {
      const program = new Program(gl, vertexSource, fragmentSource)
      this.allPrograms.push(program)
      return program
    }
    this.copyProgram = make(shaders.copyShader)
    this.clearProgram = make(shaders.clearShader)
    this.splatProgram = make(shaders.splatShader)
    this.advectionProgram = make(shaders.advectionShader)
    this.diffusionProgram = make(shaders.diffusionShader)
    this.divergenceProgram = make(shaders.divergenceShader)
    this.curlProgram = make(shaders.curlShader)
    this.vorticityProgram = make(shaders.vorticityShader)
    this.pressureProgram = make(shaders.pressureShader)
    this.gradientSubtractProgram = make(shaders.gradientSubtractShader)
    this.bloomPrefilterProgram = make(shaders.bloomPrefilterShader)
    this.bloomBlurProgram = make(shaders.bloomBlurShader)
    this.displayProgram = make(shaders.displayShader)
    this.vectorsProgram = make(shaders.vectorsFragmentShader, shaders.vectorsVertexShader)
  }

  private initFramebuffers() {
    const gl = this.gl
    const ext = this.ext
    const simRes = this.getResolution(this.config.simResolution)
    const dyeRes = this.getResolution(this.effectiveDyeResolution())
    const texType = ext.halfFloatTexType
    const old = this.targets

    gl.disable(gl.BLEND)

    // Velocity and dye survive a resize: the old contents are blitted into
    // the freshly sized targets before the old ones are destroyed.
    const dye = this.resizeDoubleFBO(old?.dye ?? null, dyeRes.width, dyeRes.height, ext.formatRGBA, texType, gl.LINEAR)
    const velocity = this.resizeDoubleFBO(
      old?.velocity ?? null,
      simRes.width,
      simRes.height,
      ext.formatRG,
      texType,
      gl.LINEAR,
    )

    if (old) {
      destroyDoubleFBO(gl, old.pressure)
      destroyFBO(gl, old.divergence)
      destroyFBO(gl, old.curl)
      destroyFBO(gl, old.velocityTemp)
      destroyFBO(gl, old.bloom)
      for (const fbo of old.bloomFramebuffers) destroyFBO(gl, fbo)
    }

    const r = ext.formatR
    const rg = ext.formatRG
    const rgba = ext.formatRGBA
    const pressure = createDoubleFBO(gl, simRes.width, simRes.height, r.internalFormat, r.format, texType, gl.NEAREST)
    const divergence = createFBO(gl, simRes.width, simRes.height, r.internalFormat, r.format, texType, gl.NEAREST)
    const curl = createFBO(gl, simRes.width, simRes.height, r.internalFormat, r.format, texType, gl.NEAREST)
    const velocityTemp = createFBO(gl, simRes.width, simRes.height, rg.internalFormat, rg.format, texType, gl.NEAREST)

    const bloomRes = this.getResolution(BLOOM_RESOLUTION)
    const bloom = createFBO(gl, bloomRes.width, bloomRes.height, rgba.internalFormat, rgba.format, texType, gl.LINEAR)
    const bloomFramebuffers: FBO[] = []
    for (let i = 1; i <= BLOOM_ITERATIONS; i++) {
      const width = bloomRes.width >> i
      const height = bloomRes.height >> i
      if (width < 2 || height < 2) break
      bloomFramebuffers.push(createFBO(gl, width, height, rgba.internalFormat, rgba.format, texType, gl.LINEAR))
    }

    this.targets = { dye, velocity, pressure, divergence, curl, velocityTemp, bloom, bloomFramebuffers }
  }

  private resizeDoubleFBO(
    old: DoubleFBO | null,
    width: number,
    height: number,
    format: TextureFormat,
    type: number,
    filter: number,
  ): DoubleFBO {
    const gl = this.gl
    if (!old) return createDoubleFBO(gl, width, height, format.internalFormat, format.format, type, filter)
    if (old.width === width && old.height === height) return old
    const next = createDoubleFBO(gl, width, height, format.internalFormat, format.format, type, filter)
    this.copyProgram.bind()
    gl.uniform1i(this.copyProgram.uniforms.uTexture, old.read.attach(0))
    this.blit(next.read)
    destroyDoubleFBO(gl, old)
    return next
  }

  private destroyTargets() {
    const targets = this.targets
    if (!targets) return
    const gl = this.gl
    destroyDoubleFBO(gl, targets.dye)
    destroyDoubleFBO(gl, targets.velocity)
    destroyDoubleFBO(gl, targets.pressure)
    destroyFBO(gl, targets.divergence)
    destroyFBO(gl, targets.curl)
    destroyFBO(gl, targets.velocityTemp)
    destroyFBO(gl, targets.bloom)
    for (const fbo of targets.bloomFramebuffers) destroyFBO(gl, fbo)
    this.targets = null
  }

  private attachEvents() {
    const canvas = this.canvas
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('webglcontextlost', this.onContextLost)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
  }

  private onContextLost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  private onContextRestored = () => {
    if (this.disposed) return
    // Every GL object from before the loss is gone; extensions must also be
    // re-enabled on the restored context.
    this.contextLost = false
    this.targets = null
    this.allPrograms = []
    this.ext = getExtensions(this.gl)
    this.initGLResources()
    this.start()
    // The recreated textures are black; without a reseed the app would look
    // frozen until the next drag.
    this.randomSplats(4)
  }

  // ------------------------------------------------------------ interaction

  private pointerCoords(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect()
    const x = (event.clientX - rect.left) / Math.max(rect.width, 1)
    const y = 1 - (event.clientY - rect.top) / Math.max(rect.height, 1)
    return { x, y }
  }

  // Texture coordinate deltas are normalized per axis, so without this a
  // stroke along the short screen axis would inject proportionally more
  // velocity than the same physical stroke along the long axis.
  private correctDeltaX(delta: number): number {
    const aspect = this.canvas.width / this.canvas.height
    return aspect < 1 ? delta * aspect : delta
  }

  private correctDeltaY(delta: number): number {
    const aspect = this.canvas.width / this.canvas.height
    return aspect > 1 ? delta / aspect : delta
  }

  private onPointerDown = (event: PointerEvent) => {
    this.demoActive = false
    this.canvas.setPointerCapture(event.pointerId)
    const { x, y } = this.pointerCoords(event)
    this.pointers.set(event.pointerId, {
      x,
      y,
      dx: 0,
      dy: 0,
      moved: false,
      color: generateColor(this.config.palette, this.time, 0),
    })
  }

  private onPointerMove = (event: PointerEvent) => {
    const pointer = this.pointers.get(event.pointerId)
    if (!pointer) return
    const { x, y } = this.pointerCoords(event)
    pointer.dx += this.correctDeltaX(x - pointer.x)
    pointer.dy += this.correctDeltaY(y - pointer.y)
    pointer.x = x
    pointer.y = y
    pointer.moved = pointer.moved || Math.abs(pointer.dx) > 1e-6 || Math.abs(pointer.dy) > 1e-6
  }

  private onPointerUp = (event: PointerEvent) => {
    this.pointers.delete(event.pointerId)
  }

  private applyInputs() {
    for (const pointer of this.pointers.values()) {
      if (!pointer.moved) continue
      const speed = Math.hypot(pointer.dx, pointer.dy)
      pointer.color = generateColor(this.config.palette, this.time, speed)
      this.splat(
        pointer.x,
        pointer.y,
        pointer.dx * this.config.splatForce,
        pointer.dy * this.config.splatForce,
        pointer.color,
      )
      pointer.dx = 0
      pointer.dy = 0
      pointer.moved = false
    }
  }

  private dropPointerDeltas() {
    for (const pointer of this.pointers.values()) {
      pointer.dx = 0
      pointer.dy = 0
      pointer.moved = false
    }
  }

  // Scripted intro: a virtual finger draws a gentle figure eight for the
  // first few seconds, then hands control to the real pointer.
  private updateDemo(dt: number) {
    if (!this.demoActive) return
    this.demoTime += dt
    if (this.demoTime > DEMO_DURATION) {
      this.demoActive = false
      this.demoPrev = null
      return
    }
    const t = this.demoTime
    const x = 0.5 + 0.3 * Math.sin(t * 2.1)
    const y = 0.5 + 0.22 * Math.sin(t * 4.2 + 1.3)
    if (this.demoPrev) {
      const dx = this.correctDeltaX(x - this.demoPrev.x)
      const dy = this.correctDeltaY(y - this.demoPrev.y)
      const speed = Math.hypot(dx, dy)
      if (speed > 1e-5) {
        // Dimmed compared to real strokes: the scripted finger splats every
        // frame in a small area, so full strength dye would blow out white.
        const color = generateColor(this.config.palette, this.time, speed)
        const dimmed: [number, number, number] = [color[0] * 0.15, color[1] * 0.15, color[2] * 0.15]
        this.splat(x, y, dx * this.config.splatForce * 0.7, dy * this.config.splatForce * 0.7, dimmed)
      }
    }
    this.demoPrev = { x, y }
  }

  // ---------------------------------------------------------------- solver

  private tick = () => {
    if (!this.running) return
    this.raf = requestAnimationFrame(this.tick)
    const now = performance.now()
    const dt = Math.min((now - this.lastTime) / 1000, 1 / 20)
    this.lastTime = now
    if (this.resizeCanvas()) this.initFramebuffers()
    if (!this.config.paused) {
      this.time += dt
      this.updateDemo(dt)
      this.applyInputs()
      if (dt > 0) this.step(dt)
    } else {
      this.dropPointerDeltas()
    }
    this.render()
  }

  private resizeCanvas(): boolean {
    // Device pixel ratio is capped at 2: beyond that the extra fill rate cost
    // is invisible on a fluid this soft.
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * dpr))
    const height = Math.max(1, Math.floor(this.canvas.clientHeight * dpr))
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
      return true
    }
    return false
  }

  private getResolution(base: number): { width: number; height: number } {
    const gl = this.gl
    let aspect = gl.drawingBufferWidth / gl.drawingBufferHeight
    if (aspect < 1) aspect = 1 / aspect
    const min = Math.round(base)
    const max = Math.round(base * aspect)
    const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    const landscape = gl.drawingBufferWidth > gl.drawingBufferHeight
    return {
      width: Math.min(landscape ? max : min, limit),
      height: Math.min(landscape ? min : max, limit),
    }
  }

  // Auto lower the dye resolution on very large framebuffers (4K class) to
  // keep fill rate, and therefore frame rate, in check.
  private effectiveDyeResolution(): number {
    const gl = this.gl
    const pixels = gl.drawingBufferWidth * gl.drawingBufferHeight
    let base = this.config.dyeResolution
    if (pixels > 2560 * 1440) base = Math.min(base, 768)
    return base
  }

  private blit(target: FBO | null, clear = false) {
    const gl = this.gl
    if (target == null) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    } else {
      gl.viewport(0, 0, target.width, target.height)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo)
    }
    if (clear) {
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    gl.bindVertexArray(this.quadVao)
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0)
    gl.bindVertexArray(null)
  }

  private correctRadius(radius: number): number {
    const aspect = this.canvas.width / this.canvas.height
    return aspect > 1 ? radius * aspect : radius
  }

  private splat(x: number, y: number, dx: number, dy: number, color: [number, number, number]) {
    const targets = this.targets
    if (!targets) return
    const gl = this.gl
    gl.disable(gl.BLEND)
    const u = this.splatProgram.uniforms
    this.splatProgram.bind()
    gl.uniform1i(u.uTarget, targets.velocity.read.attach(0))
    gl.uniform1f(u.uAspectRatio, this.canvas.width / this.canvas.height)
    gl.uniform2f(u.uPoint, x, y)
    gl.uniform3f(u.uColor, dx, dy, 0)
    gl.uniform1f(u.uRadius, this.correctRadius(this.config.splatRadius / 100))
    this.blit(targets.velocity.write)
    targets.velocity.swap()

    gl.uniform1i(u.uTarget, targets.dye.read.attach(0))
    gl.uniform3f(u.uColor, color[0], color[1], color[2])
    this.blit(targets.dye.write)
    targets.dye.swap()
  }

  // One full Stable Fluids step: advect velocity, diffuse, add vorticity
  // confinement, project to a divergence free field, then advect the dye.
  private step(dt: number) {
    const targets = this.targets
    if (!targets) return
    const gl = this.gl
    const { velocity, dye, pressure, divergence, curl, velocityTemp } = targets

    gl.disable(gl.BLEND)

    // 1. Advect the velocity field through itself.
    {
      const u = this.advectionProgram.uniforms
      this.advectionProgram.bind()
      gl.uniform2f(u.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      const velocityId = velocity.read.attach(0)
      gl.uniform1i(u.uVelocity, velocityId)
      gl.uniform1i(u.uSource, velocityId)
      gl.uniform1f(u.uDt, dt)
      gl.uniform1f(u.uDissipation, this.config.velocityDissipation)
      this.blit(velocity.write)
      velocity.swap()
    }

    // 2. Diffuse: implicit viscosity solve via Jacobi iterations. The
    //    right hand side must stay fixed, so the pre-diffusion velocity is
    //    copied aside first. Skipped entirely for inviscid fluid.
    if (this.config.viscosity > 0.001) {
      this.copyProgram.bind()
      gl.uniform1i(this.copyProgram.uniforms.uTexture, velocity.read.attach(0))
      this.blit(velocityTemp)

      const u = this.diffusionProgram.uniforms
      this.diffusionProgram.bind()
      gl.uniform2f(u.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      const alpha = 1 / (this.config.viscosity * dt)
      gl.uniform1f(u.uAlpha, alpha)
      gl.uniform1f(u.uRBeta, 1 / (4 + alpha))
      gl.uniform1i(u.uSource, velocityTemp.attach(1))
      for (let i = 0; i < DIFFUSION_ITERATIONS; i++) {
        gl.uniform1i(u.uVelocity, velocity.read.attach(0))
        this.blit(velocity.write)
        velocity.swap()
      }
    }

    // 3. Vorticity confinement: restore the small swirls that numerical
    //    diffusion killed.
    if (this.config.vorticityEnabled) {
      const cu = this.curlProgram.uniforms
      this.curlProgram.bind()
      gl.uniform2f(cu.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      gl.uniform1i(cu.uVelocity, velocity.read.attach(0))
      this.blit(curl)

      const vu = this.vorticityProgram.uniforms
      this.vorticityProgram.bind()
      gl.uniform2f(vu.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      gl.uniform1i(vu.uVelocity, velocity.read.attach(0))
      gl.uniform1i(vu.uCurl, curl.attach(1))
      gl.uniform1f(vu.uCurlStrength, this.config.vorticityStrength)
      gl.uniform1f(vu.uDt, dt)
      this.blit(velocity.write)
      velocity.swap()
    }

    // 4a. Compute the divergence of the velocity field.
    {
      const u = this.divergenceProgram.uniforms
      this.divergenceProgram.bind()
      gl.uniform2f(u.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      gl.uniform1i(u.uVelocity, velocity.read.attach(0))
      this.blit(divergence)
    }

    // 4b. Damp last frame's pressure so it warm starts the Jacobi solve.
    {
      const u = this.clearProgram.uniforms
      this.clearProgram.bind()
      gl.uniform1i(u.uTexture, pressure.read.attach(0))
      gl.uniform1f(u.uValue, PRESSURE_DAMPING)
      this.blit(pressure.write)
      pressure.swap()
    }

    // 4c. Solve the pressure Poisson equation with Jacobi iterations.
    {
      const u = this.pressureProgram.uniforms
      this.pressureProgram.bind()
      gl.uniform2f(u.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      gl.uniform1i(u.uDivergence, divergence.attach(0))
      for (let i = 0; i < this.config.pressureIterations; i++) {
        gl.uniform1i(u.uPressure, pressure.read.attach(1))
        this.blit(pressure.write)
        pressure.swap()
      }
    }

    // 4d. Subtract the pressure gradient: velocity is now divergence free.
    {
      const u = this.gradientSubtractProgram.uniforms
      this.gradientSubtractProgram.bind()
      gl.uniform2f(u.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      gl.uniform1i(u.uPressure, pressure.read.attach(0))
      gl.uniform1i(u.uVelocity, velocity.read.attach(1))
      this.blit(velocity.write)
      velocity.swap()
    }

    // 5. Advect the dye through the projected velocity field.
    {
      const u = this.advectionProgram.uniforms
      this.advectionProgram.bind()
      gl.uniform2f(u.texelSize, velocity.texelSizeX, velocity.texelSizeY)
      gl.uniform1i(u.uVelocity, velocity.read.attach(0))
      gl.uniform1i(u.uSource, dye.read.attach(1))
      gl.uniform1f(u.uDt, dt)
      gl.uniform1f(u.uDissipation, this.config.dyeDissipation)
      this.blit(dye.write)
      dye.swap()
    }
  }

  // --------------------------------------------------------------- render

  private render() {
    const targets = this.targets
    if (!targets) return
    const gl = this.gl

    if (this.config.bloomEnabled) {
      this.applyBloom(targets.dye.read, targets.bloom)
    }

    gl.disable(gl.BLEND)
    const u = this.displayProgram.uniforms
    this.displayProgram.bind()
    gl.uniform2f(u.texelSize, targets.dye.texelSizeX, targets.dye.texelSizeY)
    gl.uniform1i(u.uTexture, targets.dye.read.attach(0))
    gl.uniform1i(u.uBloom, (this.config.bloomEnabled ? targets.bloom : targets.dye.read).attach(1))
    gl.uniform1f(u.uBloomIntensity, this.config.bloomEnabled ? BLOOM_INTENSITY : 0)
    this.blit(null)

    if (this.config.showVectors) {
      this.drawVectors()
    }
  }

  private applyBloom(source: FBO, destination: FBO) {
    const targets = this.targets
    if (!targets || targets.bloomFramebuffers.length < 2) return
    const gl = this.gl
    let last: FBO = destination

    gl.disable(gl.BLEND)
    const knee = BLOOM_THRESHOLD * BLOOM_SOFT_KNEE + 0.0001
    const pu = this.bloomPrefilterProgram.uniforms
    this.bloomPrefilterProgram.bind()
    gl.uniform3f(pu.uCurve, BLOOM_THRESHOLD - knee, knee * 2, 0.25 / knee)
    gl.uniform1f(pu.uThreshold, BLOOM_THRESHOLD)
    gl.uniform1i(pu.uTexture, source.attach(0))
    this.blit(last)

    // Blur while walking down the resolution chain...
    const bu = this.bloomBlurProgram.uniforms
    this.bloomBlurProgram.bind()
    for (const dest of targets.bloomFramebuffers) {
      gl.uniform2f(bu.texelSize, last.texelSizeX, last.texelSizeY)
      gl.uniform1i(bu.uTexture, last.attach(0))
      this.blit(dest)
      last = dest
    }

    // ...then walk back up, blending additively to accumulate the glow.
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.enable(gl.BLEND)
    for (let i = targets.bloomFramebuffers.length - 2; i >= 0; i--) {
      const dest = targets.bloomFramebuffers[i]
      gl.uniform2f(bu.texelSize, last.texelSizeX, last.texelSizeY)
      gl.uniform1i(bu.uTexture, last.attach(0))
      this.blit(dest)
      last = dest
    }
    gl.disable(gl.BLEND)

    gl.uniform2f(bu.texelSize, last.texelSizeX, last.texelSizeY)
    gl.uniform1i(bu.uTexture, last.attach(0))
    this.blit(destination)
  }

  private drawVectors() {
    const targets = this.targets
    if (!targets) return
    const gl = this.gl
    const { velocity } = targets
    const gridWidth = Math.max(8, Math.floor(velocity.width / 2))
    const gridHeight = Math.max(8, Math.floor(velocity.height / 2))

    const u = this.vectorsProgram.uniforms
    this.vectorsProgram.bind()
    gl.uniform1i(u.uVelocity, velocity.read.attach(0))
    gl.uniform2f(u.uGrid, gridWidth, gridHeight)
    gl.uniform1f(u.uScale, 0.0005)
    gl.uniform1f(u.uMaxLen, 0.9 / gridHeight)

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    gl.bindVertexArray(this.emptyVao)
    gl.drawArrays(gl.LINES, 0, gridWidth * gridHeight * 2)
    gl.bindVertexArray(null)
    gl.disable(gl.BLEND)
  }
}
