# Nosso Dinheiro

PWA mobile-first para registrar as entradas, os gastos e os compromissos de um
casal. O Appwrite fornece autenticação, um espaço compartilhado por time e
sincronização entre aparelhos. O Heroku serve o frontend.

## Desenvolver pelo iPhone

Sim, é possível continuar o projeto pelo iPhone usando o GitHub e o Copilot.
Você pode pedir alterações ao Copilot e revisar os arquivos e diffs pelo
GitHub. Para executar comandos e validar o projeto, use um GitHub Codespace
pelo navegador, se esse recurso estiver habilitado para sua conta e repositório.

No Codespace, siga a configuração abaixo e valide as alterações com
`npm run build` e `npm run lint`. Para abrir o app durante o desenvolvimento,
execute `npm run dev` e acesse a porta encaminhada pelo Codespaces. Este
projeto é um app web/PWA, não um app iOS nativo; depois de publicado, pode ser
acessado pelo Safari e adicionado à tela de início.

## Configuração do Appwrite

1. Adicione uma plataforma **Web** ao projeto Appwrite. Inclua `localhost` para
   desenvolvimento e, após criar o Heroku app, o hostname exato dele (por
   exemplo, `meu-app.herokuapp.com`).
2. Crie o banco usando **TablesDB**, com o ID `financas-casal`.
3. Crie as tabelas `transactions`, `commitments` e `planning`, habilite **Row Security** e
   conceda somente permissão de criação a usuários autenticados no nível da
   tabela. Não conceda leitura pública nem leitura geral da tabela.
4. Adicione as colunas e um índice ascendente `householdId` em cada tabela:

| Tabela | Colunas |
| --- | --- |
| `transactions` | `householdId` string(36), `kind` string(12), `description` string(70), `category` string(30), `amountCents` integer, `date` string(10), `commitmentId` string(36, opcional), `account` string(70, opcional), `notes` string(240, opcional), `status` string(12, opcional) |
| `commitments` | `householdId` string(36), `name` string(70), `amountCents` integer, `dueDay` integer, `startMonth` string(7), `endDate` string(10, opcional) |
| `planning` | `householdId` string(36), `kind` string(12), `payload` text |

Em uma tabela `transactions` já existente, adicione também as colunas
`account` (string, tamanho 70), `notes` (string, tamanho 240) e `status`
(string, tamanho 12). Todas devem ser opcionais. Sem essas colunas, o Appwrite
rejeita lançamentos com o erro `Unknown attribute`, por exemplo para `account`.
Os valores de `status` usados pelo app são `confirmed` e `pending`.

Crie também o índice ascendente `householdId` na tabela `planning`. Como nas
outras tabelas, habilite Row Security e conceda apenas `CREATE` a usuários
autenticados no nível da tabela. O app grava `READ`, `UPDATE` e `DELETE` nas
linhas para o time do casal. Essa tabela guarda orçamentos, metas de economia,
contas/cartões cadastrados manualmente e planos de quitação de dívidas.

O app grava permissões de leitura e atualização para o time do casal em cada
linha. Não use permissões públicas.

## Desenvolvimento local

```sh
npm install
cp .env.example .env.local
npm run dev
```

`.env.local` contém somente configuração pública do cliente Appwrite, nunca
uma API key. O Vite executa em `http://localhost:5173`.

## Publicar no Heroku

Configure estas variáveis no Heroku antes de compilar:

- `VITE_APPWRITE_ENDPOINT`
- `VITE_APPWRITE_PROJECT_ID`
- `VITE_APPWRITE_DATABASE_ID`
- `VITE_APPWRITE_TRANSACTIONS_TABLE_ID`
- `VITE_APPWRITE_COMMITMENTS_TABLE_ID`

Conecte o repositório ao Heroku e publique a branch `main`. Depois, adicione o
domínio `*.herokuapp.com` como plataforma Web no Appwrite. O `Procfile` inicia
o servidor Express e o build do Vite é executado durante a publicação.

### Checklist de publicação

1. No Appwrite, confirme as três tabelas e o índice ascendente de `householdId`
   em cada uma.
   Row Security precisa estar ligado; conceda `CREATE` aos usuários autenticados
   na tabela, sem `READ` geral. O app concede `READ` e `UPDATE` ao time em cada
   linha criada.
2. Crie o app no Heroku e configure as cinco variáveis `VITE_APPWRITE_*` acima
   antes do build. Use o endpoint da região do projeto e os IDs já definidos.
3. Adicione o hostname exato `<app>.herokuapp.com` como plataforma Web no
   Appwrite. Para desenvolvimento local, libere também `localhost`.
4. Conecte o repositório `leonardodev1994/financas-casal`, habilite deploy da
   branch `main` e publique. O Heroku executa `heroku-postbuild` e inicia o
   Express pelo `Procfile`.
5. Depois do deploy, teste cadastro/login, criação do espaço, convite e um
   lançamento em dois aparelhos. A sincronização em tempo real só envia mudanças
   autorizadas pelo Appwrite; a leitura inicial usa as permissões por linha.
