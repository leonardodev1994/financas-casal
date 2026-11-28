import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = express()
const port = process.env.PORT || 3000
const root = path.dirname(fileURLToPath(import.meta.url))
const buildDirectory = path.join(root, 'dist')

app.use(express.static(buildDirectory, { index: false }))
app.get('/healthz', (_request, response) => {
  response.status(200).send('ok')
})
app.get(/.*/, (_request, response) => {
  response.sendFile(path.join(buildDirectory, 'index.html'))
})

app.listen(port, '0.0.0.0')
