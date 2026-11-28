import {
  Account,
  AppwriteException,
  Client,
  Databases,
  ID,
  Permission,
  Query,
  Role,
  Teams,
  type Models,
} from 'appwrite'
import type { AppData, Commitment, Transaction } from './types'

const config = {
  endpoint: import.meta.env.VITE_APPWRITE_ENDPOINT as string | undefined,
  projectId: import.meta.env.VITE_APPWRITE_PROJECT_ID as string | undefined,
  databaseId: import.meta.env.VITE_APPWRITE_DATABASE_ID as string | undefined,
  transactionsCollectionId: import.meta.env
    .VITE_APPWRITE_TRANSACTIONS_COLLECTION_ID as string | undefined,
  commitmentsCollectionId: import.meta.env
    .VITE_APPWRITE_COMMITMENTS_COLLECTION_ID as string | undefined,
}

export const appwriteConfigured = Object.values(config).every(Boolean)

export const client = new Client()
if (config.endpoint && config.projectId) {
  client.setEndpoint(config.endpoint).setProject(config.projectId)
}

export const account = new Account(client)
export const databases = new Databases(client)
export const teams = new Teams(client)

type TransactionRow = Models.Document & {
  householdId: string
  kind: string
  description: string
  category: string
  amountCents: number
  date: string
  commitmentId?: string
}

type CommitmentRow = Models.Document & {
  householdId: string
  name: string
  amountCents: number
  dueDay: number
  startMonth: string
  endDate?: string | null
}

function requireDatabaseConfig() {
  if (
    !config.databaseId ||
    !config.transactionsCollectionId ||
    !config.commitmentsCollectionId
  ) {
    throw new Error('A configuração do banco Appwrite está incompleta.')
  }
}

function householdPermissions(teamId: string) {
  const team = Role.team(teamId)
  return [
    Permission.read(team),
    Permission.update(team),
  ]
}

async function listAllDocuments<Document extends Models.Document>(
  collectionId: string,
  teamId: string,
) {
  const documents: Document[] = []
  const pageSize = 100
  let offset = 0

  while (true) {
    const page = await databases.listDocuments<Document>({
      databaseId: config.databaseId!,
      collectionId,
      queries: [
        Query.equal('householdId', teamId),
        Query.limit(pageSize),
        Query.offset(offset),
      ],
      ttl: 0,
    })
    documents.push(...page.documents)
    if (page.documents.length < pageSize) return documents
    offset += pageSize
  }
}

function mapTransaction(row: TransactionRow): Transaction {
  if (row.kind !== 'income' && row.kind !== 'expense') {
    throw new Error(`Lançamento inválido no banco: ${row.$id}`)
  }
  if (
    typeof row.description !== 'string' ||
    typeof row.category !== 'string' ||
    typeof row.amountCents !== 'number' ||
    typeof row.date !== 'string'
  ) {
    throw new Error(`Lançamento incompleto no banco: ${row.$id}`)
  }
  return {
    id: row.$id,
    kind: row.kind,
    description: row.description,
    category: row.category,
    amountCents: row.amountCents,
    date: row.date,
    commitmentId: row.commitmentId || undefined,
  }
}

function mapCommitment(row: CommitmentRow): Commitment {
  if (
    typeof row.name !== 'string' ||
    typeof row.amountCents !== 'number' ||
    typeof row.dueDay !== 'number' ||
    typeof row.startMonth !== 'string' ||
    (row.endDate != null && typeof row.endDate !== 'string')
  ) {
    throw new Error(`Compromisso incompleto no banco: ${row.$id}`)
  }
  return {
    id: row.$id,
    name: row.name,
    amountCents: row.amountCents,
    dueDay: row.dueDay,
    startMonth: row.startMonth,
    endDate: row.endDate ?? '',
  }
}

export async function loadHouseholdData(teamId: string): Promise<AppData> {
  requireDatabaseConfig()
  const [transactions, commitments] = await Promise.all([
    listAllDocuments<TransactionRow>(
      config.transactionsCollectionId!,
      teamId,
    ),
    listAllDocuments<CommitmentRow>(
      config.commitmentsCollectionId!,
      teamId,
    ),
  ])
  return {
    transactions: transactions.map(mapTransaction),
    commitments: commitments.map(mapCommitment),
  }
}

export async function addTransaction(
  teamId: string,
  transaction: Omit<Transaction, 'id'>,
) {
  requireDatabaseConfig()
  return databases.createDocument({
    databaseId: config.databaseId!,
    collectionId: config.transactionsCollectionId!,
    documentId: ID.unique(),
    data: { ...transaction, householdId: teamId },
    permissions: householdPermissions(teamId),
  })
}

export async function addCommitment(
  teamId: string,
  commitment: Omit<Commitment, 'id'>,
) {
  requireDatabaseConfig()
  return databases.createDocument({
    databaseId: config.databaseId!,
    collectionId: config.commitmentsCollectionId!,
    documentId: ID.unique(),
    data: { ...commitment, householdId: teamId },
    permissions: householdPermissions(teamId),
  })
}

export function appwriteChannels() {
  requireDatabaseConfig()
  return [
    `databases.${config.databaseId}.collections.${config.transactionsCollectionId}.documents`,
    `databases.${config.databaseId}.collections.${config.commitmentsCollectionId}.documents`,
  ]
}

export { AppwriteException }
