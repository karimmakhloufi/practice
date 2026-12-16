import { useEffect, useState } from 'react'
import { api, invitationUrl, type InvitationLink, type User, type UserRole } from './api'

type Props = {
  me: User
  /** Connexion à la place de l'utilisateur : l'appli repart sur son compte. */
  onImpersonate: (userId: string) => Promise<void>
  onClose: () => void
}

const ROLE_LABELS: Record<UserRole, string> = { admin: 'Admin', user: 'Utilisateur' }

/** Lien créé, à copier et à envoyer soi-même : il n'est affiché qu'une fois. */
type ShownLink = InvitationLink & { label: string }

/** Gestion des comptes par l'admin : invitations, réinitialisations, suppressions. */
export function Accounts({ me, onImpersonate, onClose }: Props) {
  const [users, setUsers] = useState<User[]>([])
  const [role, setRole] = useState<UserRole>('user')
  const [link, setLink] = useState<ShownLink | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.listUsers().then(setUsers, (e: Error) => setError(e.message))
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async (action: () => Promise<void>) => {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const show = (created: InvitationLink, label: string) => {
    setLink({ ...created, label })
    setCopied(false)
  }

  const copy = async () => {
    if (!link) return
    await navigator.clipboard.writeText(invitationUrl(link.token))
    setCopied(true)
  }

  const remove = (user: User) => {
    if (!window.confirm(`Supprimer le compte « ${user.username} », ses morceaux et ses setlists ?`)) {
      return
    }
    void run(async () => {
      await api.deleteUser(user.id)
      setUsers((prev) => prev.filter((u) => u.id !== user.id))
    })
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal accounts"
        role="dialog"
        aria-modal="true"
        aria-labelledby="accounts-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="accounts-title">Comptes</h3>

        <div className="accounts-invite">
          <select value={role} onChange={(e) => setRole(e.target.value as UserRole)} aria-label="Rôle">
            <option value="user">Utilisateur</option>
            <option value="admin">Admin</option>
          </select>
          <button
            className="primary"
            onClick={() =>
              void run(async () =>
                show(await api.createInvitation(role), `Invitation (${ROLE_LABELS[role].toLowerCase()})`),
              )
            }
          >
            Créer un lien d'invitation
          </button>
        </div>

        {link && (
          <div className="accounts-link">
            <p className="muted">
              {link.label} : à envoyer toi-même. Valable une fois, jusqu'au{' '}
              {new Date(link.expires_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}.
              Il ne sera plus affiché ensuite.
            </p>
            <div className="accounts-link-row">
              <input readOnly value={invitationUrl(link.token)} onFocus={(e) => e.target.select()} />
              <button onClick={() => void copy()}>{copied ? 'Copié ✓' : 'Copier'}</button>
            </div>
          </div>
        )}

        {error && <p className="error">{error}</p>}

        <ul className="accounts-list">
          {users.map((user) => (
            <li key={user.id}>
              <span>
                <strong>{user.username}</strong> <span className="muted">· {ROLE_LABELS[user.role]}</span>
              </span>
              <span className="accounts-actions">
                {user.role !== 'admin' && (
                  <button
                    onClick={() => void run(() => onImpersonate(user.id))}
                    title="Utiliser l'appli comme si tu étais connecté à sa place"
                  >
                    Se connecter
                  </button>
                )}
                <button
                  onClick={() =>
                    void run(async () =>
                      show(await api.createResetLink(user.id), `Nouveau mot de passe pour ${user.username}`),
                    )
                  }
                  title="Lien pour choisir un nouveau mot de passe"
                >
                  Lien mot de passe
                </button>
                {user.id !== me.id && (
                  <button className="danger" onClick={() => remove(user)}>
                    Supprimer
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>

        <div className="modal-actions">
          <button onClick={onClose}>Fermer</button>
        </div>
      </div>
    </div>
  )
}
