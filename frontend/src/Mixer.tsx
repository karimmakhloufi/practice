import type { ReactNode } from 'react'
import { formatTime } from './format'
import { effectiveGain, stemLabel, type StemsState } from './stems'

/** withDrums : le métronome continue quand la batterie joue (sinon il s'arrête à son arrivée). */
export type MetronomeSettings = { enabled: boolean; volume: number; withDrums: boolean }

type Props = {
  names: string[]
  stems: StemsState
  onChange: (name: string, change: Partial<StemsState[string]>) => void
  metronome: MetronomeSettings
  /** Le métronome a besoin d'un tempo. */
  metronomeAvailable: boolean
  onMetronomeChange: (change: Partial<MetronomeSettings>) => void
  /** Arrivée de la batterie (s), où le métronome peut s'arrêter ; null : inconnue, tout le morceau. */
  drumsStart: number | null
  /** Affiché sous le titre : état de la séparation des pistes, tant qu'elle n'est pas finie. */
  children?: ReactNode
}

export function Mixer({
  names,
  stems,
  onChange,
  metronome,
  metronomeAvailable,
  onMetronomeChange,
  drumsStart,
  children,
}: Props) {
  const metronomeOn = metronome.enabled && metronomeAvailable
  const metronomeSpan =
    drumsStart === null
      ? 'pendant tout le morceau (arrivée de la batterie inconnue : pistes non séparées ou sans batterie)'
      : metronome.withDrums
        ? 'pendant tout le morceau, batterie comprise'
        : `jusqu'à l'arrivée de la batterie (${formatTime(drumsStart)})`
  return (
    <section className="mixer">
      <h3>Pistes</h3>
      {children}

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

        <li className={`stem metronome ${metronomeOn && metronome.volume > 0 ? '' : 'silent'}`}>
          <button
            className={`stem-toggle ${metronomeOn ? 'on' : ''}`}
            onClick={() => onMetronomeChange({ enabled: !metronome.enabled })}
            disabled={!metronomeAvailable}
            title={
              metronomeAvailable
                ? `Clic sur chaque temps ${metronomeSpan} (touche M). Le solo ne le coupe pas.`
                : 'Il faut un tempo'
            }
            aria-pressed={metronomeOn}
          >
            <span className="key">M</span>
            Métronome
          </button>
          {/* Pas de solo pour le métronome : bouton invisible pour garder l'alignement des colonnes. */}
          <button className="solo" tabIndex={-1} aria-hidden style={{ visibility: 'hidden' }}>
            S
          </button>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            value={metronome.volume}
            onChange={(e) => onMetronomeChange({ volume: Number(e.target.value) })}
            onDoubleClick={() => onMetronomeChange({ volume: 1 })}
            aria-label="Volume du métronome"
            title="Double-clic : remettre à 100 %"
          />
          <span className="volume">{Math.round(metronome.volume * 100)} %</span>
        </li>
        <li className="metronome-option">
          <label
            className="checkbox"
            title={
              drumsStart === null
                ? 'Arrivée de la batterie inconnue (pistes non séparées ou sans batterie) : le métronome joue tout le morceau'
                : undefined
            }
          >
            <input
              type="checkbox"
              checked={metronome.withDrums || drumsStart === null}
              disabled={drumsStart === null}
              onChange={(e) => onMetronomeChange({ withDrums: e.target.checked })}
            />
            Continuer quand la batterie joue
            {drumsStart !== null && <span className="muted">(arrivée à {formatTime(drumsStart)})</span>}
          </label>
        </li>
      </ul>
    </section>
  )
}
