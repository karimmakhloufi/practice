import { useEffect, useState } from 'react'
import { api, UNAUTHORIZED_EVENT, type Me } from './api'
import App from './App'
import { Invitation, Login } from './Auth'

/** Jeton du lien d'invitation ou de réinitialisation ouvert (/invitation/<jeton>), sinon null. */
function invitationToken(): string | null {
  return window.location.pathname.match(/^\/invitation\/([\w-]+)$/)?.[1] ?? null
}

/** Choisit l'écran : lien d'invitation, connexion, ou l'appli pour l'utilisateur connecté. */
export default function Root() {
  // undefined : vérification de la session en cours.
  const [user, setUser] = useState<Me | null | undefined>(undefined)
  const [token, setToken] = useState(invitationToken)

  useEffect(() => {
    if (token) return
    api.me().then(setUser, () => setUser(null))
  }, [token])

  // Session expirée ou fermée ailleurs : retour à l'écran de connexion.
  useEffect(() => {
    const onUnauthorized = () => setUser(null)
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  const signedIn = (signed: Me) => {
    if (token) {
      // Le lien ne sert qu'une fois : on revient à l'adresse de l'appli.
      window.history.replaceState(null, '', '/')
      setToken(null)
    }
    setUser(signed)
  }

  const logout = async () => {
    try {
      await api.logout()
    } finally {
      setUser(null)
    }
  }

  /** Connexion à la place d'un utilisateur, ou retour de l'admin sur son compte. */
  const switchAccount = async (switching: () => Promise<Me>) => {
    setUser(await switching())
  }

  if (token) return <Invitation token={token} onSignedIn={signedIn} />
  if (user === undefined) return null
  if (user === null) return <Login onSignedIn={signedIn} />
  // key : un autre compte repart d'un état vide (morceaux, setlists, lecteur).
  return (
    <App
      key={user.id}
      user={user}
      onLogout={() => void logout()}
      onImpersonate={(userId) => switchAccount(() => api.impersonate(userId))}
      onStopImpersonation={() => switchAccount(api.stopImpersonation)}
    />
  )
}
