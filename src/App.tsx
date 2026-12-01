import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  addCommitment,
  addPlanningItem,
  addTransaction,
  appwriteChannels,
  client,
  deleteCommitment,
  deletePlanningItem,
  deleteTransaction,
  loadHouseholdData,
  updatePlanningItem,
  updateCommitment,
  updateTransaction,
} from './appwrite'
import {
  emptyData,
  type Account,
  type AppData,
  type Budget,
  type Commitment,
  type DebtPlan,
  type PlanningKind,
  type SavingsGoal,
  type Transaction,
  type TransactionKind,
} from './types'
import './App.css'

type Tab = 'overview' | 'transactions' | 'commitments' | 'planning' | 'calendar' | 'reports'
type PlanningItem = Budget | SavingsGoal | Account | DebtPlan

type AppProps = {
  teamId: string
  teamName: string
  userName: string
  onLogout: () => Promise<void>
  onInvite: (email: string) => Promise<void>
  onChangePassword: (password: string, oldPassword: string) => Promise<void>
}

const incomeCategories = ['Salário', 'Retirada', 'Outra entrada']
const expenseCategories = [
  'Alimentação',
  'Casa',
  'Transporte',
  'Saúde',
  'Lazer',
  'Dívida',
  'Outros',
]

function localDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function monthString(date = new Date()) {
  return localDateString(date).slice(0, 7)
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100)
}

function formatDate(date: string) {
  const parsedDate = parseDateValue(date)
  if (!parsedDate) return date
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
  }).format(parsedDate)
}

function formatMonth(month: string) {
  const parsedMonth = parseMonthValue(month)
  if (!parsedMonth) return month
  return new Intl.DateTimeFormat('pt-BR', {
    month: 'short',
    year: 'numeric',
  }).format(parsedMonth)
}

function parseDateValue(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const parsedDate = new Date(`${date}T12:00:00`)
  return Number.isNaN(parsedDate.getTime()) ? null : parsedDate
}

function parseMonthValue(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) return null
  const parsedMonth = new Date(`${month}-01T12:00:00`)
  return Number.isNaN(parsedMonth.getTime()) ? null : parsedMonth
}

function parseAmount(value: string) {
  const amount = Number(value.replace(',', '.'))
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0
}

function shiftMonth(month: string, offset: number) {
  const [year, monthNumber] = month.split('-').map(Number)
  const date = new Date(year, monthNumber - 1 + offset, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function daysInMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Date(year, monthNumber, 0).getDate()
}

function commitmentDate(commitment: Commitment, month: string) {
  if (
    commitment.startMonth > month ||
    (commitment.endDate && commitment.endDate.slice(0, 7) < month)
  ) {
    return ''
  }
  const day = Math.min(commitment.dueDay, daysInMonth(month))
  return `${month}-${String(day).padStart(2, '0')}`
}

function isCommitmentActiveInMonth(commitment: Commitment, month: string) {
  return (
    commitment.startMonth <= month &&
    (!commitment.endDate || commitment.endDate.slice(0, 7) >= month)
  )
}

function payoffMonths(debt: DebtPlan) {
  if (debt.balanceCents <= 0 || debt.monthlyPaymentCents <= 0) return 0
  let balance = debt.balanceCents
  for (let months = 1; months <= 600; months += 1) {
    const interest = Math.round((balance * debt.annualInterestBps) / 120000)
    if (debt.monthlyPaymentCents <= interest) return null
    balance = Math.max(0, balance + interest - debt.monthlyPaymentCents)
    if (balance === 0) return months
  }
  return null
}

function formatDurationMonths(months: number) {
  const years = Math.floor(months / 12)
  const rest = months % 12
  if (years === 0) return `${rest} ${rest === 1 ? 'mês' : 'meses'}`
  if (rest === 0) return `${years} ${years === 1 ? 'ano' : 'anos'}`
  return `${years}a ${rest}m`
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Não foi possível sincronizar. Verifiquem a conexão e tentem novamente.'
}

function App({ teamId, teamName, userName, onLogout, onInvite, onChangePassword }: AppProps) {
  const [today] = useState(() => new Date())
  const [data, setData] = useState<AppData | null>(null)
  const [dataError, setDataError] = useState('')
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<Tab>('overview')
  const [transactionModal, setTransactionModal] = useState(false)
  const [commitmentModal, setCommitmentModal] = useState(false)
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null)
  const [editingCommitment, setEditingCommitment] = useState<Commitment | null>(null)
  const [planningModal, setPlanningModal] = useState<PlanningKind | null>(null)
  const [editingPlan, setEditingPlan] = useState<PlanningItem | null>(null)
  const [planningFormError, setPlanningFormError] = useState('')
  const [overviewMonth, setOverviewMonth] = useState(() => monthString())
  const [calendarMonth, setCalendarMonth] = useState(() => monthString())
  const [reportMonth, setReportMonth] = useState(() => monthString())
  const [payoffStrategy, setPayoffStrategy] = useState<'avalanche' | 'snowball'>('avalanche')
  const [notificationPermission, setNotificationPermission] = useState('default')
  const [commitmentError, setCommitmentError] = useState('')
  const [inviteModal, setInviteModal] = useState(false)
  const [inviteError, setInviteError] = useState('')
  const [inviteSentEmail, setInviteSentEmail] = useState('')
  const [inviteMessageCopied, setInviteMessageCopied] = useState(false)
  const [passwordModal, setPasswordModal] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [passwordUpdated, setPasswordUpdated] = useState(false)
  const [transactionKind, setTransactionKind] = useState<TransactionKind>('expense')
  const [transactionSearch, setTransactionSearch] = useState('')
  const [transactionFilterKind, setTransactionFilterKind] = useState<TransactionKind | 'all'>('all')
  const [transactionFilterCategory, setTransactionFilterCategory] = useState('all')
  const [transactionFilterMonth, setTransactionFilterMonth] = useState(() => monthString())
  const [transactionDetails, setTransactionDetails] = useState<Transaction | null>(null)

  useEffect(() => {
    if ('Notification' in window) {
      setNotificationPermission(Notification.permission)
    }
  }, [])

  const currentMonth = monthString(today)
  const monthLabel = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(today)
  const overviewMonthLabel = formatMonth(overviewMonth)

  const refreshData = useCallback(async () => {
    try {
      const currentData = await loadHouseholdData(teamId)
      setData(currentData)
      setDataError('')
    } catch (error) {
      setDataError(errorMessage(error))
    }
  }, [teamId])

  useEffect(() => {
    let active = true
    async function initialLoad() {
      try {
        const currentData = await loadHouseholdData(teamId)
        if (!active) return
        setData(currentData)
        setDataError('')
      } catch (error) {
        if (active) setDataError(errorMessage(error))
      }
    }

    void initialLoad()
    const unsubscribe = client.subscribe(appwriteChannels(), () => {
      void refreshData()
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [refreshData, teamId])

  const dataLoading = data === null && !dataError
  const visibleData = data ?? emptyData
  const monthTransactions = useMemo(
    () => visibleData.transactions.filter((item) => item.date.startsWith(currentMonth)),
    [currentMonth, visibleData.transactions],
  )
  const overviewMonthTransactions = useMemo(
    () => visibleData.transactions.filter((item) => item.date.startsWith(overviewMonth)),
    [overviewMonth, visibleData.transactions],
  )

  const overviewMonthCommitments = useMemo(
    () =>
      visibleData.commitments.filter((item) =>
        isCommitmentActiveInMonth(item, overviewMonth),
      ),
    [overviewMonth, visibleData.commitments],
  )
  const overviewMonthPaidCommitmentIds = new Set(
    overviewMonthTransactions
      .map((item) => item.commitmentId)
      .filter((id): id is string => Boolean(id)),
  )
  const overviewMonthCommitmentsTotal = overviewMonthCommitments.reduce(
    (sum, item) => sum + item.amountCents,
    0,
  )
  const overviewMonthManualExpenses = overviewMonthTransactions
    .filter((item) => item.kind === 'expense' && !item.commitmentId)
    .reduce((sum, item) => sum + item.amountCents, 0)
  const overviewIncome = overviewMonthTransactions
    .filter((item) => item.kind === 'income')
    .reduce((sum, item) => sum + item.amountCents, 0)
  const overviewExpenses = overviewMonthManualExpenses + overviewMonthCommitmentsTotal
  const overviewBalance = overviewIncome - overviewExpenses

  const monthCommitments = useMemo(
    () =>
      visibleData.commitments.filter(
        (item) =>
          item.startMonth <= overviewMonth &&
          (!item.endDate || item.endDate.slice(0, 7) >= overviewMonth),
      ),
    [overviewMonth, visibleData.commitments],
  )
  const upcomingCommitments = useMemo(
    () =>
      visibleData.commitments.filter(
        (item) =>
          item.startMonth > overviewMonth &&
          (!item.endDate || item.endDate.slice(0, 7) >= item.startMonth),
      ),
    [overviewMonth, visibleData.commitments],
  )
  const listedCommitments = useMemo(
    () =>
      visibleData.commitments.filter(
        (item) => !item.endDate || item.endDate.slice(0, 7) >= currentMonth,
      ),
    [currentMonth, visibleData.commitments],
  )
  const currentBudgets = visibleData.budgets.filter(
    (budget) => budget.month === currentMonth,
  )
  const reportTransactions = visibleData.transactions.filter((item) =>
    item.date.startsWith(reportMonth),
  )
  const reportCommitments = visibleData.commitments.filter((item) =>
    isCommitmentActiveInMonth(item, reportMonth),
  )
  const reportIncome = reportTransactions
    .filter((item) => item.kind === 'income')
    .reduce((sum, item) => sum + item.amountCents, 0)
  const reportCommitmentsTotal = reportCommitments.reduce(
    (sum, item) => sum + item.amountCents,
    0,
  )
  const reportManualExpenses = reportTransactions
    .filter((item) => item.kind === 'expense' && !item.commitmentId)
    .reduce((sum, item) => sum + item.amountCents, 0)
  const reportExpenses = reportManualExpenses + reportCommitmentsTotal
  const reportCategoryMap = new Map<string, number>()
  for (const transaction of reportTransactions) {
    if (transaction.kind !== 'expense' || transaction.commitmentId) continue
    reportCategoryMap.set(
      transaction.category,
      (reportCategoryMap.get(transaction.category) ?? 0) + transaction.amountCents,
    )
  }
  if (reportCommitmentsTotal > 0) {
    reportCategoryMap.set(
      'Dívida',
      (reportCategoryMap.get('Dívida') ?? 0) + reportCommitmentsTotal,
    )
  }
  const reportCategoryExpenses = Array.from(reportCategoryMap.entries())
    .map(([category, cents]) => ({ category, cents }))
    .sort((a, b) => b.cents - a.cents)
  const sixMonthReport = Array.from({ length: 6 }, (_, index) => {
    const month = shiftMonth(reportMonth, index - 5)
    const transactions = visibleData.transactions.filter((item) =>
      item.date.startsWith(month),
    )
    const monthCommitmentsTotal = visibleData.commitments
      .filter((item) => isCommitmentActiveInMonth(item, month))
      .reduce((sum, item) => sum + item.amountCents, 0)
    const monthManualExpenses = transactions
      .filter((item) => item.kind === 'expense' && !item.commitmentId)
      .reduce((sum, item) => sum + item.amountCents, 0)
    return {
      month,
      income: transactions
        .filter((item) => item.kind === 'income')
        .reduce((sum, item) => sum + item.amountCents, 0),
      expenses: monthManualExpenses + monthCommitmentsTotal,
    }
  })
  const overviewExpenseHistory = Array.from({ length: 6 }, (_, index) => {
    const month = shiftMonth(overviewMonth, index - 5)
    const monthTransactions = visibleData.transactions.filter((item) =>
      item.date.startsWith(month),
    )
    const monthCommitmentsTotal = visibleData.commitments
      .filter((item) => isCommitmentActiveInMonth(item, month))
      .reduce((sum, item) => sum + item.amountCents, 0)
    const monthManualExpenses = monthTransactions
      .filter((item) => item.kind === 'expense' && !item.commitmentId)
      .reduce((sum, item) => sum + item.amountCents, 0)
    return {
      month,
      expenses: monthManualExpenses + monthCommitmentsTotal,
    }
  })
  const calendarCommitments = visibleData.commitments
    .map((item) => ({ item, date: commitmentDate(item, calendarMonth) }))
    .filter((entry) => entry.date)
    .sort((a, b) => a.date.localeCompare(b.date))
  const calendarPaidIds = new Set(
    visibleData.transactions
      .filter((item) => item.date.startsWith(calendarMonth))
      .map((item) => item.commitmentId)
      .filter((id): id is string => Boolean(id)),
  )
  const orderedDebts = [...visibleData.debts].sort((a, b) =>
    payoffStrategy === 'avalanche'
      ? b.annualInterestBps - a.annualInterestBps
      : a.balanceCents - b.balanceCents,
  )

  const paidCommitmentsByMonth = useMemo(() => {
    const paidMap = new Map<string, Set<string>>()
    for (const transaction of visibleData.transactions) {
      if (!transaction.commitmentId || !/^\d{4}-\d{2}-\d{2}$/.test(transaction.date)) continue
      const month = transaction.date.slice(0, 7)
      const monthSet = paidMap.get(month) ?? new Set<string>()
      monthSet.add(transaction.commitmentId)
      paidMap.set(month, monthSet)
    }
    return paidMap
  }, [visibleData.transactions])

  const upcomingReminders = visibleData.commitments
    .map((item) => {
      const startMonth = item.startMonth > currentMonth ? item.startMonth : currentMonth
      let reminderMonth = startMonth
      let reminderDate = commitmentDate(item, reminderMonth)
      const todayDate = parseDateValue(localDateString())
      const commitmentCurrentDate = reminderDate ? parseDateValue(reminderDate) : null
      if (
        todayDate &&
        commitmentCurrentDate &&
        commitmentCurrentDate.getTime() < todayDate.getTime()
      ) {
        reminderMonth = shiftMonth(reminderMonth, 1)
        reminderDate = commitmentDate(item, reminderMonth)
      }
      if (!reminderDate) return null
      if (paidCommitmentsByMonth.get(reminderMonth)?.has(item.id)) return null
      const parsedReminderDate = parseDateValue(reminderDate)
      const parsedTodayDate = parseDateValue(localDateString())
      if (!parsedReminderDate || !parsedTodayDate) return null
      const daysUntil = Math.round(
        (parsedReminderDate.getTime() - parsedTodayDate.getTime()) / 86400000,
      )
      if (daysUntil < -3 || daysUntil > 3) return null
      return {
        item,
        date: reminderDate,
        month: reminderMonth,
        status: daysUntil < 0 ? 'overdue' : 'upcoming',
      }
    })
    .filter((entry): entry is { item: Commitment; date: string; month: string; status: 'upcoming' | 'overdue' } => Boolean(entry))

  useEffect(() => {
    if (notificationPermission !== 'granted') return
    for (const reminder of upcomingReminders) {
      const key = `reminder:${teamId}:${reminder.item.id}:${reminder.month}:${reminder.status}`
      if (window.localStorage.getItem(key)) continue
      new Notification(
        reminder.status === 'overdue'
          ? 'Conta em atraso'
          : 'Conta vencendo em breve',
        {
          body:
            reminder.status === 'overdue'
              ? `${reminder.item.name} venceu em ${formatDate(reminder.date)} e segue em aberto.`
              : `${reminder.item.name} vence em ${formatDate(reminder.date)}.`,
        tag: key,
        },
      )
      window.localStorage.setItem(key, 'sent')
    }
  }, [notificationPermission, teamId, upcomingReminders])

  const paidCommitmentIds = new Set(
    monthTransactions
      .map((item) => item.commitmentId)
      .filter((id): id is string => Boolean(id)),
  )
  const overviewUnpaidCommitments = overviewMonthCommitments.filter(
    (item) => !overviewMonthPaidCommitmentIds.has(item.id),
  )
  const overviewCommittedAmount = overviewUnpaidCommitments.reduce(
    (sum, item) => sum + item.amountCents,
    0,
  )
  const overviewPaidCommitmentsAmount =
    overviewMonthCommitmentsTotal - overviewCommittedAmount
  const recentTransactions = [...overviewMonthTransactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5)

  async function saveTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amountCents = parseAmount(String(form.get('amount') ?? ''))
    const description = String(form.get('description') ?? '').trim()
    if (amountCents <= 0 || !description) return

    const kind = String(form.get('kind')) as TransactionKind
    const transaction: Transaction = {
      id: editingTransaction?.id ?? '',
      kind,
      description,
      category: String(form.get('category')),
      amountCents,
      date: String(form.get('date')),
      commitmentId: editingTransaction?.commitmentId,
      account: String(form.get('account') ?? '').trim(),
      notes: String(form.get('notes') ?? '').trim(),
      status: String(form.get('status') ?? 'confirmed') as 'confirmed' | 'pending',
    }
    setSaving(true)
    setDataError('')
    try {
      if (editingTransaction) {
        await updateTransaction(teamId, transaction)
        setData((current) => ({
          ...(current ?? emptyData),
          transactions: (current?.transactions ?? []).map((item) =>
            item.id === transaction.id ? transaction : item,
          ),
        }))
      } else {
        await addTransaction(teamId, {
          kind,
          description,
          category: transaction.category,
          amountCents,
          date: transaction.date,
          account: transaction.account,
          notes: transaction.notes,
          status: transaction.status,
        })
      }
      await refreshData()
      setTransactionModal(false)
      setEditingTransaction(null)
    } catch (error) {
      setDataError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function saveCommitment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amountCents = parseAmount(String(form.get('amount') ?? ''))
    const name = String(form.get('name') ?? '').trim()
    const dueDate = String(form.get('dueDate') ?? '')
    const endDate = String(form.get('endDate') ?? '')
    if (!name || amountCents <= 0 || !dueDate) {
      setCommitmentError('Preencha o nome, o valor mensal e o próximo vencimento.')
      return
    }
    if (endDate && endDate < dueDate) {
      setCommitmentError('A data de término precisa ser igual ou posterior ao próximo vencimento.')
      return
    }

    setSaving(true)
    setCommitmentError('')
    setDataError('')
    try {
      const commitmentData = {
        name,
        amountCents,
        dueDay: Number(dueDate.slice(8, 10)),
        startMonth: dueDate.slice(0, 7),
        endDate,
      }
      const savedCommitment: Commitment = editingCommitment
        ? { id: editingCommitment.id, ...commitmentData }
        : {
            id: '',
            ...commitmentData,
          }
      if (editingCommitment) {
        await updateCommitment(teamId, savedCommitment)
      } else {
        const savedRow = await addCommitment(teamId, commitmentData)
        savedCommitment.id = savedRow.$id
      }
      setData((current) => ({
        ...(current ?? emptyData),
        commitments: [
          ...(current?.commitments.filter((item) => item.id !== savedCommitment.id) ?? []),
          savedCommitment,
        ],
      }))
      await refreshData()
      setCommitmentModal(false)
      setEditingCommitment(null)
    } catch (error) {
      const message = errorMessage(error)
      setCommitmentError(`Não foi possível salvar o compromisso: ${message}`)
    } finally {
      setSaving(false)
    }
  }

  async function savePlanningRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!planningModal) return
    const form = new FormData(event.currentTarget)
    const id = editingPlan?.id
    setSaving(true)
    setPlanningFormError('')
    setDataError('')
    try {
      let payload: object
      if (planningModal === 'budget') {
        payload = {
          category: String(form.get('category')),
          month: String(form.get('month')),
          limitCents: parseAmount(String(form.get('limit') ?? '')),
        }
      } else if (planningModal === 'goal') {
        payload = {
          name: String(form.get('name') ?? '').trim(),
          targetAmountCents: parseAmount(String(form.get('targetAmount') ?? '')),
          savedAmountCents: parseAmount(String(form.get('savedAmount') ?? '')),
          targetDate: String(form.get('targetDate') ?? ''),
        }
      } else if (planningModal === 'account') {
        payload = {
          name: String(form.get('name') ?? '').trim(),
          type: String(form.get('type')) as Account['type'],
          balanceCents: parseAmount(String(form.get('balance') ?? '')),
          creditLimitCents: parseAmount(String(form.get('creditLimit') ?? '')),
          dueDay: Number(form.get('dueDay') ?? 0),
        }
      } else {
        payload = {
          name: String(form.get('name') ?? '').trim(),
          balanceCents: parseAmount(String(form.get('balance') ?? '')),
          annualInterestBps: Math.round(Number(form.get('annualInterest') ?? 0) * 100),
          monthlyPaymentCents: parseAmount(String(form.get('monthlyPayment') ?? '')),
        }
      }

      const row = id
        ? await updatePlanningItem(teamId, id, planningModal, payload)
        : await addPlanningItem(teamId, planningModal, payload)
      const savedId = row.$id
      if (planningModal === 'budget') {
        const item = { id: savedId, ...(payload as Omit<Budget, 'id'>) }
        setData((current) => ({
          ...(current ?? emptyData),
          budgets: [...(current?.budgets.filter((entry) => entry.id !== savedId) ?? []), item],
        }))
      } else if (planningModal === 'goal') {
        const item = { id: savedId, ...(payload as Omit<SavingsGoal, 'id'>) }
        setData((current) => ({
          ...(current ?? emptyData),
          goals: [...(current?.goals.filter((entry) => entry.id !== savedId) ?? []), item],
        }))
      } else if (planningModal === 'account') {
        const item = { id: savedId, ...(payload as Omit<Account, 'id'>) }
        setData((current) => ({
          ...(current ?? emptyData),
          accounts: [...(current?.accounts.filter((entry) => entry.id !== savedId) ?? []), item],
        }))
      } else {
        const item = { id: savedId, ...(payload as Omit<DebtPlan, 'id'>) }
        setData((current) => ({
          ...(current ?? emptyData),
          debts: [...(current?.debts.filter((entry) => entry.id !== savedId) ?? []), item],
        }))
      }
      setPlanningModal(null)
      setEditingPlan(null)
      await refreshData()
    } catch (error) {
      setPlanningFormError(`Não foi possível salvar: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  function openPlanningEditor(kind: PlanningKind, item?: PlanningItem) {
    setPlanningModal(kind)
    setEditingPlan(item ?? null)
    setPlanningFormError('')
  }

  async function removePlanningRecord(kind: PlanningKind, item: PlanningItem) {
    if (!window.confirm(`Excluir “${'name' in item ? item.name : item.category}”?`)) return
    setSaving(true)
    setDataError('')
    try {
      await deletePlanningItem(teamId, item.id)
      setData((current) => {
        const base = current ?? emptyData
        if (kind === 'budget') return { ...base, budgets: base.budgets.filter((entry) => entry.id !== item.id) }
        if (kind === 'goal') return { ...base, goals: base.goals.filter((entry) => entry.id !== item.id) }
        if (kind === 'account') return { ...base, accounts: base.accounts.filter((entry) => entry.id !== item.id) }
        return { ...base, debts: base.debts.filter((entry) => entry.id !== item.id) }
      })
      await refreshData()
    } catch (error) {
      setDataError(`Não foi possível excluir: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function recordDebtPayment(debt: DebtPlan) {
    const interestCents = Math.round((debt.balanceCents * debt.annualInterestBps) / 120000)
    const paymentCents = Math.min(debt.monthlyPaymentCents, debt.balanceCents + interestCents)
    if (paymentCents <= interestCents) {
      setDataError('A parcela precisa ser maior que os juros mensais para reduzir esta dívida.')
      return
    }
    const updatedDebt = {
      ...debt,
      balanceCents: Math.max(0, debt.balanceCents + interestCents - paymentCents),
    }
    setSaving(true)
    setDataError('')
    try {
      await updatePlanningItem(teamId, debt.id, 'debt', {
        name: updatedDebt.name,
        balanceCents: updatedDebt.balanceCents,
        annualInterestBps: updatedDebt.annualInterestBps,
        monthlyPaymentCents: updatedDebt.monthlyPaymentCents,
      })
      await addTransaction(teamId, {
        kind: 'expense',
        description: `Pagamento: ${debt.name}`,
        category: 'Dívida',
        amountCents: paymentCents,
        date: localDateString(),
      })
      setData((current) => ({
        ...(current ?? emptyData),
        debts: (current?.debts ?? []).map((item) => item.id === debt.id ? updatedDebt : item),
      }))
      await refreshData()
    } catch (error) {
      setDataError(`Não foi possível registrar o pagamento: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function enableReminders() {
    if (!('Notification' in window)) {
      setDataError('Este navegador não oferece notificações. Os vencimentos continuam visíveis no calendário.')
      return
    }
    const permission = await Notification.requestPermission()
    setNotificationPermission(permission)
  }

  async function removeCommitment(commitment: Commitment) {
    const confirmed = window.confirm(
      `Excluir “${commitment.name}”? Os gastos já registrados continuarão no histórico.`,
    )
    if (!confirmed) return
    setSaving(true)
    setDataError('')
    try {
      await deleteCommitment(teamId, commitment.id)
      setData((current) => ({
        ...(current ?? emptyData),
        commitments: (current?.commitments ?? []).filter(
          (item) => item.id !== commitment.id,
        ),
      }))
      await refreshData()
    } catch (error) {
      setDataError(`Não foi possível excluir o compromisso: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function removeTransaction(transaction: Transaction) {
    const confirmed = window.confirm(
      transaction.commitmentId
        ? `Excluir o lançamento “${transaction.description}”? O compromisso voltará a aparecer como pendente.`
        : `Excluir o lançamento “${transaction.description}”? Esta ação não pode ser desfeita.`,
    )
    if (!confirmed) return
    setSaving(true)
    setDataError('')
    try {
      await deleteTransaction(teamId, transaction.id)
      setData((current) => ({
        ...(current ?? emptyData),
        transactions: (current?.transactions ?? []).filter(
          (item) => item.id !== transaction.id,
        ),
      }))
      await refreshData()
    } catch (error) {
      setDataError(`Não foi possível excluir o lançamento: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function markCommitmentPaid(commitment: Commitment) {
    if (paidCommitmentIds.has(commitment.id)) return

    setSaving(true)
    setDataError('')
    try {
      await addTransaction(teamId, {
        kind: 'expense',
        description: commitment.name,
        category: 'Dívida',
        amountCents: commitment.amountCents,
        date: localDateString(),
        commitmentId: commitment.id,
      })
      await refreshData()
    } catch (error) {
      setDataError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function submitInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim()
    if (!email) return
    setSaving(true)
    setInviteError('')
    try {
      await onInvite(email)
      setInviteSentEmail(email)
    } catch (error) {
      setInviteError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function submitPasswordChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('newPassword') ?? '')
    const confirmation = String(form.get('confirmPassword') ?? '')
    if (password !== confirmation) {
      setPasswordError('As senhas não conferem.')
      return
    }

    setSaving(true)
    setPasswordError('')
    try {
      await onChangePassword(
        password,
        String(form.get('oldPassword') ?? ''),
      )
      setPasswordUpdated(true)
    } catch (error) {
      setPasswordError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function showTransactionForm(kind: TransactionKind = 'expense') {
    setEditingTransaction(null)
    setTransactionKind(kind)
    setTransactionModal(true)
  }

  function showTransactionEditor(transaction: Transaction) {
    setEditingTransaction(transaction)
    setTransactionKind(transaction.kind)
    setTransactionModal(true)
  }

  function showCommitmentEditor(commitment: Commitment) {
    setEditingCommitment(commitment)
    setCommitmentError('')
    setCommitmentModal(true)
  }

  const transactionFilterCategories = Array.from(
    new Set(visibleData.transactions.map((item) => item.category)),
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const filteredTransactions = visibleData.transactions
    .filter((item) => item.date.startsWith(transactionFilterMonth))
    .filter((item) => transactionFilterKind === 'all' || item.kind === transactionFilterKind)
    .filter((item) =>
      transactionFilterCategory === 'all' || item.category === transactionFilterCategory,
    )
    .filter((item) => {
      const search = transactionSearch.trim().toLocaleLowerCase('pt-BR')
      if (!search) return true
      return [item.description, item.category, item.account, item.notes]
        .filter((value): value is string => Boolean(value))
        .some((value) => value.toLocaleLowerCase('pt-BR').includes(search))
    })
    .sort((a, b) => b.date.localeCompare(a.date))
  const filteredIncome = filteredTransactions
    .filter((item) => item.kind === 'income')
    .reduce((sum, item) => sum + item.amountCents, 0)
  const filteredExpenses = filteredTransactions
    .filter((item) => item.kind === 'expense')
    .reduce((sum, item) => sum + item.amountCents, 0)

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Nosso Dinheiro, início">
          <span className="brand-mark" aria-hidden="true">
            n
          </span>
          <span>nosso dinheiro</span>
        </a>
        <div className="couple-badge">
          <span className="avatar avatar-one">
            {userName.slice(0, 1).toUpperCase()}
          </span>
          <span className="avatar avatar-two" aria-hidden="true">
            +
          </span>
          <span className="team-name">{teamName}</span>
          <button
            className="header-link"
            onClick={() => {
              setInviteError('')
              setInviteModal(true)
            }}
          >
            Convidar
          </button>
          <button
            className="header-link"
            onClick={() => {
              setPasswordError('')
              setPasswordUpdated(false)
              setPasswordModal(true)
            }}
          >
            Alterar senha
          </button>
          <button className="header-link" onClick={() => void onLogout()}>
            Sair
          </button>
        </div>
      </header>

      <main className="main-content">
        <div className="page-heading">
          <div>
            <p className="eyebrow">FINANÇAS DA FAMÍLIA</p>
            <h1>Olá, Família! 🫶</h1>
            <p className="month-label">
              Acompanhem o dinheiro de <span>{monthLabel}</span> <span>• 4 membros ativos</span>
            </p>
          </div>
          <button
            className="button button-primary desktop-add"
            onClick={() => showTransactionForm()}
          >
            <span aria-hidden="true">+</span> Novo lançamento
          </button>
        </div>

        {dataError && (
          <div className="notice notice-error" role="alert">
            <span>{dataError}</span>
            <button className="header-link" onClick={() => void refreshData()}>
              Tentar novamente
            </button>
          </div>
        )}
        {dataLoading && (
          <div className="notice notice-info" role="status">
            Sincronizando os dados da família…
          </div>
        )}
        <div className="notice notice-info">
          <span className="notice-icon" aria-hidden="true">
            i
          </span>
          ℹ️ Os lançamentos são compartilhados entre todos os membros da família.
        </div>

        <nav className="tab-bar" aria-label="Navegação principal">
          <button
            className={activeTab === 'overview' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('overview')}
          >
            Resumo
          </button>
          <button
            className={activeTab === 'transactions' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('transactions')}
          >
            Lançamentos
          </button>
          <button
            className={activeTab === 'commitments' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('commitments')}
          >
            Compromissos
          </button>
          <button
            className={activeTab === 'planning' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('planning')}
          >
            Planejamento
          </button>
          <button
            className={activeTab === 'calendar' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('calendar')}
          >
            Calendário
          </button>
          <button
            className={activeTab === 'reports' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('reports')}
          >
            Relatórios
          </button>
        </nav>

        {activeTab === 'overview' && (
          <section className="overview">
            <div className="section-heading">
              <div>
                <p className="eyebrow">ANÁLISE MENSAL</p>
                <h2>Resumo do mês</h2>
              </div>
              <div className="month-controls">
                <button
                  className="month-step"
                  aria-label="Mês anterior"
                  onClick={() => setOverviewMonth((month) => shiftMonth(month, -1))}
                >
                  ‹
                </button>
                <strong>{overviewMonthLabel}</strong>
                <button
                  className="month-step"
                  aria-label="Próximo mês"
                  onClick={() => setOverviewMonth((month) => shiftMonth(month, 1))}
                >
                  ›
                </button>
              </div>
            </div>
            <div className="kpi-grid">
              <article className="balance-card kpi-card">
                <div className="balance-copy">
                  <p className="card-kicker">SALDO DO MÊS</p>
                  {overviewBalance < 0 && (
                    <span className="balance-alert">⚠️ Alerta de saldo</span>
                  )}
                  <p className="balance-amount">{formatCurrency(overviewBalance)}</p>
                  <p className="balance-caption">Entradas menos despesas</p>
                </div>
                <div className="balance-art" aria-hidden="true">
                  <span className="art-circle art-circle-one" />
                  <span className="art-circle art-circle-two" />
                  <span className="art-card"><span /><span /><span /></span>
                </div>
              </article>

              <article className="stat-card kpi-card">
                <div className="kpi-card-heading">
                  <span>Total de Entradas</span>
                  <span className="status-badge income-badge">↗ Entrada</span>
                </div>
                <strong>+ {formatCurrency(overviewIncome)}</strong>
                <button className="small-add" aria-label="Registrar entrada" onClick={() => showTransactionForm('income')}>+</button>
              </article>

              <article className="stat-card kpi-card">
                <div className="kpi-card-heading">
                  <span>Total de Despesas</span>
                  <span className="status-badge expense-badge">↘ Despesa</span>
                </div>
                <strong>{formatCurrency(overviewExpenses)}</strong>
                <button className="small-add" aria-label="Registrar gasto" onClick={() => showTransactionForm('expense')}>+</button>
              </article>
            </div>

            <section className="section-block">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">COMPROMISSOS SÃO DÍVIDAS</p>
                  <h2>Status dos compromissos do mês</h2>
                </div>
                <button
                  className="text-button"
                  onClick={() => setActiveTab('commitments')}
                >
                  Ver todos
                </button>
              </div>
              <div className="available-card">
                <div className="available-info">
                  <span className="available-icon" aria-hidden="true">
                    ✓
                  </span>
                  <div>
                    <p>Pagos x em aberto</p>
                    <span>
                      {overviewUnpaidCommitments.length === 0
                        ? upcomingCommitments.length > 0
                          ? `${upcomingCommitments.length} compromisso${upcomingCommitments.length === 1 ? '' : 's'} ${upcomingCommitments.length === 1 ? 'começa' : 'começam'} em ${formatMonth(upcomingCommitments[0].startMonth)}`
                          : 'Todos os compromissos deste mês estão pagos'
                        : `${overviewUnpaidCommitments.length} em aberto · ${monthCommitments.length - overviewUnpaidCommitments.length} pagos`}
                    </span>
                  </div>
                </div>
                <strong>{formatCurrency(overviewCommittedAmount)}</strong>
              </div>
              <div className="report-summary">
                <article className="planning-card">
                  <span>Despesas totais do mês</span>
                  <strong>{formatCurrency(overviewExpenses)}</strong>
                </article>
                <article className="planning-card">
                  <span>Compromissos pagos</span>
                  <strong className="report-income">{formatCurrency(overviewPaidCommitmentsAmount)}</strong>
                </article>
                <article className="planning-card">
                  <span>Compromissos em aberto</span>
                  <strong className={overviewCommittedAmount > 0 ? 'report-negative' : 'report-income'}>
                    {formatCurrency(overviewCommittedAmount)}
                  </strong>
                </article>
              </div>
              <div className="planning-list">
                {overviewExpenseHistory.map((entry) => (
                  <article className="planning-card" key={`overview-expense-${entry.month}`}>
                    <div className="planning-card-heading">
                      <strong>{formatMonth(entry.month)}</strong>
                      <strong>{formatCurrency(entry.expenses)}</strong>
                    </div>
                    <small>Despesas do mês (lançamentos + compromissos)</small>
                  </article>
                ))}
              </div>
              {monthCommitments.length > 0 && (
                <div className="commitment-preview">
                  {monthCommitments.slice(0, 3).map((item) => (
                    <div className="commitment-row" key={item.id}>
                      <span className="commitment-dot" aria-hidden="true" />
                      <span className="commitment-name">{item.name}</span>
                      <span className="commitment-date">
                        dia {item.dueDay}
                      </span>
                      <strong>{formatCurrency(item.amountCents)}</strong>
                    </div>
                  ))}
                </div>
              )}
              {upcomingCommitments.length > 0 && (
                <div className="commitment-preview">
                  {upcomingCommitments.slice(0, 3).map((item) => (
                    <div className="commitment-row" key={item.id}>
                      <span className="commitment-dot" aria-hidden="true" />
                      <span className="commitment-name">{item.name}</span>
                      <span className="commitment-date">
                        a partir de {formatMonth(item.startMonth)}
                      </span>
                      <strong>{formatCurrency(item.amountCents)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="section-block transactions-block">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">MOVIMENTAÇÕES</p>
                  <h2>Últimos lançamentos</h2>
                </div>
                <button
                  className="text-button"
                  onClick={() => setActiveTab('transactions')}
                >
                  Ver todos
                </button>
              </div>
              {recentTransactions.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-illustration" aria-hidden="true">
                    +
                  </span>
                  <div>
                    <strong>O primeiro registro é o começo</strong>
                    <p>
                      Anotem uma entrada ou um gasto para começar a entender
                      {` ${overviewMonthLabel}.`}
                    </p>
                  </div>
                  <button
                    className="button button-secondary"
                    onClick={() => showTransactionForm()}
                  >
                    Registrar agora
                  </button>
                </div>
              ) : (
                <TransactionList
                  items={recentTransactions}
                  onEdit={showTransactionEditor}
                  onRemove={(item) => void removeTransaction(item)}
                  disabled={saving}
                />
              )}
            </section>

            {overviewMonthTransactions.filter(
              (item) => item.kind === 'expense' && item.amountCents <= 2000,
            ).length >= 3 && (
              <section className="learning-card">
                <span className="learning-icon" aria-hidden="true">
                  ✦
                </span>
                <div>
                  <p className="eyebrow">UM OLHAR SOBRE OS HÁBITOS</p>
                  <h2>Os pequenos gastos também contam</h2>
                  <p>
                    Vocês registraram{' '}
                    {
                      overviewMonthTransactions.filter(
                        (item) =>
                          item.kind === 'expense' && item.amountCents <= 2000,
                      ).length
                    }{' '}
                    gastos de até R$ 20, somando{' '}
                    {formatCurrency(
                      overviewMonthTransactions
                        .filter(
                          (item) =>
                            item.kind === 'expense' &&
                            item.amountCents <= 2000,
                        )
                        .reduce((sum, item) => sum + item.amountCents, 0),
                    )}
                    .
                  </p>
                </div>
              </section>
            )}
          </section>
        )}

        {activeTab === 'transactions' && (
          <section className="section-block page-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">HISTÓRICO DO MÊS</p>
                <h2>Lançamentos</h2>
              </div>
              <button
                className="button button-primary"
                onClick={() => showTransactionForm()}
              >
                <span aria-hidden="true">+</span> Adicionar
              </button>
            </div>
            <div className="transaction-toolbar">
              <label className="transaction-search">
                Buscar
                <input
                  type="search"
                  value={transactionSearch}
                  onChange={(event) => setTransactionSearch(event.target.value)}
                  placeholder="Descrição, categoria ou conta"
                />
              </label>
              <label>
                Mês
                <input
                  type="month"
                  value={transactionFilterMonth}
                  onChange={(event) => setTransactionFilterMonth(event.target.value)}
                />
              </label>
              <label>
                Tipo
                <select
                  value={transactionFilterKind}
                  onChange={(event) => setTransactionFilterKind(event.target.value as TransactionKind | 'all')}
                >
                  <option value="all">Todos</option>
                  <option value="income">Entradas</option>
                  <option value="expense">Gastos</option>
                </select>
              </label>
              <label>
                Categoria
                <select
                  value={transactionFilterCategory}
                  onChange={(event) => setTransactionFilterCategory(event.target.value)}
                >
                  <option value="all">Todas</option>
                  {transactionFilterCategories.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="report-summary transaction-summary">
              <article className="planning-card"><span>Entradas filtradas</span><strong className="report-income">{formatCurrency(filteredIncome)}</strong></article>
              <article className="planning-card"><span>Gastos filtrados</span><strong>{formatCurrency(filteredExpenses)}</strong></article>
              <article className="planning-card"><span>Saldo filtrado</span><strong className={filteredIncome - filteredExpenses < 0 ? 'report-negative' : 'report-income'}>{formatCurrency(filteredIncome - filteredExpenses)}</strong></article>
            </div>
            {filteredTransactions.length === 0 ? (
              <EmptyMessage text="Nenhum lançamento encontrado com os filtros selecionados." />
            ) : (
              <TransactionList
                items={filteredTransactions}
                onEdit={showTransactionEditor}
                onRemove={(item) => void removeTransaction(item)}
                onDetails={(item) => setTransactionDetails(item)}
                disabled={saving}
              />
            )}
          </section>
        )}

        {activeTab === 'commitments' && (
          <section className="section-block page-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">CONTAS E DÍVIDAS</p>
                <h2>Compromissos fixos</h2>
              </div>
              <button
                className="button button-primary"
                onClick={() => setCommitmentModal(true)}
              >
                <span aria-hidden="true">+</span> Adicionar
              </button>
            </div>
            <p className="commitment-note">
              Todo compromisso já entra como despesa do mês. Marcar como pago
              serve para controle e registra a quitação no histórico.
            </p>
            {listedCommitments.length === 0 ? (
              <EmptyMessage text="Adicionem uma conta ou dívida para acompanhar o valor e quando ela termina." />
            ) : (
              <div className="commitment-list">
                {listedCommitments
                  .slice()
                  .sort(
                    (a, b) =>
                      a.startMonth.localeCompare(b.startMonth) ||
                      a.dueDay - b.dueDay,
                  )
                  .map((item) => {
                    const startsLater = item.startMonth > currentMonth
                    const paid = paidCommitmentIds.has(item.id)
                    return (
                      <article className="commitment-card" key={item.id}>
                        <div className="commitment-card-icon" aria-hidden="true">
                          {paid ? '✓' : '↻'}
                        </div>
                        <div className="commitment-card-copy">
                          <strong>{item.name}</strong>
                          <span>
                            {startsLater
                              ? `Começa em ${formatMonth(item.startMonth)} · vence dia ${item.dueDay}`
                              : `Vence dia ${item.dueDay}`}
                            {!startsLater &&
                              (item.endDate
                                ? ` · até ${formatDate(item.endDate)}`
                                : ' · recorrente')}
                          </span>
                        </div>
                        <div className="commitment-card-action">
                          <strong>{formatCurrency(item.amountCents)}</strong>
                          {startsLater ? (
                            <span className="paid-label">
                              Ainda não começa neste mês
                            </span>
                          ) : paid ? (
                            <span className="paid-label">Pago este mês</span>
                          ) : (
                            <button
                              className="mark-paid-button"
                              disabled={saving}
                              onClick={() => markCommitmentPaid(item)}
                            >
                              Marcar como pago
                            </button>
                          )}
                          <RecordActions
                            label={item.name}
                            disabled={saving}
                            onEdit={() => showCommitmentEditor(item)}
                            onRemove={() => void removeCommitment(item)}
                          />
                        </div>
                      </article>
                    )
                  })}
              </div>
            )}
          </section>
        )}

        {activeTab === 'planning' && (
          <section className="section-block page-section planning-page">
            <div className="section-heading">
              <div>
                <p className="eyebrow">PLANOS DO CASAL</p>
                <h2>Planejamento financeiro</h2>
              </div>
            </div>
            {visibleData.planningError && (
              <div className="notice notice-error" role="alert">
                <span>
                  O planejamento ainda precisa da tabela Appwrite <strong>planning</strong>
                  {' '}com Row Security, criação autenticada e índice ascendente em
                  {' '}<strong>householdId</strong>. Detalhe: {visibleData.planningError}
                </span>
              </div>
            )}

            <section className="planning-section">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">ORÇAMENTO DE {monthLabel.toUpperCase()}</p>
                  <h3>Limites por categoria</h3>
                </div>
                <button
                  className="button button-secondary"
                  disabled={Boolean(visibleData.planningError)}
                  onClick={() => openPlanningEditor('budget')}
                >
                  + Novo limite
                </button>
              </div>
              {currentBudgets.length === 0 ? (
                <EmptyMessage text="Definam um limite para acompanhar quanto ainda podem gastar em cada categoria." />
              ) : (
                <div className="planning-list">
                  {currentBudgets.map((budget) => {
                    const spent = monthTransactions
                      .filter((item) => item.kind === 'expense' && item.category === budget.category)
                      .reduce((sum, item) => sum + item.amountCents, 0)
                    const percent = budget.limitCents > 0
                      ? Math.min(100, Math.round((spent / budget.limitCents) * 100))
                      : 0
                    return (
                      <article className="planning-card" key={budget.id}>
                        <div className="planning-card-heading">
                          <div>
                            <strong>{budget.category}</strong>
                            <span>{formatCurrency(spent)} de {formatCurrency(budget.limitCents)}</span>
                          </div>
                          <RecordActions
                            label={`orçamento de ${budget.category}`}
                            disabled={saving}
                            onEdit={() => openPlanningEditor('budget', budget)}
                            onRemove={() => void removePlanningRecord('budget', budget)}
                          />
                        </div>
                        <div className="progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                          <span className={spent > budget.limitCents ? 'progress-fill over-budget' : 'progress-fill'} style={{ width: `${percent}%` }} />
                        </div>
                        <small>{spent > budget.limitCents ? `Passou ${formatCurrency(spent - budget.limitCents)} do limite` : `Restam ${formatCurrency(budget.limitCents - spent)}`}</small>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="planning-section">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">OBJETIVOS</p>
                  <h3>Metas de vocês</h3>
                </div>
                <button
                  className="button button-secondary"
                  disabled={Boolean(visibleData.planningError)}
                  onClick={() => openPlanningEditor('goal')}
                >
                  + Nova meta
                </button>
              </div>
              {visibleData.goals.length === 0 ? (
                <EmptyMessage text="Criem uma meta e atualizem o valor guardado para acompanhar o progresso." />
              ) : (
                <div className="planning-grid">
                  {visibleData.goals.map((goal) => {
                    const percent = goal.targetAmountCents > 0
                      ? Math.min(100, Math.round((goal.savedAmountCents / goal.targetAmountCents) * 100))
                      : 0
                    return (
                      <article className="planning-card" key={goal.id}>
                        <div className="planning-card-heading">
                          <div>
                            <strong>{goal.name}</strong>
                            <span>{formatCurrency(goal.savedAmountCents)} de {formatCurrency(goal.targetAmountCents)}</span>
                          </div>
                          <RecordActions
                            label={`meta ${goal.name}`}
                            disabled={saving}
                            onEdit={() => openPlanningEditor('goal', goal)}
                            onRemove={() => void removePlanningRecord('goal', goal)}
                          />
                        </div>
                        <div className="progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                          <span className="progress-fill" style={{ width: `${percent}%` }} />
                        </div>
                        <small>{percent}% concluído{goal.targetDate ? ` · prazo ${formatDate(goal.targetDate)}` : ''}</small>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="planning-section">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">CONTAS E CARTÕES</p>
                  <h3>Saldos manuais</h3>
                </div>
                <button
                  className="button button-secondary"
                  disabled={Boolean(visibleData.planningError)}
                  onClick={() => openPlanningEditor('account')}
                >
                  + Adicionar conta
                </button>
              </div>
              <p className="commitment-note">Atualizem o saldo manualmente. A conexão automática com bancos ficou para uma etapa futura.</p>
              {visibleData.accounts.length === 0 ? (
                <EmptyMessage text="Adicionem conta corrente, poupança, dinheiro ou cartão para ver os saldos juntos." />
              ) : (
                <div className="planning-grid">
                  {visibleData.accounts.map((accountItem) => (
                    <article className="planning-card account-card" key={accountItem.id}>
                      <div className="planning-card-heading">
                        <div>
                          <strong>{accountItem.name}</strong>
                          <span>{accountItem.type === 'creditCard' ? 'Cartão de crédito' : accountItem.type === 'checking' ? 'Conta corrente' : accountItem.type === 'savings' ? 'Poupança' : 'Dinheiro'}</span>
                        </div>
                        <RecordActions
                          label={`conta ${accountItem.name}`}
                          disabled={saving}
                          onEdit={() => openPlanningEditor('account', accountItem)}
                          onRemove={() => void removePlanningRecord('account', accountItem)}
                        />
                      </div>
                      <strong className="planning-amount">{formatCurrency(accountItem.balanceCents)}</strong>
                      {accountItem.type === 'creditCard' && (
                        <small>
                          Limite {formatCurrency(accountItem.creditLimitCents)}
                          {accountItem.dueDay > 0 ? ` · vence dia ${accountItem.dueDay}` : ''}
                        </small>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="planning-section">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">QUITAÇÃO DE DÍVIDAS</p>
                  <h3>Plano de pagamento</h3>
                </div>
                <button
                  className="button button-secondary"
                  disabled={Boolean(visibleData.planningError)}
                  onClick={() => openPlanningEditor('debt')}
                >
                  + Nova dívida
                </button>
              </div>
              <div className="strategy-toggle" aria-label="Estratégia para priorizar dívidas">
                <button className={payoffStrategy === 'avalanche' ? 'selected' : ''} onClick={() => setPayoffStrategy('avalanche')}>Maior juros primeiro</button>
                <button className={payoffStrategy === 'snowball' ? 'selected' : ''} onClick={() => setPayoffStrategy('snowball')}>Menor saldo primeiro</button>
              </div>
              {orderedDebts.length === 0 ? (
                <EmptyMessage text="Cadastrem o saldo, os juros e a parcela mensal para estimar o tempo de quitação." />
              ) : (
                <div className="planning-list">
                  {orderedDebts.map((debt, index) => {
                    const months = payoffMonths(debt)
                    return (
                      <article className="planning-card debt-card" key={debt.id}>
                        <div className="planning-card-heading">
                          <div>
                            <strong>{index === 0 ? 'Prioridade' : `Depois · ${index + 1}`} · {debt.name}</strong>
                            <span>Saldo {formatCurrency(debt.balanceCents)} · juros {((debt.annualInterestBps / 100)).toLocaleString('pt-BR')}% ao ano</span>
                          </div>
                          <RecordActions
                            label={`dívida ${debt.name}`}
                            disabled={saving}
                            onEdit={() => openPlanningEditor('debt', debt)}
                            onRemove={() => void removePlanningRecord('debt', debt)}
                          />
                        </div>
                        <p className="debt-projection">
                          {months === null
                            ? 'A parcela precisa superar os juros para a dívida diminuir.'
                            : months === 0
                              ? 'Dívida quitada.'
                              : `Estimativa: ${formatDurationMonths(months)} pagando ${formatCurrency(debt.monthlyPaymentCents)} por mês.`}
                        </p>
                        {months !== 0 && (
                          <button className="mark-paid-button" disabled={saving} onClick={() => void recordDebtPayment(debt)}>
                            Registrar parcela deste mês
                          </button>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          </section>
        )}

        {activeTab === 'calendar' && (
          <section className="section-block page-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">VENCIMENTOS</p>
                <h2>Calendário de contas</h2>
              </div>
              <div className="month-controls">
                <button className="month-step" aria-label="Mês anterior" onClick={() => setCalendarMonth((month) => shiftMonth(month, -1))}>‹</button>
                <strong>{formatMonth(calendarMonth)}</strong>
                <button className="month-step" aria-label="Próximo mês" onClick={() => setCalendarMonth((month) => shiftMonth(month, 1))}>›</button>
              </div>
            </div>
            <div className="reminder-panel">
              <div>
                <strong>Lembretes de vencimento</strong>
                <span>O app avisa neste aparelho quando vocês abrirem o app perto do vencimento.</span>
              </div>
              <button className="button button-secondary" onClick={() => void enableReminders()} disabled={notificationPermission === 'granted'}>
                {notificationPermission === 'granted' ? 'Lembretes ativados' : 'Ativar lembretes'}
              </button>
            </div>
            {calendarCommitments.length === 0 ? (
              <EmptyMessage text="Não há contas recorrentes neste mês." />
            ) : (
              <div className="planning-list calendar-list">
                {calendarCommitments.map(({ item, date }) => {
                  const paid = calendarPaidIds.has(item.id)
                  return (
                    <article className="planning-card calendar-card" key={`${item.id}-${calendarMonth}`}>
                      <div className="calendar-day">
                        <strong>{Number(date.slice(8, 10))}</strong>
                        <span>{formatMonth(calendarMonth).split(' ')[0]}</span>
                      </div>
                      <div className="planning-card-heading">
                        <div>
                          <strong>{item.name}</strong>
                          <span>{paid ? 'Pago' : 'Vencimento previsto'}</span>
                        </div>
                        <strong className="planning-amount">{formatCurrency(item.amountCents)}</strong>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        )}

        {activeTab === 'reports' && (
          <section className="section-block page-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">ANÁLISE</p>
                <h2>Relatórios</h2>
              </div>
              <div className="month-controls">
                <button className="month-step" aria-label="Mês anterior" onClick={() => setReportMonth((month) => shiftMonth(month, -1))}>‹</button>
                <strong>{formatMonth(reportMonth)}</strong>
                <button className="month-step" aria-label="Próximo mês" onClick={() => setReportMonth((month) => shiftMonth(month, 1))}>›</button>
              </div>
            </div>
            <div className="report-summary">
              <article className="planning-card"><span>Entradas</span><strong className="report-income">{formatCurrency(reportIncome)}</strong></article>
              <article className="planning-card"><span>Gastos</span><strong>{formatCurrency(reportExpenses)}</strong></article>
              <article className="planning-card"><span>Resultado</span><strong className={reportIncome - reportExpenses < 0 ? 'report-negative' : 'report-income'}>{formatCurrency(reportIncome - reportExpenses)}</strong></article>
            </div>
            <p className="commitment-note">
              Gastos incluem lançamentos avulsos e compromissos ativos no mês.
            </p>
            <section className="planning-section">
              <div className="section-heading"><div><p className="eyebrow">PARA ONDE VAI</p><h3>Gastos por categoria</h3></div></div>
              {reportCategoryExpenses.length === 0 ? (
                <EmptyMessage text="Ainda não há gastos registrados neste mês." />
              ) : (
                <div className="planning-list">
                  {reportCategoryExpenses.map((item) => (
                    <div className="report-category" key={item.category}>
                      <div><strong>{item.category}</strong><strong>{formatCurrency(item.cents)}</strong></div>
                      <div className="progress-track"><span className="progress-fill" style={{ width: `${Math.round((item.cents / reportCategoryExpenses[0].cents) * 100)}%` }} /></div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="planning-section">
              <div className="section-heading"><div><p className="eyebrow">ÚLTIMOS 6 MESES</p><h3>Entradas e gastos</h3></div></div>
              <div className="monthly-chart">
                {sixMonthReport.map((month) => {
                  const max = Math.max(1, ...sixMonthReport.map((entry) => Math.max(entry.income, entry.expenses)))
                  return (
                    <div className="monthly-chart-column" key={month.month}>
                      <div className="monthly-chart-bars">
                        <span className="chart-bar chart-income" title={`Entradas ${formatCurrency(month.income)}`} style={{ height: `${Math.max(month.income ? 3 : 0, Math.round((month.income / max) * 100))}%` }} />
                        <span className="chart-bar chart-expense" title={`Gastos ${formatCurrency(month.expenses)}`} style={{ height: `${Math.max(month.expenses ? 3 : 0, Math.round((month.expenses / max) * 100))}%` }} />
                      </div>
                      <small>{formatMonth(month.month).split(' ')[0]}</small>
                    </div>
                  )
                })}
              </div>
              <div className="chart-legend"><span><i className="legend-income" /> Entradas</span><span><i className="legend-expense" /> Gastos</span></div>
            </section>
          </section>
        )}
      </main>

      <nav className="mobile-bottom-nav" aria-label="Navegação móvel">
        <button className={activeTab === 'overview' ? 'active' : ''} type="button" onClick={() => setActiveTab('overview')}>
          <span aria-hidden="true">⌂</span>
          <small>Resumo</small>
        </button>
        <button className={activeTab === 'transactions' ? 'active' : ''} type="button" onClick={() => setActiveTab('transactions')}>
          <span aria-hidden="true">≡</span>
          <small>Lançamentos</small>
        </button>
        <button className="mobile-new-entry" type="button" aria-label="Novo lançamento" onClick={() => showTransactionForm()}>
          <span aria-hidden="true">+</span>
        </button>
        <button className={activeTab === 'commitments' ? 'active' : ''} type="button" onClick={() => setActiveTab('commitments')}>
          <span aria-hidden="true">◫</span>
          <small>Compromissos</small>
        </button>
        <button className={activeTab === 'planning' ? 'active' : ''} type="button" onClick={() => setActiveTab('planning')}>
          <span aria-hidden="true">▤</span>
          <small>Planejamento</small>
        </button>
      </nav>

      <footer className="app-footer">
        <span>Feito para cuidar do dinheiro juntos.</span>
        <span>Os dados são sincronizados pelo Appwrite no espaço da família.</span>
      </footer>

      {transactionModal && (
        <Modal
          title={
            editingTransaction
              ? transactionKind === 'expense'
                ? 'Editar gasto'
                : 'Editar entrada'
              : transactionKind === 'expense'
                ? 'Novo gasto'
                : 'Nova entrada'
          }
          onClose={() => {
            setTransactionModal(false)
            setEditingTransaction(null)
          }}
        >
          <form className="form-stack" onSubmit={saveTransaction}>
            <div className="segmented-control">
              <button
                type="button"
                className={transactionKind === 'expense' ? 'selected' : ''}
                onClick={() => setTransactionKind('expense')}
              >
                Gasto
              </button>
              <button
                type="button"
                className={transactionKind === 'income' ? 'selected' : ''}
                onClick={() => setTransactionKind('income')}
              >
                Entrada
              </button>
            </div>
            <input type="hidden" name="kind" value={transactionKind} />
            <label>
              Descrição
              <input
                autoFocus
                name="description"
                defaultValue={editingTransaction?.description ?? ''}
                placeholder={
                  transactionKind === 'expense'
                    ? 'Ex.: pão, mercado, conta de luz'
                    : 'Ex.: salário, retirada, venda'
                }
                required
                maxLength={70}
              />
            </label>
            <div className="form-row">
              <label>
                Valor
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0,00"
                  defaultValue={
                    editingTransaction
                      ? (editingTransaction.amountCents / 100).toFixed(2)
                      : ''
                  }
                  required
                />
              </label>
              <label>
                Data
                <input
                  name="date"
                  type="date"
                  defaultValue={editingTransaction?.date ?? localDateString(today)}
                  required
                />
              </label>
            </div>
            <label>
              Categoria
              <select
                name="category"
                defaultValue={
                  editingTransaction?.category ??
                  (transactionKind === 'expense' ? 'Alimentação' : 'Salário')
                }
                key={`${transactionKind}-${editingTransaction?.id ?? 'new'}`}
              >
                {(transactionKind === 'expense'
                  ? expenseCategories
                  : incomeCategories
                ).map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-row">
              <label>
                Conta de origem/destino
                <input
                  name="account"
                  defaultValue={editingTransaction?.account ?? ''}
                  placeholder="Ex.: conta corrente, carteira"
                  maxLength={70}
                />
              </label>
              <label>
                Situação
                <select
                  name="status"
                  defaultValue={editingTransaction?.status ?? 'confirmed'}
                >
                  <option value="confirmed">Confirmado</option>
                  <option value="pending">Pendente</option>
                </select>
              </label>
            </div>
            <label>
              Observações
              <textarea
                name="notes"
                defaultValue={editingTransaction?.notes ?? ''}
                placeholder="Detalhes úteis sobre este lançamento"
                maxLength={240}
                rows={3}
              />
            </label>
            <p className="form-note">
              O lançamento será salvo no espaço da família e sincronizado entre todos.
            </p>
            <button
              className="button button-primary form-submit"
              type="submit"
              disabled={saving}
            >
              {saving
                ? 'Salvando…'
                : editingTransaction
                  ? 'Salvar alterações'
                  : 'Salvar lançamento'}
            </button>
          </form>
        </Modal>
      )}

      {transactionDetails && (
        <Modal
          title="Detalhes do lançamento"
          onClose={() => setTransactionDetails(null)}
        >
          <div className="transaction-details">
            <div className="transaction-details-heading">
              <span className={`transaction-icon ${transactionDetails.kind}`} aria-hidden="true">
                {transactionDetails.kind === 'income' ? '↙' : '↗'}
              </span>
              <div>
                <strong>{transactionDetails.description}</strong>
                <span>{formatDate(transactionDetails.date)} · {transactionDetails.category}</span>
              </div>
              <strong className={`transaction-amount ${transactionDetails.kind}`}>
                {transactionDetails.kind === 'income' ? '+' : '−'}
                {formatCurrency(transactionDetails.amountCents)}
              </strong>
            </div>
            <dl>
              <div><dt>Tipo</dt><dd>{transactionDetails.kind === 'income' ? 'Entrada' : 'Gasto'}</dd></div>
              <div><dt>Situação</dt><dd>{transactionDetails.status === 'pending' ? 'Pendente' : 'Confirmado'}</dd></div>
              <div><dt>Conta</dt><dd>{transactionDetails.account || 'Não informada'}</dd></div>
              <div><dt>Observações</dt><dd>{transactionDetails.notes || 'Nenhuma observação'}</dd></div>
            </dl>
            <div className="form-row transaction-detail-actions">
              <button
                className="button button-secondary"
                type="button"
                onClick={() => {
                  showTransactionEditor(transactionDetails)
                  setTransactionDetails(null)
                }}
              >
                Editar lançamento
              </button>
              <button
                className="button button-danger"
                type="button"
                disabled={saving}
                onClick={() => {
                  void removeTransaction(transactionDetails)
                  setTransactionDetails(null)
                }}
              >
                Excluir
              </button>
            </div>
          </div>
        </Modal>
      )}

      {commitmentModal && (
        <Modal
          title={editingCommitment ? 'Editar compromisso fixo' : 'Novo compromisso fixo'}
          onClose={() => {
            setCommitmentError('')
            setCommitmentModal(false)
            setEditingCommitment(null)
          }}
        >
          <form className="form-stack" onSubmit={saveCommitment}>
            {commitmentError && (
              <div className="notice notice-error" role="alert">
                {commitmentError}
              </div>
            )}
            <label>
              Nome da conta ou dívida
              <input
                autoFocus
                name="name"
                defaultValue={editingCommitment?.name ?? ''}
                placeholder="Ex.: parcela do carro"
                required
                maxLength={70}
              />
            </label>
            <div className="form-row">
              <label>
                Valor mensal
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0,00"
                  defaultValue={
                    editingCommitment
                      ? (editingCommitment.amountCents / 100).toFixed(2)
                      : ''
                  }
                  required
                />
              </label>
              <label>
                Próximo vencimento
                <input
                  name="dueDate"
                  type="date"
                  defaultValue={
                    editingCommitment
                      ? `${editingCommitment.startMonth}-${String(editingCommitment.dueDay).padStart(2, '0')}`
                      : localDateString(today)
                  }
                  required
                />
              </label>
            </div>
            <label>
              Termina em <span className="optional-label">(opcional)</span>
              <input
                name="endDate"
                type="date"
                defaultValue={editingCommitment?.endDate ?? ''}
              />
            </label>
            <p className="form-note">
              O valor será considerado nos compromissos mensais até a data de
              término.
            </p>
            <button
              className="button button-primary form-submit"
              type="submit"
              disabled={saving}
            >
              {saving
                ? 'Salvando…'
                : editingCommitment
                  ? 'Salvar alterações'
                  : 'Salvar compromisso'}
            </button>
          </form>
        </Modal>
      )}

      {planningModal && (
        <Modal
          title={
            editingPlan
              ? planningModal === 'budget'
                ? 'Editar limite mensal'
                : planningModal === 'goal'
                  ? 'Editar meta'
                  : planningModal === 'account'
                    ? 'Editar conta ou cartão'
                    : 'Editar plano de dívida'
              : planningModal === 'budget'
                ? 'Novo limite mensal'
                : planningModal === 'goal'
                  ? 'Nova meta da família'
                  : planningModal === 'account'
                    ? 'Adicionar conta ou cartão'
                    : 'Novo plano de dívida'
          }
          onClose={() => {
            setPlanningModal(null)
            setEditingPlan(null)
            setPlanningFormError('')
          }}
        >
          <form className="form-stack" onSubmit={savePlanningRecord}>
            {planningFormError && (
              <div className="notice notice-error" role="alert">{planningFormError}</div>
            )}
            {planningModal === 'budget' && (
              <>
                <label>
                  Categoria
                  <select name="category" defaultValue={(editingPlan as Budget | null)?.category ?? expenseCategories[0]}>
                    {expenseCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                  </select>
                </label>
                <label>
                  Mês
                  <input name="month" type="month" defaultValue={(editingPlan as Budget | null)?.month ?? currentMonth} required />
                </label>
                <label>
                  Limite de gastos
                  <input name="limit" type="number" min="0.01" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as Budget).limitCents ?? 0) / 100).toFixed(2) : ''} placeholder="0,00" required />
                </label>
              </>
            )}
            {planningModal === 'goal' && (
              <>
                <label>Nome da meta<input name="name" maxLength={70} defaultValue={(editingPlan as SavingsGoal | null)?.name ?? ''} placeholder="Ex.: viagem, reserva de emergência" required /></label>
                <div className="form-row">
                  <label>Valor desejado<input name="targetAmount" type="number" min="0.01" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as SavingsGoal).targetAmountCents ?? 0) / 100).toFixed(2) : ''} placeholder="0,00" required /></label>
                  <label>Já guardado<input name="savedAmount" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as SavingsGoal).savedAmountCents ?? 0) / 100).toFixed(2) : '0'} placeholder="0,00" required /></label>
                </div>
                <label>Prazo <span className="optional-label">(opcional)</span><input name="targetDate" type="date" defaultValue={(editingPlan as SavingsGoal | null)?.targetDate ?? ''} /></label>
                <p className="form-note">Atualizem o campo “Já guardado” para registrar novos aportes.</p>
              </>
            )}
            {planningModal === 'account' && (
              <>
                <label>Nome<input name="name" maxLength={70} defaultValue={(editingPlan as Account | null)?.name ?? ''} placeholder="Ex.: conta principal" required /></label>
                <label>Tipo de conta
                  <select name="type" defaultValue={(editingPlan as Account | null)?.type ?? 'checking'}>
                    <option value="checking">Conta corrente</option>
                    <option value="savings">Poupança</option>
                    <option value="cash">Dinheiro</option>
                    <option value="creditCard">Cartão de crédito</option>
                  </select>
                </label>
                <label>Saldo atual ou fatura aberta<input name="balance" type="number" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as Account).balanceCents ?? 0) / 100).toFixed(2) : '0'} required /></label>
                <div className="form-row">
                  <label>Limite do cartão<input name="creditLimit" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as Account).creditLimitCents ?? 0) / 100).toFixed(2) : '0'} /></label>
                  <label>Dia de vencimento<input name="dueDay" type="number" min="0" max="31" step="1" defaultValue={editingPlan ? ((editingPlan as Account).dueDay ?? 0) : '0'} /></label>
                </div>
              </>
            )}
            {planningModal === 'debt' && (
              <>
                <label>Nome da dívida<input name="name" maxLength={70} defaultValue={(editingPlan as DebtPlan | null)?.name ?? ''} placeholder="Ex.: empréstimo pessoal" required /></label>
                <label>Saldo devedor atual<input name="balance" type="number" min="0.01" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as DebtPlan).balanceCents ?? 0) / 100).toFixed(2) : ''} required /></label>
                <div className="form-row">
                  <label>Juros ao ano (%)<input name="annualInterest" type="number" min="0" max="999" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as DebtPlan).annualInterestBps ?? 0) / 100).toFixed(2) : '0'} required /></label>
                  <label>Parcela mensal<input name="monthlyPayment" type="number" min="0.01" step="0.01" inputMode="decimal" defaultValue={editingPlan ? (((editingPlan as DebtPlan).monthlyPaymentCents ?? 0) / 100).toFixed(2) : ''} required /></label>
                </div>
                <p className="form-note">A estimativa considera juros compostos mensais e parcela fixa. Confiram com o contrato do credor.</p>
              </>
            )}
            <button className="button button-primary form-submit" type="submit" disabled={saving || Boolean(visibleData.planningError)}>
              {saving ? 'Salvando…' : editingPlan ? 'Salvar alterações' : 'Salvar'}
            </button>
          </form>
        </Modal>
      )}

      {inviteModal && (
        <Modal
          title={inviteSentEmail ? 'Convite enviado' : 'Convidar para o espaço da família'}
          onClose={() => {
            setInviteModal(false)
            setInviteSentEmail('')
            setInviteMessageCopied(false)
          }}
        >
          {inviteSentEmail ? (
            <div className="form-stack">
              <div className="notice notice-info" role="status">
                Um link de convite novo foi enviado para <strong>{inviteSentEmail}</strong>. Usem esse link; qualquer convite pendente anterior foi cancelado.
              </div>
              <ol className="form-note invite-steps">
                <li>Ela deve abrir esse e-mail e tocar em “Aceitar convite”.</li>
                <li>Se ainda não tiver acesso, cria a conta usando esse mesmo e-mail.</li>
                <li>Depois, entra no app para ver os dados compartilhados.</li>
              </ol>
              <p className="form-note">
                Peça para conferir Spam, Lixo eletrônico e Promoções. O link de
                aceitação é pessoal e chega somente no e-mail convidado.
              </p>
              <button
                className="button button-secondary form-submit"
                type="button"
                onClick={async () => {
                  const message = `Oi! Te convidei para o nosso espaço no Nosso Dinheiro. Primeiro, abra o app: ${window.location.origin}. O Appwrite também enviou um convite para ${inviteSentEmail}; aceite pelo link desse e-mail (confira Spam/Promoções) e use esse mesmo endereço para criar sua conta.`
                  try {
                    await navigator.clipboard.writeText(message)
                    setInviteMessageCopied(true)
                  } catch {
                    setInviteError('Não consegui copiar automaticamente. Você pode selecionar e copiar o texto do convite.')
                  }
                }}
              >
                {inviteMessageCopied ? 'Mensagem copiada' : 'Copiar mensagem para WhatsApp'}
              </button>
              {inviteError && (
                <div className="notice notice-error" role="alert">
                  {inviteError}
                </div>
              )}
            </div>
          ) : (
            <form className="form-stack" onSubmit={submitInvitation}>
              {inviteError && (
                <div className="notice notice-error" role="alert">
                  {inviteError}
                </div>
              )}
              <label>
                E-mail da pessoa que você quer convidar
                <input
                  autoFocus
                  name="email"
                  type="email"
                  placeholder="nome@exemplo.com"
                  required
                />
              </label>
              <p className="form-note">
                O link chega nesse e-mail. Se já havia um convite pendente para
                o endereço, esta ação cancela o link antigo e envia um novo.
                Ela deve abrir o mais recente e usar esse mesmo e-mail no app.
              </p>
              <button
                className="button button-primary form-submit"
                type="submit"
                disabled={saving}
              >
                {saving ? 'Enviando…' : 'Enviar ou renovar convite'}
              </button>
            </form>
          )}
        </Modal>
      )}

      {passwordModal && (
        <Modal
          title="Alterar senha"
          onClose={() => setPasswordModal(false)}
        >
          {passwordUpdated ? (
            <div className="form-stack">
              <div className="notice notice-info" role="status">
                Senha atualizada. Use a nova senha nos próximos acessos.
              </div>
              <button
                className="button button-primary form-submit"
                type="button"
                onClick={() => setPasswordModal(false)}
              >
                Concluir
              </button>
            </div>
          ) : (
            <form className="form-stack" onSubmit={submitPasswordChange}>
              {passwordError && (
                <div className="notice notice-error" role="alert">
                  {passwordError}
                </div>
              )}
              <p className="form-note">
                Quem entrou por convite pode definir a senha agora. Se já tinha
                uma senha, informe a atual; no primeiro acesso por convite,
                deixe esse campo vazio.
              </p>
              <label>
                Senha atual <span className="optional-label">(opcional)</span>
                <input
                  name="oldPassword"
                  type="password"
                  autoComplete="current-password"
                />
              </label>
              <label>
                Nova senha
                <input
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>
              <label>
                Confirme a nova senha
                <input
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>
              <button
                className="button button-primary form-submit"
                type="submit"
                disabled={saving}
              >
                {saving ? 'Salvando…' : 'Salvar nova senha'}
              </button>
            </form>
          )}
        </Modal>
      )}
    </div>
  )
}

function TransactionList({
  items,
  onEdit,
  onRemove,
  onDetails,
  disabled,
}: {
  items: Transaction[]
  onEdit: (transaction: Transaction) => void
  onRemove: (transaction: Transaction) => void
  onDetails?: (transaction: Transaction) => void
  disabled: boolean
}) {
  return (
    <div className="transaction-list">
      {items.map((item) => (
        <article className="transaction-row" key={item.id}>
          <span
            className={`transaction-icon ${item.kind}`}
            aria-hidden="true"
          >
            {item.kind === 'income' ? '↙' : '↗'}
          </span>
          <button
            className="transaction-copy transaction-copy-button"
            type="button"
            onClick={() => onDetails?.(item) ?? onEdit(item)}
          >
            <strong>{item.description}</strong>
            <span>
              {item.category} <span className="date-divider">·</span>{' '}
              {formatDate(item.date)}
              {item.account ? ` · ${item.account}` : ''}
            </span>
            {item.notes && <small>{item.notes}</small>}
            {item.status === 'pending' && <em className="status-pending">Pendente</em>}
          </button>
          <strong className={`transaction-amount ${item.kind}`}>
            {item.kind === 'income' ? '+' : '−'}
            {formatCurrency(item.amountCents)}
          </strong>
          <RecordActions
            label={item.description}
            disabled={disabled}
            onEdit={() => onEdit(item)}
            onRemove={() => onRemove(item)}
          />
        </article>
      ))}
    </div>
  )
}

function RecordActions({
  label,
  disabled,
  onEdit,
  onRemove,
}: {
  label: string
  disabled: boolean
  onEdit: () => void
  onRemove: () => void
}) {
  return (
    <div className="record-actions">
      <button
        className="record-action-button"
        type="button"
        aria-label={`Editar ${label}`}
        title={`Editar ${label}`}
        disabled={disabled}
        onClick={onEdit}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4 15z" />
        </svg>
      </button>
      <button
        className="record-action-button record-action-delete"
        type="button"
        aria-label={`Excluir ${label}`}
        title={`Excluir ${label}`}
        disabled={disabled}
        onClick={onRemove}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
        </svg>
      </button>
    </div>
  )
}

function EmptyMessage({ text }: { text: string }) {
  return (
    <div className="simple-empty">
      <span className="empty-illustration" aria-hidden="true">
        +
      </span>
      <p>{text}</p>
    </div>
  )
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <div className="modal-heading">
          <h2 id="modal-title">{title}</h2>
          <button
            className="modal-close"
            aria-label="Fechar"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}

export default App
