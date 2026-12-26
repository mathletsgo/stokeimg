# PROJECT_MAP.md — BuscaSKU / OMS LOJA

> **Objetivo:** Mapa técnico de consulta rápida para manutenção, novas features e economia de tokens. Leia este arquivo primeiro antes de abrir arquivos grandes (`separacao.js`, `app.js`, `catalogo.js`).

---

## 1. Arquitetura Geral

```
Linx OMS In Store (instore.linxoms.com.br)
   │  GET somente leitura (cookies da sessão logada no Chrome)
   ▼
Extensão Chrome (extensao-linx-buscasku/)
   │  PATCH /lista_ativa.json (preserva chosen/rupture/hard/presence)
   ▼
Firebase Realtime Database (busca-sku-aad8b-default-rtdb.firebaseio.com)
   │  SSE (EventSource) + REST PUT/DELETE
   ▼
OMS LOJA — PWA (separacao.html / separacao.js / sync-firebase.js)
   ├── Enriquecimento local via catalogo.js (SKU 12 dígitos + EAN)
   └── Fallback manual via PDF do Linx (parser.js + pdf.js)

Catálogo BuscaSKU (index.html / app.js / style.css)
   └── Consulta offline/PWA de produtos gerada por build-data.js → catalogo.js
```

- **Stack:** 100% HTML/CSS/JS vanilla (zero framework, zero bundler), PWA com Service Worker (`sw.js`), hospedado estático na **Vercel** (`dist/`).
- **Repositório Git:** `https://github.com/mathletsgo/stokeimg.git` (branch `main`).

---

## 2. Mapa de Arquivos

### Raiz & Pastas (`css/`, `js/`, `scripts/`)
| Arquivo | Papel | Quando mexer |
|---|---|---|
| `index.html`, `js/app.js`, `css/style.css` | Tela principal do **Catálogo BuscaSKU** (busca por SKU/nome/cor/marca/tamanho + filtro Ocultar Marketplace). | Mudanças no catálogo geral. |
| `separacao.html` | Tela **OMS LOJA** (separação em tempo real + upload de PDF + modais de foto/QR, scanner, histórico, equipe). | Botões/layout da barra, modais, bump de `?v=` dos scripts/CSS. |
| `js/separacao.js` | Toda a lógica da tela **OMS LOJA** (~2.400 linhas — ver índice de funções na Seção 3). | Cards, filtros, SLA/prazos, modo Por pedido, marcações, scanner, sync. |
| `css/separacao.css` | Estilos específicos da tela **OMS LOJA** (herda tokens de `css/style.css`, temas claro/escuro). | Visual de cards, badges (SLA, Retirada/Envio, Difícil, Por pedido). |
| `js/sync-firebase.js` | Cliente Firebase RTDB via REST + SSE (`window.BuscaSkuSync`). | Protocolo de sync, presença online, `PATCH`/`PUT`/`DELETE`. |
| `js/firebase-config.js` | Define `window.BUSCASKU_FIREBASE_URL`. | Trocar URL do Firebase. |
| `js/analytics.js`, `painel-acessos.html` | Telemetria anônima (dia, hora, cidade/UF aproximada, aparelho único) + Painel privado protegido por PIN (acessível em Configurações → Painel). | Ajustes de telemetria ou painel de acessos. |
| `js/parser.js` | Parser de PDF do Linx (`window.LinxPdfParser`) com `pdf.js`. | Ajustar leitura de PDFs manuais do Linx. |
| `js/qrcode.js` | Gerador local de QR Code para o modal do produto e página do gerador. | Raramente. |
| `js/barcode.js` | Gerador local de Código de Barras puro (Code 128 + EAN-13, SVG e Canvas, zero dependências). | Ajustes de codificação ou layout de barras. |
| `gerador.html`, `js/gerador.js`, `css/gerador.css` | Tela **Gerador Livre** de Código de Barras e QR Code (busca no catálogo, PNG, impressão térmica/A4 e histórico). | Melhorias no gerador livre ou etiquetas. |
| `combos-loja.html` | Tela **Combos Loja** (campanha vigente *Mais Esporte nos seus planos*: 16 combos ativos + Guia OM / VM + Checklist). | Atualizar quando mudar a campanha de combos. |
| `ruptura-loja.html` | Tela **Reposição / Ruptura Loja** (bundle standalone integrado do projeto `RUPTURA LOJA`: importação de `.xlsx`/`.xls`/`.csv` do Mojix, leitor de código de barras, filtros por categoria/modalidade/marca e histórico em IndexedDB). | Reexportar bundle offline de `RUPTURA LOJA` quando houver atualizações. |
| `sw.js` | Service Worker offline-first. **Sempre incrementar `STATIC_CACHE` ao alterar JS/CSS/HTML.** | A cada release web. |
| `scripts/build-data.js` | Lê `.csv`/`.xlsx` de `planilhas/` e raiz → gera `catalogo.js` e copia os assets públicos para `dist/`. | Atualizar catálogo ou lista de assets públicos (`PUBLIC_ASSETS`). |
| `catalogo.js` | Catálogo gerado (`window.__CATALOGO_UNIFICADO__`, ~4.5 MB). **Nunca editar na mão.** | Regenerar via `npm run build`. |
| `package.json`, `vercel.json`, `manifest.json` | Scripts (`build`, `start`), config Vercel e manifesto PWA. | Config de build/deploy/PWA. |

### Extensão Chrome (`extensao-linx-buscasku/`)
| Arquivo | Papel |
|---|---|
| `manifest.json` | MV3 (`permissions`: `storage`, `alarms`; `host_permissions`: Linx + Firebase). Incrementar `version` ao atualizar. |
| `background.js` | Service worker: consulta Linx (GET `WAITING` + `PICKING`), agrupa SKUs/pedidos/prazos/valores, faz diff e envia `PATCH` ao Firebase. |
| `popup.html`, `popup.css`, `popup.js` | Painel de controle (contadores, alerta SLA, liga/desliga, intervalo `5m..6h`, checkboxes Pendentes/Separação, botão Sincronizar agora, Próxima checagem). |
| `README.md` | Passo a passo de instalação em `chrome://extensions`. |

### Pastas locais ignoradas pelo Git (`.gitignore`)
- `planilhas/`: planilhas brutas `.csv`/`.xlsx` usadas pelo `build-data.js` (nunca sobem ao Git por sigilo).
- `dist/`: saída gerada pelo `npm run build` para deploy na Vercel.
- `amostra/`: PDF de teste local.

---

## 3. Índice Rápido de Funções (Busca Direta)

### `separacao.js`
- **Catálogo & enriquecimento:** `enrichItemWithCatalog` (L133), `prepareIndex` (L192)
- **Busca & filtros:** `search` (L272), `hl` (L309), `chips` (L395)
- **SLA / Prazos:** `formatDurationShort` (L327), `getSlaInfo` (L338), `syncSlaBadgesInDom` (L365 — roda a cada 30s sem piscar)
- **Imagens:** `getCdnFallbackList` (L432 — prioriza `e.img` do Linx), `renderProductImgHtml` (L450)
- **Renderização (Por SKU & Por Pedido):** `updateProgressBar` (L492), `renderCardHtml` (L525), `render` (L611)
- **Modal Foto/QR:** `setModalTab` (L813), `show` (L825), `closeDetail` (L893)
- **Marcações (Escolhido / Ruptura / Difícil):** `toggleChosen` (L911), `toggleRupture` (L963), `syncHardVisualsInDom` (L995 — atualiza sem re-render), `toggleHard` (L1021), `copyRupturesToWhatsApp` (L1048), `tap` (L1071)
- **Carga de lista & Histórico IndexedDB:** `applyLoadedRecord` (L1163), `openHistoryDb` (L1224), `openHistoryModal` (L1418)
- **Scanner código de barras:** `findProductByScannedCode` (L1727), `handleScannedCode` (L1756), `stopScannerCamera` (L1815)
- **Equipe & Sync remoto:** `renderTeamModal` (L2148), `updateStatusPill` (L2246), `applyRemoteState` (L2277)

### `sync-firebase.js` (`window.BuscaSkuSync`)
- Métodos exportados: `getDbUrl`, `setDbUrl`, `getUserName`, `setUserName`, `isConfigured`, `subscribe`, `disconnect`, `publishActiveList`, `setChosen`, `setRupture`, `setHard`, `clearChosen`, `clearRupture`.
- `encodeKey` / `decodeKey`: escapa `. # $ [ ] /` para chaves válidas no Firebase RTDB.
- Evento SSE `patch`: aplica todas as chaves em lote e emite `emitState` **uma única vez** (evita estado parcial `id` novo + `items` antigos).

### `extensao-linx-buscasku/background.js`
- `detectBrand` (L76), `formatGroup` (L84), `parseDeadlineMs` (L117), `computeItemsHash` (L125)
- `fetchWithTimeout` (L185 — `cache: "no-store"`, timeout 20s), `scheduleAlarm` (L204), `ensureAlarm` (L219)
- `fetchStoreContext` (L232), `buildFulfillmentsUrl` (L282), `fetchFulfillmentsByStatus` (L313)
- `buildItemsFromFulfillments` (L343), `fetchRemoteListId` (L471), `publishToFirebase` (L483), `runSync` (L495)

---

## 4. Schemas de Dados

### Firebase RTDB: `/lista_ativa`
```json
{
  "id": "linx-0099-<hash>",
  "name": "Linx CE-99 · Pendentes + Separação",
  "source": "linx",
  "savedAt": 1797340000000,
  "pdfDateTime": "17/12/2026 10:05",
  "uploadedBy": "Linx CE-99",
  "updatedAt": 1797340000000,
  "items": [ /* Item[] ou null se vazio */ ],
  "orders": {
    "1007341386-01": {
      "dl": 1797562801000,
      "t": "PICKUP",
      "st": "WAITING",
      "v": 170.93,
      "q": { "957362 2K802": 1 }
    }
  },
  "linxStats": {
    "waitingOrders": 8,
    "pickingOrders": 4,
    "overdueOrders": 1,
    "dueSoonOrders": 2,
    "totalOrders": 12,
    "store": "CE-99"
  },
  "chosen":   { "<encodedItemKey>": { "by": "Nome", "at": 1797340000000 } },
  "rupture":  { "<encodedItemKey>": { "by": "Nome", "at": 1797340000000 } },
  "hard":     { "<encodedItemKey>": { "by": "Nome", "at": 1797340000000 } },
  "presence": { "<clientId>":       { "name": "Nome", "lastSeen": 1797340000000 } }
}
```

### Item (`items[i]` / `D[i]`)
| Campo | Tipo | Significado |
|---|---|---|
| `f` | `string` | **Chave única** no formato `"XXXXXX YYYYY"` (6 + espaço + 5 chars, compatível com PDF e `catalogBy11`). Usada em `CH`, `RUP`, `HARD`. |
| `k` | `string` | SKU base (6 chars). |
| `sf` | `string` | SKU completo de 12 dígitos vindo do Linx (fallback se fora do `catalogo.js`). |
| `n` | `string` | Nome do produto. |
| `b` | `string` | Marca detectada via `BRAND_RULES`. |
| `g` | `string` | Grupo: `"Calçados"`, `"Vestuário"`, `"Acessórios"`. |
| `c` | `string` | Cor. |
| `s` | `string` | Tamanho. |
| `e` | `string` | EAN / GTIN. |
| `p` | `string[]` | Lista de pedidos (`["1007341386-01", ...]`). |
| `q` | `number` | Quantidade total somada entre os pedidos. |
| `i` | `number` | Índice da imagem base64 do PDF (`-1` quando vem do Linx). |
| `img` | `string` | URL HTTPS oficial da imagem no Linx (`imgcentauro-a.akamaihd.net`). |
| `st` | `string[]` | Status no Linx (`["WAITING"]`, `["PICKING"]`). |
| `dt` | `string[]` | Modalidade (`["PICKUP"]`, `["SHIPMENT"]`). |
| `dl` | `number` | Timestamp (ms) do `billingDeadlineAt` mais urgente entre os pedidos do SKU. |

---

## 5. API Linx OMS (Somente Leitura)

- **Origem:** `https://instore.linxoms.com.br`
- **Auth:** Cookies same-origin (`session`, `instore-sid`) via `credentials: "include"`. Nenhum header `Authorization`.
- **Contexto da loja:** `GET /api/centauro/user?_=<ts>` → `organization.id` (`"centauro"`), `currentLocation.id` (`"0099"`), `currentLocation.tradingName` (`"CE-99"`), `config.allowed_channels`, `config.allowed_ownerships`. *(Ignorar `clientSecret` e dados pessoais.)*
- **Pedidos (com itens inline):** `GET /api/proxy/order-ms/clients/{clientId}/fulfillments?includes[]=order&...`
  - Filtros usados: `locationId=eq:{locationId}`, `status=eq:WAITING` (Pendentes) ou `status=eq:PICKING` (Em Separação), `ownership=whereIn`, `channelId=whereIn`, `sort[asc]=billingDeadlineAt`, `simplePaginate=true`, `pageSize=30`.
- **Gotchas conhecidos:**
  1. **Sempre iterar `Object.values(f.items)`** (e cruzar com `f.order.items` por `sku`) — em pedidos divididos, `f.order.items` traz itens de outras lojas.
  2. `orderItem.brand` vem sempre `"Centauro"` — detectar marca pelo `orderItem.name`.
  3. `nextPageUrl` aponta para host `.internal` — paginar incrementando `page` na URL do proxy.
  4. **Privacidade:** nunca ler, salvar ou enviar `customer`, `pickup.document`, `pickup.name`, `pickup.token`, `billingAddress` ou `shipment.address`.

---

## 6. Guia Rápido de Manutenção ("Onde mexer")

- **Adicionar novos SKUs:** colocar `.csv`/`.xlsx` em `planilhas/` → rodar `npm run build` → commitar `catalogo.js`.
- **Alterar UI/lógica da tela OMS LOJA:** editar `separacao.js` / `separacao.css` / `separacao.html` → incrementar `?v=` em `separacao.html` e `STATIC_CACHE` em `sw.js` → validar com `node --check` → rodar `npm run build`.
- **Alterar extensão do Linx:** editar `extensao-linx-buscasku/` → incrementar `version` em `manifest.json` → validar com `node --check` → recarregar (↻) em `chrome://extensions`.
- **Servidor local para testar no PC/celular:** `python -m http.server 8080 --bind 0.0.0.0` (porta 8080, fora do sandbox no Windows).
- **Validação rápida:** `node --check` nos `.js` alterados + `npm run build`.
- **Versão / Build (sempre antes de subir ao GitHub):** incrementar `APP_VERSION` (ex.: `v4.5` → `v4.6`), adicionar nova entrada no topo de `APP_RELEASES` em `app.js` com o resumo do que mudou e atualizar o texto do botão `#open-changelog-btn` em `index.html`.
- **Git no Windows (sandbox):** comandos de escrita/rede (`git add`, `git commit`, `git push`) precisam rodar fora do sandbox (`BypassSandbox: true`).
