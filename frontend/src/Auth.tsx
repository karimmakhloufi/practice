import { useEffect, useState, type FormEvent } from 'react'
import { api, type InvitationInfo, type User } from './api'

/** Longueur minimale d'un mot de passe, comme côté serveur. */
const MIN_PASSWORD = 6

type Props = { onSignedIn: (user: User) => void }

export function Login({ onSignedIn }: Props) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onSignedIn(await api.login(username, password))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={(e) => void submit(e)}>
        <h1>Practice</h1>
        <label>
          Identifiant
          <input
            autoFocus
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label>
          Mot de passe
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Connexion…' : 'Se connecter'}
        </button>
        <p className="muted auth-hint">
          Pas de compte ? L'accès se fait sur invitation. Mot de passe oublié : demande un lien à
          l'admin.
        </p>
      </form>
    </div>
  )
}

/** Page ouverte depuis un lien : création du compte ou nouveau mot de passe. */
export function Invitation({ token, onSignedIn }: Props & { token: string }) {
  const [info, setInfo] = useState<InvitationInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.getInvitation(token).then(setInfo, (e: Error) => setLoadError(e.message))
  }, [token])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (password.length < MIN_PASSWORD) {
      setError(`Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères.`)
      return
    }
    if (password !== confirm) {
      setError('Les deux mots de passe ne sont pas identiques.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const invite = info?.kind === 'invite'
      onSignedIn(await api.acceptInvitation(token, password, invite ? username : undefined))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  if (loadError) {
    return (
      <div className="auth">
        <div className="auth-card">
          <h1>Practice</h1>
          <p className="error">{loadError}</p>
          <a href="/">Aller à la page de connexion</a>
        </div>
      </div>
    )
  }
  if (!info) return null

  const invite = info.kind === 'invite'
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={(e) => void submit(e)}>
        <h1>Practice</h1>
        <p className="muted">
          {invite ? (
            'Tu es invité : choisis ton identifiant et ton mot de passe.'
          ) : (
            <>
              Nouveau mot de passe pour <strong>{info.username}</strong>.
            </>
          )}
        </p>
        {invite && (
          <label>
            Identifiant
            <input
              autoFocus
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              pattern="[a-z0-9._\-]{2,40}"
              title="2 à 40 caractères : lettres sans accent, chiffres, « . », « - » ou « _ »"
              required
            />
          </label>
        )}
        <label>
          <span>
            Mot de passe <span className="muted">({MIN_PASSWORD} caractères minimum)</span>
          </span>
          <input
            type="password"
            autoFocus={!invite}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <label>
          Confirmation
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>
          {invite ? 'Créer mon compte' : 'Changer le mot de passe'}
        </button>
      </form>
    </div>
  )
}
