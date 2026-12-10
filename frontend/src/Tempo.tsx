import type { TempoStatus } from './api'
import { clampBpm, formatBpm, MAX_BPM, MIN_BPM, type BpmChange } from './bpm'

type Props = {
  bpm: number | null
  detected: number | null
  status: TempoStatus
  rate: number
  /** Nouvelle valeur, fonction de la valeur courante, ou null pour revenir au tempo détecté. */
  onChange: (bpm: BpmChange) => void
  onAnalyze: () => void
  onTap: () => void
}

export function Tempo({ bpm, detected, status, rate, onChange, onAnalyze, onTap }: Props) {
  return (
    <div className="tempo">
      <span className="tempo-label">Tempo</span>

      {bpm !== null ? (
        <>
          <button onClick={() => onChange((b) => clampBpm(b - 1))} aria-label="Diminuer le tempo">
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
              if (value >= MIN_BPM && value <= MAX_BPM) onChange(clampBpm(value))
            }}
            aria-label="Tempo en BPM"
          />
          <button onClick={() => onChange((b) => clampBpm(b + 1))} aria-label="Augmenter le tempo">
            +
          </button>
          <span className="muted">BPM</span>
          <button onClick={() => onChange((b) => clampBpm(b / 2))} title="Tempo détecté deux fois trop rapide">
            ÷2
          </button>
          <button onClick={() => onChange((b) => clampBpm(b * 2))} title="Tempo détecté deux fois trop lent">
            ×2
          </button>
        </>
      ) : status === 'queued' ? (
        <span className="muted">Détection en cours…</span>
      ) : (
        <>
          <span className="muted">{status === 'failed' ? 'Détection échouée' : 'Inconnu'}</span>
          <button onClick={onAnalyze}>Détecter le tempo</button>
        </>
      )}

      <button onClick={onTap} title="Tape en rythme (au moins 3 fois), ou touche T">
        Tap
      </button>

      {bpm !== null && rate !== 1 && (
        <span className="muted">
          → {formatBpm(Math.round(bpm * rate * 10) / 10)} BPM à {Math.round(rate * 100)} %
        </span>
      )}
      {detected !== null && bpm !== null && detected !== bpm && (
        <button className="link" onClick={() => onChange(null)} title="Revenir au tempo détecté">
          Détecté : {formatBpm(detected)}
        </button>
      )}
    </div>
  )
}
