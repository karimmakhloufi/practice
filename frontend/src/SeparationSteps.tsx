import type { Song } from './api'

const STEPS = [
  { label: 'Envoi du fichier' },
  { label: 'En attente de traitement', hint: 'peut prendre plusieurs minutes' },
  { label: 'Traitement en cours' },
]

/**
 * Étape de la séparation : l'envoi est fini dès que le morceau existe ; il attend ensuite son
 * tour (file du worker, puis démarrage d'un GPU) jusqu'au premier avancement signalé.
 */
function currentStep(song: Song): number {
  return song.status === 'processing' && song.progress !== null ? 2 : 1
}

/** Étapes de la séparation des pistes, pour un morceau en file ou en cours de séparation. */
export function SeparationSteps({ song }: { song: Song }) {
  const current = currentStep(song)
  const running = current === 2
  return (
    <>
      <ol className="separation-steps">
        {STEPS.map((step, i) => (
          <li key={step.label} className={i < current ? 'done' : i === current ? 'current' : ''}>
            <span className="step-mark" aria-hidden>
              {i < current ? '✓' : i + 1}
            </span>
            <span>
              {step.label}
              {i === current && running && ` · ${song.progress} %`}
              {i === current && step.hint && <span className="muted"> ({step.hint})</span>}
            </span>
          </li>
        ))}
      </ol>
      <div
        className={`progress ${running ? '' : 'indeterminate'}`}
        role="progressbar"
        aria-label={STEPS[current].label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={running ? (song.progress ?? undefined) : undefined}
      >
        <div className="progress-bar" style={running ? { width: `${song.progress}%` } : undefined} />
      </div>
    </>
  )
}
