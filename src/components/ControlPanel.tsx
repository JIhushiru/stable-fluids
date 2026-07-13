import { useState, type ReactNode } from 'react'
import type { FluidConfig } from '../fluid/config'
import PalettePicker from './PalettePicker'
import Slider from './Slider'
import Toggle from './Toggle'

interface ControlPanelProps {
  config: FluidConfig
  onChange: (patch: Partial<FluidConfig>) => void
  onReset: () => void
  onRandomize: () => void
  onExport: () => void
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-[11px] font-semibold uppercase tracking-widest text-white/40">{children}</h3>
}

function ActionButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/15 active:scale-95"
    >
      {children}
    </button>
  )
}

export default function ControlPanel({ config, onChange, onReset, onRandomize, onExport }: ControlPanelProps) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768)

  return (
    <div className="absolute top-3 right-3 z-10 w-72 max-w-[calc(100vw-1.5rem)] select-none text-white">
      <div className="rounded-2xl border border-white/10 bg-zinc-950/70 shadow-2xl backdrop-blur-xl">
        <button
          type="button"
          className="flex w-full items-center justify-between px-4 py-3"
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
        >
          <span className="text-sm font-semibold tracking-wide">Fluid controls</span>
          <svg
            className={`h-4 w-4 text-white/50 transition-transform ${open ? '' : 'rotate-180'}`}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 10l4-4 4 4" />
          </svg>
        </button>

        {open && (
          <div className="max-h-[calc(100vh-6rem)] space-y-5 overflow-y-auto px-4 pb-4">
            <section className="space-y-3">
              <SectionTitle>Simulation</SectionTitle>
              <Slider
                label="Viscosity"
                value={config.viscosity}
                min={0}
                max={50}
                step={0.1}
                onChange={viscosity => onChange({ viscosity })}
                format={value => value.toFixed(1)}
              />
              <Slider
                label="Velocity dissipation"
                value={config.velocityDissipation}
                min={0}
                max={4}
                step={0.01}
                onChange={velocityDissipation => onChange({ velocityDissipation })}
                format={value => value.toFixed(2)}
              />
              <Slider
                label="Dye dissipation"
                value={config.dyeDissipation}
                min={0}
                max={4}
                step={0.01}
                onChange={dyeDissipation => onChange({ dyeDissipation })}
                format={value => value.toFixed(2)}
              />
              <Slider
                label="Pressure iterations"
                value={config.pressureIterations}
                min={4}
                max={64}
                step={1}
                onChange={pressureIterations => onChange({ pressureIterations })}
              />
              <Slider
                label="Splat radius"
                value={config.splatRadius}
                min={0.05}
                max={1}
                step={0.01}
                onChange={splatRadius => onChange({ splatRadius })}
                format={value => value.toFixed(2)}
              />
            </section>

            <section className="space-y-3">
              <SectionTitle>Rendering</SectionTitle>
              <Toggle
                label="Vorticity confinement"
                checked={config.vorticityEnabled}
                onChange={vorticityEnabled => onChange({ vorticityEnabled })}
              />
              <Toggle
                label="Bloom"
                checked={config.bloomEnabled}
                onChange={bloomEnabled => onChange({ bloomEnabled })}
              />
              <Toggle
                label="Velocity vectors"
                checked={config.showVectors}
                onChange={showVectors => onChange({ showVectors })}
              />
            </section>

            <section className="space-y-3">
              <SectionTitle>Palette</SectionTitle>
              <PalettePicker value={config.palette} onChange={palette => onChange({ palette })} />
            </section>

            <section className="grid grid-cols-2 gap-2">
              <ActionButton onClick={() => onChange({ paused: !config.paused })}>
                {config.paused ? 'Resume' : 'Pause'}
              </ActionButton>
              <ActionButton onClick={onReset}>Reset</ActionButton>
              <ActionButton onClick={onRandomize}>Randomize</ActionButton>
              <ActionButton onClick={onExport}>Save PNG</ActionButton>
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
