// All solver and rendering passes as GLSL ES 3.00 shaders. Every fragment
// pass shares the same fullscreen quad vertex shader, which precomputes the
// four neighbor texture coordinates used by the finite difference stencils.

export const baseVertexShader = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aPosition;

uniform vec2 texelSize;

out vec2 vUv;
out vec2 vL;
out vec2 vR;
out vec2 vT;
out vec2 vB;

void main () {
    vUv = aPosition * 0.5 + 0.5;
    vL = vUv - vec2(texelSize.x, 0.0);
    vR = vUv + vec2(texelSize.x, 0.0);
    vT = vUv + vec2(0.0, texelSize.y);
    vB = vUv - vec2(0.0, texelSize.y);
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

export const copyShader = `#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uTexture;
out vec4 fragColor;

void main () {
    fragColor = texture(uTexture, vUv);
}
`

// Multiplies the whole texture by a scalar. Used to damp pressure between
// frames so the previous solution acts as a warm start for the Jacobi solve.
export const clearShader = `#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uTexture;
uniform float uValue;
out vec4 fragColor;

void main () {
    fragColor = uValue * texture(uTexture, vUv);
}
`

// Adds a Gaussian blob of uColor around uPoint. The same pass injects
// velocity (color = force vector) and dye (color = actual color).
export const splatShader = `#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uTarget;
uniform float uAspectRatio;
uniform vec3 uColor;
uniform vec2 uPoint;
uniform float uRadius;
out vec4 fragColor;

void main () {
    vec2 p = vUv - uPoint;
    p.x *= uAspectRatio;
    vec3 splat = exp(-dot(p, p) / uRadius) * uColor;
    vec3 base = texture(uTarget, vUv).xyz;
    fragColor = vec4(base + splat, 1.0);
}
`

// Semi-Lagrangian advection: instead of pushing quantities forward (which is
// unstable), trace the velocity field backwards in time and sample the source
// there. Hardware linear filtering provides the bilinear interpolation.
export const advectionShader = `#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uVelocity;
uniform highp sampler2D uSource;
uniform vec2 texelSize;
uniform float uDt;
uniform float uDissipation;
out vec4 fragColor;

void main () {
    vec2 coord = vUv - uDt * texture(uVelocity, vUv).xy * texelSize;
    vec4 result = texture(uSource, coord);
    float decay = 1.0 + uDissipation * uDt;
    fragColor = result / decay;
}
`

// One Jacobi iteration of the implicit viscous diffusion solve:
// (I - nu * dt * Laplacian) u_new = u_old
export const diffusionShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uVelocity;
uniform highp sampler2D uSource;
uniform float uAlpha;
uniform float uRBeta;
out vec4 fragColor;

void main () {
    vec2 L = texture(uVelocity, vL).xy;
    vec2 R = texture(uVelocity, vR).xy;
    vec2 T = texture(uVelocity, vT).xy;
    vec2 B = texture(uVelocity, vB).xy;
    vec2 b = texture(uSource, vUv).xy;
    vec2 result = (L + R + B + T + uAlpha * b) * uRBeta;
    fragColor = vec4(result, 0.0, 1.0);
}
`

export const divergenceShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uVelocity;
out vec4 fragColor;

void main () {
    float L = texture(uVelocity, vL).x;
    float R = texture(uVelocity, vR).x;
    float T = texture(uVelocity, vT).y;
    float B = texture(uVelocity, vB).y;

    // Solid walls: the neighbor beyond the edge mirrors the center velocity,
    // so flow into the wall is cancelled.
    vec2 C = texture(uVelocity, vUv).xy;
    if (vL.x < 0.0) { L = -C.x; }
    if (vR.x > 1.0) { R = -C.x; }
    if (vT.y > 1.0) { T = -C.y; }
    if (vB.y < 0.0) { B = -C.y; }

    float div = 0.5 * (R - L + T - B);
    fragColor = vec4(div, 0.0, 0.0, 1.0);
}
`

// One Jacobi iteration on the pressure Poisson equation:
// Laplacian(p) = divergence
export const pressureShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uPressure;
uniform highp sampler2D uDivergence;
out vec4 fragColor;

void main () {
    float L = texture(uPressure, vL).x;
    float R = texture(uPressure, vR).x;
    float T = texture(uPressure, vT).x;
    float B = texture(uPressure, vB).x;
    float divergence = texture(uDivergence, vUv).x;
    float pressure = (L + R + B + T - divergence) * 0.25;
    fragColor = vec4(pressure, 0.0, 0.0, 1.0);
}
`

// Subtracting the pressure gradient projects the velocity field onto its
// divergence free component (Helmholtz-Hodge decomposition).
export const gradientSubtractShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uPressure;
uniform highp sampler2D uVelocity;
out vec4 fragColor;

void main () {
    float L = texture(uPressure, vL).x;
    float R = texture(uPressure, vR).x;
    float T = texture(uPressure, vT).x;
    float B = texture(uPressure, vB).x;
    vec2 velocity = texture(uVelocity, vUv).xy;
    velocity -= 0.5 * vec2(R - L, T - B);
    fragColor = vec4(velocity, 0.0, 1.0);
}
`

export const curlShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uVelocity;
out vec4 fragColor;

void main () {
    float L = texture(uVelocity, vL).y;
    float R = texture(uVelocity, vR).y;
    float T = texture(uVelocity, vT).x;
    float B = texture(uVelocity, vB).x;
    float vorticity = R - L - T + B;
    fragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}
`

// Vorticity confinement: numerical diffusion smears out small swirls, so we
// measure the local rotation (curl) and push velocity back into it.
export const vorticityShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uVelocity;
uniform highp sampler2D uCurl;
uniform float uCurlStrength;
uniform float uDt;
out vec4 fragColor;

void main () {
    float L = texture(uCurl, vL).x;
    float R = texture(uCurl, vR).x;
    float T = texture(uCurl, vT).x;
    float B = texture(uCurl, vB).x;
    float C = texture(uCurl, vUv).x;

    vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
    force /= length(force) + 0.0001;
    force *= uCurlStrength * C;
    force.y *= -1.0;

    vec2 velocity = texture(uVelocity, vUv).xy;
    velocity += force * uDt;
    velocity = clamp(velocity, vec2(-1000.0), vec2(1000.0));
    fragColor = vec4(velocity, 0.0, 1.0);
}
`

// Bloom pass 1: keep only pixels above a soft brightness threshold.
export const bloomPrefilterShader = `#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uTexture;
uniform vec3 uCurve;
uniform float uThreshold;
out vec4 fragColor;

void main () {
    vec3 c = texture(uTexture, vUv).rgb;
    float br = max(c.r, max(c.g, c.b));
    float rq = clamp(br - uCurve.x, 0.0, uCurve.y);
    rq = uCurve.z * rq * rq;
    c *= max(rq, br - uThreshold) / max(br, 0.0001);
    fragColor = vec4(c, 0.0);
}
`

// Bloom pass 2: cheap 4 tap tent blur, run down and back up a mip chain.
export const bloomBlurShader = `#version 300 es
precision highp float;

in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uTexture;
out vec4 fragColor;

void main () {
    vec4 sum = vec4(0.0);
    sum += texture(uTexture, vL);
    sum += texture(uTexture, vR);
    sum += texture(uTexture, vT);
    sum += texture(uTexture, vB);
    fragColor = sum * 0.25;
}
`

export const displayShader = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform highp sampler2D uTexture;
uniform highp sampler2D uBloom;
uniform vec2 texelSize;
uniform float uBloomIntensity;
out vec4 fragColor;

void main () {
    vec3 c = texture(uTexture, vUv).rgb;

    // Gradient based shading gives the dye a soft, embossed 3D look.
    vec3 lc = texture(uTexture, vL).rgb;
    vec3 rc = texture(uTexture, vR).rgb;
    vec3 tc = texture(uTexture, vT).rgb;
    vec3 bc = texture(uTexture, vB).rgb;
    float dx = length(rc) - length(lc);
    float dy = length(tc) - length(bc);
    vec3 n = normalize(vec3(dx, dy, length(texelSize)));
    float diffuse = clamp(dot(n, vec3(0.0, 0.0, 1.0)) + 0.7, 0.7, 1.0);
    c *= diffuse;

    // Additive bloom, gamma adjusted so the glow stays soft.
    vec3 bloom = texture(uBloom, vUv).rgb * uBloomIntensity;
    bloom = pow(bloom, vec3(1.0 / 2.2));
    c += bloom;

    // A pinch of noise hides banding in the dark gradients.
    float noise = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
    c += (noise - 0.5) / 255.0;

    fragColor = vec4(c, 1.0);
}
`

// Velocity vector overlay. No vertex buffer: each line is generated from
// gl_VertexID and samples the velocity texture in the vertex shader.
export const vectorsVertexShader = `#version 300 es
precision highp float;

uniform highp sampler2D uVelocity;
uniform vec2 uGrid;
uniform float uScale;
uniform float uMaxLen;

out float vMag;

void main () {
    int arrow = gl_VertexID / 2;
    int vert = gl_VertexID - arrow * 2;
    float gx = mod(float(arrow), uGrid.x);
    float gy = floor(float(arrow) / uGrid.x);
    vec2 uv = (vec2(gx, gy) + 0.5) / uGrid;

    vec2 vel = textureLod(uVelocity, uv, 0.0).xy;
    float mag = length(vel);
    vMag = mag;
    vec2 dir = mag > 0.0001 ? vel / mag : vec2(0.0);
    float len = min(mag * uScale, uMaxLen);

    vec2 pos = uv;
    if (vert == 1) {
        pos += dir * len;
    }
    gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`

export const vectorsFragmentShader = `#version 300 es
precision highp float;

in float vMag;
out vec4 fragColor;

void main () {
    float alpha = clamp(vMag * 0.004, 0.0, 0.5) + 0.1;
    fragColor = vec4(0.65, 0.85, 1.0, alpha);
}
`
