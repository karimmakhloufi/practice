export type UploadProgress = {
  fileName: string
  sent: number
  total: number
}

type Props = {
  progress: UploadProgress
  onCancel: () => void
}

function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
}

/** Modale affichée pendant l'import d'un morceau. */
export function UploadModal({ progress, onCancel }: Props) {
  const { fileName, sent, total } = progress
  // Fichier entièrement envoyé : le serveur calcule l'empreinte, lit les tags et lance l'analyse.
  const saving = total > 0 && sent >= total
  const percent = total > 0 ? Math.round((sent / total) * 100) : 0

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="upload-title">
        <h3 id="upload-title">Import en cours</h3>
        <p className="modal-file" title={fileName}>
          {fileName}
        </p>

        <div
          className={`progress ${saving ? 'indeterminate' : ''}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={saving ? undefined : percent}
        >
          <div className="progress-bar" style={saving ? undefined : { width: `${percent}%` }} />
        </div>

        <p className="muted">
          {saving
            ? 'Enregistrement du morceau…'
            : total > 0
              ? `Envoi du fichier : ${percent} % (${formatSize(sent)} sur ${formatSize(total)})`
              : 'Préparation de l’envoi…'}
        </p>

        <div className="modal-actions">
          <button onClick={onCancel} disabled={saving}>
            Annuler
          </button>
        </div>
      </div>
    </div>
  )
}
