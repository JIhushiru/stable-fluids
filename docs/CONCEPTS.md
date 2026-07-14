# Concepts

This document walks through the ideas behind the simulation: the fluid dynamics, the numerical method, and how it all maps onto the GPU.

## The Navier-Stokes equations

Incompressible fluid flow is described by the Navier-Stokes equations:

```
du/dt = -(u . grad)u + nu * laplacian(u) + f
div(u) = 0
```

where `u` is the velocity field, `nu` the kinematic viscosity, and `f` external forces. The terms read, in order: advection (the fluid carries its own velocity along), diffusion (viscosity smears velocity out), and forcing (here, mouse splats). The second equation is the incompressibility constraint: the fluid neither compresses nor expands, so the velocity field must stay divergence free.

Solving these directly with explicit integration explodes the moment the time step or velocity gets large. Jos Stam's "Stable Fluids" (SIGGRAPH 1999) reformulated each term so that the solver is stable for any time step, which is exactly what an interactive toy needs.

## Operator splitting

Instead of solving everything at once, each frame applies the terms one after another, each starting from the previous result:

```
advect -> diffuse -> add forces -> project
```

Each stage is simple on its own, and the final projection step re-imposes incompressibility on whatever the earlier stages produced.

## Semi-Lagrangian advection

Naive advection ("push each cell's value forward along its velocity") is unstable. Stam's method flips the direction: for each grid cell, trace the velocity backwards in time and ask "what fluid lands here?"

```
q_new(x) = q_old(x - dt * u(x))
```

The backtraced position almost never lands exactly on a cell center, so the value is bilinearly interpolated from the four surrounding cells. On the GPU that interpolation is free: it is exactly what hardware linear texture filtering does. Because the new value is always an interpolation of existing values, it can never exceed them, and the scheme is unconditionally stable. The price is numerical diffusion: the interpolation acts like a small blur, which is why vorticity confinement exists (below).

Both the velocity field itself and the dye are advected this way.

## Diffusion and viscosity

Viscosity makes velocity spread out to its neighbors. The explicit form (`u += nu * dt * laplacian(u)`) is unstable for large `nu * dt`, so Stam solves the implicit form instead:

```
(I - nu * dt * laplacian) u_new = u_old
```

This is a sparse linear system. The solver here uses Jacobi iteration: every cell repeatedly replaces itself with a weighted average of its four neighbors plus the original right hand side value,

```
u_next = (u_L + u_R + u_B + u_T + alpha * u_orig) / (4 + alpha),  alpha = 1 / (nu * dt)
```

using grid units where the cell spacing is 1. A handful of iterations is enough for a visually convincing result. At zero viscosity the whole stage is skipped.

## Projection: making the field divergence free

After advection and forces, the velocity field generally violates `div(u) = 0`. The Helmholtz-Hodge decomposition says any vector field splits into a divergence free part plus the gradient of a scalar field. So the fix is:

1. Compute the divergence of the current velocity field
2. Find the pressure `p` that satisfies the Poisson equation `laplacian(p) = div(u)`
3. Subtract `grad(p)` from the velocity; what remains is divergence free

Step 2 is again a sparse linear system solved with Jacobi iterations:

```
p_next = (p_L + p_R + p_B + p_T - div) / 4
```

More iterations give a more accurate solve. Too few leaves visible compressibility artifacts (dye bunches up instead of swirling), which is why the iteration count is exposed as a quality versus speed slider. The pressure texture is not cleared between frames, only damped: last frame's solution is an excellent initial guess and makes each iteration count for more.

This projection step is what turns "colors smearing around" into actual swirling, incompressible flow.

## Boundaries

The simulation treats the window edges as solid walls. Texture sampling is clamped at the edges, and the divergence pass mirrors the velocity at the boundary so flow into a wall is cancelled. This gives a stable no-through boundary without a dedicated boundary pass.

## Vorticity confinement

Semi-Lagrangian advection and coarse grids destroy small scale rotation; untreated, the fluid goes soupy fast. Vorticity confinement (Fedkiw et al. 2001) counteracts this:

1. Compute the curl (scalar vorticity) of the velocity field
2. Find the gradient of its magnitude, which points toward the centers of swirls
3. Apply a force perpendicular to that gradient, scaled by the local curl

The effect is that existing swirls get spun back up instead of dissolving, giving the flow its lively, turbulent character. The strength is a toggle in the UI.

## Dye versus velocity

What you see is not the velocity field: it is a separate dye texture that is advected by the velocity field and fades with its own dissipation rate. The two live at different resolutions:

- Velocity, pressure, divergence, curl: a coarse grid (about 160 cells on the short axis). Fluid motion is smooth and low frequency, so this is plenty
- Dye: a fine grid (up to 1024), because color edges are what the eye actually sees

This split is the main performance trick: the expensive Jacobi iterations run on the small grid while only simple advection touches the big one.

## GPU mapping

Every field is a texture; every solver stage is a fragment shader drawing a fullscreen quad into a framebuffer:

- Textures use half float formats (RGBA16F, RG16F, R16F). Half floats are filterable in core WebGL2 and renderable with `EXT_color_buffer_float` (or `EXT_color_buffer_half_float` as fallback), and have plenty of precision for this use
- A pass cannot read and write the same texture, so read/write pairs are ping-ponged: render into the write texture, then swap the roles. Velocity, dye, and pressure all use double buffers
- Neighbor offsets for the finite difference stencils are precomputed in the vertex shader as varyings, so the fragment shaders just sample
- On resize, new targets are allocated at the new aspect ratio and the old contents are blitted across so the fluid survives the resize

## Rendering extras

- Shading: a normal is faked from the dye brightness gradient and lit from the front, which gives the smoke a soft embossed look
- Bloom: bright regions are extracted with a soft threshold curve, blurred down and back up a chain of half resolution buffers with additive blending, then composited over the image. This is what makes the neon palettes glow
- Velocity vectors: a debug overlay drawing one line per grid cell region, generated entirely in the vertex shader from `gl_VertexID` by sampling the velocity texture, with no vertex buffer at all

## Stability and tuning

- The frame time step is clamped (at most 1/20 s) so a background tab does not come back with one giant unstable step
- Dissipation is applied as `1 / (1 + k * dt)` rather than `pow(k, dt)`, cheap and frame rate independent
- Splat force scales the pointer drag delta, so flick speed directly becomes fluid momentum
- The device pixel ratio is capped at 2 and the dye resolution is lowered automatically on 4K class framebuffers to protect the frame rate

## References

- Jos Stam, "Stable Fluids", SIGGRAPH 1999
- Jos Stam, "Real-Time Fluid Dynamics for Games", GDC 2003
- Mark Harris, "Fast Fluid Dynamics Simulation on the GPU", GPU Gems chapter 38, 2004
- Ronald Fedkiw, Jos Stam, Henrik Wann Jensen, "Visual Simulation of Smoke", SIGGRAPH 2001 (vorticity confinement)
