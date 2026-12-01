import { useEffect, useState, type FormEvent } from 'react'
import { ID, Query, type Models } from 'appwrite'
import {
  AppwriteException,
  account,
  appwriteConfigured,
  teams,
} from './appwrite'
import App from './App'
import './auth.css'

type AuthMode = 'login' | 'register'
type Team = Models.Team<Models.Preferences>
type User = Models.User<Models.Preferences>

function messageFor(error: unknown) {
  if (error instanceof AppwriteException || error instanceof Error) {
    return error.message
  }
  return 'Ocorreu um erro. Tente novamente.'
}

function AppwriteApp() {
  if (!appwriteConfigured) return <ConfigurationPage />
  return <SessionGate />
}

function SessionGate() {
  const [user, setUser] = useState<User | null>(null)
  const [households, setHouseholds] = useState<Team[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function loadHouseholds() {
    const result = await teams.list()
    setHouseholds(result.teams)
  }

  useEffect(() => {
    let active = true

    async function initialize() {
      try {
        const params = new URLSearchParams(window.location.search)
        const teamId = params.get('teamId')
        const membershipId = params.get('membershipId')
        const userId = params.get('userId')
        const secret = params.get('secret')

        if (teamId && membershipId && userId && secret) {
          await teams.updateMembershipStatus({
            teamId,
            membershipId,
            userId,
            secret,
          })
          window.history.replaceState({}, '', window.location.pathname)
        }

        const currentUser = await account.get()
        if (!active) return
        setUser(currentUser)
        await loadHouseholds()
      } catch (caught) {
        if (
          caught instanceof AppwriteException &&
          ['team_invalid_secret', 'team_invite_not_found', 'membership_not_found'].includes(caught.type) &&
          active
        ) {
          window.history.replaceState({}, '', window.location.pathname)
          setError('Este link de convite venceu ou já foi usado. Peça a quem administra o espaço para reenviar o convite para o mesmo e-mail e use o link mais recente.')
          return
        }
        if (
          caught instanceof AppwriteException &&
          caught.code === 401 &&
          active
        ) {
          setUser(null)
          setHouseholds([])
          return
        }
        if (active) setError(messageFor(caught))
      } finally {
        if (active) setLoading(false)
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [])

  async function authenticate(
    mode: AuthMode,
    name: string,
    email: string,
    password: string,
  ) {
    setBusy(true)
    setError('')
    try {
      if (mode === 'register') {
        await account.create({
          userId: ID.unique(),
          email,
          password,
          name,
        })
      }
      await account.createEmailPasswordSession({ email, password })
      const currentUser = await account.get()
      setUser(currentUser)
      await loadHouseholds()
    } catch (caught) {
      setError(messageFor(caught))
    } finally {
      setBusy(false)
    }
  }

  async function createHousehold(name: string) {
    setBusy(true)
    setError('')
    try {
      const household = await teams.create({
        teamId: ID.unique(),
        name,
      })
      setHouseholds([household])
    } catch (caught) {
      setError(messageFor(caught))
    } finally {
      setBusy(false)
    }
  }

  async function inviteMember(email: string) {
    const household = households[0]
    if (!household) throw new Error('Crie o espaço da família antes de convidar.')

    const { memberships } = await teams.listMemberships({
      teamId: household.$id,
      queries: [Query.limit(100)],
    })
    const existingMembership = memberships.find(
      (membership) =>
        membership.userEmail?.toLowerCase() === email.toLowerCase(),
    )

    if (existingMembership?.confirm) {
      throw new Error('Essa pessoa já faz parte do espaço da família. Ela pode entrar com o e-mail e a senha da conta.')
    }

    // Appwrite does not resend a pending team invitation. Remove only the
    // matching unaccepted membership so the next createMembership generates
    // a fresh, valid secret link for the same email.
    if (existingMembership) {
      await teams.deleteMembership({
        teamId: household.$id,
        membershipId: existingMembership.$id,
      })
    }

    try {
      await teams.createMembership({
        teamId: household.$id,
        roles: ['member'],
        email,
        url: `${window.location.origin}${window.location.pathname}`,
      })
    } catch (caught) {
      if (
        caught instanceof AppwriteException &&
        caught.type === 'team_invite_already_exists'
      ) {
        throw new Error('Já há um convite ou acesso ativo para esse e-mail. Confira se ele corresponde ao endereço digitado e tente reenviar o convite por essa tela.')
      }
      throw caught
    }
  }

  async function logout() {
    setBusy(true)
    setError('')
    try {
      await account.deleteSession({ sessionId: 'current' })
      setUser(null)
      setHouseholds([])
    } catch (caught) {
      setError(messageFor(caught))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <MessagePage text="Conectando com segurança…" />
  if (!user) {
    return (
      <AuthenticationPage
        busy={busy}
        error={error}
        onSubmit={authenticate}
        onRequestRecovery={async (email) => {
          const token = await account.createRecoveryOTP({ email })
          return token.userId
        }}
        onConfirmRecovery={async (email, userId, code, password) => {
          await account.updateRecoveryOTP({
            userId,
            secret: code,
            password,
          })
          await account.createEmailPasswordSession({ email, password })
          const currentUser = await account.get()
          setUser(currentUser)
          await loadHouseholds()
        }}
      />
    )
  }

  const household = households[0]
  if (!household) {
    return (
      <HouseholdPage
        busy={busy}
        error={error}
        onCreate={createHousehold}
        userName={user.name || user.email}
      />
    )
  }

  return (
    <>
      {error && (
        <div className="auth-global-error" role="alert">
          {error}
        </div>
      )}
      <App
        key={household.$id}
        teamId={household.$id}
        teamName={household.name}
        userName={user.name || user.email}
        onLogout={logout}
        onInvite={inviteMember}
        onChangePassword={async (password, oldPassword) => {
          await account.updatePassword({
            password,
            ...(oldPassword ? { oldPassword } : {}),
          })
        }}
      />
    </>
  )
}

function ConfigurationPage() {
  return (
    <MessagePage
      title="Falta configurar o Appwrite"
      text="Configure o endpoint, o Project ID, o banco TablesDB e as duas tabelas nas variáveis VITE_APPWRITE_* para ativar login e sincronização."
    />
  )
}

function MessagePage({
  title = 'Nosso Dinheiro',
  text,
}: {
  title?: string
  text: string
}) {
  return (
    <main className="auth-page">
      <section className="auth-card message-card">
        <span className="brand-mark" aria-hidden="true">
          n
        </span>
        <p className="eyebrow">NOSSO DINHEIRO</p>
        <h1>{title}</h1>
        <p className="auth-description">{text}</p>
      </section>
    </main>
  )
}

function AuthenticationPage({
  busy,
  error,
  onSubmit,
  onRequestRecovery,
  onConfirmRecovery,
}: {
  busy: boolean
  error: string
  onSubmit: (
    mode: AuthMode,
    name: string,
    email: string,
    password: string,
  ) => Promise<void>
  onRequestRecovery: (email: string) => Promise<string>
  onConfirmRecovery: (
    email: string,
    userId: string,
    code: string,
    password: string,
  ) => Promise<void>
}) {
  const [mode, setMode] = useState<AuthMode>('login')
  const [recovering, setRecovering] = useState(false)
  const [recoveryUserId, setRecoveryUserId] = useState('')
  const [recoveryEmail, setRecoveryEmail] = useState('')
  const [recoveryError, setRecoveryError] = useState('')
  const [recoverySent, setRecoverySent] = useState(false)
  const [recoveryBusy, setRecoveryBusy] = useState(false)

  async function requestRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('recoveryEmail') ?? '').trim()
    if (!email) return
    setRecoveryBusy(true)
    setRecoveryError('')
    try {
      const userId = await onRequestRecovery(email)
      setRecoveryEmail(email)
      setRecoveryUserId(userId)
      setRecoverySent(true)
    } catch (caught) {
      setRecoveryError(messageFor(caught))
    } finally {
      setRecoveryBusy(false)
    }
  }

  async function confirmRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const code = String(form.get('recoveryCode') ?? '').trim()
    const password = String(form.get('newPassword') ?? '')
    const confirmation = String(form.get('confirmPassword') ?? '')
    if (password !== confirmation) {
      setRecoveryError('As senhas não conferem.')
      return
    }
    setRecoveryBusy(true)
    setRecoveryError('')
    try {
      await onConfirmRecovery(recoveryEmail, recoveryUserId, code, password)
    } catch {
      setRecoveryError('Código inválido ou vencido. Confira o e-mail e tente pedir outro código.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await onSubmit(
      mode,
      String(form.get('name') ?? '').trim(),
      String(form.get('email') ?? '').trim(),
      String(form.get('password') ?? ''),
    )
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <span className="brand-mark" aria-hidden="true">
          n
        </span>
        <p className="eyebrow">FINANÇAS DA FAMÍLIA</p>
        {recovering ? (
          <>
            <h1>{recoverySent ? 'Crie sua senha' : 'Recuperar acesso'}</h1>
            <p className="auth-description">
              {recoverySent
                ? `Digite o código enviado para ${recoveryEmail} e escolha uma senha. O código vale por 15 minutos.`
                : 'Informe o mesmo e-mail em que recebeu o convite. Vamos enviar um código para você definir sua senha.'}
            </p>
            {recoveryError && (
              <div className="notice notice-error" role="alert">
                {recoveryError}
              </div>
            )}
            {recoverySent ? (
              <form className="form-stack" onSubmit={confirmRecovery}>
                <label>
                  Código recebido por e-mail
                  <input name="recoveryCode" inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={6} pattern="[0-9]{6}" required />
                </label>
                <label>
                  Nova senha
                  <input name="newPassword" type="password" autoComplete="new-password" minLength={8} required />
                </label>
                <label>
                  Confirme a nova senha
                  <input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required />
                </label>
                <button className="button button-primary form-submit" type="submit" disabled={busy || recoveryBusy}>
                  {busy || recoveryBusy ? 'Salvando…' : 'Salvar senha e entrar'}
                </button>
                <button className="auth-mode-button" type="button" onClick={() => { setRecoverySent(false); setRecoveryError('') }}>
                  Pedir outro código
                </button>
              </form>
            ) : (
              <form className="form-stack" onSubmit={requestRecovery}>
                <label>
                  E-mail
                  <input name="recoveryEmail" type="email" autoComplete="email" defaultValue={recoveryEmail} required />
                </label>
                <button className="button button-primary form-submit" type="submit" disabled={busy || recoveryBusy}>
                  {busy || recoveryBusy ? 'Enviando…' : 'Enviar código'}
                </button>
              </form>
            )}
            <button className="auth-mode-button" type="button" onClick={() => { setRecovering(false); setRecoverySent(false); setRecoveryError('') }}>
              Voltar para entrar
            </button>
          </>
        ) : (
          <>
            <h1>{mode === 'login' ? 'Boas-vindas de volta' : 'Criar seu acesso'}</h1>
            <p className="auth-description">
              Acessem com contas individuais para compartilhar o mesmo espaço
              financeiro.
            </p>
            {error && (
              <div className="notice notice-error" role="alert">
                {error}
              </div>
            )}
            <form className="form-stack" onSubmit={handleSubmit}>
              {mode === 'register' && (
                <label>
                  Seu nome
                  <input name="name" autoComplete="name" required maxLength={70} />
                </label>
              )}
              <label>
                E-mail
                <input name="email" type="email" autoComplete="email" required />
              </label>
              <label>
                Senha
                <input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} required />
              </label>
              <button className="button button-primary form-submit" type="submit" disabled={busy}>
                {busy ? 'Aguarde…' : mode === 'login' ? 'Entrar' : 'Criar conta'}
              </button>
            </form>
            {mode === 'login' && (
              <button className="auth-mode-button" type="button" onClick={() => { setRecovering(true); setRecoveryError('') }}>
                Esqueci minha senha / não consegui definir senha no convite
              </button>
            )}
            <button className="auth-mode-button" onClick={() => setMode((current) => (current === 'login' ? 'register' : 'login'))}>
              {mode === 'login' ? 'Ainda não tem acesso? Criar conta' : 'Já tem conta? Entrar'}
            </button>
          </>
        )}
      </section>
    </main>
  )
}

function HouseholdPage({
  busy,
  error,
  onCreate,
  userName,
}: {
  busy: boolean
  error: string
  onCreate: (name: string) => Promise<void>
  userName: string
}) {
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    if (name) await onCreate(name)
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <span className="brand-mark" aria-hidden="true">
          n
        </span>
        <p className="eyebrow">PRIMEIRO PASSO</p>
        <h1>Crie o espaço de vocês</h1>
        <p className="auth-description">
          Olá, {userName}. Crie o espaço compartilhado; depois convide sua
          esposa pelo e-mail dela.
        </p>
        {error && (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        )}
        <form className="form-stack" onSubmit={handleSubmit}>
          <label>
            Nome do espaço
            <input
              name="name"
              defaultValue="Nosso espaço"
              required
              maxLength={70}
            />
          </label>
          <button
            className="button button-primary form-submit"
            type="submit"
            disabled={busy}
          >
            {busy ? 'Criando…' : 'Criar espaço'}
          </button>
        </form>
      </section>
    </main>
  )
}

export default AppwriteApp
