import { PALETTES, type PaletteName } from '../fluid/palettes'

interface PalettePickerProps {
  value: PaletteName
  onChange: (name: PaletteName) => void
}

export default function PalettePicker({ value, onChange }: PalettePickerProps) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {(Object.keys(PALETTES) as PaletteName[]).map(name => {
        const palette = PALETTES[name]
        const selected = name === value
        return (
          <button
            key={name}
            type="button"
            onClick={() => onChange(name)}
            className={`overflow-hidden rounded-lg border text-left transition ${
              selected
                ? 'border-cyan-400/80 ring-1 ring-cyan-400/60'
                : 'border-white/10 hover:border-white/30'
            }`}
          >
            <span
              className="block h-5 w-full"
              style={{ background: `linear-gradient(90deg, ${palette.stops.join(', ')})` }}
            />
            <span className="block px-2 py-1 text-[11px] text-white/70">{palette.label}</span>
          </button>
        )
      })}
    </div>
  )
}
