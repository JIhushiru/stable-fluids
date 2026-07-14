# Stable Fluids

Stir a living pool of glowing color with your mouse. This is an interactive 2D fluid simulation running entirely on the GPU in your browser: real fluid dynamics, persistent swirls, and bloom lit dye at 60fps, written in raw WebGL2 with no engine or wrapper library.

![Demo](docs/demo.gif)

> Placeholder: record a short GIF of the simulation and drop it at `docs/demo.gif`.

## The method

The solver implements Jos Stam's "Stable Fluids" (SIGGRAPH 1999) as a chain of fragment shader passes over ping-pong framebuffers. Every frame runs these steps in order:

1. Advect velocity: semi-Lagrangian backtrace of the velocity field through itself
2. Diffuse: implicit viscosity solve with Jacobi iterations (skipped at zero viscosity)
3. Vorticity confinement: optional force that restores small swirls
4. Compute divergence of the velocity field
5. Solve pressure: Jacobi iterations on the Poisson equation
6. Subtract the pressure gradient to make the field divergence free
7. Advect dye through the resulting velocity field

The semi-Lagrangian step is unconditionally stable, which is what lets the simulation take large time steps without blowing up. A deeper walkthrough of the math and the GPU mapping lives in [docs/CONCEPTS.md](docs/CONCEPTS.md).

## Controls

- Drag anywhere to stir. Fast flicks create turbulent swirls that fade naturally
- Sliders: viscosity, velocity dissipation, dye dissipation, pressure iterations, splat radius
- Toggles: vorticity confinement, bloom, velocity vector overlay
- Palettes: Sunset, Neon, Ink in water, Fire
- Buttons: pause, reset, randomize, save PNG

## Tech

- Vite + React + TypeScript, Tailwind CSS for the control panel
- Raw WebGL2: half float textures via `EXT_color_buffer_float` (with an `EXT_color_buffer_half_float` fallback), ping-pong framebuffers, every solver stage as a fragment shader
- React owns the UI and configuration; a standalone `FluidSimulation` class owns the render loop and all GL resources, and is fully disposed on unmount

## Local development

```bash
npm install
npm run dev      # start the dev server
npm run build    # type check and build for production
npm run preview  # serve the production build locally
```

Requires Node 18 or newer and a browser with WebGL2 support.

## Deploying to Vercel

Push this repository to GitHub, then import it on Vercel. The Vite preset is detected automatically: no configuration needed, one click and it is live.
