import { effectiveGain, stemLabel, type Preset, type StemsState } from './stems'

type Props = {
  names: string[]
  stems: StemsState
  onChange: (name: string, change: Partial<StemsState[string]>) => void
  onPreset: (preset: Preset) => void
  separated: boolean
}

export function Mixer({ names, stems, onChange, onPreset, separated }: Props) {
  return (
    <section className="mixer">
      <header className="mixer-header">
        <h3>Pistes</h3>
        {separated && (
          <div className="presets">
            <button onClick={() => onPreset('backing')}>Backing track</button>
            <button onClick={() => onPreset('guitar-only')}>Guitare seule</button>
            <button onClick={() => onPreset('all')}>Tout</button>
          </div>
        )}
      </header>

      <ul className="stem-list">
        {names.map((name, i) => {
          const stem = stems[name]
          if (!stem) return null
          const audible = effectiveGain(stems, name) > 0
          return (
            <li key={name} className={`stem ${audible ? '' : 'silent'}`}>
              <button
                className={`stem-toggle ${stem.enabled ? 'on' : ''}`}
                onClick={() => onChange(name, { enabled: !stem.enabled })}
                title={`Activer ou couper (touche ${i + 1})`}
                aria-pressed={stem.enabled}
              >
                <span className="key">{i + 1}</span>
                {stemLabel(name)}
              </button>
              <button
                className={`solo ${stem.solo ? 'on' : ''}`}
                onClick={() => onChange(name, { solo: !stem.solo })}
                title="Solo : n'écouter que les pistes en solo"
                aria-pressed={stem.solo}
              >
                S
              </button>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={stem.volume}
                onChange={(e) => onChange(name, { volume: Number(e.target.value) })}
                onDoubleClick={() => onChange(name, { volume: 1 })}
                aria-label={`Volume ${stemLabel(name)}`}
                title="Double-clic : remettre à 100 %"
              />
              <span className="volume">{Math.round(stem.volume * 100)} %</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
