import type { PaletteName } from './palettes'

export interface FluidConfig {
  // Base resolution of the velocity and pressure grids (shorter screen axis).
  simResolution: number
  // Base resolution of the dye texture. Higher looks crisper, costs fill rate.
  dyeResolution: number
  // Kinematic viscosity. Zero skips the diffusion solve entirely.
  viscosity: number
  // How quickly motion fades, per second.
  velocityDissipation: number
  // How quickly color fades, per second.
  dyeDissipation: number
  // Jacobi iterations for the pressure solve. Quality versus speed knob.
  pressureIterations: number
  // Size of injected splats, as a percentage-like slider value.
  splatRadius: number
  // How strongly a drag stroke pushes the fluid.
  splatForce: number
  vorticityEnabled: boolean
  vorticityStrength: number
  bloomEnabled: boolean
  showVectors: boolean
  paused: boolean
  palette: PaletteName
}

export const defaultConfig: FluidConfig = {
  simResolution: 160,
  dyeResolution: 1024,
  viscosity: 0,
  velocityDissipation: 0.2,
  dyeDissipation: 1,
  pressureIterations: 24,
  splatRadius: 0.25,
  splatForce: 5500,
  vorticityEnabled: true,
  vorticityStrength: 25,
  bloomEnabled: true,
  showVectors: false,
  paused: false,
  palette: 'sunset',
}
