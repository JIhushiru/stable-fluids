// Thin, dependency free helpers over raw WebGL2: context and extension setup,
// shader program compilation with cached uniform locations, and single or
// double buffered (ping-pong) framebuffer objects.

export interface TextureFormat {
  internalFormat: number
  format: number
}

export interface GLExtensions {
  halfFloatTexType: number
  formatRGBA: TextureFormat
  formatRG: TextureFormat
  formatR: TextureFormat
}

export function createGLContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    depth: false,
    stencil: false,
    antialias: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  })
  if (!gl) {
    throw new Error('WebGL2 is not supported by this browser or device.')
  }
  return gl
}

export function getExtensions(gl: WebGL2RenderingContext): GLExtensions {
  // EXT_color_buffer_float enables rendering into both full float and half
  // float textures. Where it is missing we fall back to half float only via
  // EXT_color_buffer_half_float. Either way the solver standardizes on the
  // RGBA16F family: half float is filterable in core WebGL2, renderable with
  // either extension, uses half the bandwidth of full float, and has plenty
  // of precision for this simulation.
  const floatColor = gl.getExtension('EXT_color_buffer_float')
  const halfFloatColor = floatColor ? null : gl.getExtension('EXT_color_buffer_half_float')
  if (!floatColor && !halfFloatColor) {
    throw new Error('Floating point render targets are not supported on this device.')
  }

  const type = gl.HALF_FLOAT
  const formatRGBA = getSupportedFormat(gl, gl.RGBA16F, gl.RGBA, type)
  const formatRG = getSupportedFormat(gl, gl.RG16F, gl.RG, type)
  const formatR = getSupportedFormat(gl, gl.R16F, gl.RED, type)
  if (!formatRGBA || !formatRG || !formatR) {
    throw new Error('No renderable half float texture format was found on this device.')
  }

  return { halfFloatTexType: type, formatRGBA, formatRG, formatR }
}

// Some drivers cannot render into one or two channel float textures even with
// the extension present, so fall back to wider formats until one works.
function getSupportedFormat(
  gl: WebGL2RenderingContext,
  internalFormat: number,
  format: number,
  type: number,
): TextureFormat | null {
  if (!supportsRenderTextureFormat(gl, internalFormat, format, type)) {
    switch (internalFormat) {
      case gl.R16F:
        return getSupportedFormat(gl, gl.RG16F, gl.RG, type)
      case gl.RG16F:
        return getSupportedFormat(gl, gl.RGBA16F, gl.RGBA, type)
      default:
        return null
    }
  }
  return { internalFormat, format }
}

function supportsRenderTextureFormat(
  gl: WebGL2RenderingContext,
  internalFormat: number,
  format: number,
  type: number,
): boolean {
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null)

  const fbo = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE

  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.deleteFramebuffer(fbo)
  gl.deleteTexture(texture)
  return complete
}

export function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('Failed to create shader.')
  gl.shaderSource(shader, source.trim())
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`Shader compile error: ${info}`)
  }
  return shader
}

export class Program {
  readonly program: WebGLProgram
  readonly uniforms: Record<string, WebGLUniformLocation> = {}
  private gl: WebGL2RenderingContext

  constructor(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string) {
    this.gl = gl
    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource)
    const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource)
    const program = gl.createProgram()
    if (!program) throw new Error('Failed to create program.')
    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)
    gl.deleteShader(vertexShader)
    gl.deleteShader(fragmentShader)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program)
      gl.deleteProgram(program)
      throw new Error(`Program link error: ${info}`)
    }
    this.program = program

    const uniformCount = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < uniformCount; i++) {
      const info = gl.getActiveUniform(program, i)
      if (!info) continue
      const location = gl.getUniformLocation(program, info.name)
      if (location) this.uniforms[info.name] = location
    }
  }

  bind() {
    this.gl.useProgram(this.program)
  }

  dispose() {
    this.gl.deleteProgram(this.program)
  }
}

export interface FBO {
  texture: WebGLTexture
  fbo: WebGLFramebuffer
  width: number
  height: number
  texelSizeX: number
  texelSizeY: number
  attach(id: number): number
}

export function createFBO(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  format: number,
  type: number,
  filter: number,
): FBO {
  const texture = gl.createTexture()
  if (!texture) throw new Error('Failed to create texture.')
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null)

  const fbo = gl.createFramebuffer()
  if (!fbo) throw new Error('Failed to create framebuffer.')
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  gl.viewport(0, 0, width, height)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)

  return {
    texture,
    fbo,
    width,
    height,
    texelSizeX: 1 / width,
    texelSizeY: 1 / height,
    attach(id: number) {
      gl.activeTexture(gl.TEXTURE0 + id)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      return id
    },
  }
}

export interface DoubleFBO {
  width: number
  height: number
  texelSizeX: number
  texelSizeY: number
  read: FBO
  write: FBO
  swap(): void
}

export function createDoubleFBO(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  format: number,
  type: number,
  filter: number,
): DoubleFBO {
  let fbo1 = createFBO(gl, width, height, internalFormat, format, type, filter)
  let fbo2 = createFBO(gl, width, height, internalFormat, format, type, filter)
  return {
    width,
    height,
    texelSizeX: 1 / width,
    texelSizeY: 1 / height,
    get read() {
      return fbo1
    },
    set read(value) {
      fbo1 = value
    },
    get write() {
      return fbo2
    },
    set write(value) {
      fbo2 = value
    },
    swap() {
      const temp = fbo1
      fbo1 = fbo2
      fbo2 = temp
    },
  }
}

export function destroyFBO(gl: WebGL2RenderingContext, target: FBO) {
  gl.deleteTexture(target.texture)
  gl.deleteFramebuffer(target.fbo)
}

export function destroyDoubleFBO(gl: WebGL2RenderingContext, target: DoubleFBO) {
  destroyFBO(gl, target.read)
  destroyFBO(gl, target.write)
}
