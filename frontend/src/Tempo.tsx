import type { TempoStatus } from './api'
import { BEATS_PER_BAR_CHOICES, meanBpm, tempoRange, type BeatGrid } from './beats'
import { clampBpm, formatBpm, MAX_BPM, MIN_BPM } from './bpm'

// En dessous de cet écart, le tempo est considéré comme fixe.
const VARIABLE_SPREAD_BPM = 1

type Props = {
  grid: BeatGrid | null
  status: TempoStatus
  rate: number
  /** Remplace la grille par un tempo fixe. */
  onFixedTempo: (bpm: number) => void
  onHalve: () => void
  onDouble: () => void
  onAnalyze: () => void
  onTap: () => void
  /** Signature : temps par mesure. */
  beatsPerBar: number
  onBeatsPerBar: (beatsPerBar: number) => void
}

const round = (bpm: number) => Math.round(bpm * 10) / 10

export function Tempo({
  grid,
  status,
  rate,
  onFixedTempo,
  onHalve,
  onDouble,
  onAnalyze,
  onTap,
  beatsPerBar,
  onBeatsPerBar,
}: Props) {
  const choices = BEATS_PER_BAR_CHOICES.includes(beatsPerBar)
    ? BEATS_PER_BAR_CHOICES
    : [...BEATS_PER_BAR_CHOICES, beatsPerBar].sort((a, b) => a - b)
  const mean = grid && meanBpm(grid.beats)
  const bpm = mean === null ? null : round(mean)
  const range = grid && tempoRange(grid.beats)
  const variable = range !== null && range[1] - range[0] >= VARIABLE_SPREAD_BPM
  const fixedHint = 'Remplace la grille par un tempo fixe'

  return (
    <div className="tempo">
      <span className="tempo-label">Tempo</span>

      {bpm !== null ? (
        <>
          <button onClick={() => onFixedTempo(clampBpm(bpm - 1))} aria-label="Diminuer le tempo" title={fixedHint}>
            −
          </button>
          <input
            className="bpm-input"
            type="number"
            min={MIN_BPM}
            max={MAX_BPM}
            step={0.1}
            value={bpm}
            onChange={(e) => {
              const value = Number(e.target.value)
              if (value >= MIN_BPM && value <= MAX_BPM) onFixedTempo(clampBpm(value))
            }}
            aria-label="Tempo en BPM"
            title={variable ? `Tempo moyen. ${fixedHint}.` : undefined}
          />
          <button onClick={() => onFixedTempo(clampBpm(bpm + 1))} aria-label="Augmenter le tempo" title={fixedHint}>
            +
          </button>
          <span className="muted">BPM</span>
          {variable && (
            <span className="muted" title="Le tempo varie au fil du morceau : le métronome le suit">
              variable ({formatBpm(round(range[0]))}–{formatBpm(round(range[1]))})
            </span>
          )}
          <button onClick={onHalve} disabled={bpm / 2 < MIN_BPM} title="Tempo détecté deux fois trop rapide">
            ÷2
          </button>
          <button onClick={onDouble} disabled={bpm * 2 > MAX_BPM} title="Tempo détecté deux fois trop lent">
            ×2
          </button>
          <button
            onClick={onAnalyze}
            disabled={status === 'queued'}
            title="Relancer la détection des temps. Une grille réglée à la main est conservée."
          >
            {status === 'queued' ? 'Détection…' : 'Redétecter'}
          </button>
        </>
      ) : status === 'failed' ? (
        <>
          <span className="muted">Détection échouée</span>
          <button onClick={onAnalyze}>Réessayer</button>
        </>
      ) : (
        <span className="muted">Détection en cours…</span>
      )}

      <button onClick={onTap} title="Tape en rythme (au moins 3 fois), ou touche T. Remplace la grille par un tempo fixe.">
        Tap
      </button>

      <select
        value={beatsPerBar}
        onChange={(e) => onBeatsPerBar(Number(e.target.value))}
        aria-label="Signature (temps par mesure)"
        title="Signature : nombre de temps par mesure. Les temps forts sont regroupés en conséquence."
      >
        {choices.map((n) => (
          <option key={n} value={n}>
            {n}/4
          </option>
        ))}
      </select>

      {bpm !== null && rate !== 1 && (
        <span className="muted">
          → {formatBpm(round(bpm * rate))} BPM à {Math.round(rate * 100)} %
        </span>
      )}
    </div>
  )
}
