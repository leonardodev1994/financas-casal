export type TransactionKind = 'income' | 'expense'

export type TransactionStatus = 'confirmed' | 'pending'

export type Transaction = {
  id: string
  kind: TransactionKind
  description: string
  category: string
  amountCents: number
  date: string
  commitmentId?: string
  account?: string
  notes?: string
  status?: TransactionStatus
}

export type Commitment = {
  id: string
  name: string
  amountCents: number
  dueDay: number
  startMonth: string
  endDate: string
}

export type Budget = {
  id: string
  category: string
  month: string
  limitCents: number
}

export type SavingsGoal = {
  id: string
  name: string
  targetAmountCents: number
  savedAmountCents: number
  targetDate: string
}

export type Account = {
  id: string
  name: string
  type: 'checking' | 'savings' | 'cash' | 'creditCard'
  balanceCents: number
  creditLimitCents: number
  dueDay: number
}

export type DebtPlan = {
  id: string
  name: string
  balanceCents: number
  annualInterestBps: number
  monthlyPaymentCents: number
}

export type PlanningKind = 'budget' | 'goal' | 'account' | 'debt'

export type AppData = {
  transactions: Transaction[]
  commitments: Commitment[]
  budgets: Budget[]
  goals: SavingsGoal[]
  accounts: Account[]
  debts: DebtPlan[]
  planningError?: string
}

export const emptyData: AppData = {
  transactions: [],
  commitments: [],
  budgets: [],
  goals: [],
  accounts: [],
  debts: [],
}
