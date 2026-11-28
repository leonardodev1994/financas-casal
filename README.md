# Nosso Dinheiro

Protótipo mobile-first para acompanhar entradas, gastos e compromissos fixos de
um casal. Os dados ficam no armazenamento local do navegador; não há login nem
sincronização entre aparelhos nesta etapa.

## Executar localmente

```sh
npm install
npm run dev
```

Para validar a versão de produção:

```sh
npm run lint
npm run build
npm run preview
```

O app pode ser instalado como PWA quando publicado em uma origem HTTPS. A
sincronização entre celulares exigirá um backend e autenticação, que ainda não
fazem parte deste protótipo.
