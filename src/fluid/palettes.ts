export interface Palette {
  label: string
  stops: string[]
  gain: number
}

export const PALETTES: Record<'sunset' | 'neon' | 'ink' | 'fire', Palette> = {
  sunset: {
    label: 'Sunset',
    stops: ['#2b1055', '#7b2d8e', '#e84393', '#ff7e47', '#ffc75f'],
    gain: 0.5,
  },
  neon: {
    label: 'Neon',
    stops: ['#00eaff', '#ff2bd6', '#8cff32', '#ffe600', '#8a5cff'],
    gain: 0.55,
  },
  ink: {
    label: 'Ink in water',
    stops: ['#dfe9f5', '#93a9cf', '#5b6db1', '#2c3168', '#8fa3d9'],
    gain: 0.42,
  },
  fire: {
    label: 'Fire',
    stops: ['#4a0500', '#a11212', '#ff4d00', '#ffa724', '#fff3c4'],
    gain: 0.55,
  },
}

export type PaletteName = keyof typeof PALETTES

function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

// Samples the palette gradient at a position that drifts with time and gets
// pushed forward by drag speed, so slow strokes shift hue gradually while
// fast flicks jump to a new part of the ramp. Speed also boosts brightness.
export function generateColor(name: PaletteName, time: number, speed: number): [number, number, number] {
  const palette = PALETTES[name]
  const stops = palette.stops
  const pos = (((time * 0.11 + Math.min(speed * 12, 1.5)) % 1) + 1) % 1
  const scaled = pos * stops.length
  const index = Math.floor(scaled)
  const t = scaled - index
  const a = hexToRgb(stops[index % stops.length])
  const b = hexToRgb(stops[(index + 1) % stops.length])
  const gain = palette.gain * (0.75 + Math.min(speed * 30, 1) * 0.55)
  return [lerp(a[0], b[0], t) * gain, lerp(a[1], b[1], t) * gain, lerp(a[2], b[2], t) * gain]
}
