/**
 * ============================================================================
 * SEPARAÇÃO PDF — INTERFACE NO PADRÃO VISUAL DO BUSCASKU
 * - Cards, cores, tema escuro/claro e modal idênticos ao BuscaSKU
 * - 1 toque abre Foto Ampliada com botão/aba de QR Code
 * - 2 toques marca/desmarca "Escolhido" e envia para o fim da lista (localStorage)
 * ============================================================================
 */
(function () {
  "use strict";

  const STORAGE_THEME_KEY = "cent_sku_theme_v1";
  const STORAGE_CHOSEN_KEY = "bp-ch";
  const STORAGE_CHOSEN_QTY_KEY = "bp-ch-qty";
  const STORAGE_RUPTURE_KEY = "bp-rup";
  const STORAGE_HARD_KEY = "bp-hard";
  const STORAGE_NOTIF_KEY = "buscasku_order_notif_v1";
  const STORAGE_OMS_AUTH_KEY = "buscasku_oms_auth_v1";
  const OMS_AUTH_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas
  const OMS_DEFAULT_PASS_B64 = "MDEwMg==";
  const ALLOWED_OMS_MATRICULAS = {
    "124110": "Mauricio Alves Pugas",
    "281290": "Debora do Prado Gomes",
    "105696": "Flaviane Pereira de Freitas",
    "122244": "Mateus Serrano Menez de Castro",
    "127039": "Guilherme Augusto Vieira Silva",
    "114735": "Bruna Mota de Oliveira",
    "122265": "Gustavo de Paula e Souza",
    "127041": "Amanda Caroline dos Santos Soares",
    "123098": "John Herbert dos Santos Silva",
    "112623": "Diego Henrique Guedes Guimaraes",
    "123866": "Robison Correa da Silva",
    "108523": "Daniel Barbosa da Silva",
    "123566": "Ramom Alves Souza",
    "127298": "Tulio Guimaraes de Lima",
    "107624": "Kerven Oliveira Miranda",
    "101610": "Mateus Sup",
    "101875": "Eliene Fernandes de Franca",
    "33656": "Diego Bernardes de Oliveira",
  };
  const IDB_NAME = "buscasku_pdf_history_v1";
  const IDB_STORE = "pdfs";
  const MAX_HISTORY_ITEMS = 15;

  const STOP = new Set(
    "de da do das dos para pra com e o a um uma tamanho tam cod codigo".split(" ")
  );
  const ALIAS = {
    camisa: ["camiseta"],
    camiseta: ["camisa"],
    bermuda: ["shorts", "short"],
    shorts: ["bermuda"],
    short: ["shorts", "bermuda"],
    chinelo: ["slide"],
    slide: ["chinelo"],
    tenis: ["calcados"],
    calcado: ["calcados"],
    feminino: ["feminina"],
    masculino: ["masculina"],
    kids: ["infantil"],
    jaqueta: ["casaco"],
    meia: ["meias"],
    luva: ["luvas"],
  };

  const GR = [
    ["", "Todos"],
    ["Vestuário", "Vestuário"],
    ["Calçados", "Calçados"],
    ["Acessórios", "Acessórios"],
  ];

  const norm = (s) =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

  const toks = (s) =>
    norm(s)
      .replace(/([a-z])(\d)/g, "$1 $2")
      .replace(/(\d)([a-z])/g, "$1 $2")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean);

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;");

  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

  const SIZE_COLOR_CLASS = {
    PP: "sep-size-pp",
    P: "sep-size-p",
    M: "sep-size-m",
    G: "sep-size-g",
    GG: "sep-size-gg",
    XGG: "sep-size-xgg",
  };

  function getSizeColorClass(size) {
    const key = String(size || "").trim().toUpperCase();
    return SIZE_COLOR_CLASS[key] || "";
  }

  const $ = (sel) => document.querySelector(sel);

  let activeOmsTab = "separacao"; // "separacao" | "retirada" | "tratamento"
  let pickupRemoteData = null;
  let treatmentRemoteData = null;
  let pickupFilter = "all"; // "all" | "overdue" | "soon" | "postponed"
  let treatmentFilter = "all"; // "all" | "shipment" | "pickup"
  let D = [];
  let IM = [];
  let activeOrdersMeta = {};
  let metaStats = null;
  let activePdfId = null;
  let historyCache = [];
  let G = "";
  let B = "";
  let onlyPending = false;
  let onlyUrgent = false;
  let groupByOrder = false;
  try {
    groupByOrder = localStorage.getItem("bp-group-order") === "1";
  } catch (_e) { }
  let isFiltersOpen = true;
  const SLA_SOON_MS = 2 * 60 * 60 * 1000; // 2h antes de vencer
  let list = [];
  let cur = 0;
  let activeModalTab = "photo";
  let brands = [];
  let CH = new Set();
  let RUP = new Set();
  let toastTimer = null;
  let scanStream = null;
  let scanRafId = null;
  let html5Scanner = null;
  let lastScannedCode = "";
  let lastScannedAt = 0;

  function normalizeEanDigits(val) {
    return String(val || "").replace(/\D/g, "");
  }

  function stripLeadingZeros(digits) {
    return digits.replace(/^0+/, "");
  }

  // Índice rápido do catálogo BuscaSKU (11 chars -> SKU completo 12 dígitos + EAN completo)
  // e índice reverso por EAN (exato e sem zeros à esquerda -> lista de c11)
  const catalogBy11 = new Map();
  const catalogByEan = new Map();
  function addCatalogEan(eanDigits, c11) {
    if (!eanDigits || eanDigits.length < 8) return;
    const keys = [eanDigits];
    const noZero = stripLeadingZeros(eanDigits);
    if (noZero.length >= 8 && noZero !== eanDigits) keys.push(noZero);
    for (const k of keys) {
      let arr = catalogByEan.get(k);
      if (!arr) {
        arr = [];
        catalogByEan.set(k, arr);
      }
      if (!arr.includes(c11)) arr.push(c11);
    }
  }
  (function buildCatalogLookup() {
    const cat = window.__CATALOGO_UNIFICADO__;
    if (!cat || !Array.isArray(cat.items)) return;
    for (let i = 0; i < cat.items.length; i++) {
      const row = cat.items[i];
      const code = String(row[0] || "").trim().toUpperCase();
      if (code.length >= 11) {
        const c11 = code.slice(0, 11);
        const ean = row[9] ? String(row[9]).trim() : "";
        catalogBy11.set(c11, {
          fullSku: code,
          ean,
        });
        if (ean) addCatalogEan(normalizeEanDigits(ean), c11);
      }
    }
  })();

  function enrichItemWithCatalog(e) {
    const c11 = String(e.f || "").replace(/\s+/g, "").toUpperCase();
    const hit = catalogBy11.get(c11);
    const fullFromSource = String(e.sf || "").replace(/\s+/g, "").toUpperCase();
    e.skuFull = hit ? hit.fullSku : fullFromSource || c11 || e.k;
    e.eanFull = hit && hit.ean ? hit.ean : e.e;
    e.inCatalog = Boolean(hit);
  }

  let CH_BY = {};
  let CH_QTY = {};
  let RUP_BY = {};
  let HARD = new Set();
  let HARD_BY = {};

  try {
    CH = new Set(JSON.parse(localStorage.getItem(STORAGE_CHOSEN_KEY) || "[]"));
  } catch (_e) { }

  try {
    const rawQty = JSON.parse(localStorage.getItem(STORAGE_CHOSEN_QTY_KEY) || "{}");
    if (rawQty && typeof rawQty === "object") CH_QTY = rawQty;
  } catch (_e) { }

  function getItemTotalQty(e) {
    return Math.max(1, Math.floor(Number(e && e.q) || 1));
  }

  function getPickedQty(e) {
    if (!e || !CH.has(e.f)) return 0;
    const raw = Number(CH_QTY[e.f]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1;
  }

  function isFullyChosen(e) {
    return getPickedQty(e) >= getItemTotalQty(e);
  }

  try {
    RUP = new Set(JSON.parse(localStorage.getItem(STORAGE_RUPTURE_KEY) || "[]"));
  } catch (_e) { }

  try {
    HARD = new Set(JSON.parse(localStorage.getItem(STORAGE_HARD_KEY) || "[]"));
  } catch (_e) { }

  function saveHARD() {
    try {
      localStorage.setItem(STORAGE_HARD_KEY, JSON.stringify([...HARD]));
    } catch (_e) { }
  }

  function saveCH() {
    try {
      localStorage.setItem(STORAGE_CHOSEN_KEY, JSON.stringify([...CH]));
      localStorage.setItem(STORAGE_CHOSEN_QTY_KEY, JSON.stringify(CH_QTY));
    } catch (_e) { }
  }

  function saveRUP() {
    try {
      localStorage.setItem(STORAGE_RUPTURE_KEY, JSON.stringify([...RUP]));
    } catch (_e) { }
  }

  function showToast(msg) {
    const el = $("#sep-toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("is-visible");
      setTimeout(() => {
        el.hidden = true;
      }, 200);
    }, 2000);
  }

  function prepareIndex(items) {
    items.forEach((e) => {
      enrichItemWithCatalog(e);
      const nw = toks(e.n);
      e.W = nw.map((w) => [w, 1]);
      toks(e.b).forEach((w) => e.W.push([w, 0.9]));
      toks(e.s).forEach((w) => e.W.push([w, 0.9]));
      toks(e.c).forEach((w) => e.W.push([w, 0.6]));
      toks(e.g).forEach((w) => e.W.push([w, 0.5]));
      for (let i = 0; i < nw.length - 1; i++) {
        e.W.push([nw[i] + nw[i + 1], 0.8]);
      }
      const ordersStr = Array.isArray(e.p) ? e.p.join("") : "";
      e.code = (e.skuFull + e.f + e.eanFull + e.e + ordersStr).replace(/\s/g, "").toUpperCase();
      e.nwc = nw.length;
      e.txt = " " + nw.join(" ") + " ";
    });
  }

  function dl(a, b) {
    const m = a.length;
    const n = b.length;
    let p2 = null;
    let p = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const c = [i];
      for (let j = 1; j <= n; j++) {
        let v = Math.min(
          p[j] + 1,
          c[j - 1] + 1,
          p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          v = Math.min(v, p2[j - 2] + 1);
        }
        c[j] = v;
      }
      p2 = p;
      p = c;
    }
    return p[n];
  }

  function ts(t, last, W) {
    const num = /^\d+$/.test(t);
    const pre = t.length >= 3 || (last && t.length >= 2);
    let best = 0;
    for (const [w, wt] of W) {
      let s = 0;
      if (w === t) s = 10;
      else if (pre && w.startsWith(t)) s = 8 - Math.min(1.5, (w.length - t.length) * 0.1);
      else if (!num && w.length >= 4 && t.length > w.length && t.startsWith(w)) s = 6.5;
      else if (!num && t.length >= 3 && w.includes(t)) s = 4;
      if (s * wt > best) best = s * wt;
    }
    if (best < 6) {
      for (const a of ALIAS[t] || []) {
        for (const [w, wt] of W) {
          if ((w === a || (a.length >= 3 && w.startsWith(a))) && 6 * wt > best) {
            best = 6 * wt;
          }
        }
      }
    }
    if (!best && !num && t.length >= 4) {
      const L = t.length;
      const tol = L >= 8 ? 2 : 1;
      for (const [w, wt] of W) {
        if (/\d/.test(w)) continue;
        let d = 9;
        if (Math.abs(w.length - L) <= tol) d = dl(t, w);
        if (last && w.length > L) d = Math.min(d, dl(t, w.slice(0, L)));
        if (d <= tol && 3 * wt > best) best = 3 * wt;
      }
    }
    return best;
  }

  const qt = (q) => toks(q).filter((x) => !STOP.has(x));

  function search(q) {
    const t = qt(q);
    const n = t.length;
    if (!n) return { items: D.slice(), nFull: D.length };

    const tr = /\s$/.test(q);
    const qn = norm(q).replace(/[^a-z0-9]/g, "").toUpperCase();
    const qs = " " + t.join(" ");
    const f = [];
    const p = [];

    for (const e of D) {
      if (qn.length >= 4 && e.code.includes(qn)) {
        f.push([100 - (e.code.startsWith(qn) ? 0 : 5), e]);
        continue;
      }
      let tot = 0;
      let miss = 0;
      for (let i = 0; i < n; i++) {
        const s = ts(t[i], i === n - 1 && !tr, e.W);
        if (s) tot += s;
        else miss++;
      }
      if (miss > 1 || (miss && n < 2) || miss === n) continue;
      let sc = tot - miss * 6 - e.nwc * 0.15;
      if (e.txt.includes(qs)) sc += 6;
      (miss ? p : f).push([sc, e]);
    }
    f.sort((a, b) => b[0] - a[0]);
    p.sort((a, b) => b[0] - a[0]);
    const fi = f.map((x) => x[1]);
    return {
      items: fi.concat(f.length < 12 ? p.slice(0, 12).map((x) => x[1]) : []),
      nFull: fi.length,
    };
  }

  function hl(s, T) {
    return s
      .split(/(\s+)/)
      .map((w) => {
        if (!w.trim()) return w;
        const x = norm(w).replace(/[^a-z0-9]/g, "");
        const on =
          x &&
          T.some((t) =>
            t.length < 3
              ? x === t
              : x.startsWith(t) || x.includes(t) || (x.length >= 4 && t.startsWith(x))
          );
        return on ? "<mark>" + esc(w) + "</mark>" : esc(w);
      })
      .join("");
  }

  function formatDurationShort(ms) {
    const totalMin = Math.floor(Math.abs(ms) / 60000);
    if (totalMin < 1) return "<1m";
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins > 0 ? `${hours}h${String(mins).padStart(2, "0")}` : `${hours}h`;
    return `${mins}m`;
  }

  function getSlaInfo(dlMs, nowMs) {
    const dl = Number(dlMs || 0);
    if (!Number.isFinite(dl) || dl <= 0) {
      return { level: "none", label: "", title: "" };
    }
    const now = nowMs || Date.now();
    const diff = dl - now;
    const d = new Date(dl);
    const n = new Date(now);
    const pad = (v) => String(v).padStart(2, "0");
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const dm = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    const isSameDay =
      d.getFullYear() === n.getFullYear() &&
      d.getMonth() === n.getMonth() &&
      d.getDate() === n.getDate();
    const title = `Expira em ${dm}/${d.getFullYear()} às ${hm}`;

    if (diff <= 0) {
      return { level: "overdue", label: `Atrasado · ${formatDurationShort(diff)}`, title };
    }
    if (diff <= SLA_SOON_MS) {
      return { level: "soon", label: `Vence em ${formatDurationShort(diff)}`, title };
    }
    return { level: "ok", label: isSameDay ? `Até hoje ${hm}` : `Até ${dm} ${hm}`, title };
  }

  function syncSlaBadgesInDom() {
    const now = Date.now();
    const nodes = document.querySelectorAll(".sep-sla-badge[data-sla-dl]");
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const info = getSlaInfo(el.dataset.slaDl, now);
      if (info.level === "none") continue;
      if (el.textContent !== info.label) el.textContent = info.label;
      el.classList.toggle("is-overdue", info.level === "overdue");
      el.classList.toggle("is-soon", info.level === "soon");
      el.classList.toggle("is-ok", info.level === "ok");
      const card = el.closest(".sep-card");
      if (card) {
        const isChosen = card.classList.contains("dn");
        card.classList.toggle("is-overdue", !isChosen && info.level === "overdue");
      }
      const header = el.closest(".sep-order-header");
      if (header) {
        const isDone = header.classList.contains("is-done");
        header.classList.toggle("is-overdue", !isDone && info.level === "overdue");
      }
    }
  }

  setInterval(() => {
    if (!document.hidden && D.length > 0) {
      syncSlaBadgesInDom();
    }
  }, 30000);

  function chips() {
    const now = Date.now();
    let urgentCount = 0;
    let overdueCount = 0;
    for (let i = 0; i < D.length; i++) {
      const it = D[i];
      if (!it.dl || CH.has(it.f)) continue;
      const lvl = getSlaInfo(it.dl, now).level;
      if (lvl === "overdue") {
        overdueCount++;
        urgentCount++;
      } else if (lvl === "soon") {
        urgentCount++;
      }
    }
    const urgentChip =
      urgentCount > 0 || onlyUrgent
        ? `<button type="button" data-urgent="1" class="sep-chip is-urgent${overdueCount > 0 ? " has-overdue" : ""}${onlyUrgent ? " on" : ""}">Urgentes${urgentCount > 0 ? ` (${urgentCount})` : ""}</button>`
        : "";

    $("#ch").innerHTML =
      GR.map(
        ([v, l]) =>
          `<button type="button" data-g="${v}" class="sep-chip${G === v ? " on" : ""}">${l}</button>`
      ).join("") +
      urgentChip +
      '<span class="sep-chip-sep" aria-hidden="true"></span>' +
      brands
        .map(
          (b) =>
            `<button type="button" data-b="${esc(b)}" class="sep-chip${B === b ? " on" : ""}">${esc(b)}</button>`
        )
        .join("");
  }

  const CENTAURO_IMG_BASE = "https://imgcentauro-a.akamaihd.net/768x768/";

  function getCdnFallbackList(e) {
    const compact = String(e.f || e.k || "").replace(/\s+/g, "").toUpperCase();
    const base8 = compact.slice(0, 8);
    const base6 = String(e.k || compact.slice(0, 6)).toUpperCase();
    const urls = [];
    if (e.img && /^https?:\/\//i.test(e.img)) {
      urls.push(e.img);
    }
    if (base8.length === 8) {
      urls.push(`${CENTAURO_IMG_BASE}${base8}.jpg`);
      urls.push(`${CENTAURO_IMG_BASE}${base8}A1.jpg`);
    }
    if (base6.length === 6) {
      urls.push(`${CENTAURO_IMG_BASE}${base6}.jpg`);
    }
    return urls;
  }

  function renderProductImgHtml(e, className) {
    const pdfSrc = e.i >= 0 && IM[e.i] ? IM[e.i] : "";
    if (pdfSrc) {
      return `<img class="${className}" src="${pdfSrc}" alt="${esc(e.n)}" loading="lazy" />`;
    }
    const urls = getCdnFallbackList(e);
    if (!urls.length) {
      return `<div class="no-image-placeholder"><span>sem foto</span></div>`;
    }
    const rest = urls.slice(1).join("|");
    return `<img class="${className}" src="${urls[0]}" data-fallbacks="${esc(rest)}" alt="${esc(e.n)}" loading="lazy" referrerpolicy="no-referrer" />`;
  }

  // Fallback em cascata para fotos puxadas da CDN da Centauro quando faltam no PDF
  document.addEventListener(
    "error",
    (ev) => {
      const img = ev.target;
      if (!img || img.tagName !== "IMG" || !img.dataset || img.dataset.fallbacks === undefined) {
        return;
      }
      const remaining = img.dataset.fallbacks ? img.dataset.fallbacks.split("|").filter(Boolean) : [];
      if (remaining.length > 0) {
        const nextUrl = remaining.shift();
        img.dataset.fallbacks = remaining.join("|");
        img.src = nextUrl;
      } else {
        const box = img.parentElement;
        if (box) {
          box.classList.add("no-image");
          img.replaceWith(
            Object.assign(document.createElement("div"), {
              className: "no-image-placeholder",
              innerHTML: "<span>sem foto</span>",
            })
          );
        }
      }
    },
    true
  );

  function updateProgressBar() {
    const wrap = $("#sep-progress-wrap");
    if (!wrap) return;
    if (!D.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    const total = D.length;
    const chosenCount = D.filter((e) => isFullyChosen(e)).length;
    const pct = total ? Math.round((chosenCount / total) * 100) : 0;

    $("#sep-progress-text").textContent = `${chosenCount}/${total} · ${pct}%`;
    $("#sep-progress-fill").style.width = `${pct}%`;

    const pendingBtn = $("#only-pending-btn");
    if (pendingBtn) {
      pendingBtn.classList.toggle("on", onlyPending);
      pendingBtn.setAttribute("aria-pressed", String(onlyPending));
    }

    const orderBtn = $("#group-order-btn");
    if (orderBtn) {
      orderBtn.classList.toggle("on", groupByOrder);
      orderBtn.setAttribute("aria-pressed", String(groupByOrder));
    }

    const filterDot = $("#sep-filter-dot");
    if (filterDot) {
      filterDot.hidden = !G && !B;
    }
  }

  function renderCardHtml(e, i, T, now, opts) {
    const o = opts || {};
    const totalQty = getItemTotalQty(e);
    const pickedQty = getPickedQty(e);
    const isChosen = pickedQty >= totalQty;
    const isPartial = pickedQty > 0 && pickedQty < totalQty;
    const remainingQty = Math.max(0, totalQty - pickedQty);
    const isRupture = !isChosen && RUP.has(e.f);
    const isHard = !isChosen && HARD.has(e.f);
    const chosenByName = pickedQty > 0 ? CH_BY[e.f] || "" : "";
    const ruptureByName = isRupture ? RUP_BY[e.f] || "" : "";
    const hardByName = isHard ? HARD_BY[e.f] || "" : "";
    const sla = getSlaInfo(o.deadlineMs !== undefined ? o.deadlineMs : e.dl, now);
    const isOverdue = !isChosen && sla.level === "overdue";
    const dTypes = Array.isArray(e.dt) ? e.dt : [];
    const hasPickup = !o.hideOrderLine && dTypes.includes("PICKUP");
    const hasShipment = !o.hideOrderLine && dTypes.includes("SHIPMENT");
    const firstOrder = !o.hideOrderLine && Array.isArray(e.p) && e.p.length ? e.p[0] : "";
    const extraOrders = !o.hideOrderLine && Array.isArray(e.p) && e.p.length > 1 ? ` +${e.p.length - 1}` : "";
    const qty = o.orderQty > 0 ? o.orderQty : totalQty;

    return `
      <article class="product-card sep-card${isChosen ? " dn" : ""}${isPartial ? " is-partial" : ""}${isHard ? " is-hard" : ""}${isOverdue ? " is-overdue" : ""}" data-i="${i}">
        <div class="card-top-section">
          <div class="card-image-box" tabindex="0" role="button" title="Toque para abrir Foto e QR Code">
            ${renderProductImgHtml(e, "card-img")}
            ${isHard ? `<span class="sep-hard-img-badge" title="${hardByName ? `Sinalizado por ${esc(hardByName)}` : "Difícil de encontrar"}"><span class="sep-hard-dot" aria-hidden="true"></span>Difícil</span>` : ""}
            ${isPartial ? `<span class="sep-qty-badge is-partial" title="${pickedQty} de ${totalQty} separados (faltam ${remainingQty})">${pickedQty}/${totalQty}</span>` : qty > 1 ? `<span class="sep-qty-badge">×${qty}</span>` : ""}
            <button
              type="button"
              class="sep-corner-check${isChosen ? " is-checked" : isPartial ? " is-partial" : ""}"
              data-check="${i}"
              title="${isChosen ? "Desmarcar todos" : isPartial ? `Separar +1 (${pickedQty}/${totalQty})` : totalQty > 1 ? `Separar 1 de ${totalQty}` : "Marcar como escolhido"}"
              aria-label="${isChosen ? "Desmarcar escolhido" : "Marcar como escolhido"}"
              aria-pressed="${isChosen ? "true" : "false"}"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </button>
            <span class="qr-hover-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7"></rect>
                <rect x="14" y="3" width="7" height="7"></rect>
                <rect x="3" y="14" width="7" height="7"></rect>
                <rect x="14" y="14" width="3" height="3"></rect>
                <line x1="21" y1="14" x2="21" y2="14.01"></line>
                <line x1="21" y1="21" x2="21" y2="21.01"></line>
                <line x1="14" y1="21" x2="17" y2="21"></line>
              </svg>
              <span>QR</span>
            </span>
          </div>
          <div class="card-info-col">
            <div class="card-meta-top-row">
              <div class="card-badges-wrap">
                <span class="publico-tag sep-brand-badge">${esc(e.b)}</span>
                <span class="category-inline-tag">${esc(e.g)}</span>
                ${hasPickup ? `<span class="sep-delivery-badge is-pickup">Retirada</span>` : ""}
                ${hasShipment ? `<span class="sep-delivery-badge is-shipment">Envio</span>` : ""}
                ${isChosen && chosenByName ? `<span class="sep-picker-badge is-chosen">✓ ${esc(chosenByName.split(/\s+/)[0])}</span>` : ""}
                ${isPartial ? `<span class="sep-picker-badge is-partial">Faltam ${remainingQty} (${pickedQty}/${totalQty})</span>` : ""}
                ${isRupture ? `<span class="sep-picker-badge is-rupture">⚠ ${esc(ruptureByName ? ruptureByName.split(/\s+/)[0] : "Falta")}</span>` : ""}
              </div>
            </div>
            <h2 class="product-name">${hl(e.n, T)}</h2>
            <div class="card-details-lines">
              <div class="detail-line"><span class="detail-label">Tam.:</span> <span class="detail-value">${getSizeColorClass(e.s)
        ? `<span class="sep-size-badge ${getSizeColorClass(e.s)}">${esc(e.s)}</span>`
        : esc(e.s)
      }${qty > 1 ? ` · ×${qty}` : ""}</span></div>
              <div class="detail-line"><span class="detail-label">Cor:</span> <span class="detail-value">${esc(cap(e.c))}</span></div>
              ${firstOrder ? `<div class="sep-card-pedido">Ped. ${esc(firstOrder)}${extraOrders}</div>` : ""}
              ${!o.hideOrderLine && sla.level !== "none" ? `<div class="sep-sla-badge is-${sla.level}" data-sla-dl="${e.dl}" title="${esc(sla.title)}">${esc(sla.label)}</div>` : ""}
            </div>
          </div>
        </div>
        <div class="card-bottom-section">
          <button type="button" class="sku-copy-btn" data-copy-sku="${esc(e.skuFull)}" title="Toque para copiar o código completo">
            <span class="sku-code-wrap">
              <span class="sku-label-tiny">Código / SKU</span>
              <span class="sku-value">${esc(e.skuFull)}</span>
            </span>
            <span class="sku-action-hint" data-default-label="Copiar">Copiar</span>
          </button>
        </div>
      </article>
    `;
  }

  function formatShortDateBR(ms) {
    const n = Number(ms || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    const d = new Date(n);
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  }

  function formatAgeDays(ms, now) {
    const n = Number(ms || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    const diff = Math.max(0, now - n);
    const hours = Math.floor(diff / 3600000);
    if (hours < 24) return hours <= 1 ? "Hoje" : `Há ${hours}h`;
    const days = Math.floor(hours / 24);
    return `Há ${days}d`;
  }

  function getPickupDeadlineInfo(dlMs, now) {
    const dl = Number(dlMs || 0);
    if (!Number.isFinite(dl) || dl <= 0) {
      return { level: "none", label: "", title: "" };
    }
    const diff = dl - now;
    const dateStr = formatShortDateBR(dl);
    if (diff <= 0) {
      const days = Math.max(1, Math.floor(Math.abs(diff) / 86400000));
      return {
        level: "overdue",
        label: `Prazo vencido (${dateStr})`,
        title: `Prazo de retirada venceu há ${days} dia(s) (${dateStr})`,
      };
    }
    if (diff <= 48 * 3600000) {
      const hrs = Math.max(1, Math.ceil(diff / 3600000));
      return {
        level: "soon",
        label: hrs <= 24 ? `Vence em ${hrs}h (${dateStr})` : `Vence em breve (${dateStr})`,
        title: `Prazo final de retirada: ${dateStr}`,
      };
    }
    return {
      level: "ok",
      label: `Retirar até ${dateStr}`,
      title: `Prazo final de retirada: ${dateStr}`,
    };
  }

  function getTreatmentReasonLabel(trType) {
    const key = String(trType || "").toUpperCase();
    if (key === "DELIVERY_FAILED") return "Entrega não realizada";
    if (key === "PICKUP_FAIL") return "Retirada não realizada";
    if (key === "ORDER_NOT_PAID") return "Pedido não pago";
    return "Em tratamento";
  }

  function updateOmsTabBadges() {
    const sepBadge = $("#oms-tab-badge-sep");
    const pickupBadge = $("#oms-tab-badge-pickup");
    const trBadge = $("#oms-tab-badge-treatment");

    if (sepBadge) {
      const pendingOrdersCount = Object.keys(activeOrdersMeta || {}).length;
      const sepCount = pendingOrdersCount > 0 ? pendingOrdersCount : D.length;
      sepBadge.textContent = String(sepCount);
    }
    if (pickupBadge) {
      const pOrders = pickupRemoteData && Array.isArray(pickupRemoteData.orders) ? pickupRemoteData.orders.length : 0;
      pickupBadge.textContent = String(pOrders);
    }
    if (trBadge) {
      const tOrders = treatmentRemoteData && Array.isArray(treatmentRemoteData.orders) ? treatmentRemoteData.orders.length : 0;
      trBadge.textContent = String(tOrders);
    }
  }

  function prepareAuxOrderItem(rawItem, orderId) {
    const base = {
      ...rawItem,
      p: Array.isArray(rawItem.p) && rawItem.p.length ? rawItem.p : [orderId],
      i: -1,
    };
    enrichItemWithCatalog(base);
    return base;
  }

  function orderMatchesQuery(order, queryTokens) {
    if (!queryTokens.length) return true;
    const reasonText = getTreatmentReasonLabel(order.tr);
    const hayParts = [
      order.id,
      order.t === "PICKUP" ? "retirada pickup" : order.t === "SHIPMENT" ? "envio shipment" : "",
      reasonText,
      order.trInfo || "",
    ];
    (order.items || []).forEach((it) => {
      hayParts.push(it.n, it.b, it.g, it.c, it.s, it.k, it.f, it.sf, it.skuFull, it.e, it.eanFull);
    });
    const hay = norm(hayParts.join(" "));
    return queryTokens.every((t) => hay.includes(t));
  }

  function renderAuxCardHtml(e, idx, T) {
    const qty = Number(e.q) > 0 ? Number(e.q) : 1;
    return `
      <article class="product-card sep-card oms-aux-card" data-i="${idx}">
        <div class="card-top-section">
          <div class="card-image-box" tabindex="0" role="button" title="Toque para abrir Foto, QR Code e Barras">
            ${renderProductImgHtml(e, "card-img")}
            ${qty > 1 ? `<span class="sep-qty-badge">×${qty}</span>` : ""}
            <span class="qr-hover-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7"></rect>
                <rect x="14" y="3" width="7" height="7"></rect>
                <rect x="3" y="14" width="7" height="7"></rect>
                <rect x="14" y="14" width="3" height="3"></rect>
                <line x1="21" y1="14" x2="21" y2="14.01"></line>
                <line x1="21" y1="21" x2="21" y2="21.01"></line>
                <line x1="14" y1="21" x2="17" y2="21"></line>
              </svg>
              <span>QR</span>
            </span>
          </div>
          <div class="card-info-col">
            <div class="card-meta-top-row">
              <div class="card-badges-wrap">
                <span class="publico-tag sep-brand-badge">${esc(e.b || "Outras")}</span>
                <span class="category-inline-tag">${esc(e.g || "Acessórios")}</span>
              </div>
            </div>
            <h2 class="product-name">${hl(e.n || "", T)}</h2>
            <div class="card-details-lines">
              <div class="detail-line"><span class="detail-label">Tam.:</span> <span class="detail-value">${getSizeColorClass(e.s)
        ? `<span class="sep-size-badge ${getSizeColorClass(e.s)}">${esc(e.s)}</span>`
        : esc(e.s || "—")
      }${qty > 1 ? ` · ×${qty}` : ""}</span></div>
              <div class="detail-line"><span class="detail-label">Cor:</span> <span class="detail-value">${esc(cap(e.c || "—"))}</span></div>
            </div>
          </div>
        </div>
        <div class="card-bottom-section">
          <button type="button" class="sku-copy-btn" data-copy-sku="${esc(e.skuFull || e.f)}" title="Toque para copiar o código completo">
            <span class="sku-code-wrap">
              <span class="sku-label-tiny">Código / SKU</span>
              <span class="sku-value">${esc(e.skuFull || e.f)}</span>
            </span>
            <span class="sku-action-hint" data-default-label="Copiar">Copiar</span>
          </button>
        </div>
      </article>
    `;
  }

  function renderAuxTab(mode) {
    const isPickup = mode === "retirada";
    const remote = isPickup ? pickupRemoteData : treatmentRemoteData;
    const rawOrders = remote && Array.isArray(remote.orders) ? remote.orders : [];
    const now = Date.now();
    const q = ($("#q") && $("#q").value) || "";
    const T = qt(q);
    $("#cl").hidden = !q;

    const summaryEl = $("#oms-aux-summary");
    const chipsEl = $("#oms-aux-chips");
    const gridEl = $("#g");

    // Enriquecer itens com o catálogo local para foto/SKU12/EAN
    const enrichedOrders = rawOrders.map((ord) => ({
      ...ord,
      items: (Array.isArray(ord.items) ? ord.items : []).map((it) => prepareAuxOrderItem(it, ord.id)),
    }));

    const totalUnitsAll = enrichedOrders.reduce(
      (acc, o) => acc + o.items.reduce((s, it) => s + (Number(it.q) || 1), 0),
      0
    );
    const totalValAll = enrichedOrders.reduce(
      (acc, o) => acc + (Number.isFinite(Number(o.v)) ? Number(o.v) : 0),
      0
    );
    const updatedLabel = remote && remote.updatedLabel ? `Atualizado ${remote.updatedLabel}` : "";

    if (isPickup) {
      const overdueCount = enrichedOrders.filter((o) => getPickupDeadlineInfo(o.dl, now).level === "overdue").length;
      const soonCount = enrichedOrders.filter((o) => getPickupDeadlineInfo(o.dl, now).level === "soon").length;
      const postponedCount = enrichedOrders.filter((o) => Number(o.po) > 0).length;

      if (summaryEl) {
        const valText = totalValAll > 0
          ? totalValAll.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
          : "";
        summaryEl.innerHTML = `
          <div class="oms-aux-summary-main">
            <strong>${enrichedOrders.length} ${enrichedOrders.length === 1 ? "pedido pronto" : "pedidos prontos"} para retirada</strong>
            <span>${totalUnitsAll} ${totalUnitsAll === 1 ? "peça" : "peças"}${valText ? ` · ${esc(valText)}` : ""}</span>
          </div>
          ${updatedLabel ? `<span class="oms-aux-updated">${esc(updatedLabel)}</span>` : ""}
        `;
      }

      if (chipsEl) {
        chipsEl.innerHTML = `
          <button type="button" class="sep-chip${pickupFilter === "all" ? " on" : ""}" data-aux-filter="all">Todos (${enrichedOrders.length})</button>
          ${overdueCount > 0 ? `<button type="button" class="sep-chip sep-chip-urgent${pickupFilter === "overdue" ? " on" : ""}" data-aux-filter="overdue">Prazo vencido (${overdueCount})</button>` : ""}
          ${soonCount > 0 ? `<button type="button" class="sep-chip${pickupFilter === "soon" ? " on" : ""}" data-aux-filter="soon">Vence em breve (${soonCount})</button>` : ""}
          ${postponedCount > 0 ? `<button type="button" class="sep-chip${pickupFilter === "postponed" ? " on" : ""}" data-aux-filter="postponed">Prorrogados (${postponedCount})</button>` : ""}
        `;
      }
    } else {
      const shipCount = enrichedOrders.filter((o) => o.t === "SHIPMENT" || o.tr === "DELIVERY_FAILED").length;
      const pickFailCount = enrichedOrders.filter((o) => o.t === "PICKUP" || o.tr === "PICKUP_FAIL").length;

      if (summaryEl) {
        const valText = totalValAll > 0
          ? totalValAll.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
          : "";
        summaryEl.innerHTML = `
          <div class="oms-aux-summary-main">
            <strong>${enrichedOrders.length} ${enrichedOrders.length === 1 ? "pedido" : "pedidos"} em tratamento</strong>
            <span>${totalUnitsAll} ${totalUnitsAll === 1 ? "peça" : "peças"}${valText ? ` · ${esc(valText)}` : ""}</span>
          </div>
          ${updatedLabel ? `<span class="oms-aux-updated">${esc(updatedLabel)}</span>` : ""}
        `;
      }

      if (chipsEl) {
        chipsEl.innerHTML = `
          <button type="button" class="sep-chip${treatmentFilter === "all" ? " on" : ""}" data-aux-filter="all">Todos (${enrichedOrders.length})</button>
          ${shipCount > 0 ? `<button type="button" class="sep-chip${treatmentFilter === "shipment" ? " on" : ""}" data-aux-filter="shipment">Envio · Entrega falhou (${shipCount})</button>` : ""}
          ${pickFailCount > 0 ? `<button type="button" class="sep-chip${treatmentFilter === "pickup" ? " on" : ""}" data-aux-filter="pickup">Retirada · Não retirado (${pickFailCount})</button>` : ""}
        `;
      }
    }

    const filtered = enrichedOrders.filter((o) => {
      if (!orderMatchesQuery(o, T)) return false;
      if (isPickup) {
        if (pickupFilter === "overdue") return getPickupDeadlineInfo(o.dl, now).level === "overdue";
        if (pickupFilter === "soon") return getPickupDeadlineInfo(o.dl, now).level === "soon";
        if (pickupFilter === "postponed") return Number(o.po) > 0;
      } else {
        if (treatmentFilter === "shipment") return o.t === "SHIPMENT" || o.tr === "DELIVERY_FAILED";
        if (treatmentFilter === "pickup") return o.t === "PICKUP" || o.tr === "PICKUP_FAIL";
      }
      return true;
    });

    list = [];

    if (!remote) {
      gridEl.innerHTML = `
        <div class="sep-empty-msg">
          Aguardando sincronização de <strong>${isPickup ? "Disponível para Retirada" : "Pedidos em Tratamento"}</strong>.<br>
          Recarregue a extensão <strong>BuscaSKU — Sync Linx OMS</strong> no Chrome e clique em <em>Sincronizar agora</em>.
        </div>
      `;
      return;
    }

    if (!filtered.length) {
      const hasFilter = Boolean(q.trim()) || (isPickup ? pickupFilter !== "all" : treatmentFilter !== "all");
      gridEl.innerHTML = `
        <div class="sep-empty-msg">
          ${hasFilter
            ? `Nenhum pedido encontrado${q.trim() ? ` para “${esc(q.trim())}”` : ""} neste filtro.<br><button type="button" data-a="clr-aux">Limpar filtros</button>`
            : isPickup
              ? "Nenhum pedido aguardando retirada no momento."
              : "Nenhum pedido em tratamento no momento. 🎉"}
        </div>
      `;
      return;
    }

    let h = "";
    filtered.forEach((ord) => {
      const totalLabel =
        Number(ord.v) > 0
          ? Number(ord.v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
          : "";
      const itemCount = ord.items.reduce((s, it) => s + (Number(it.q) || 1), 0);
      const countLabel = `${itemCount} ${itemCount === 1 ? "peça" : "peças"}`;

      if (isPickup) {
        const dlInfo = getPickupDeadlineInfo(ord.dl, now);
        const readyDate = formatShortDateBR(ord.at);
        const isOverdue = dlInfo.level === "overdue";

        h += `
          <div class="sep-order-header oms-aux-order-header${isOverdue ? " is-overdue" : ""}">
            <div class="sep-order-header-left">
              <strong class="sep-order-title">Pedido ${esc(ord.id)}</strong>
              <button type="button" class="oms-copy-order-btn" data-copy-order="${esc(ord.id)}" title="Copiar número do pedido">Copiar</button>
              <span class="sep-delivery-badge is-pickup">Pronto p/ retirada</span>
              ${Number(ord.po) > 0 ? `<span class="oms-aux-tag is-postponed">Prorrogado ${Number(ord.po)}×</span>` : ""}
              ${readyDate ? `<span class="oms-aux-meta-date">Pronto em ${esc(readyDate)}</span>` : ""}
            </div>
            <div class="sep-order-header-right">
              ${totalLabel ? `<span class="sep-order-value">${esc(totalLabel)}</span>` : ""}
              ${dlInfo.level !== "none" ? `<span class="sep-sla-badge is-${dlInfo.level}" title="${esc(dlInfo.title)}">${esc(dlInfo.label)}</span>` : ""}
              <span class="sep-order-count">${countLabel}</span>
            </div>
          </div>
        `;
      } else {
        const typeBadge =
          ord.t === "PICKUP"
            ? `<span class="sep-delivery-badge is-pickup">Retirada</span>`
            : ord.t === "SHIPMENT"
              ? `<span class="sep-delivery-badge is-shipment">Envio</span>`
              : "";
        const reasonLabel = getTreatmentReasonLabel(ord.tr);
        const trTime = ord.trAt || ord.at || 0;
        const ageText = formatAgeDays(trTime, now);
        const trDate = formatShortDateBR(trTime);

        h += `
          <div class="sep-order-header oms-aux-order-header is-treatment">
            <div class="sep-order-header-left">
              <strong class="sep-order-title">Pedido ${esc(ord.id)}</strong>
              <button type="button" class="oms-copy-order-btn" data-copy-order="${esc(ord.id)}" title="Copiar número do pedido">Copiar</button>
              ${typeBadge}
              <span class="oms-aux-tag is-treatment">${esc(reasonLabel)}</span>
            </div>
            <div class="sep-order-header-right">
              ${totalLabel ? `<span class="sep-order-value">${esc(totalLabel)}</span>` : ""}
              ${ageText ? `<span class="oms-aux-meta-date">${esc(ageText)}${trDate ? ` · ${esc(trDate)}` : ""}</span>` : ""}
              <span class="sep-order-count">${countLabel}</span>
            </div>
          </div>
          ${ord.trInfo ? `<div class="oms-aux-info-note">Obs.: ${esc(ord.trInfo)}</div>` : ""}
        `;
      }

      ord.items.forEach((it) => {
        const idx = list.length;
        list.push(it);
        h += renderAuxCardHtml(it, idx, T);
      });
    });

    gridEl.innerHTML = h;
  }

  function setOmsTab(nextTab) {
    const valid = nextTab === "retirada" || nextTab === "tratamento" ? nextTab : "separacao";
    if (activeOmsTab !== valid) {
      activeOmsTab = valid;
      if ($("#q")) $("#q").value = "";
    }

    document.querySelectorAll("[data-oms-tab]").forEach((btn) => {
      const isAct = btn.dataset.omsTab === activeOmsTab;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-selected", String(isAct));
    });

    const isSep = activeOmsTab === "separacao";
    const auxToolbar = $("#oms-aux-toolbar");
    const progressWrap = $("#sep-progress-wrap");
    const filtersDrawer = $("#sep-filters-drawer");
    const scanBtn = $("#scan-open-btn");
    const filtersToggleBtn = $("#sep-filters-toggle-btn");
    const emptyDrop = $("#empty-dropzone");
    const homeHist = $("#home-history-section");
    const searchWrap = $("#search-wrap");

    if (auxToolbar) auxToolbar.hidden = isSep;
    if (scanBtn) scanBtn.hidden = !isSep;
    if (filtersToggleBtn) filtersToggleBtn.hidden = !isSep;

    if (isSep) {
      const hasItems = D.length > 0;
      if (searchWrap) searchWrap.hidden = !hasItems;
      if (progressWrap) progressWrap.hidden = !hasItems;
      if (filtersDrawer) filtersDrawer.hidden = !hasItems;
      if (emptyDrop) emptyDrop.hidden = hasItems;
      if (homeHist) homeHist.hidden = hasItems || historyCache.length === 0;
    } else {
      if (searchWrap) searchWrap.hidden = false;
      if (progressWrap) progressWrap.hidden = true;
      if (filtersDrawer) filtersDrawer.hidden = true;
      if (emptyDrop) emptyDrop.hidden = true;
      if (homeHist) homeHist.hidden = true;
    }

    render();
  }

  function render() {
    updateOmsTabBadges();
    if (activeOmsTab !== "separacao") {
      renderAuxTab(activeOmsTab);
      return;
    }
    if (!D.length) {
      $("#g").innerHTML = "";
      updateProgressBar();
      return;
    }
    updateProgressBar();

    const now = Date.now();
    const q = $("#q").value;
    const r = search(q);
    const T = qt(q);
    T.slice().forEach((x) => (ALIAS[x] || []).forEach((a) => T.push(a)));

    const ok = (e) => {
      if (G && e.g !== G) return false;
      if (B && e.b !== B) return false;
      if (onlyUrgent) {
        const lvl = getSlaInfo(e.dl, now).level;
        if (lvl !== "overdue" && lvl !== "soon") return false;
      }
      return true;
    };
    const fl = r.items.filter(ok);
    const isF = (e) => r.items.indexOf(e) < r.nFull;

    // Pendentes e Escolhidos
    const fa = fl.filter((e) => isF(e) && !isFullyChosen(e));
    const pa = fl.filter((e) => !isF(e) && !isFullyChosen(e));
    const ca = onlyPending ? [] : fl.filter((e) => isFullyChosen(e));

    // Sem busca ativa, prioriza atrasados e mais urgentes no topo
    if (!q.trim()) {
      fa.sort((a, b) => {
        const da = a.dl > 0 ? a.dl : Infinity;
        const db = b.dl > 0 ? b.dl : Infinity;
        return da - db;
      });
    }

    if (groupByOrder) {
      const visible = [...fa, ...pa, ...ca];
      const byOrder = new Map();
      visible.forEach((e) => {
        const orderIds = Array.isArray(e.p) && e.p.length ? e.p : ["Sem pedido"];
        orderIds.forEach((oid) => {
          if (!byOrder.has(oid)) {
            const m = activeOrdersMeta && activeOrdersMeta[oid] ? activeOrdersMeta[oid] : null;
            byOrder.set(oid, {
              id: oid,
              dl: m && m.dl > 0 ? m.dl : 0,
              type: m && m.t ? m.t : "",
              status: m && m.st ? m.st : "",
              total: m && Number(m.v) > 0 ? Number(m.v) : 0,
              qtyMap: m && m.q && typeof m.q === "object" ? m.q : null,
              items: [],
            });
          }
          const grp = byOrder.get(oid);
          grp.items.push(e);
          if (!grp.dl || (e.dl > 0 && e.dl < grp.dl && !(activeOrdersMeta && activeOrdersMeta[oid]))) {
            if (e.dl > 0) grp.dl = e.dl;
          }
          if (!grp.type && Array.isArray(e.dt) && e.dt.length === 1) {
            grp.type = e.dt[0];
          }
        });
      });

      const groups = Array.from(byOrder.values());
      groups.forEach((grp) => {
        grp.doneCount = grp.items.filter((it) => isFullyChosen(it)).length;
        grp.totalCount = grp.items.length;
        grp.allDone = grp.totalCount > 0 && grp.doneCount === grp.totalCount;
        grp.items.sort((a, b) => Number(isFullyChosen(a)) - Number(isFullyChosen(b)));
      });

      groups.sort((a, b) => {
        if (a.allDone !== b.allDone) return Number(a.allDone) - Number(b.allDone);
        const da = a.dl > 0 ? a.dl : Infinity;
        const db = b.dl > 0 ? b.dl : Infinity;
        if (da !== db) return da - db;
        return a.id.localeCompare(b.id, "pt-BR");
      });

      list = [];
      $("#cl").hidden = !q;

      let h = "";
      if (!groups.length) {
        h = `<div class="sep-empty-msg">${onlyPending
          ? "Tudo separado nesta seleção! 🎉"
          : `Nenhum produto encontrado${q.trim() ? " para “" + esc(q.trim()) + "”" : ""
          }.<br>Tente menos palavras ou digite o código.`
          }${G || B || onlyPending || onlyUrgent
            ? '<br><button type="button" data-a="clr">Limpar filtros</button>'
            : ""
          }</div>`;
      } else {
        const doneGroupsCount = groups.filter((g) => g.allDone).length;
        let renderedDoneDivider = false;
        groups.forEach((grp) => {
          if (grp.allDone && !renderedDoneDivider) {
            renderedDoneDivider = true;
            h += `<div class="sep-section-divider"><span>✓ Pedidos concluídos (${doneGroupsCount})</span><button type="button" data-a="unch">Desmarcar todos</button></div>`;
          }
          const sla = getSlaInfo(grp.dl, now);
          const isOverdue = !grp.allDone && sla.level === "overdue";
          const typeBadge =
            grp.type === "PICKUP"
              ? `<span class="sep-delivery-badge is-pickup">Retirada</span>`
              : grp.type === "SHIPMENT"
                ? `<span class="sep-delivery-badge is-shipment">Envio</span>`
                : "";
          const statusBadge =
            grp.status === "WAITING"
              ? `<span class="sep-order-status is-waiting">Pendente</span>`
              : grp.status === "PICKING"
                ? `<span class="sep-order-status is-picking">Separação</span>`
                : "";
          const countLabel = `${grp.doneCount}/${grp.totalCount} ${grp.totalCount === 1 ? "item" : "itens"}`;
          const totalLabel =
            grp.total > 0
              ? grp.total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
              : "";

          h += `
            <div class="sep-order-header${grp.allDone ? " is-done" : ""}${isOverdue ? " is-overdue" : ""}">
              <div class="sep-order-header-left">
                <strong class="sep-order-title">${grp.id === "Sem pedido" ? "Sem pedido" : `Pedido ${esc(grp.id)}`}</strong>
                ${typeBadge}
                ${statusBadge}
              </div>
              <div class="sep-order-header-right">
                ${totalLabel ? `<span class="sep-order-value">${esc(totalLabel)}</span>` : ""}
                ${sla.level !== "none" ? `<span class="sep-sla-badge is-${sla.level}" data-sla-dl="${grp.dl}" title="${esc(sla.title)}">${esc(sla.label)}</span>` : ""}
                <span class="sep-order-count${grp.allDone ? " is-done" : ""}">${grp.allDone ? "✓ " : ""}${countLabel}</span>
              </div>
            </div>
          `;

          grp.items.forEach((e) => {
            const idx = list.length;
            list.push(e);
            const orderQty = grp.qtyMap && grp.qtyMap[e.f] ? grp.qtyMap[e.f] : e.q;
            h += renderCardHtml(e, idx, T, now, {
              orderQty,
              hideOrderLine: true,
              deadlineMs: grp.dl || e.dl,
            });
          });
        });
      }

      $("#g").innerHTML = h;
      chips();
      return;
    }

    list = [...fa, ...pa, ...ca];
    const nf = fa.length;
    const np = nf + pa.length;

    $("#cl").hidden = !q;

    let h = "";
    if (!list.length) {
      h = `<div class="sep-empty-msg">${onlyPending
        ? "Tudo separado nesta seleção! 🎉"
        : `Nenhum produto encontrado${q.trim() ? " para “" + esc(q.trim()) + "”" : ""
        }.<br>Tente menos palavras ou digite o código.`
        }${G || B || onlyPending || onlyUrgent
          ? '<br><button type="button" data-a="clr">Limpar filtros</button>'
          : ""
        }</div>`;
    }

    list.forEach((e, i) => {
      if (i === np && ca.length > 0) {
        h += `<div class="sep-section-divider"><span>✓ Escolhidos (${ca.length})</span><button type="button" data-a="unch">Desmarcar todos</button></div>`;
      }
      if (i === nf && q.trim() && nf < np) {
        h += `<div class="sep-section-divider"><span>${nf
          ? "Parecidos (faltou alguma palavra)"
          : "Nenhum resultado exato — mais parecidos:"
          }</span></div>`;
      }

      h += renderCardHtml(e, i, T, now);
    });

    $("#g").innerHTML = h;
    chips();
  }

  let activeBarcodeSource = "sku";

  function renderModalBarcode(e, source) {
    if (!e || !window.BarcodeGenerator) return;
    const fullCompact = e.skuFull || e.f.replace(/\s+/g, "");
    const eanClean = e.eanFull && e.eanFull !== "—" ? String(e.eanFull).replace(/\D/g, "") : "";
    const useEan = source === "ean" && eanClean.length >= 8;
    activeBarcodeSource = useEan ? "ean" : "sku";

    const switchEl = $("#dm-barcode-source");
    if (switchEl) {
      switchEl.hidden = eanClean.length < 8;
      const skuBtn = $("#dm-bar-src-sku");
      const eanBtn = $("#dm-bar-src-ean");
      if (skuBtn) skuBtn.classList.toggle("is-active", !useEan);
      if (eanBtn) eanBtn.classList.toggle("is-active", useEan);
    }

    const targetCode = useEan ? eanClean : fullCompact;
    const formatMode = useEan ? "auto" : "code128";
    const box = $("#dm-barcode-box");
    const hint = $("#dm-barcode-hint");
    try {
      const encoded = window.BarcodeGenerator.encode(targetCode, formatMode);
      if (box) {
        box.innerHTML = window.BarcodeGenerator.toSVGString(targetCode, {
          format: formatMode,
          height: 76,
          moduleWidth: 2,
          fontSize: 15,
        });
      }
      if (hint) {
        hint.textContent = (encoded.formatLabel || "Code 128") + (useEan ? " (EAN)" : " (SKU)");
      }
    } catch (_err) {
      if (box) box.innerHTML = "";
    }

    const printLink = $("#dm-barcode-print-link");
    if (printLink) {
      const lbl = `${e.n}${e.s ? ` (Tam ${e.s})` : ""}`;
      printLink.setAttribute(
        "href",
        `./gerador.html?code=${encodeURIComponent(targetCode)}&label=${encodeURIComponent(lbl)}`
      );
    }
  }

  function setModalTab(tab) {
    activeModalTab = tab === "qr" ? "qr" : tab === "barcode" ? "barcode" : "photo";
    const isPhoto = activeModalTab === "photo";
    const isQr = activeModalTab === "qr";
    const isBarcode = activeModalTab === "barcode";
    $("#dm-photo-panel").hidden = !isPhoto;
    $("#dm-qr-panel").hidden = !isQr;
    const barPanel = $("#dm-barcode-panel");
    if (barPanel) barPanel.hidden = !isBarcode;
    $("#dm-tab-photo").classList.toggle("is-active", isPhoto);
    $("#dm-tab-photo").setAttribute("aria-selected", String(isPhoto));
    $("#dm-tab-qr").classList.toggle("is-active", isQr);
    $("#dm-tab-qr").setAttribute("aria-selected", String(isQr));
    const tabBar = $("#dm-tab-barcode");
    if (tabBar) {
      tabBar.classList.toggle("is-active", isBarcode);
      tabBar.setAttribute("aria-selected", String(isBarcode));
    }
    $("#dm-toggle-qr-label").textContent = isQr ? "Ver Foto" : "Ver QR Code";
  }

  function show(i, initialTab) {
    if (!list.length) return;
    cur = (i + list.length) % list.length;
    const e = list[cur];
    const imgSrc = e.i >= 0 && IM[e.i] ? IM[e.i] : "";
    const isChosen = CH.has(e.f);
    const fullCompact = e.skuFull || e.f.replace(/\s+/g, "");

    $("#dm-counter").textContent = `${cur + 1} de ${list.length}`;

    // Foto ampliada (com fallback automático por SKU caso faltou no PDF)
    $("#dm-photo-box").innerHTML = renderProductImgHtml(e, "");

    // QR Code offline via QRCodeGenerator (com SKU completo de 12 dígitos!)
    if (window.QRCodeGenerator) {
      $("#dm-qr-box").innerHTML = window.QRCodeGenerator.toSVGString(fullCompact, 4);
    }

    // Código de Barras offline (SKU + opção EAN se disponível)
    renderModalBarcode(e, "sku");

    $("#dm-sku-code").textContent = fullCompact;
    $("#dm-sku-hint").textContent = "Copiar";
    $("#dm-brand").textContent = e.b;
    const sizePillEl = $("#dm-size");
    const sizeColorCls = getSizeColorClass(e.s);
    sizePillEl.className = "sep-size-pill" + (sizeColorCls ? " " + sizeColorCls : "");
    sizePillEl.textContent = `Tam. ${e.s}`;

    const qtyEl = $("#dm-qty");
    if (e.q > 1) {
      qtyEl.textContent = `Qtd ×${e.q}`;
      qtyEl.hidden = false;
    } else {
      qtyEl.hidden = true;
    }

    const chosenBtnEl = $("#dm-chosen-btn");
    if (chosenBtnEl) {
      chosenBtnEl.hidden = activeOmsTab !== "separacao";
    }

    $("#dm-title").textContent = e.n;
    const eanDisplay = e.eanFull && e.eanFull !== "—" ? e.eanFull : "";
    $("#dm-meta").textContent = `${cap(e.c)} • ${e.g}${eanDisplay ? ` • EAN ${eanDisplay}` : ""}`;

    const ordersEl = $("#dm-orders");
    if (ordersEl) {
      if (Array.isArray(e.p) && e.p.length) {
        ordersEl.textContent = `Pedido${e.p.length > 1 ? "s" : ""}: ${e.p.join(" · ")}`;
        ordersEl.hidden = false;
      } else {
        ordersEl.hidden = true;
      }
    }

    const chosenBtn = $("#dm-chosen-btn");
    chosenBtn.classList.toggle("sep-chosen-done", isChosen);
    $("#dm-chosen-label").textContent = isChosen ? "✓ Escolhido" : "Marcar escolhido";

    const isRup = RUP.has(e.f) && !isChosen;
    const rupBtn = $("#dm-rupture-btn");
    if (rupBtn) {
      rupBtn.classList.toggle("is-active", isRup);
      $("#dm-rupture-label").textContent = isRup ? "⚠ Em ruptura" : "Ruptura / Falta";
    }

    $("#dm-catalog-link").setAttribute("href", `./index.html?q=${encodeURIComponent(fullCompact)}`);

    // Sempre abre na Foto por padrão (ou mantém a aba solicitada)
    setModalTab(initialTab || "photo");

    $("#dm").hidden = false;
    document.body.classList.add("modal-open");
  }

  function closeDetail() {
    $("#dm").hidden = true;
    document.body.classList.remove("modal-open");
  }

  let lt = 0;
  let li = null;
  let tm = null;

  function pulseProgressBar() {
    const slim = document.querySelector(".sep-progress-slim");
    if (!slim) return;
    slim.classList.remove("is-pulsing");
    void slim.offsetWidth;
    slim.classList.add("is-pulsing");
    setTimeout(() => slim.classList.remove("is-pulsing"), 340);
  }

  function toggleChosen(e, cardEl) {
    const totalQty = getItemTotalQty(e);
    const currentPicked = getPickedQty(e);
    let nextPicked;
    if (currentPicked >= totalQty) {
      // Já estava 100% escolhido: desmarca tudo e volta para a lista com a quantidade total
      nextPicked = 0;
    } else {
      // Incrementa 1 unidade por clique/duplo-toque
      nextPicked = currentPicked + 1;
    }

    const added = nextPicked > 0;
    const completed = nextPicked >= totalQty;

    if (added) {
      CH.add(e.f);
      CH_QTY[e.f] = nextPicked;
      if (RUP.has(e.f)) {
        RUP.delete(e.f);
        saveRUP();
      }
      if (HARD.has(e.f)) {
        HARD.delete(e.f);
        delete HARD_BY[e.f];
        saveHARD();
      }
      try {
        if (navigator.vibrate) navigator.vibrate(40);
      } catch (_v) { }
    } else {
      CH.delete(e.f);
      delete CH_QTY[e.f];
    }
    saveCH();
    if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
      if (added) {
        CH_BY[e.f] = window.BuscaSkuSync.getUserName() || "Separador";
        delete RUP_BY[e.f];
      } else {
        delete CH_BY[e.f];
      }
      window.BuscaSkuSync.setChosen(e.f, added, nextPicked);
    }

    const toastMsg = !added
      ? totalQty > 1
        ? `Desmarcado — todas as ${totalQty} un. voltaram à lista`
        : "Removido dos escolhidos"
      : completed
        ? totalQty > 1
          ? `✓ Todas as ${totalQty} un. separadas!`
          : "✓ Marcado como escolhido"
        : `✓ ${nextPicked} de ${totalQty} separado(s) · faltam ${totalQty - nextPicked}`;

    const finishRender = () => {
      render();
      if (completed) pulseProgressBar();
      showToast(toastMsg);
      if (!$("#dm").hidden) {
        const nextIdx = list.indexOf(e);
        if (nextIdx >= 0) show(nextIdx, activeModalTab);
        else closeDetail();
      }
    };

    // Anima o card (pop + ripple + brilho verde) antes de mover para o fim da lista
    if (completed && cardEl && $("#dm").hidden) {
      cardEl.classList.add("is-just-chosen");
      updateProgressBar();
      pulseProgressBar();
      setTimeout(finishRender, 270);
    } else {
      finishRender();
    }
  }

  function toggleRupture(e) {
    const added = !RUP.has(e.f);
    if (added) {
      RUP.add(e.f);
      if (CH.has(e.f)) {
        CH.delete(e.f);
        delete CH_QTY[e.f];
        saveCH();
      }
      try {
        if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
      } catch (_v) { }
    } else {
      RUP.delete(e.f);
    }
    saveRUP();
    if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
      if (added) {
        RUP_BY[e.f] = window.BuscaSkuSync.getUserName() || "Separador";
        delete CH_BY[e.f];
      } else {
        delete RUP_BY[e.f];
      }
      window.BuscaSkuSync.setRupture(e.f, added);
    }
    render();
    showToast(added ? "⚠ Marcado como falta/ruptura" : "Removido das rupturas");
    if (!$("#dm").hidden) {
      const nextIdx = list.indexOf(e);
      if (nextIdx >= 0) show(nextIdx, activeModalTab);
    }
  }

  function syncHardVisualsInDom() {
    document.querySelectorAll(".sep-card[data-i]").forEach((card) => {
      const idx = +card.dataset.i;
      const item = list[idx];
      if (!item) return;
      const isHard = !CH.has(item.f) && HARD.has(item.f);
      card.classList.toggle("is-hard", isHard);
      const imgBox = card.querySelector(".card-image-box");
      if (!imgBox) return;
      let badge = imgBox.querySelector(".sep-hard-img-badge");
      if (isHard) {
        const hardByName = HARD_BY[item.f] || "";
        const titleText = hardByName ? `Sinalizado por ${hardByName}` : "Difícil de encontrar";
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "sep-hard-img-badge";
          badge.innerHTML = `<span class="sep-hard-dot" aria-hidden="true"></span>Difícil`;
          imgBox.appendChild(badge);
        }
        badge.title = titleText;
      } else if (badge) {
        badge.remove();
      }
    });
  }

  function toggleHard(e) {
    if (!e || CH.has(e.f)) return;
    const added = !HARD.has(e.f);
    if (added) {
      HARD.add(e.f);
      try {
        if (navigator.vibrate) navigator.vibrate([35, 35, 65]);
      } catch (_v) { }
    } else {
      HARD.delete(e.f);
      try {
        if (navigator.vibrate) navigator.vibrate(25);
      } catch (_v) { }
    }
    saveHARD();
    if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
      if (added) {
        HARD_BY[e.f] = window.BuscaSkuSync.getUserName() || "Separador";
      } else {
        delete HARD_BY[e.f];
      }
      window.BuscaSkuSync.setHard(e.f, added);
    }
    syncHardVisualsInDom();
    showToast(added ? "🚨 Marcado como difícil de encontrar" : "Alerta de difícil removido");
  }

  function copyRupturesToWhatsApp() {
    const rups = D.filter((e) => RUP.has(e.f) && !CH.has(e.f));
    if (!rups.length) {
      showToast("Nenhuma ruptura marcada");
      return;
    }
    const header = `⚠ *Rupturas / Faltas*${metaStats && metaStats.name ? ` (${metaStats.name})` : ""} — ${rups.length} item${rups.length > 1 ? "ns" : ""}:`;
    const lines = rups.map((e, idx) => {
      const ped = Array.isArray(e.p) && e.p.length ? ` | Ped: ${e.p.join(", ")}` : "";
      const qty = e.q > 1 ? ` (×${e.q})` : "";
      return `${idx + 1}. *${e.skuFull}* — ${e.n} | Tam: *${e.s}* | Cor: ${cap(e.c)}${qty}${ped}`;
    });
    const text = header + "\n\n" + lines.join("\n");
    try {
      navigator.clipboard.writeText(text).then(
        () => showToast(`Lista de ${rups.length} falta(s) copiada p/ WhatsApp!`),
        () => showToast("Não foi possível copiar automaticamente")
      );
    } catch (_err) {
      showToast("Não foi possível copiar automaticamente");
    }
  }

  function tap(i, cardEl) {
    const e = list[i];
    if (!e) return;
    if (activeOmsTab !== "separacao") {
      show(i, "photo");
      return;
    }
    const now = Date.now();
    clearTimeout(tm);
    if (li === e.f && now - lt < 320) {
      li = null;
      toggleChosen(e, cardEl);
      return;
    }
    li = e.f;
    lt = now;
    tm = setTimeout(() => {
      li = null;
      show(i, "photo");
    }, 320);
  }

  async function handlePdfFile(file) {
    if (!file) return;
    const loadingBar = $("#loading-bar");
    const loadingText = $("#loading-text");
    const warnBanner = $("#warn-banner");

    warnBanner.hidden = true;
    loadingBar.hidden = false;
    loadingText.textContent = `Lendo ${file.name}...`;

    try {
      const result = await window.LinxPdfParser.parseLinxPdf(file, ({ page, totalPages }) => {
        loadingText.textContent = `Lendo página ${page} de ${totalPages}...`;
      });

      const record = {
        id: buildPdfId(file.name, result),
        name: file.name,
        savedAt: Date.now(),
        pdfDateTime: result.pdfDateTime || "",
        items: result.items.map(stripIndexFields),
        images: result.images,
        rawRowCount: result.rawRowCount,
        rawImageCount: result.rawImageCount,
        mismatch: result.mismatch,
        alignedByPosition: result.alignedByPosition,
        missingPhotoCount: result.missingPhotoCount,
        pageCount: result.pageCount,
      };

      applyLoadedRecord(record, true);
      await savePdfToHistory(record);
      await refreshHistoryUI();
      if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
        const validKeys = new Set(record.items.map((it) => it.f));
        const chForList = [...CH].filter((k) => validKeys.has(k));
        const rupForList = [...RUP].filter((k) => validKeys.has(k));
        const hardForList = [...HARD].filter((k) => validKeys.has(k));
        const ok = await window.BuscaSkuSync.publishActiveList(record, chForList, rupForList, hardForList);
        if (ok) {
          showToast(`☁️ Lista publicada para todos os aparelhos!`);
        }
      }
    } catch (err) {
      console.error("Erro ao ler PDF:", err);
      warnBanner.textContent = `Erro ao ler o PDF: ${err.message || err}`;
      warnBanner.hidden = false;
    } finally {
      loadingBar.hidden = true;
      $("#pdf-file-input").value = "";
    }
  }

  function stripIndexFields(item) {
    return {
      n: item.n,
      b: item.b,
      g: item.g,
      c: item.c,
      s: item.s,
      k: item.k,
      f: item.f,
      e: item.e,
      p: Array.isArray(item.p) ? item.p.slice() : [],
      q: item.q,
      i: item.i,
    };
  }

  function buildPdfId(fileName, result) {
    const firstCode = result.items[0] ? result.items[0].f : "empty";
    return `${fileName}__${result.rawRowCount}__${firstCode}`;
  }

  let isOmsTotalVisible = false;
  let omsTotalBlurTimer = null;

  function setOmsTotalVisibility(visible) {
    const badge = $("#sep-oms-total-badge");
    isOmsTotalVisible = Boolean(visible);
    if (omsTotalBlurTimer) {
      clearTimeout(omsTotalBlurTimer);
      omsTotalBlurTimer = null;
    }
    if (badge) {
      badge.classList.toggle("is-blurred", !isOmsTotalVisible);
      badge.setAttribute("aria-pressed", String(isOmsTotalVisible));
    }
    if (isOmsTotalVisible) {
      omsTotalBlurTimer = setTimeout(() => {
        setOmsTotalVisibility(false);
      }, 5000);
    }
  }

  const omsTotalBadgeEl = $("#sep-oms-total-badge");
  if (omsTotalBadgeEl) {
    omsTotalBadgeEl.addEventListener("click", () => {
      setOmsTotalVisibility(!isOmsTotalVisible);
    });
  }

  function updateOmsTotalValueBadge(isLinxSource) {
    const badge = $("#sep-oms-total-badge");
    const valEl = $("#sep-oms-total-value");
    if (!badge || !valEl) return;

    const ordersList = Object.values(activeOrdersMeta || {});
    let total = 0;
    let hasAnyValue = false;
    for (const o of ordersList) {
      const v = Number(o && o.v);
      if (Number.isFinite(v) && v > 0) {
        total += v;
        hasAnyValue = true;
      }
    }

    if (!hasAnyValue && !isLinxSource) {
      badge.hidden = true;
      return;
    }

    badge.hidden = false;
    try {
      valEl.textContent = total.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });
    } catch (_e) {
      valEl.textContent = `R$ ${total.toFixed(2).replace(".", ",")}`;
    }
    const count = ordersList.length;
    badge.title =
      count === 1
        ? "Soma de 1 pedido ativo na lista"
        : `Soma de ${count} pedidos ativos na lista`;
  }

  function applyLoadedRecord(record, showLoadedToast) {
    const warnBanner = $("#warn-banner");
    warnBanner.hidden = true;

    activePdfId = record.id;
    D = (Array.isArray(record.items) ? record.items : []).map((item) => ({ ...item }));
    IM = record.images || [];
    activeOrdersMeta = record.orders && typeof record.orders === "object" ? record.orders : {};
    updateOmsTotalValueBadge(record.source === "linx");
    metaStats = {
      name: record.name,
      pdfDateTime: record.pdfDateTime || "",
      rawRowCount: record.rawRowCount,
      rawImageCount: record.rawImageCount,
      mismatch: record.mismatch,
      pageCount: record.pageCount,
    };

    const dtEl = $("#sep-pdf-datetime");
    if (dtEl) {
      dtEl.textContent = record.pdfDateTime
        ? `Lista: ${record.pdfDateTime}`
        : `${record.name} · ${formatSavedDate(record.savedAt)}`;
    }
    prepareIndex(D);

    G = "";
    B = "";
    onlyUrgent = false;
    brands = [...new Set(D.map((e) => e.b))].sort(
      (a, b) =>
        D.filter((e) => e.b === b).length - D.filter((e) => e.b === a).length ||
        a.localeCompare(b)
    );

    if (activeOmsTab === "separacao") {
      $("#empty-dropzone").hidden = true;
      const homeHist = $("#home-history-section");
      if (homeHist) homeHist.hidden = true;
      $("#search-wrap").hidden = false;
      const drawer = $("#sep-filters-drawer");
      if (drawer) {
        drawer.hidden = false;
        drawer.classList.toggle("is-open", isFiltersOpen);
      }
      $("#q").value = "";
    }

    if (D.length === 0) {
      warnBanner.textContent =
        record.source === "linx"
          ? "Nenhum pedido pendente ou em separação no Linx no momento."
          : "Nenhum produto no padrão de lista de separação do Linx foi encontrado neste PDF.";
      warnBanner.hidden = false;
    } else if (showLoadedToast) {
      showToast(`${record.name}: ${D.length} produtos carregados!`);
    }

    render();
  }

  // =========================================================================
  // HISTÓRICO DE PDFs ANEXADOS (INDEXEDDB 100% LOCAL NO NAVEGADOR)
  // =========================================================================
  function openHistoryDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB indisponível"));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function savePdfToHistory(record) {
    try {
      const db = await openHistoryDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      // Mantém no máximo MAX_HISTORY_ITEMS arquivos mais recentes
      const all = await getAllHistorySummaries(db);
      if (all.length > MAX_HISTORY_ITEMS) {
        const toRemove = all.slice(MAX_HISTORY_ITEMS);
        await new Promise((resolve) => {
          const tx = db.transaction(IDB_STORE, "readwrite");
          const store = tx.objectStore(IDB_STORE);
          toRemove.forEach((r) => store.delete(r.id));
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
      db.close();
    } catch (err) {
      console.warn("Não foi possível salvar PDF no histórico local:", err);
    }
  }

  function getAllHistorySummaries(db) {
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result || [])
          .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
          .map((r) => ({
            id: r.id,
            name: r.name,
            savedAt: r.savedAt,
            pdfDateTime: r.pdfDateTime || "",
            productCount: (r.items || []).length,
            rawRowCount: r.rawRowCount || 0,
            rawImageCount: r.rawImageCount || 0,
            thumb: r.images && r.images[0] ? r.images[0] : "",
            skus: (r.items || []).map((x) => x.f),
          }));
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    });
  }

  async function loadHistorySummaries() {
    try {
      const db = await openHistoryDb();
      const rows = await getAllHistorySummaries(db);
      db.close();
      return rows;
    } catch (_err) {
      return [];
    }
  }

  async function getHistoryRecordById(id) {
    const db = await openHistoryDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  }

  async function deleteHistoryRecord(id) {
    try {
      const db = await openHistoryDb();
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    } catch (_err) { }
    await refreshHistoryUI();
    showToast("Arquivo removido do histórico");
  }

  async function clearAllHistory() {
    try {
      const db = await openHistoryDb();
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    } catch (_err) { }
    await refreshHistoryUI();
    closeHistoryModal();
    showToast("Histórico limpo");
  }

  function formatSavedDate(ts) {
    if (!ts) return "";
    try {
      return new Date(ts).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (_e) {
      return "";
    }
  }

  function renderHistoryListHtml(rows) {
    if (!rows.length) {
      return '<div class="sep-history-empty">Nenhum PDF anexado ainda.</div>';
    }
    return rows
      .map((r) => {
        const isActive = r.id === activePdfId;
        const chosenCount = r.skus.filter((f) => CH.has(f)).length;
        const chosenPart = chosenCount ? ` · ✓ ${chosenCount}` : "";
        return `
          <div class="sep-history-item${isActive ? " is-active" : ""}" data-open-history="${esc(r.id)}" role="button" tabindex="0">
            <div class="sep-history-thumb">
              ${r.thumb ? `<img src="${r.thumb}" alt="" loading="lazy" />` : "PDF"}
            </div>
            <div class="sep-history-info">
              <div class="sep-history-name-row">
                <span class="sep-history-name">${esc(r.name)}</span>
                ${isActive ? '<span class="sep-history-active-tag">Aberto</span>' : ""}
              </div>
              <div class="sep-history-meta">
                ${esc(r.pdfDateTime || formatSavedDate(r.savedAt))} · ${r.productCount} produto${r.productCount !== 1 ? "s" : ""} (${r.rawRowCount} itens)${chosenPart}
              </div>
            </div>
            <button type="button" class="sep-history-del-btn" data-del-history="${esc(r.id)}" title="Remover do histórico" aria-label="Remover ${esc(r.name)}">&times;</button>
          </div>
        `;
      })
      .join("");
  }

  async function refreshHistoryUI() {
    historyCache = await loadHistorySummaries();
    const toggleBtn = $("#history-toggle-btn");
    const countBadge = $("#history-count-badge");
    const homeSec = $("#home-history-section");
    const homeList = $("#home-history-list");
    const modalList = $("#modal-history-list");

    if (toggleBtn && countBadge) {
      toggleBtn.hidden = historyCache.length === 0;
      countBadge.textContent = String(historyCache.length);
    }

    const html = renderHistoryListHtml(historyCache);
    if (homeList) homeList.innerHTML = html;
    if (modalList) modalList.innerHTML = html;

    if (homeSec) {
      homeSec.hidden = D.length > 0 || historyCache.length === 0;
    }
  }

  function openHistoryModal() {
    refreshHistoryUI();
    $("#history-modal").hidden = false;
    document.body.classList.add("modal-open");
  }

  function closeHistoryModal() {
    $("#history-modal").hidden = true;
    if ($("#dm").hidden) {
      document.body.classList.remove("modal-open");
    }
  }

  async function openPdfFromHistory(id, showLoadedToast = true) {
    try {
      const record = await getHistoryRecordById(id);
      if (!record) {
        if (showLoadedToast) showToast("Arquivo não encontrado no histórico");
        return;
      }
      closeHistoryModal();
      applyLoadedRecord(record, showLoadedToast);
      refreshHistoryUI();
    } catch (err) {
      console.error("Erro ao abrir PDF do histórico:", err);
      if (showLoadedToast) showToast("Erro ao abrir arquivo do histórico");
    }
  }

  // Tema sincronizado com BuscaSKU
  function toggleTheme() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const meta = document.getElementById("meta-theme-color");
    if (isDark) {
      document.documentElement.removeAttribute("data-theme");
      if (meta) meta.setAttribute("content", "#d90429");
      try {
        localStorage.setItem(STORAGE_THEME_KEY, "light");
      } catch (_e) { }
    } else {
      document.documentElement.setAttribute("data-theme", "dark");
      if (meta) meta.setAttribute("content", "#0f172a");
      try {
        localStorage.setItem(STORAGE_THEME_KEY, "dark");
      } catch (_e) { }
    }
  }

  // Eventos
  $("#theme-toggle-btn").addEventListener("click", toggleTheme);

  const openFilePicker = () => $("#pdf-file-input").click();
  $("#attach-pdf-btn").addEventListener("click", openFilePicker);
  $("#empty-attach-btn").addEventListener("click", openFilePicker);

  $("#pdf-file-input").addEventListener("change", (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (file) handlePdfFile(file);
  });

  // Drag & Drop de PDF
  const dropzone = $("#empty-dropzone");
  document.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    if (dropzone) dropzone.classList.add("is-dragover");
  });
  document.addEventListener("dragleave", () => {
    if (dropzone) dropzone.classList.remove("is-dragover");
  });
  document.addEventListener("drop", (ev) => {
    ev.preventDefault();
    if (dropzone) dropzone.classList.remove("is-dragover");
    const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (file && /\.pdf$/i.test(file.name)) {
      handlePdfFile(file);
    }
  });

  // Fecha modal ao clicar no backdrop escuro
  $("#dm").addEventListener("click", (ev) => {
    if (ev.target === $("#dm")) closeDetail();
  });

  // Segurar no card (long-press 550ms) para marcar/desmarcar "Difícil de encontrar"
  let longPressTimer = null;
  let longPressCard = null;
  let longPressStartX = 0;
  let longPressStartY = 0;
  let suppressCardClickUntil = 0;

  function cancelLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    if (longPressCard) {
      longPressCard.classList.remove("is-holding");
      longPressCard = null;
    }
  }

  document.addEventListener("pointerdown", (ev) => {
    if (ev.button && ev.button !== 0) return;
    if (ev.target.closest("[data-check], [data-rup], [data-copy-sku], button, a")) return;
    const card = ev.target.closest(".sep-card");
    if (!card || card.dataset.i === undefined) return;
    const item = list[+card.dataset.i];
    if (!item || CH.has(item.f)) return;

    cancelLongPress();
    longPressCard = card;
    longPressStartX = ev.clientX;
    longPressStartY = ev.clientY;
    card.classList.add("is-holding");

    longPressTimer = setTimeout(() => {
      const targetItem = list[+card.dataset.i];
      suppressCardClickUntil = Date.now() + 500;
      cancelLongPress();
      if (targetItem) toggleHard(targetItem);
    }, 550);
  });

  document.addEventListener("pointermove", (ev) => {
    if (!longPressTimer) return;
    const dx = Math.abs(ev.clientX - longPressStartX);
    const dy = Math.abs(ev.clientY - longPressStartY);
    if (dx > 10 || dy > 10) cancelLongPress();
  });

  document.addEventListener("pointerup", cancelLongPress);
  document.addEventListener("pointercancel", cancelLongPress);
  document.addEventListener("scroll", cancelLongPress, { passive: true, capture: true });

  document.addEventListener("contextmenu", (ev) => {
    if (ev.target.closest(".sep-card")) {
      ev.preventDefault();
    }
  });

  document.addEventListener("click", (ev) => {
    const omsTabBtn = ev.target.closest("[data-oms-tab]");
    if (omsTabBtn) {
      setOmsTab(omsTabBtn.dataset.omsTab);
      return;
    }

    const auxFilterBtn = ev.target.closest("[data-aux-filter]");
    if (auxFilterBtn) {
      const val = auxFilterBtn.dataset.auxFilter || "all";
      if (activeOmsTab === "retirada") pickupFilter = val;
      else if (activeOmsTab === "tratamento") treatmentFilter = val;
      render();
      return;
    }

    const copyOrderBtn = ev.target.closest("[data-copy-order]");
    if (copyOrderBtn) {
      ev.stopPropagation();
      const oid = copyOrderBtn.dataset.copyOrder;
      const done = () => {
        copyOrderBtn.textContent = "Copiado ✓";
        showToast(`Pedido ${oid} copiado!`);
        setTimeout(() => {
          copyOrderBtn.textContent = "Copiar";
        }, 1400);
      };
      try {
        navigator.clipboard.writeText(oid).then(done, done);
      } catch (_x) {
        done();
      }
      return;
    }

    const checkBtn = ev.target.closest("[data-check]");
    if (checkBtn) {
      ev.stopPropagation();
      const idx = +checkBtn.dataset.check;
      const cardEl = checkBtn.closest(".sep-card");
      if (list[idx]) toggleChosen(list[idx], cardEl);
      return;
    }

    const rupBtn = ev.target.closest("[data-rup]");
    if (rupBtn) {
      ev.stopPropagation();
      const idx = +rupBtn.dataset.rup;
      if (list[idx]) toggleRupture(list[idx]);
      return;
    }

    const copyBtn = ev.target.closest("[data-copy-sku]");
    if (copyBtn) {
      ev.stopPropagation();
      const code = copyBtn.dataset.copySku;
      const hint = copyBtn.querySelector(".sku-action-hint");
      const done = () => {
        copyBtn.classList.add("is-copied");
        if (hint) hint.textContent = "Copiado!";
        showToast(`Código ${code} copiado!`);
        setTimeout(() => {
          copyBtn.classList.remove("is-copied");
          if (hint) hint.textContent = "Copiar";
        }, 1400);
      };
      try {
        navigator.clipboard.writeText(code).then(done, done);
      } catch (_x) {
        done();
      }
      return;
    }

    const delHistBtn = ev.target.closest("[data-del-history]");
    if (delHistBtn) {
      ev.stopPropagation();
      deleteHistoryRecord(delHistBtn.dataset.delHistory);
      return;
    }

    const openHistItem = ev.target.closest("[data-open-history]");
    if (openHistItem) {
      openPdfFromHistory(openHistItem.dataset.openHistory);
      return;
    }

    const card = ev.target.closest(".sep-card");
    if (card && card.dataset.i !== undefined) {
      if (Date.now() < suppressCardClickUntil) return;
      tap(+card.dataset.i, card);
      return;
    }

    const b = ev.target.closest("button");
    if (!b) return;
    const d = b.dataset;

    if (d.g !== undefined) {
      G = d.g;
      render();
    } else if (d.urgent !== undefined) {
      onlyUrgent = !onlyUrgent;
      render();
    } else if (d.b !== undefined) {
      B = B === d.b ? "" : d.b;
      render();
    } else if (d.a === "unch") {
      CH.clear();
      CH_QTY = {};
      CH_BY = {};
      saveCH();
      if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
        window.BuscaSkuSync.clearChosen();
      }
      render();
      showToast("Todos desmarcados");
    } else if (d.a === "unrup") {
      RUP.clear();
      RUP_BY = {};
      saveRUP();
      if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
        window.BuscaSkuSync.clearRupture();
      }
      render();
      showToast("Rupturas limpas");
    } else if (d.a === "copy-rup") {
      copyRupturesToWhatsApp();
    } else if (d.a === "mk") {
      toggleChosen(list[cur]);
    } else if (d.a === "rup") {
      toggleRupture(list[cur]);
    } else if (d.a === "clr") {
      G = "";
      B = "";
      onlyPending = false;
      onlyUrgent = false;
      render();
    } else if (d.a === "clr-aux") {
      if ($("#q")) $("#q").value = "";
      if (activeOmsTab === "retirada") pickupFilter = "all";
      else if (activeOmsTab === "tratamento") treatmentFilter = "all";
      render();
    } else if (d.a === "bk") {
      closeDetail();
    } else if (d.a === "pv") {
      show(cur - 1, "photo");
    } else if (d.a === "nx") {
      show(cur + 1, "photo");
    } else if (d.a === "tab-photo") {
      setModalTab("photo");
    } else if (d.a === "tab-qr") {
      setModalTab("qr");
    } else if (d.a === "tab-barcode") {
      setModalTab("barcode");
    } else if (d.a === "bar-src-sku") {
      if (list[cur]) renderModalBarcode(list[cur], "sku");
    } else if (d.a === "bar-src-ean") {
      if (list[cur]) renderModalBarcode(list[cur], "ean");
    } else if (d.a === "toggle-qr") {
      setModalTab(activeModalTab === "qr" ? "photo" : "qr");
    } else if (d.a === "cp") {
      const k = list[cur].skuFull || list[cur].k;
      const ok = () => {
        $("#dm-sku-hint").textContent = "Copiado ✓";
        showToast(`Código ${k} copiado!`);
      };
      try {
        navigator.clipboard.writeText(k).then(ok, () => ($("#dm-sku-hint").textContent = k));
      } catch (_x) {
        $("#dm-sku-hint").textContent = k;
      }
    }
  });

  $("#cl").addEventListener("click", () => {
    $("#q").value = "";
    render();
    $("#q").focus();
  });

  $("#q").addEventListener("input", render);

  // =========================================================================
  // CONFERÊNCIA PELA CÂMERA / COLETOR (BIPAR EAN OU SKU)
  // =========================================================================
  function playBeep(isSuccess) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isSuccess ? "sine" : "sawtooth";
      osc.frequency.value = isSuccess ? 1050 : 240;
      gain.gain.value = 0.14;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => {
        osc.stop();
        ctx.close().catch(() => { });
      }, isSuccess ? 110 : 220);
    } catch (_e) { }
  }

  function setScanStatus(msg, state) {
    const el = $("#scan-status");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("is-ok", "is-err");
    if (state === "ok") el.classList.add("is-ok");
    if (state === "err") el.classList.add("is-err");
  }

  function findProductByScannedCode(rawCode) {
    const clean = String(rawCode || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    if (clean.length < 5) return null;

    const findPref = (predicate) => D.find((e) => !CH.has(e.f) && predicate(e)) || D.find(predicate);

    // 1. Match exato por SKU completo (12 dig), SKU PDF (11 dig) ou EAN completo
    let hit = findPref(
      (e) =>
        e.skuFull === clean ||
        e.f.replace(/\s+/g, "").toUpperCase() === clean ||
        (e.eanFull && normalizeEanDigits(e.eanFull) === clean) ||
        (e.e && normalizeEanDigits(e.e) === clean)
    );
    if (hit) return hit;

    // 2. Match robusto de EAN-13 / EAN-8 / UPC-A (12 dig) / GTIN-14 (ignora zeros à esquerda)
    if (/^\d{8,14}$/.test(clean)) {
      const cleanNoZero = stripLeadingZeros(clean);

      // 2a. Compara EAN do item (catálogo ou Linx/PDF) ignorando zeros à esquerda
      hit = findPref((e) => {
        const candidates = [normalizeEanDigits(e.eanFull), normalizeEanDigits(e.e)];
        for (const cand of candidates) {
          if (cand.length < 8) continue;
          if (cand === clean || stripLeadingZeros(cand) === cleanNoZero) return true;
        }
        return false;
      });
      if (hit) return hit;

      // 2b. Busca reversa no catálogo BuscaSKU (EAN -> SKU 11 dígitos -> item na lista)
      const catC11s = catalogByEan.get(clean) || catalogByEan.get(cleanNoZero);
      if (catC11s && catC11s.length) {
        hit = findPref((e) => catC11s.includes(e.f.replace(/\s+/g, "").toUpperCase()));
        if (hit) return hit;
      }

      // 2c. Match por prefixo de EAN (quando o PDF truncou os 2 últimos dígitos do EAN)
      hit = findPref((e) => {
        const candidates = [normalizeEanDigits(e.e), normalizeEanDigits(e.eanFull)];
        for (const pdfEan of candidates) {
          if (pdfEan.length < 8) continue;
          const pdfNoZero = stripLeadingZeros(pdfEan);
          if (clean.startsWith(pdfEan) || (pdfNoZero.length >= 8 && cleanNoZero.startsWith(pdfNoZero))) {
            return true;
          }
        }
        return false;
      });
      if (hit) return hit;
    }

    // 3. Match por SKU de 6 dígitos (prioriza pendente)
    hit = findPref((e) => e.k.toUpperCase() === clean);
    return hit || null;
  }

  function handleScannedCode(rawCode) {
    const clean = String(rawCode || "").trim();
    if (!clean) return;

    const now = Date.now();
    if (clean === lastScannedCode && now - lastScannedAt < 1800) return;
    lastScannedCode = clean;
    lastScannedAt = now;

    const item = findProductByScannedCode(clean);
    if (!item) {
      playBeep(false);
      try {
        if (navigator.vibrate) navigator.vibrate([90, 50, 90]);
      } catch (_v) { }
      setScanStatus(`✕ Código "${clean}" não está nesta lista!`, "err");
      showToast("Código não encontrado nesta lista");
      return;
    }

    const alreadyChosen = CH.has(item.f);
    if (!alreadyChosen) {
      const nextPicked = Math.min(getItemTotalQty(item), getPickedQty(item) + 1);
      CH.add(item.f);
      CH_QTY[item.f] = nextPicked;
      if (RUP.has(item.f)) {
        RUP.delete(item.f);
        delete RUP_BY[item.f];
        saveRUP();
      }
      if (HARD.has(item.f)) {
        HARD.delete(item.f);
        delete HARD_BY[item.f];
        saveHARD();
      }
      saveCH();
      if (window.BuscaSkuSync && window.BuscaSkuSync.isConfigured()) {
        CH_BY[item.f] = window.BuscaSkuSync.getUserName() || "Separador";
        window.BuscaSkuSync.setChosen(item.f, true, nextPicked);
      }
      render();
    }

    playBeep(true);
    try {
      if (navigator.vibrate) navigator.vibrate(70);
    } catch (_v) { }

    setScanStatus(
      alreadyChosen
        ? `✓ Já estava separado: ${item.n} (Tam. ${item.s})`
        : `✓ Separado: ${item.n} (Tam. ${item.s})`,
      "ok"
    );
    showToast(
      alreadyChosen
        ? `Já separado: ${item.k} (Tam. ${item.s})`
        : `✓ Bipado: ${item.n} (${item.s})`
    );
  }

  function stopScannerCamera() {
    if (scanRafId) {
      cancelAnimationFrame(scanRafId);
      scanRafId = null;
    }
    if (scanStream) {
      scanStream.getTracks().forEach((t) => t.stop());
      scanStream = null;
    }
    const video = $("#scan-video");
    if (video) video.srcObject = null;

    if (html5Scanner) {
      const instance = html5Scanner;
      html5Scanner = null;
      try {
        instance
          .stop()
          .then(() => instance.clear())
          .catch(() => { });
      } catch (_e) { }
    }
    const readerEl = $("#scan-html5-reader");
    if (readerEl) {
      readerEl.hidden = true;
      readerEl.innerHTML = "";
    }
  }

  async function startHtml5QrcodeFallback() {
    if (!window.Html5Qrcode) {
      setScanStatus("Leitor universal indisponível offline — digite ou bipe com leitor Bluetooth abaixo.", "");
      $("#scan-manual-input").focus();
      return false;
    }
    const video = $("#scan-video");
    const readerEl = $("#scan-html5-reader");
    const reticle = $("#scan-reticle");
    if (video) video.hidden = true;
    if (reticle) reticle.hidden = true;
    readerEl.hidden = false;
    readerEl.innerHTML = "";

    const formats = window.Html5QrcodeSupportedFormats
      ? [
        window.Html5QrcodeSupportedFormats.EAN_13,
        window.Html5QrcodeSupportedFormats.EAN_8,
        window.Html5QrcodeSupportedFormats.CODE_128,
        window.Html5QrcodeSupportedFormats.UPC_A,
        window.Html5QrcodeSupportedFormats.UPC_E,
        window.Html5QrcodeSupportedFormats.QR_CODE,
        window.Html5QrcodeSupportedFormats.ITF,
      ]
      : undefined;

    html5Scanner = new window.Html5Qrcode("scan-html5-reader", {
      formatsToSupport: formats,
      verbose: false,
    });

    await html5Scanner.start(
      { facingMode: "environment" },
      { fps: 12, qrbox: { width: 250, height: 140 } },
      (decodedText) => {
        handleScannedCode(decodedText);
      },
      () => { }
    );
    setScanStatus("Aponte a câmera para o código de barras ou QR Code", "");
    return true;
  }

  async function openScanModal() {
    if (!D.length) {
      showToast("Anexe um PDF primeiro");
      return;
    }
    lastScannedCode = "";
    lastScannedAt = 0;
    $("#scan-modal").hidden = false;
    document.body.classList.add("modal-open");
    $("#scan-manual-input").value = "";
    setScanStatus("Abrindo câmera traseira...", "");

    const videoWrap = $("#scan-video-wrap");
    const video = $("#scan-video");
    const readerEl = $("#scan-html5-reader");
    const reticle = $("#scan-reticle");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      videoWrap.hidden = true;
      setScanStatus(
        "No celular, a câmera exige HTTPS (ex.: link da Vercel). Enquanto estiver em HTTP local, digite ou bipe abaixo.",
        ""
      );
      $("#scan-manual-input").focus();
      return;
    }

    videoWrap.hidden = false;
    if (readerEl) readerEl.hidden = true;
    if (video) video.hidden = false;
    if (reticle) reticle.hidden = false;

    try {
      // Caminho 1: BarcodeDetector nativo (Android Chrome — mais rápido)
      if ("BarcodeDetector" in window) {
        scanStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        video.srcObject = scanStream;
        await video.play();

        const desiredFormats = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code", "itf"];
        let activeFormats = desiredFormats;
        if (typeof window.BarcodeDetector.getSupportedFormats === "function") {
          try {
            const supported = await window.BarcodeDetector.getSupportedFormats();
            const filtered = desiredFormats.filter((f) => supported.includes(f));
            if (filtered.length) activeFormats = filtered;
          } catch (_f) { }
        }
        const detector = new window.BarcodeDetector({
          formats: activeFormats,
        });
        setScanStatus("Aponte a câmera para o código de barras ou QR Code", "");

        const loop = async () => {
          if ($("#scan-modal").hidden) return;
          try {
            if (video.readyState >= 2) {
              const codes = await detector.detect(video);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                handleScannedCode(codes[0].rawValue);
              }
            }
          } catch (_e) { }
          scanRafId = requestAnimationFrame(loop);
        };
        scanRafId = requestAnimationFrame(loop);
        return;
      }

      // Caminho 2: Fallback universal html5-qrcode (iPhone/Safari/Firefox)
      await startHtml5QrcodeFallback();
    } catch (_err) {
      stopScannerCamera();
      videoWrap.hidden = true;
      setScanStatus(
        "Câmera bloqueada ou sem HTTPS (na Vercel com HTTPS abre direto). Você pode digitar ou bipar abaixo.",
        ""
      );
      $("#scan-manual-input").focus();
    }
  }

  function closeScanModal() {
    stopScannerCamera();
    $("#scan-modal").hidden = true;
    if ($("#dm").hidden && $("#history-modal").hidden) {
      document.body.classList.remove("modal-open");
    }
  }

  function setFiltersOpen(open) {
    isFiltersOpen = Boolean(open);
    const drawer = $("#sep-filters-drawer");
    const btn = $("#sep-filters-toggle-btn");
    if (drawer) drawer.classList.toggle("is-open", isFiltersOpen);
    if (btn) {
      btn.classList.toggle("is-open", isFiltersOpen);
      btn.setAttribute("aria-expanded", String(isFiltersOpen));
    }
  }

  $("#sep-filters-toggle-btn").addEventListener("click", () => {
    const header = $("#top-header");
    if (header && header.classList.contains("is-scrolled-down")) {
      header.classList.remove("is-scrolled-down");
      setFiltersOpen(true);
      return;
    }
    setFiltersOpen(!isFiltersOpen);
  });

  $("#only-pending-btn").addEventListener("click", () => {
    onlyPending = !onlyPending;
    render();
  });

  const groupOrderBtn = $("#group-order-btn");
  if (groupOrderBtn) {
    groupOrderBtn.addEventListener("click", () => {
      groupByOrder = !groupByOrder;
      try {
        localStorage.setItem("bp-group-order", groupByOrder ? "1" : "0");
      } catch (_e) { }
      render();
    });
  }

  $("#scan-open-btn").addEventListener("click", openScanModal);
  $("#scan-modal-close").addEventListener("click", closeScanModal);
  $("#scan-modal").addEventListener("click", (ev) => {
    if (ev.target === $("#scan-modal")) closeScanModal();
  });
  $("#scan-manual-form").addEventListener("submit", () => {
    const inp = $("#scan-manual-input");
    const val = inp.value.trim();
    if (val) {
      handleScannedCode(val);
      inp.value = "";
      inp.focus();
    }
  });

  $("#history-toggle-btn").addEventListener("click", openHistoryModal);
  $("#history-modal-close").addEventListener("click", closeHistoryModal);
  $("#history-modal").addEventListener("click", (ev) => {
    if (ev.target === $("#history-modal")) closeHistoryModal();
  });
  $("#clear-history-home-btn").addEventListener("click", clearAllHistory);
  $("#clear-history-modal-btn").addEventListener("click", clearAllHistory);

  document.addEventListener("keydown", (ev) => {
    if (!$("#scan-modal").hidden && ev.key === "Escape") {
      closeScanModal();
      return;
    }
    if (!$("#history-modal").hidden && ev.key === "Escape") {
      closeHistoryModal();
      return;
    }
    if ($("#dm").hidden) return;
    if (ev.key === "Escape") closeDetail();
    if (ev.key === "ArrowRight") show(cur + 1, "photo");
    if (ev.key === "ArrowLeft") show(cur - 1, "photo");
  });

  let sx = 0;
  $("#dm").addEventListener(
    "touchstart",
    (e) => {
      sx = e.touches[0].clientX;
    },
    { passive: true }
  );
  $("#dm").addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - sx;
    if (Math.abs(dx) > 70) show(cur + (dx < 0 ? 1 : -1), "photo");
  });

  // Recolhe topo + barra de separados + chips ao descer a página (igual ao BuscaSKU)
  (function setupScrollCollapse() {
    const header = $("#top-header");
    if (!header) return;
    let lastScrollY = window.scrollY || 0;
    let ignoreScrollUntil = 0;
    let scrollRafId = null;

    function handleScrollFrame() {
      scrollRafId = null;
      const currentY = Math.max(0, window.scrollY || 0);
      const delta = currentY - lastScrollY;
      const docHeight = document.documentElement.scrollHeight || 0;
      const viewHeight = window.innerHeight || 0;
      const maxScroll = Math.max(0, docHeight - viewHeight);
      const isAtBottomBounce = maxScroll > 0 && currentY >= maxScroll - 24;

      if (Date.now() > ignoreScrollUntil) {
        const isCollapsed = header.classList.contains("is-scrolled-down");
        if (delta > 16 && currentY > 56 && maxScroll > 160) {
          if (!isCollapsed) {
            header.classList.add("is-scrolled-down");
            ignoreScrollUntil = Date.now() + 300;
          }
        } else if (currentY <= 10 || (delta < -32 && !isAtBottomBounce)) {
          if (isCollapsed) {
            header.classList.remove("is-scrolled-down");
            ignoreScrollUntil = Date.now() + 300;
          }
        }
      }
      lastScrollY = currentY;
    }

    window.addEventListener(
      "scroll",
      () => {
        if (!scrollRafId) {
          scrollRafId = window.requestAnimationFrame(handleScrollFrame);
        }
      },
      { passive: true }
    );
  })();

  // =========================================================================
  // SINCRONIZAÇÃO EM TEMPO REAL ENTRE APARELHOS (FIREBASE REALTIME DATABASE)
  // =========================================================================
  (function initRealtimeSync() {
    const sync = window.BuscaSkuSync;
    const btn = $("#sync-status-btn");
    const btnLabel = $("#sync-status-label");
    const btnDot = btn ? btn.querySelector(".sep-live-dot") : null;
    const modal = $("#team-modal");
    const modalClose = $("#team-modal-close");
    const modalDot = $("#team-modal-dot");
    const onlineCountEl = $("#team-online-count");
    const onlineListEl = $("#team-online-list");
    const nameForm = $("#team-name-form");
    const nameInput = $("#team-name-input");
    if (!sync) return;

    const AVATAR_COLORS = [
      "#d90429", "#2563eb", "#059669", "#7c3aed",
      "#ea580c", "#0891b2", "#db2777", "#4f46e5",
    ];

    let lastOnlineUsers = [];
    let currentSyncStatus = "unconfigured";

    function pickAvatarColor(name) {
      let hash = 0;
      const str = String(name || "S");
      for (let i = 0; i < str.length; i++) {
        hash = (hash * 31 + str.charCodeAt(i)) | 0;
      }
      return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
    }

    function getInitials(name) {
      const parts = String(name || "S").trim().split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      return (parts[0] || "S").slice(0, 2).toUpperCase();
    }

    function renderTeamModal() {
      if (!onlineListEl) return;
      const myName = sync.getUserName();
      if (nameInput && document.activeElement !== nameInput) {
        nameInput.value = myName;
      }

      // Contagem de itens separados por nome
      const counts = {};
      Object.values(CH_BY).forEach((name) => {
        if (!name) return;
        counts[name] = (counts[name] || 0) + 1;
      });

      // Agrupa usuários online por nome (caso alguém abra 2 abas)
      const onlineMap = new Map();
      lastOnlineUsers.forEach((u) => {
        const key = u.name || "Separador";
        onlineMap.set(key, (onlineMap.get(key) || 0) + 1);
      });

      const allNames = new Set([...onlineMap.keys(), ...Object.keys(counts)]);
      if (onlineCountEl) {
        onlineCountEl.textContent = String(lastOnlineUsers.length);
      }

      if (modalDot) {
        modalDot.className =
          "sep-live-dot " +
          (currentSyncStatus === "connected"
            ? "is-online"
            : currentSyncStatus === "connecting"
              ? "is-connecting"
              : "");
      }

      if (allNames.size === 0) {
        onlineListEl.innerHTML = `<div class="sep-team-empty">Ninguém conectado ainda. Digite seu nome abaixo!</div>`;
        return;
      }

      const rows = [...allNames].map((name) => ({
        name,
        online: onlineMap.has(name),
        devices: onlineMap.get(name) || 0,
        score: counts[name] || 0,
        isMe: Boolean(myName && name.toLowerCase() === myName.toLowerCase()),
      }));

      rows.sort((a, b) => Number(b.online) - Number(a.online) || b.score - a.score || a.name.localeCompare(b.name));

      onlineListEl.innerHTML = rows
        .map((r) => {
          const color = pickAvatarColor(r.name);
          const initials = getInitials(r.name);
          const subText = r.online
            ? r.devices > 1
              ? `Online (${r.devices} telas)`
              : "Online agora"
            : "Saiu da tela";
          const scoreLabel = r.score === 1 ? "1 item" : `${r.score} itens`;
          return `
            <div class="sep-team-member">
              <div class="sep-team-member-left">
                <span class="sep-team-avatar" style="background:${color}">
                  ${esc(initials)}
                  <span class="sep-team-avatar-dot${r.online ? "" : " is-offline"}" aria-hidden="true"></span>
                </span>
                <div class="sep-team-name-wrap">
                  <div class="sep-team-member-name">
                    ${esc(r.name)}${r.isMe ? `<span class="sep-team-me-tag">(você)</span>` : ""}
                  </div>
                  <div class="sep-team-member-sub">${esc(subText)}</div>
                </div>
              </div>
              <span class="sep-team-score-badge${r.score === 0 ? " is-zero" : ""}">${esc(scoreLabel)}</span>
            </div>
          `;
        })
        .join("");
    }

    function openTeamModal(focusInput) {
      if (!modal) return;
      renderTeamModal();
      modal.hidden = false;
      document.body.classList.add("modal-open");
      if (focusInput && nameInput) {
        setTimeout(() => nameInput.focus(), 60);
      }
    }

    function closeTeamModal() {
      if (!modal) return;
      modal.hidden = true;
      document.body.classList.remove("modal-open");
    }

    function updateStatusPill(status, onlineUsers) {
      currentSyncStatus = status;
      if (Array.isArray(onlineUsers)) {
        lastOnlineUsers = onlineUsers;
      }
      if (btn && btnLabel) {
        const count = lastOnlineUsers.length;
        if (btnDot) {
          btnDot.className =
            "sep-live-dot " +
            (status === "connected"
              ? "is-online"
              : status === "connecting"
                ? "is-connecting"
                : "");
        }
        if (status === "connected") {
          btnLabel.textContent = count > 0 ? `${count} online` : "Ao vivo";
        } else if (status === "connecting") {
          btnLabel.textContent = "Conectando";
        } else if (status === "offline") {
          btnLabel.textContent = "Offline";
        } else {
          btnLabel.textContent = "Conectar";
        }
      }
      if (modal && !modal.hidden) {
        renderTeamModal();
      }
    }

    // --- Notificações de novos pedidos (somente celular / PWA mobile) ---
    const notifBtn = $("#notif-toggle-btn");
    const notifLabel = $("#notif-toggle-label");
    let knownOrderIds = new Set();
    let hasInitializedOrders = false;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    function isMobileDevice() {
      try {
        if (navigator.userAgentData && typeof navigator.userAgentData.mobile === "boolean") {
          if (navigator.userAgentData.mobile) return true;
        }
        const ua = navigator.userAgent || "";
        if (/Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua)) return true;
        if (
          window.matchMedia &&
          window.matchMedia("(pointer: coarse)").matches &&
          window.innerWidth <= 1024
        ) {
          return true;
        }
      } catch (_e) {}
      return false;
    }

    const canUseMobileNotif =
      isMobileDevice() && typeof window.Notification !== "undefined";

    function isOrderNotifActive() {
      if (!canUseMobileNotif) return false;
      try {
        return (
          window.Notification.permission === "granted" &&
          localStorage.getItem(STORAGE_NOTIF_KEY) === "on"
        );
      } catch (_e) {
        return false;
      }
    }

    function updateNotifButtonUI() {
      if (!notifBtn) return;
      if (!canUseMobileNotif) {
        notifBtn.hidden = true;
        return;
      }
      notifBtn.hidden = false;
      const active = isOrderNotifActive();
      notifBtn.classList.toggle("is-active", active);
      if (notifLabel) {
        notifLabel.textContent = active ? "Alertas ON" : "Alertas";
      }
    }

    function formatOrderValueBRL(val) {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) return "Valor n/d";
      try {
        return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      } catch (_e) {
        return `R$ ${n.toFixed(2).replace(".", ",")}`;
      }
    }

    function formatOrderDeadlineText(dlMs) {
      const dl = Number(dlMs || 0);
      if (!Number.isFinite(dl) || dl <= 0) return "sem prazo";
      const diff = dl - Date.now();
      const dt = new Date(dl);
      const hhmm = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
      if (diff <= 0) {
        return `ATRASADO há ${formatDurationShort(diff)} (${hhmm})`;
      }
      return `expira em ${formatDurationShort(diff)} (até ${hhmm})`;
    }

    function dispatchMobileOrderNotification(title, body, tag, orderId) {
      if (!isOrderNotifActive()) return;
      const options = {
        body,
        icon: "logo.svg?v=12",
        badge: "logo.svg?v=12",
        tag: tag || "buscasku-new-order",
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url: "./separacao.html", orderId: orderId || "" },
      };
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.ready
          .then((reg) => {
            if (reg && typeof reg.showNotification === "function") {
              return reg.showNotification(title, options);
            }
            new window.Notification(title, options);
          })
          .catch(() => {
            try {
              new window.Notification(title, options);
            } catch (_e) {}
          });
      } else {
        try {
          new window.Notification(title, options);
        } catch (_e) {}
      }
    }

    function checkAndNotifyNewOrders(remote) {
      if (!remote || !remote.orders || typeof remote.orders !== "object") return;
      const entries = Object.entries(remote.orders);
      if (!hasInitializedOrders) {
        knownOrderIds = new Set(entries.map(([id]) => id));
        hasInitializedOrders = true;
        return;
      }

      const newOrders = [];
      for (const [id, info] of entries) {
        if (!knownOrderIds.has(id)) {
          newOrders.push([id, info || {}]);
        }
        knownOrderIds.add(id);
      }

      if (newOrders.length === 0 || !isOrderNotifActive()) return;

      if (newOrders.length <= 3) {
        for (const [id, info] of newOrders) {
          const tipo =
            info.t === "PICKUP"
              ? " · Retirada"
              : info.t === "SHIPMENT"
                ? " · Envio"
                : "";
          const title = `Novo pedido #${id}${tipo}`;
          const prazo = formatOrderDeadlineText(info.dl);
          const valor = formatOrderValueBRL(info.v);
          const body = `Prazo: ${prazo} · Valor: ${valor}`;
          dispatchMobileOrderNotification(title, body, `buscasku-order-${id}`, id);
        }
      } else {
        let minDl = Infinity;
        let totalVal = 0;
        for (const [, info] of newOrders) {
          const dl = Number(info.dl || 0);
          if (dl > 0 && dl < minDl) minDl = dl;
          const v = Number(info.v || 0);
          if (Number.isFinite(v) && v > 0) totalVal += v;
        }
        const title = `${newOrders.length} novos pedidos caíram!`;
        const prazo = Number.isFinite(minDl)
          ? formatOrderDeadlineText(minDl)
          : "sem prazo";
        const body = `Mais urgente: ${prazo} · Total: ${formatOrderValueBRL(totalVal)}`;
        dispatchMobileOrderNotification(title, body, "buscasku-orders-batch", "");
      }
    }

    if (notifBtn && canUseMobileNotif) {
      updateNotifButtonUI();
      notifBtn.addEventListener("click", async () => {
        if (isOrderNotifActive()) {
          try {
            localStorage.setItem(STORAGE_NOTIF_KEY, "off");
          } catch (_e) {}
          updateNotifButtonUI();
          showToast("Alertas de novos pedidos desativados");
          return;
        }

        let perm = window.Notification.permission;
        if (perm === "default") {
          try {
            perm = await window.Notification.requestPermission();
          } catch (_e) {
            perm = "denied";
          }
        }

        if (perm === "granted") {
          try {
            localStorage.setItem(STORAGE_NOTIF_KEY, "on");
          } catch (_e) {}
          updateNotifButtonUI();
          showToast("Alertas de novos pedidos ativados no celular");
        } else {
          updateNotifButtonUI();
          showToast("Notificações bloqueadas no navegador. Libere nas configurações do Chrome.");
        }
      });
    }

    function applyRemoteState(remote, meta) {
      if (!remote) return;
      if (Array.isArray(remote.onlineUsers)) {
        lastOnlineUsers = remote.onlineUsers;
      }
      if (meta && meta.type === "presence") {
        updateStatusPill("connected", lastOnlineUsers);
        return;
      }
      const isLinx = remote.source === "linx";
      const remoteItems = Array.isArray(remote.items) ? remote.items : [];
      if (!isLinx && remoteItems.length === 0) return;

      checkAndNotifyNewOrders(remote);

      const isNewList = remote.id && remote.id !== activePdfId;
      const nextCH = new Set(remote.chosenKeys || []);
      const nextCHQty = remote.chosenQty && typeof remote.chosenQty === "object" ? remote.chosenQty : {};
      const nextRUP = new Set(remote.ruptureKeys || []);
      const nextHARD = new Set(remote.hardKeys || []);

      const chChanged =
        nextCH.size !== CH.size ||
        [...nextCH].some((k) => !CH.has(k) || Number(nextCHQty[k] || 1) !== Number(CH_QTY[k] || 1));
      const rupChanged =
        nextRUP.size !== RUP.size || [...nextRUP].some((k) => !RUP.has(k));

      CH = nextCH;
      CH_QTY = { ...nextCHQty };
      RUP = nextRUP;
      HARD = nextHARD;
      CH_BY = remote.chosenBy || {};
      RUP_BY = remote.ruptureBy || {};
      HARD_BY = remote.hardBy || {};
      saveCH();
      saveRUP();
      saveHARD();

      if (isNewList) {
        applyLoadedRecord({ ...remote, items: remoteItems }, false);
        const byInfo = remote.uploadedBy ? ` por ${remote.uploadedBy}` : "";
        showToast(`Lista sincronizada${byInfo}: ${remote.name || "PDF"} (${remoteItems.length} itens)`);
      } else if (chChanged || rupChanged) {
        render();
        if (!$("#dm").hidden && list[cur]) {
          show(cur, activeModalTab);
        }
      } else {
        // Apenas marcação de "Difícil" mudou — atualiza direto no card sem redesenhar a grade inteira (sem piscar!)
        syncHardVisualsInDom();
      }
      if (modal && !modal.hidden) {
        renderTeamModal();
      }
    }

    if (modalClose) {
      modalClose.addEventListener("click", closeTeamModal);
    }
    if (modal) {
      modal.addEventListener("click", (ev) => {
        if (ev.target === modal) closeTeamModal();
      });
    }
    if (nameForm) {
      nameForm.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const val = nameInput ? nameInput.value.trim() : "";
        if (!val) {
          showToast("Digite seu nome para salvar");
          if (nameInput) nameInput.focus();
          return;
        }
        sync.setUserName(val);
        showToast(`Nome salvo: ${sync.getUserName()}`);
        renderTeamModal();
        closeTeamModal();
      });
    }

    if (btn) {
      btn.addEventListener("click", () => {
        if (!sync.isConfigured()) {
          const input = window.prompt(
            "Cole a URL do seu Firebase Realtime Database\n(ex: https://seu-projeto-default-rtdb.firebaseio.com):",
            ""
          );
          if (input && input.trim()) {
            sync.setDbUrl(input);
            showToast("Conectando sincronização em tempo real...");
            sync.subscribe(applyRemoteState, updateStatusPill);
            if (!sync.getUserName()) openTeamModal(true);
          }
          return;
        }
        openTeamModal(!sync.getUserName());
      });
    }

    function getValidOmsSession() {
      try {
        const raw = localStorage.getItem(STORAGE_OMS_AUTH_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.matricula || !parsed.expiresAt) return null;
        if (Date.now() >= Number(parsed.expiresAt)) {
          localStorage.removeItem(STORAGE_OMS_AUTH_KEY);
          return null;
        }
        const allowedName = ALLOWED_OMS_MATRICULAS[String(parsed.matricula)];
        if (!allowedName) {
          localStorage.removeItem(STORAGE_OMS_AUTH_KEY);
          return null;
        }
        return {
          matricula: String(parsed.matricula),
          name: allowedName,
          expiresAt: Number(parsed.expiresAt),
        };
      } catch (_e) {
        return null;
      }
    }

    function saveOmsSession(matricula, name) {
      const session = {
        matricula: String(matricula),
        name: String(name),
        expiresAt: Date.now() + OMS_AUTH_TTL_MS,
      };
      try {
        localStorage.setItem(STORAGE_OMS_AUTH_KEY, JSON.stringify(session));
      } catch (_e) {}
      return session;
    }

    function applyPickupRemoteState(data) {
      pickupRemoteData = data && typeof data === "object" ? data : null;
      updateOmsTabBadges();
      if (activeOmsTab === "retirada") {
        render();
      }
    }

    function applyTreatmentRemoteState(data) {
      treatmentRemoteData = data && typeof data === "object" ? data : null;
      updateOmsTabBadges();
      if (activeOmsTab === "tratamento") {
        render();
      }
    }

    let syncStarted = false;
    function startAuthorizedSync(session) {
      if (session && session.name) {
        sync.setUserName(session.name);
      }
      if (syncStarted) return;
      syncStarted = true;
      if (sync.isConfigured()) {
        sync.subscribe(applyRemoteState, updateStatusPill);
        if (typeof sync.subscribePickup === "function") {
          sync.subscribePickup(applyPickupRemoteState);
        }
        if (typeof sync.subscribeTreatment === "function") {
          sync.subscribeTreatment(applyTreatmentRemoteState);
        }
      } else {
        updateStatusPill("unconfigured");
      }
    }

    (function initOmsAuthGate() {
      const gate = $("#oms-auth-gate");
      const form = $("#oms-auth-form");
      const input = $("#oms-auth-input");
      const passInput = $("#oms-auth-pass");
      const errEl = $("#oms-auth-error");
      const logoutBtn = $("#oms-logout-btn");

      if (logoutBtn) {
        logoutBtn.addEventListener("click", () => {
          try {
            localStorage.removeItem(STORAGE_OMS_AUTH_KEY);
          } catch (_e) {}
          syncStarted = false;
          if (sync && typeof sync.disconnect === "function") {
            sync.disconnect();
          }
          closeTeamModal();
          if (input) input.value = "";
          if (passInput) passInput.value = "";
          if (errEl) errEl.hidden = true;
          if (gate) gate.hidden = false;
          if (input) setTimeout(() => input.focus(), 60);
          showToast("Você saiu da conta OMS");
        });
      }

      if (form) {
        form.addEventListener("submit", (ev) => {
          ev.preventDefault();
          const rawVal = input ? input.value.trim().replace(/\s+/g, "") : "";
          const rawPass = passInput ? passInput.value.trim() : "";
          const matchedName = ALLOWED_OMS_MATRICULAS[rawVal];
          if (!matchedName) {
            if (errEl) {
              errEl.textContent = "Matrícula não autorizada para esta loja.";
              errEl.hidden = false;
            }
            if (input) {
              input.focus();
              input.select();
            }
            return;
          }
          let okPass = false;
          try {
            okPass = btoa(rawPass) === OMS_DEFAULT_PASS_B64;
          } catch (_e) {
            okPass = false;
          }
          if (!okPass) {
            if (errEl) {
              errEl.textContent = "Senha incorreta.";
              errEl.hidden = false;
            }
            if (passInput) {
              passInput.focus();
              passInput.select();
            }
            return;
          }
          if (errEl) errEl.hidden = true;
          const session = saveOmsSession(rawVal, matchedName);
          if (gate) gate.hidden = true;
          showToast(`Bem-vindo(a), ${matchedName}!`);
          startAuthorizedSync(session);
        });
      }

      const existing = getValidOmsSession();
      if (existing) {
        if (gate) gate.hidden = true;
        startAuthorizedSync(existing);
        return;
      }

      if (gate) gate.hidden = false;
      if (input) {
        setTimeout(() => input.focus(), 60);
      }
    })();
  })();

  // Ao abrir a página, carrega automaticamente o último PDF anexado do histórico
  (async function initAutoLoadLatest() {
    await refreshHistoryUI();
    if (historyCache.length > 0 && D.length === 0) {
      await openPdfFromHistory(historyCache[0].id, false);
    }
  })();
})();
