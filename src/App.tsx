import { useCallback, useEffect, useRef, useState } from 'react'
import ControlPanel from './components/ControlPanel'
import { defaultConfig, type FluidConfig } from './fluid/config'
import { FluidSimulation } from './fluid/FluidSimulation'

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const simRef = useRef<FluidSimulation | null>(null)
  const [config, setConfig] = useState<FluidConfig>(defaultConfig)
  const [hintVisible, setHintVisible] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let sim: FluidSimulation | null = null
    try {
      sim = new FluidSimulation(canvas, defaultConfig)
      sim.start()
      simRef.current = sim
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    return () => {
      sim?.dispose()
      simRef.current = null
    }
  }, [])

  // Config lives in React state; the simulation receives patches without
  // ever being recreated.
  useEffect(() => {
    simRef.current?.setConfig(config)
  }, [config])

  const updateConfig = useCallback((patch: Partial<FluidConfig>) => {
    setConfig(current => ({ ...current, ...patch }))
  }, [])

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-[#05060a]"
      onPointerDown={() => setHintVisible(false)}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />

      <div className="pointer-events-none absolute bottom-4 left-4">
        <p className="text-sm font-semibold tracking-wide text-white/70">Stable Fluids</p>
        <p className="text-xs text-white/40">A GPU fluid toy after Jos Stam</p>
      </div>

      <div
        className={`pointer-events-none absolute inset-x-0 bottom-20 flex justify-center transition-opacity duration-1000 ${
          hintVisible && !error ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span className="animate-pulse rounded-full border border-white/10 bg-black/40 px-5 py-2 text-xs uppercase tracking-[0.35em] text-white/70 backdrop-blur">
          drag to stir
        </span>
      </div>

      {error ? (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="max-w-md rounded-2xl border border-white/10 bg-zinc-950/90 p-6 text-center text-white">
            <h1 className="mb-2 text-lg font-semibold">Unable to start the simulation</h1>
            <p className="text-sm text-white/60">{error}</p>
            <p className="mt-3 text-xs text-white/40">
              This toy needs WebGL2 with floating point render targets. Try a recent Chrome,
              Firefox, Safari, or Edge with hardware acceleration enabled.
            </p>
          </div>
        </div>
      ) : (
        <ControlPanel
          config={config}
          onChange={updateConfig}
          onReset={() => simRef.current?.reset()}
          onRandomize={() => simRef.current?.randomSplats()}
          onExport={() => simRef.current?.exportPNG()}
        />
      )}
    </div>
  )
}
