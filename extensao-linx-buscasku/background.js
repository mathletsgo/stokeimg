/**
 * ============================================================================
 * BUSCASKU — SYNC LINX OMS (Chrome Extension MV3 Service Worker)
 * - 100% SOMENTE LEITURA no Linx OMS (apenas requisições GET com sessão ativa).
 * - Busca pedidos em PENDENTES (WAITING) e EM SEPARAÇÃO (PICKING).
 * - Envia via PATCH para /lista_ativa.json no Firebase, preservando marcações
 *   (chosen, rupture, hard) e presença (presence) dos separadores.
 * - Não coleta, salva ou envia dados pessoais de clientes nem credenciais.
 * ============================================================================
 */

const LINX_ORIGIN = "https://instore.linxoms.com.br";
const DEFAULT_FIREBASE_URL = "https://busca-sku-aad8b-default-rtdb.firebaseio.com";
const ACTIVE_PATH = "lista_ativa";
const PICKUP_PATH = "retirada_ativa";
const TREATMENT_PATH = "tratamento_ativo";
const ALARM_NAME = "buscasku_linx_sync_alarm";
const PAGE_SIZE = 30;
const MAX_PAGES = 20;
const DUE_SOON_MS = 2 * 60 * 60 * 1000; // 2 horas antes de vencer

const DEFAULT_CONFIG = {
  enabled: true,
  intervalMin: 60, // 5, 15, 30, 60 (1h), 120 (2h), 180 (3h), 360 (6h)
  includeWaiting: true,
  includePicking: true,
  includePickupReady: true,
  includeTreatment: true,
  firebaseUrl: DEFAULT_FIREBASE_URL,
};

const GROUP_LABELS = {
  VESTUARIO: "Vestuário",
  CALCADOS: "Calçados",
  ACESSORIOS: "Acessórios",
  EQUIPAMENTOS: "Acessórios",
};

const GROUP_ORDER = {
  "Calçados": 1,
  "Vestuário": 2,
  "Acessórios": 3,
};

// Linx retorna brand="Centauro" para todos os itens — detectamos pelo nome
const BRAND_RULES = [
  { label: "New Era", rx: /\bnew\s+era\b/i },
  { label: "New Balance", rx: /\bnew\s+balance\b/i },
  { label: "Under Armour", rx: /\bunder\s+armour\b/i },
  { label: "Braziline", rx: /\bbraziline\b/i },
  { label: "Fanatics", rx: /\bfanatics\b/i },
  { label: "Olympikus", rx: /\bolympikus\b/i },
  { label: "Skechers", rx: /\bskechers\b/i },
  { label: "Converse", rx: /\bconverse\b/i },
  { label: "Havaianas", rx: /\bhavaianas\b/i },
  { label: "Mizuno", rx: /\bmizuno\b/i },
  { label: "Oakley", rx: /\boakley\b/i },
  { label: "Penalty", rx: /\bpenalty\b/i },
  { label: "Reebok", rx: /\breebok\b/i },
  { label: "Speedo", rx: /\bspeedo\b/i },
  { label: "Topper", rx: /\btopper\b/i },
  { label: "Wilson", rx: /\bwilson\b/i },
  { label: "Jordan", rx: /\bjordan\b/i },
  { label: "Nike", rx: /\bnike\b/i },
  { label: "adidas", rx: /\badidas\b/i },
  { label: "Oxer", rx: /\boxer\b/i },
  { label: "Asics", rx: /\basics\b/i },
  { label: "Puma", rx: /\bpuma\b/i },
  { label: "Fila", rx: /\bfila\b/i },
  { label: "Vans", rx: /\bvans\b/i },
  { label: "Umbro", rx: /\bumbro\b/i },
  { label: "Rider", rx: /\brider\b/i },
  { label: "Crocs", rx: /\bcrocs\b/i },
  { label: "Adams", rx: /\badams\b/i },
  { label: "NBA", rx: /\bnba\b/i },
];

let isSyncing = false;

function detectBrand(name) {
  if (!name) return "Outras";
  for (const rule of BRAND_RULES) {
    if (rule.rx.test(name)) return rule.label;
  }
  return "Outras";
}

function formatGroup(rawGroup) {
  if (!rawGroup) return "Acessórios";
  const key = String(rawGroup)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  return GROUP_LABELS[key] || "Acessórios";
}

function normalizeFirebaseUrl(raw) {
  let url = String(raw || DEFAULT_FIREBASE_URL).trim().replace(/\/+$/, "");
  if (!url) url = DEFAULT_FIREBASE_URL;
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  return url;
}

function formatDateTimeBR(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Hash determinístico FNV-1a (base36) para detectar mudanças na lista
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function parseDeadlineMs(fulfillment) {
  if (!fulfillment) return 0;
  const raw = fulfillment.billingDeadlineAt || fulfillment.deadlineAt || "";
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

function computeItemsHash(items, ordersMeta) {
  const itemSig = items
    .map(
      (it) =>
        `${it.f}|${it.q}|${it.dl || 0}|${(it.dt || []).join(",")}|${(it.st || []).join(",")}|${(it.p || []).join(",")}`
    )
    .join(";");
  const orderSig = Object.keys(ordersMeta || {})
    .sort()
    .map((k) => {
      const m = ordersMeta[k] || {};
      return `${k}:${m.st || ""}:${m.t || ""}:${m.dl || 0}:${m.v || 0}`;
    })
    .join(";");
  return hashString(`${itemSig}#${orderSig}`);
}

const ALLOWED_INTERVALS = new Set([5, 15, 30, 60, 120, 180, 360]);

async function getConfig() {
  const data = await chrome.storage.local.get("config");
  const cfg = { ...DEFAULT_CONFIG, ...(data.config || {}) };
  if (!ALLOWED_INTERVALS.has(Number(cfg.intervalMin))) {
    cfg.intervalMin = DEFAULT_CONFIG.intervalMin;
  }
  return cfg;
}

async function getState() {
  const data = await chrome.storage.local.get("state");
  return data.state || {
    status: "idle", // idle | syncing | synced | paused | auth_required | error
    message: "Aguardando primeira sincronização",
    store: "",
    waitingOrders: 0,
    pickingOrders: 0,
    pickupReadyOrders: 0,
    treatmentOrders: 0,
    overdueOrders: 0,
    dueSoonOrders: 0,
    skuCount: 0,
    unitCount: 0,
    lastCheckAt: 0,
    lastSyncAt: 0,
    lastHash: "",
    lastPickupHash: "",
    lastTreatmentHash: "",
  };
}

async function saveState(patch) {
  const current = await getState();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ state: next });
  return next;
}

function setBadge(text, color) {
  try {
    chrome.action.setBadgeText({ text: String(text || "") });
    chrome.action.setBadgeBackgroundColor({ color });
  } catch (_e) {}
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      cache: "no-store",
      ...options,
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error("Tempo esgotado ao conectar");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function scheduleAlarm(config) {
  await chrome.alarms.clear(ALARM_NAME);
  if (!config.enabled) {
    setBadge("OFF", "#64748b");
    return 0;
  }
  const period = Math.max(5, Number(config.intervalMin) || 60);
  await chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: period,
    periodInMinutes: period,
  });
  const alarm = await chrome.alarms.get(ALARM_NAME);
  return alarm && alarm.scheduledTime ? alarm.scheduledTime : Date.now() + period * 60000;
}

async function ensureAlarm(config) {
  if (!config.enabled) {
    await chrome.alarms.clear(ALARM_NAME);
    return 0;
  }
  const period = Math.max(5, Number(config.intervalMin) || 60);
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (existing && Number(existing.periodInMinutes) === period) {
    return existing.scheduledTime || 0;
  }
  return scheduleAlarm(config);
}

async function fetchLinxJson(url, errorLabel) {
  let res;
  try {
    res = await fetchWithTimeout(url, {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      headers: { Accept: "application/json, text/plain, */*" },
    });
  } catch (err) {
    const msg = err && err.message ? err.message : "Falha de rede";
    throw new Error(`${errorLabel}: ${msg} (verifique internet e se o Linx está aberto no Chrome)`);
  }

  if (
    res.type === "opaqueredirect" ||
    (res.status >= 300 && res.status < 400) ||
    res.status === 401 ||
    res.status === 403 ||
    res.redirected
  ) {
    const err = new Error(`Sessão expirada em ${errorLabel} — atualize (F5) a aba do Linx OMS no Chrome`);
    err.code = "AUTH_REQUIRED";
    throw err;
  }
  if (!res.ok) {
    throw new Error(`${errorLabel}: Erro HTTP ${res.status}`);
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    const err = new Error(`Sessão expirada em ${errorLabel} — atualize (F5) a aba do Linx OMS no Chrome`);
    err.code = "AUTH_REQUIRED";
    throw err;
  }

  return res.json();
}

async function fetchStoreContext() {
  const url = `${LINX_ORIGIN}/api/centauro/user?_=${Date.now()}`;
  const raw = await fetchLinxJson(url, "Linx (usuário/loja)");
  const clientId = raw && raw.organization && raw.organization.id ? String(raw.organization.id) : "";
  const locationId = raw && raw.currentLocation && raw.currentLocation.id ? String(raw.currentLocation.id) : "";
  const tradingName =
    (raw && raw.currentLocation && raw.currentLocation.tradingName) ||
    (locationId ? `Loja ${locationId}` : "");

  if (!clientId || !locationId) {
    const err = new Error("AUTH_REQUIRED");
    err.code = "AUTH_REQUIRED";
    throw err;
  }

  const channels =
    raw && raw.config && Array.isArray(raw.config.allowed_channels) && raw.config.allowed_channels.length
      ? raw.config.allowed_channels.map(String)
      : ["site", "megaloja"];

  const ownerships =
    raw && raw.config && Array.isArray(raw.config.allowed_ownerships) && raw.config.allowed_ownerships.length
      ? raw.config.allowed_ownerships.map(String)
      : ["oms"];

  return { clientId, locationId, tradingName: String(tradingName), channels, ownerships };
}

function buildFulfillmentsUrl(ctx, status, page) {
  const params = new URLSearchParams();
  params.append("includes[]", "order");
  params.append("includes[]", "gift");
  params.append("includes[]", "determinantFulfillment");

  params.set("filterGroups[1][filters][0][property]", "locationId");
  params.set("filterGroups[1][filters][0][condition]", "eq");
  params.set("filterGroups[1][filters][0][value]", ctx.locationId);

  params.set("filterGroups[1][filters][1][property]", "status");
  params.set("filterGroups[1][filters][1][condition]", "eq");
  params.set("filterGroups[1][filters][1][value]", status);

  params.set("filterGroups[1][filters][2][property]", "ownership");
  params.set("filterGroups[1][filters][2][operation]", "whereIn");
  ctx.ownerships.forEach((ow) => params.append("filterGroups[1][filters][2][value][]", ow));

  params.set("filterGroups[1][filters][3][property]", "channelId");
  params.set("filterGroups[1][filters][3][operation]", "whereIn");
  ctx.channels.forEach((ch) => params.append("filterGroups[1][filters][3][value][]", ch));

  params.set("sort[asc]", "billingDeadlineAt");
  params.set("simplePaginate", "true");
  params.set("groupBy", "fulfillment.fulfillmentId");
  params.set("page", String(page));
  params.set("pageSize", String(PAGE_SIZE));

  return `${LINX_ORIGIN}/api/proxy/order-ms/clients/${encodeURIComponent(ctx.clientId)}/fulfillments?${params.toString()}`;
}

async function fetchFulfillmentsByStatus(ctx, status) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = buildFulfillmentsUrl(ctx, status, page);
    const body = await fetchLinxJson(url, `Linx (${status})`);
    const rows = Array.isArray(body && body.data) ? body.data : [];
    all.push(...rows);

    if (rows.length < PAGE_SIZE || !body.nextPageUrl) {
      break;
    }
  }
  return all;
}

function buildTreatmentFulfillmentsUrl(ctx, page) {
  const params = new URLSearchParams();
  params.append("includes[]", "order");
  params.append("includes[]", "treatments");

  params.set("filterGroups[1][join]", "treatments");
  params.set("filterGroups[1][filters][0][property]", "processed");
  params.set("filterGroups[1][filters][0][condition]", "eq");
  params.set("filterGroups[1][filters][0][value]", "false");

  params.set("filterGroups[1][filters][1][property]", "type");
  params.set("filterGroups[1][filters][1][condition]", "neq");
  params.set("filterGroups[1][filters][1][value]", "POOL_REDIRECTION");

  params.set("filterGroups[1][filters][2][property]", "type");
  params.set("filterGroups[1][filters][2][condition]", "neq");
  params.set("filterGroups[1][filters][2][value]", "ORDER_NOT_PAID");

  params.set("filterGroups[2][filters][0][property]", "locationId");
  params.set("filterGroups[2][filters][0][condition]", "eq");
  params.set("filterGroups[2][filters][0][value]", ctx.locationId);

  params.set("filterGroups[2][filters][1][property]", "status");
  params.set("filterGroups[2][filters][1][condition]", "eq");
  params.set("filterGroups[2][filters][1][value]", "TREATMENT");

  params.set("filterGroups[2][filters][2][property]", "ownership");
  params.set("filterGroups[2][filters][2][operation]", "whereIn");
  ctx.ownerships.forEach((ow) => params.append("filterGroups[2][filters][2][value][]", ow));

  params.set("filterGroups[2][filters][3][property]", "channelId");
  params.set("filterGroups[2][filters][3][operation]", "whereIn");
  ctx.channels.forEach((ch) => params.append("filterGroups[2][filters][3][value][]", ch));

  params.set("simplePaginate", "true");
  params.set("sort[asc]", "billingDeadlineAt");
  params.set("groupBy", "fulfillment.fulfillmentId");
  params.set("page", String(page));
  params.set("pageSize", String(PAGE_SIZE));

  return `${LINX_ORIGIN}/api/proxy/order-ms/clients/${encodeURIComponent(ctx.clientId)}/fulfillments?${params.toString()}`;
}

async function fetchTreatmentFulfillments(ctx) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = buildTreatmentFulfillmentsUrl(ctx, page);
    const body = await fetchLinxJson(url, "Linx (TREATMENT)");
    const rows = Array.isArray(body && body.data) ? body.data : [];
    all.push(...rows);

    if (rows.length < PAGE_SIZE || !body.nextPageUrl) {
      break;
    }
  }
  return all;
}

function parseIsoMs(raw) {
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

// Monta lista agrupada por pedido para Retirada (PICKUP_READY) e Tratamento (TREATMENT)
// 100% sem PII: ignora customer, pickup.name/document/token, billingAddress e shipment.address.
function buildOrdersFromFulfillments(fulfillments, mode) {
  const orders = [];
  const seen = new Set();
  let totalUnits = 0;

  for (const f of fulfillments) {
    if (!f || !f.items || typeof f.items !== "object") continue;
    const orderDisplay = `${f.orderId || ""}-${f.id || ""}`.replace(/^-|-$/g, "");
    if (!orderDisplay || seen.has(orderDisplay)) continue;
    seen.add(orderDisplay);

    const fStatus = String(f.status || "").toUpperCase();
    const fType = String(f.type || "").toUpperCase();
    const rawTotal =
      (f.totals && (f.totals.totalAmount ?? f.totals.itemsAmount)) ??
      (f.order && f.order.total);
    const totalVal = Number.isFinite(Number(rawTotal)) ? Number(rawTotal) : 0;

    const processedAt = parseIsoMs(f.processedAt) || parseIsoMs(f.updatedAt) || parseIsoMs(f.createdAt);
    const pickupDl = f.pickup && f.pickup.deadlineAt ? parseIsoMs(f.pickup.deadlineAt) : 0;
    const putOffCount =
      f.pickup && Array.isArray(f.pickup.putOffLoop) ? f.pickup.putOffLoop.length : 0;

    // Tratamento ativo (se houver)
    let trType = "";
    let trAt = 0;
    let trInfo = "";
    if (Array.isArray(f.treatments) && f.treatments.length) {
      const openTr =
        f.treatments.find((t) => t && t.processed === false) || f.treatments[0];
      if (openTr) {
        trType = String(openTr.type || "").toUpperCase();
        trAt = parseIsoMs(openTr.placedAt) || parseIsoMs(openTr.createdAt) || processedAt;
        if (
          openTr.extensionAttributes &&
          typeof openTr.extensionAttributes.infos === "string"
        ) {
          trInfo = openTr.extensionAttributes.infos.replace(/\s+/g, " ").trim().slice(0, 140);
        }
      }
    }

    const orderItems = Array.isArray(f.order && f.order.items) ? f.order.items : [];
    const orderItemBySku = new Map();
    for (const oi of orderItems) {
      if (oi && oi.sku) {
        orderItemBySku.set(String(oi.sku).trim().toUpperCase(), oi);
      }
    }

    const items = [];
    for (const fi of Object.values(f.items)) {
      if (!fi || !fi.sku) continue;
      const qty = Math.max(
        0,
        Number(fi.quantity || 0) - Number(fi.canceledQuantity || 0) - Number(fi.returnedQuantity || 0)
      );
      if (qty <= 0) continue;

      const skuClean = String(fi.sku).trim().toUpperCase();
      const sku6 = skuClean.slice(0, 6);
      const suf5 = skuClean.slice(6, 11);
      const fullCode = suf5 ? `${sku6} ${suf5}` : sku6;
      totalUnits += qty;

      const oi = orderItemBySku.get(skuClean) || {};
      const name = String(oi.name || `SKU ${skuClean}`).replace(/\s+/g, " ").trim();
      const rawCat = Array.isArray(oi.categories) && oi.categories.length ? oi.categories[0] : "";
      const ean = oi.gtin
        ? String(oi.gtin).trim()
        : oi.gtins && typeof oi.gtins === "object"
          ? Object.keys(oi.gtins)[0] || "—"
          : "—";
      const imageUrl = typeof oi.image === "string" && /^https?:\/\//i.test(oi.image) ? oi.image.trim() : "";

      items.push({
        n: name,
        b: detectBrand(name),
        g: formatGroup(rawCat),
        c: String(oi.color || "—").trim() || "—",
        s: String(oi.size || "—").trim() || "—",
        k: sku6,
        f: fullCode,
        sf: skuClean,
        e: ean,
        p: [orderDisplay],
        q: qty,
        i: -1,
        img: imageUrl,
      });
    }

    if (!items.length) continue;

    const entry = {
      id: orderDisplay,
      t: fType === "PICKUP" || fType === "SHIPMENT" ? fType : "",
      st: fStatus,
      v: totalVal,
      at: processedAt,
      dl: mode === "pickup" ? pickupDl : parseDeadlineMs(f),
      items,
    };
    if (putOffCount > 0) entry.po = putOffCount;
    if (trType) entry.tr = trType;
    if (trAt > 0) entry.trAt = trAt;
    if (trInfo) entry.trInfo = trInfo;

    orders.push(entry);
  }

  orders.sort((a, b) => {
    if (mode === "pickup") {
      const da = a.dl > 0 ? a.dl : Infinity;
      const db = b.dl > 0 ? b.dl : Infinity;
      if (da !== db) return da - db;
      const aa = a.at > 0 ? a.at : Infinity;
      const ab = b.at > 0 ? b.at : Infinity;
      if (aa !== ab) return aa - ab;
      return a.id.localeCompare(b.id, "pt-BR");
    }
    const ta = a.trAt || a.at || Infinity;
    const tb = b.trAt || b.at || Infinity;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id, "pt-BR");
  });

  const sig = orders
    .map(
      (o) =>
        `${o.id}|${o.t}|${o.st}|${o.dl || 0}|${o.at || 0}|${o.po || 0}|${o.tr || ""}|${o.trAt || 0}|${o.v || 0}|${o.items.map((it) => `${it.f}:${it.q}`).join(",")}`
    )
    .join(";");

  return { orders, totalUnits, hash: hashString(sig) };
}

async function publishNodeToFirebase(firebaseUrl, nodePath, payload) {
  const endpoint = `${normalizeFirebaseUrl(firebaseUrl)}/${nodePath}.json`;
  const res = await fetchWithTimeout(endpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Erro HTTP ${res.status} ao enviar ${nodePath} para o Firebase`);
  }
}

function buildItemsFromFulfillments(fulfillments) {
  const bySkuKey = new Map();
  const ordersMeta = {};
  let totalUnits = 0;

  for (const f of fulfillments) {
    if (!f || !f.items || typeof f.items !== "object") continue;
    const orderDisplay = `${f.orderId || ""}-${f.id || ""}`.replace(/^-|-$/g, "");
    const fStatus = String(f.status || "").toUpperCase();
    const fType = String(f.type || "").toUpperCase();
    const fDeadline = parseDeadlineMs(f);

    if (orderDisplay && !ordersMeta[orderDisplay]) {
      const rawTotal =
        (f.totals && (f.totals.totalAmount ?? f.totals.itemsAmount)) ??
        (f.order && f.order.total);
      const totalVal = Number.isFinite(Number(rawTotal)) ? Number(rawTotal) : 0;
      ordersMeta[orderDisplay] = {
        dl: fDeadline,
        t: fType === "PICKUP" || fType === "SHIPMENT" ? fType : "",
        st: fStatus,
        v: totalVal,
        q: {},
      };
    }

    const orderItems = Array.isArray(f.order && f.order.items) ? f.order.items : [];
    const orderItemBySku = new Map();
    for (const oi of orderItems) {
      if (oi && oi.sku) {
        orderItemBySku.set(String(oi.sku).trim().toUpperCase(), oi);
      }
    }

    for (const fi of Object.values(f.items)) {
      if (!fi || !fi.sku) continue;
      const qty = Math.max(
        0,
        Number(fi.quantity || 0) - Number(fi.canceledQuantity || 0) - Number(fi.returnedQuantity || 0)
      );
      if (qty <= 0) continue;

      const skuClean = String(fi.sku).trim().toUpperCase();
      const sku6 = skuClean.slice(0, 6);
      const suf5 = skuClean.slice(6, 11);
      const fullCode = suf5 ? `${sku6} ${suf5}` : sku6;

      totalUnits += qty;
      if (orderDisplay && ordersMeta[orderDisplay]) {
        ordersMeta[orderDisplay].q[fullCode] = (ordersMeta[orderDisplay].q[fullCode] || 0) + qty;
      }

      const existing = bySkuKey.get(fullCode);
      if (existing) {
        existing.q += qty;
        if (orderDisplay && !existing.p.includes(orderDisplay)) {
          existing.p.push(orderDisplay);
        }
        if (fStatus && !existing.st.includes(fStatus)) {
          existing.st.push(fStatus);
        }
        if ((fType === "PICKUP" || fType === "SHIPMENT") && !existing.dt.includes(fType)) {
          existing.dt.push(fType);
        }
        if (fDeadline > 0 && (!existing.dl || fDeadline < existing.dl)) {
          existing.dl = fDeadline;
        }
        continue;
      }

      const oi = orderItemBySku.get(skuClean) || {};
      const name = String(oi.name || `SKU ${skuClean}`).replace(/\s+/g, " ").trim();
      const rawCat = Array.isArray(oi.categories) && oi.categories.length ? oi.categories[0] : "";
      const ean = oi.gtin
        ? String(oi.gtin).trim()
        : oi.gtins && typeof oi.gtins === "object"
          ? Object.keys(oi.gtins)[0] || "—"
          : "—";
      const imageUrl = typeof oi.image === "string" && /^https?:\/\//i.test(oi.image) ? oi.image.trim() : "";

      bySkuKey.set(fullCode, {
        n: name,
        b: detectBrand(name),
        g: formatGroup(rawCat),
        c: String(oi.color || "—").trim() || "—",
        s: String(oi.size || "—").trim() || "—",
        k: sku6,
        f: fullCode,
        sf: skuClean,
        e: ean,
        p: orderDisplay ? [orderDisplay] : [],
        q: qty,
        i: -1,
        img: imageUrl,
        st: fStatus ? [fStatus] : [],
        dt: fType === "PICKUP" || fType === "SHIPMENT" ? [fType] : [],
        dl: fDeadline,
      });
    }
  }

  const items = Array.from(bySkuKey.values());
  for (const it of items) {
    it.p.sort();
    it.st.sort();
    it.dt.sort();
  }
  items.sort((a, b) => {
    const da = a.dl > 0 ? a.dl : Infinity;
    const db = b.dl > 0 ? b.dl : Infinity;
    if (da !== db) return da - db;
    const ga = GROUP_ORDER[a.g] || 99;
    const gb = GROUP_ORDER[b.g] || 99;
    if (ga !== gb) return ga - gb;
    return a.n.localeCompare(b.n, "pt-BR");
  });

  return { items, totalUnits, ordersMeta };
}

function buildListLabel(tradingName, includeWaiting, includePicking) {
  const parts = [];
  if (includeWaiting) parts.push("Pendentes");
  if (includePicking) parts.push("Separação");
  const suffix = parts.length ? parts.join(" + ") : "Linx";
  return `Linx ${tradingName} · ${suffix}`;
}

async function fetchRemoteListId(firebaseUrl) {
  try {
    const endpoint = `${normalizeFirebaseUrl(firebaseUrl)}/${ACTIVE_PATH}/id.json`;
    const res = await fetchWithTimeout(endpoint, { method: "GET" }, 10000);
    if (!res.ok) return null;
    const val = await res.json();
    return typeof val === "string" ? val : null;
  } catch (_e) {
    return null;
  }
}

async function publishToFirebase(firebaseUrl, payload) {
  const endpoint = `${normalizeFirebaseUrl(firebaseUrl)}/${ACTIVE_PATH}.json`;
  const res = await fetchWithTimeout(endpoint, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Erro HTTP ${res.status} ao enviar para o Firebase`);
  }
}

async function runSync(options = {}) {
  const force = Boolean(options.force);
  if (isSyncing) {
    return getState();
  }

  const config = await getConfig();
  if (!config.enabled && !force) {
    return saveState({ status: "paused", message: "Sincronização automática pausada" });
  }

  if (!config.includeWaiting && !config.includePicking) {
    setBadge("0", "#64748b");
    return saveState({
      status: "error",
      message: "Marque ao menos Pendentes ou Em Separação",
    });
  }

  isSyncing = true;
  await saveState({ status: "syncing", message: "Consultando Linx OMS..." });

  try {
    const ctx = await fetchStoreContext();

    const seen = new Map();
    let waitingOrders = 0;
    let pickingOrders = 0;

    if (config.includeWaiting) {
      const waitingList = await fetchFulfillmentsByStatus(ctx, "WAITING");
      for (const f of waitingList) {
        const key = `${f.orderId || ""}-${f.id || ""}`;
        if (!seen.has(key)) {
          seen.set(key, f);
          waitingOrders++;
        }
      }
    }

    if (config.includePicking) {
      const pickingList = await fetchFulfillmentsByStatus(ctx, "PICKING");
      for (const f of pickingList) {
        const key = `${f.orderId || ""}-${f.id || ""}`;
        if (!seen.has(key)) {
          seen.set(key, f);
          pickingOrders++;
        }
      }
    }

    const fulfillments = Array.from(seen.values());
    const now = Date.now();
    let overdueOrders = 0;
    let dueSoonOrders = 0;
    for (const f of fulfillments) {
      const dl = parseDeadlineMs(f);
      if (dl <= 0) continue;
      if (dl <= now) overdueOrders++;
      else if (dl - now <= DUE_SOON_MS) dueSoonOrders++;
    }

    const { items, totalUnits, ordersMeta } = buildItemsFromFulfillments(fulfillments);
    const nextHash = computeItemsHash(items, ordersMeta);
    const nextId = `linx-${ctx.locationId}-${nextHash}`;
    const prevState = await getState();

    let changed = nextHash !== prevState.lastHash;
    if (!changed && !force) {
      const remoteId = await fetchRemoteListId(config.firebaseUrl);
      if (remoteId && remoteId !== nextId) {
        changed = true;
      }
    }
    let lastSyncAt = prevState.lastSyncAt || 0;

    if (changed || force) {
      const payload = {
        id: nextId,
        name: buildListLabel(ctx.tradingName, config.includeWaiting, config.includePicking),
        source: "linx",
        savedAt: now,
        pdfDateTime: formatDateTimeBR(now),
        items: items.length ? items : null,
        orders: Object.keys(ordersMeta).length ? ordersMeta : null,
        rawRowCount: totalUnits,
        rawImageCount: items.filter((it) => Boolean(it.img)).length,
        mismatch: false,
        alignedByPosition: false,
        missingPhotoCount: items.filter((it) => !it.img).length,
        pageCount: 1,
        linxStats: {
          waitingOrders,
          pickingOrders,
          overdueOrders,
          dueSoonOrders,
          totalOrders: waitingOrders + pickingOrders,
          store: ctx.tradingName,
        },
        uploadedBy: `Linx ${ctx.tradingName}`,
        updatedAt: now,
      };

      await publishToFirebase(config.firebaseUrl, payload);
      lastSyncAt = now;
    }

    // Sincronização auxiliar: Disponível para retirada (PICKUP_READY)
    let pickupReadyOrders = Number(prevState.pickupReadyOrders || 0);
    let nextPickupHash = prevState.lastPickupHash || "";
    if (config.includePickupReady !== false) {
      try {
        const pickupRaw = await fetchFulfillmentsByStatus(ctx, "PICKUP_READY");
        const builtPickup = buildOrdersFromFulfillments(pickupRaw, "pickup");
        pickupReadyOrders = builtPickup.orders.length;
        nextPickupHash = builtPickup.hash;
        if (force || nextPickupHash !== prevState.lastPickupHash) {
          await publishNodeToFirebase(config.firebaseUrl, PICKUP_PATH, {
            id: `linx-pickup-${ctx.locationId}-${nextPickupHash}`,
            store: ctx.tradingName,
            updatedAt: now,
            updatedLabel: formatDateTimeBR(now),
            orderCount: builtPickup.orders.length,
            unitCount: builtPickup.totalUnits,
            orders: builtPickup.orders.length ? builtPickup.orders : null,
          });
          lastSyncAt = now;
        }
      } catch (subErr) {
        if (subErr && subErr.code === "AUTH_REQUIRED") throw subErr;
      }
    }

    // Sincronização auxiliar: Em tratamento (TREATMENT)
    let treatmentOrders = Number(prevState.treatmentOrders || 0);
    let nextTreatmentHash = prevState.lastTreatmentHash || "";
    if (config.includeTreatment !== false) {
      try {
        const treatmentRaw = await fetchTreatmentFulfillments(ctx);
        const builtTreatment = buildOrdersFromFulfillments(treatmentRaw, "treatment");
        treatmentOrders = builtTreatment.orders.length;
        nextTreatmentHash = builtTreatment.hash;
        if (force || nextTreatmentHash !== prevState.lastTreatmentHash) {
          await publishNodeToFirebase(config.firebaseUrl, TREATMENT_PATH, {
            id: `linx-treatment-${ctx.locationId}-${nextTreatmentHash}`,
            store: ctx.tradingName,
            updatedAt: now,
            updatedLabel: formatDateTimeBR(now),
            orderCount: builtTreatment.orders.length,
            unitCount: builtTreatment.totalUnits,
            orders: builtTreatment.orders.length ? builtTreatment.orders : null,
          });
          lastSyncAt = now;
        }
      } catch (subErr) {
        if (subErr && subErr.code === "AUTH_REQUIRED") throw subErr;
      }
    }

    if (config.enabled) {
      const badgeColor =
        overdueOrders > 0
          ? "#dc2626"
          : dueSoonOrders > 0
            ? "#d97706"
            : items.length > 0
              ? "#16a34a"
              : "#64748b";
      setBadge(items.length > 99 ? "99+" : String(items.length), badgeColor);
    } else {
      setBadge("OFF", "#64748b");
    }

    const message =
      items.length === 0
        ? "Nenhum pedido em aberto no momento"
        : changed || force
          ? "Lista enviada para o BuscaSKU"
          : "Sem alterações desde a última verificação";

    const nextCheckAt = await ensureAlarm(config);
    return await saveState({
      status: config.enabled ? "synced" : "paused",
      message,
      store: ctx.tradingName,
      waitingOrders,
      pickingOrders,
      pickupReadyOrders,
      treatmentOrders,
      overdueOrders,
      dueSoonOrders,
      skuCount: items.length,
      unitCount: totalUnits,
      lastCheckAt: now,
      lastSyncAt,
      nextCheckAt,
      lastHash: nextHash,
      lastPickupHash: nextPickupHash,
      lastTreatmentHash: nextTreatmentHash,
    });
  } catch (err) {
    const now = Date.now();
    const nextCheckAt = await ensureAlarm(config);
    if (err && err.code === "AUTH_REQUIRED") {
      setBadge("!", "#d97706");
      return await saveState({
        status: "auth_required",
        message:
          err.message && err.message !== "AUTH_REQUIRED"
            ? err.message
            : "Sessão expirada — faça login no Linx OMS",
        lastCheckAt: now,
        nextCheckAt,
      });
    }
    setBadge("ERR", "#dc2626");
    return await saveState({
      status: "error",
      message: err && err.message ? err.message : "Falha ao sincronizar",
      lastCheckAt: now,
      nextCheckAt,
    });
  } finally {
    isSyncing = false;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const config = await getConfig();
  await chrome.storage.local.set({ config });
  await scheduleAlarm(config);
  if (config.enabled) {
    runSync({ force: true });
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const config = await getConfig();
  await scheduleAlarm(config);
  if (config.enabled) {
    runSync({ force: false });
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === ALARM_NAME) {
    runSync({ force: false });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "GET_STATUS") {
    Promise.all([getConfig(), getState()]).then(async ([config, state]) => {
      const nextCheckAt = await ensureAlarm(config);
      const intervalMs = Math.max(5, Number(config.intervalMin) || 60) * 60000;
      const isOverdue =
        config.enabled &&
        !isSyncing &&
        state.lastCheckAt > 0 &&
        Date.now() - state.lastCheckAt >= intervalMs;

      if (isOverdue) {
        runSync({ force: false });
      }
      sendResponse({ ok: true, config, state: { ...state, nextCheckAt } });
    });
    return true;
  }

  if (msg.type === "SYNC_NOW") {
    runSync({ force: true }).then(async (state) => {
      const config = await getConfig();
      sendResponse({ ok: true, config, state });
    });
    return true;
  }

  if (msg.type === "UPDATE_CONFIG") {
    getConfig().then(async (prev) => {
      const next = { ...prev, ...(msg.patch || {}) };
      await chrome.storage.local.set({ config: next });
      await scheduleAlarm(next);
      if (!next.enabled) {
        const state = await saveState({
          status: "paused",
          message: "Sincronização automática pausada",
          nextCheckAt: 0,
        });
        sendResponse({ ok: true, config: next, state });
      } else {
        const state = await runSync({ force: Boolean(msg.syncNow) });
        sendResponse({ ok: true, config: next, state });
      }
    });
    return true;
  }

  return false;
});
