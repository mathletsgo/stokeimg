/**
 * ============================================================================
 * BUSCA INTELIGENTE DE PRODUTOS (MODO GRADE, PÚBLICO & FIXADOS DE BALCÃO)
 *
 * Funcionalidades:
 * 1. Modo Grade: agrupa variações do mesmo modelo/cor (8 primeiros dígitos do SKU)
 *    num único card com botões de tamanho clicáveis que trocam o SKU e o QR Code na hora.
 * 2. Classificação e Filtro de Público (Infantil, Feminino, Masculino, Unissex) com
 *    tags coloridas visuais nos cards.
 * 3. Fixados (Itens de Balcão ★) e Últimos Consultados salvos em localStorage na
 *    tela inicial para acesso de 1 toque sem exibir produtos aleatórios ao entrar.
 * 4. Seta retrátil de filtros + recolhimento automático ao rolar a tela + sigilo
 *    absoluto de quantidades totais e de SKUs nos filtros.
 * ============================================================================
 */

(function () {
  "use strict";

  const CSV_FALLBACK_FILES = [];

  const CENTAURO_IMG_BASE = "https://imgcentauro-a.akamaihd.net/768x768/";
  const DEBOUNCE_MS = 250;
  const STORAGE_PINNED_KEY = "cent_sku_pinned_v1";
  const STORAGE_RECENT_KEY = "cent_sku_recent_v1";
  const STORAGE_GROUP_MODE_KEY = "cent_sku_group_mode_v1";
  const STORAGE_HIDE_MARKETPLACE_KEY = "cent_sku_hide_marketplace_v1";
  const STORAGE_THEME_KEY = "cent_sku_theme_v1";
  const STORAGE_DENSITY_KEY = "cent_sku_density_v1";
  const STORAGE_MOTION_KEY = "cent_sku_motion_v1";
  const STORAGE_LAST_SUGGESTIONS_KEY = "cent_sku_last_suggestions_v1";
  const STORAGE_RECENT_SEARCHES_KEY = "cent_sku_recent_searches_v1";
  const MAX_RECENT_ITEMS = 4;
  const MAX_RECENT_SEARCHES = 6;

  const QUICK_SUGGESTIONS_POOL = [
    "camiseta nike azul M",
    "tenis adidas feminino",
    "chuteira infantil",
    "bermuda oxer G",
    "tenis nike masculino",
    "legging feminina preta",
    "mochila nike preta",
    "meia adidas",
    "jaqueta puma masculina",
    "camisa flamengo",
    "tenis olympikus feminino",
    "tenis asics masculino",
    "chuteira futsal nike",
    "chinelo adidas slide",
    "bone nike preto",
    "bola de futebol penalty",
    "regata oxer feminina",
    "short nike masculino",
    "tenis mizuno masculino",
    "tenis fila feminino",
    "blusao moletom adidas",
    "camiseta under armour",
    "calca jogger oxer",
    "tenis infantil masculino",
  ];

  function getBatchSize() {
    return typeof window !== "undefined" && window.innerWidth < 860 ? 24 : 48;
  }

  /**
   * CACHE EM MEMÓRIA DE IMAGENS (requisito obrigatório)
   * Mapeia: codigo (SKU) -> URL válida resolvida (ou "__NO_IMAGE__").
   */
  const imageCache = {};

  let allProducts = [];
  let productBySku = new Map();
  let siblingsByBase8 = new Map();
  let siblingsByBase6 = new Map();
  let autocompleteIndex = [];
  let currentDropdownItems = [];
  let activeDropdownIdx = -1;
  let originalTypedQuery = "";
  let currentGhostRest = "";
  let displayEntries = []; // No Modo Grade: [{ variants, defaultVariant }] | Individual: [{ variants:[p], defaultVariant:p }]
  let renderedCount = 0;
  let isGroupMode = true;
  let hideMarketplace = true;
  let cardDensity = "default";
  let motionMode = "smooth";
  let pinnedSkus = [];
  let recentSkus = [];
  let recentSearches = [];
  let debounceTimer = null;
  let toastTimer = null;
  let scrollObserver = null;
  let activeQrProduct = null;
  let activeModalTab = "qr";
  let qrZoomScale = 1;
  let screenWakeLock = null;
  let modalHistoryPushed = false;
  let deferredInstallPrompt = null;
  let isFiltersDrawerOpen = false;
  let lastScrollY = 0;
  let ignoreScrollUntil = 0;

  const SEARCH_STOP_WORDS = new Set([
    "de", "da", "do", "das", "dos", "para", "pra", "com",
    "e", "o", "a", "os", "as", "um", "uma", "em", "no", "na",
    "tam", "tamanho", "cod", "codigo",
  ]);

  const STORE_SYNONYMS = {
    fut: ["futsal"],
    soc: ["society"],
    masc: ["masculino"],
    masculina: ["masculino"],
    fem: ["feminino"],
    feminina: ["feminino"],
    inf: ["infantil"],
    juv: ["infantil"],
    kids: ["infantil"],
    crianca: ["infantil"],
    pb: ["preto", "branco"],
    pto: ["preto"],
    preta: ["preto"],
    pretas: ["preto"],
    pretos: ["preto"],
    bco: ["branco"],
    branca: ["branco"],
    brancas: ["branco"],
    brancos: ["branco"],
    vm: ["vermelho"],
    vermelha: ["vermelho"],
    vermelhas: ["vermelho"],
    az: ["azul"],
    azuis: ["azul"],
    vd: ["verde"],
    verdes: ["verde"],
    cz: ["cinza"],
    amarela: ["amarelo"],
    roxa: ["roxo"],
    roxas: ["roxo"],
    cj: ["conjunto"],
    chut: ["chuteira"],
    berm: ["bermuda"],
    cam: ["camiseta"],
    molet: ["moletom"],
    reg: ["regata"],
    jaq: ["jaqueta"],
    leg: ["legging"],
    ten: ["tenis"],
    chin: ["chinelo"],
    moch: ["mochila"],
    gar: ["garrafa"],
    nb: ["new", "balance"],
    ua: ["under", "armour"],
    oly: ["olympikus"],
    fla: ["flamengo"],
    spfc: ["sao", "paulo"],
    cor: ["corinthians"],
    pal: ["palmeiras"],
    grem: ["gremio"],
    cru: ["cruzeiro"],
    bot: ["botafogo"],
    flu: ["fluminense"],
    galo: ["atletico", "mineiro"],
    psg: ["paris"],
    drifit: ["dri", "fit"],
    dryfit: ["dry", "fit"],
    airmax: ["air", "max"],
    airforce: ["air", "force"],
    allstar: ["all", "star"],
    evosl: ["evo", "sl"],
    cortavento: ["corta", "vento"],
  };

  function expandStoreSynonyms(tokens) {
    // Remove preposições/palavras de ligação apenas se sobrar ao menos 1 termo útil
    const meaningful = tokens.filter((t) => !SEARCH_STOP_WORDS.has(t));
    const source = meaningful.length > 0 ? meaningful : tokens;
    const out = [];
    for (let i = 0; i < source.length; i++) {
      const tok = source[i];
      const mapped = STORE_SYNONYMS[tok];
      if (mapped) {
        for (let m = 0; m < mapped.length; m++) out.push(mapped[m]);
        continue;
      }
      // Separa modelo+número grudados (ex.: pegasus41 -> pegasus 41, vapor17 -> vapor 17), preservando SKUs
      const glued = !/^\d/.test(tok) && !/^m[0-9a-z]{5,}$/i.test(tok)
        ? tok.match(/^([a-z]{3,})(\d{1,3})$/)
        : null;
      if (glued) {
        const prefixMapped = STORE_SYNONYMS[glued[1]];
        if (prefixMapped) {
          for (let m = 0; m < prefixMapped.length; m++) out.push(prefixMapped[m]);
        } else {
          out.push(glued[1]);
        }
        out.push(glued[2]);
      } else {
        out.push(tok);
      }
    }
    return out;
  }

  const els = {
    topHeader: document.getElementById("top-header"),
    brandHomeLink: document.getElementById("brand-home-link"),
    offlineBadge: document.getElementById("offline-badge"),
    installPwaBtn: document.getElementById("install-pwa-btn"),
    themeToggleBtn: document.getElementById("theme-toggle-btn"),
    metaThemeColor: document.getElementById("meta-theme-color"),
    toggleGroupModeBtn: document.getElementById("toggle-group-mode-btn"),
    toggleDensityBtn: document.getElementById("toggle-density-btn"),
    toggleMotionBtn: document.getElementById("toggle-motion-btn"),
    searchForm: document.getElementById("search-form"),
    searchInput: document.getElementById("search-input"),
    searchGhostTyped: document.getElementById("search-ghost-typed"),
    searchGhostRest: document.getElementById("search-ghost-rest"),
    voiceSearchBtn: document.getElementById("voice-search-btn"),
    clearSearchBtn: document.getElementById("clear-search-btn"),
    recentSearchesDropdown: document.getElementById("recent-searches-dropdown"),
    recentSearchesHeader: document.getElementById("recent-searches-header"),
    recentSearchesList: document.getElementById("recent-searches-list"),
    clearRecentSearchesBtn: document.getElementById("clear-recent-searches-btn"),
    toggleFiltersBtn: document.getElementById("toggle-filters-btn"),
    activeFilterDot: document.getElementById("active-filter-dot"),
    filtersDrawer: document.getElementById("filters-drawer"),
    collapseDrawerUpBtn: document.getElementById("collapse-drawer-up-btn"),
    sectorQuickChips: document.getElementById("sector-quick-chips"),
    sectorFilter: document.getElementById("filter-sector"),
    publicoFilter: document.getElementById("filter-publico"),
    categoryFilter: document.getElementById("filter-category"),
    brandFilter: document.getElementById("filter-brand"),
    sizeFilter: document.getElementById("filter-size"),
    colorFilter: document.getElementById("filter-color"),
    toggleMarketplaceBtn: document.getElementById("toggle-marketplace-btn"),
    toggleMarketplaceState: document.getElementById("toggle-marketplace-state"),
    resetFiltersBtn: document.getElementById("reset-filters-btn"),
    activeStatusBar: document.getElementById("active-status-bar"),
    activeFiltersSummary: document.getElementById("active-filters-summary"),
    approxBadge: document.getElementById("approx-badge"),
    quickClearAllBtn: document.getElementById("quick-clear-all-btn"),
    productsGrid: document.getElementById("products-grid"),
    homeHub: document.getElementById("home-hub"),
    pinnedSection: document.getElementById("pinned-section"),
    pinnedList: document.getElementById("pinned-list"),
    recentSection: document.getElementById("recent-section"),
    recentList: document.getElementById("recent-list"),
    clearRecentBtn: document.getElementById("clear-recent-btn"),
    emptyState: document.getElementById("empty-state"),
    stateIconSearch: document.getElementById("state-icon-search"),
    emptyTitle: document.getElementById("empty-title"),
    emptyDesc: document.getElementById("empty-desc"),
    quickSuggestions: document.getElementById("quick-suggestions"),
    loadMoreWrap: document.getElementById("load-more-wrap"),
    loadMoreBtn: document.getElementById("load-more-btn"),
    scrollSentinel: document.getElementById("scroll-sentinel"),
    scrollTopSearchBtn: document.getElementById("scroll-top-search-btn"),
    importCsvBtn: document.getElementById("import-csv-btn"),
    csvFileInput: document.getElementById("csv-file-input"),
    qrModal: document.getElementById("qr-modal"),
    qrModalPinBtn: document.getElementById("qr-modal-pin-btn"),
    qrModalClose: document.getElementById("qr-modal-close"),
    modalTabQr: document.getElementById("modal-tab-qr"),
    modalTabBarcode: document.getElementById("modal-tab-barcode"),
    modalTabPhoto: document.getElementById("modal-tab-photo"),
    modalQrPanel: document.getElementById("modal-qr-panel"),
    modalBarcodePanel: document.getElementById("modal-barcode-panel"),
    modalPhotoPanel: document.getElementById("modal-photo-panel"),
    modalPhotoBox: document.getElementById("modal-photo-box"),
    qrCanvasBox: document.getElementById("qr-canvas-box"),
    barcodeCanvasBox: document.getElementById("barcode-canvas-box"),
    modalBarcodePrintLink: document.getElementById("modal-barcode-print-link"),
    qrZoomLabel: document.getElementById("qr-zoom-label"),
    qrZoomResetBtn: document.getElementById("qr-zoom-reset-btn"),
    qrModalSkuBtn: document.getElementById("qr-modal-sku-btn"),
    qrModalSkuCode: document.getElementById("qr-modal-sku-code"),
    qrModalTitle: document.getElementById("qr-modal-title"),
    qrModalMeta: document.getElementById("qr-modal-meta"),
    qrModalVariants: document.getElementById("qr-modal-variants"),
    qrModalColorsRow: document.getElementById("qr-modal-colors-row"),
    qrModalColorsList: document.getElementById("qr-modal-colors-list"),
    qrModalSizesRow: document.getElementById("qr-modal-sizes-row"),
    qrModalSizesList: document.getElementById("qr-modal-sizes-list"),
    qrCentauroLink: document.getElementById("qr-centauro-link"),
    qrShareBtn: document.getElementById("qr-share-btn"),
    qrDownloadBtn: document.getElementById("qr-download-btn"),
    copyToast: document.getElementById("copy-toast"),
  };

  /**
   * ==========================================================================
   * 1. PERSISTÊNCIA LOCAL (FIXADOS DE BALCÃO & ÚLTIMOS CONSULTADOS)
   * ==========================================================================
   */

  function readStorageJson(key, fallback) {
    try {
      const raw = window.localStorage ? window.localStorage.getItem(key) : null;
      return raw ? JSON.parse(raw) : fallback;
    } catch (_e) {
      return fallback;
    }
  }

  function writeStorageJson(key, value) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify(value));
      }
    } catch (_e) {
      // Ignorado caso modo anônimo bloqueie escrita
    }
  }

  function loadUserPreferences() {
    const savedPinned = readStorageJson(STORAGE_PINNED_KEY, []);
    pinnedSkus = Array.isArray(savedPinned) ? savedPinned : [];

    const savedRecent = readStorageJson(STORAGE_RECENT_KEY, []);
    recentSkus = Array.isArray(savedRecent) ? savedRecent.slice(0, MAX_RECENT_ITEMS) : [];

    const savedSearches = readStorageJson(STORAGE_RECENT_SEARCHES_KEY, []);
    recentSearches = Array.isArray(savedSearches) ? savedSearches.filter((s) => typeof s === "string" && s.trim()) : [];

    const savedMode = readStorageJson(STORAGE_GROUP_MODE_KEY, true);
    isGroupMode = savedMode !== false;
    syncGroupModeButton();

    const savedHideMkt = readStorageJson(STORAGE_HIDE_MARKETPLACE_KEY, true);
    hideMarketplace = savedHideMkt !== false;
    syncMarketplaceButton();

    try {
      const savedDensity = window.localStorage ? window.localStorage.getItem(STORAGE_DENSITY_KEY) : null;
      cardDensity = savedDensity === "compact" ? "compact" : "default";
    } catch (_e) {
      cardDensity = "default";
    }
    applyCardDensity();

    try {
      const savedMotion = window.localStorage ? window.localStorage.getItem(STORAGE_MOTION_KEY) : null;
      motionMode = savedMotion === "reduced" ? "reduced" : "smooth";
    } catch (_e) {
      motionMode = "smooth";
    }
    applyMotionMode();
  }

  function applyCardDensity() {
    const isCompact = cardDensity === "compact";
    if (isCompact) {
      document.documentElement.setAttribute("data-density", "compact");
    } else {
      document.documentElement.removeAttribute("data-density");
    }
    syncDensityButton();
  }

  function syncDensityButton() {
    if (!els.toggleDensityBtn) return;
    const isCompact = cardDensity === "compact";
    els.toggleDensityBtn.classList.toggle("is-active", isCompact);
    els.toggleDensityBtn.setAttribute("aria-pressed", isCompact ? "true" : "false");
    els.toggleDensityBtn.textContent = isCompact ? "Compacto" : "Padrão";
  }

  function applyMotionMode() {
    const isReduced = motionMode === "reduced";
    if (isReduced) {
      document.documentElement.setAttribute("data-motion", "reduced");
    } else {
      document.documentElement.removeAttribute("data-motion");
    }
    syncMotionButton();
  }

  function syncMotionButton() {
    if (!els.toggleMotionBtn) return;
    const isReduced = motionMode === "reduced";
    els.toggleMotionBtn.classList.toggle("is-active", isReduced);
    els.toggleMotionBtn.setAttribute("aria-pressed", isReduced ? "true" : "false");
    els.toggleMotionBtn.textContent = isReduced ? "Turbo" : "Suave";
  }

  function syncMarketplaceButton() {
    if (!els.toggleMarketplaceBtn) return;
    els.toggleMarketplaceBtn.classList.toggle("is-active", hideMarketplace);
    els.toggleMarketplaceBtn.setAttribute("aria-pressed", hideMarketplace ? "true" : "false");
    if (els.toggleMarketplaceState) {
      els.toggleMarketplaceState.textContent = hideMarketplace ? "ON" : "OFF";
    }
  }

  function isMarketplaceSku(codigo) {
    return /^m[0-9a-z]{4,}/i.test(String(codigo || "").trim());
  }

  function syncGroupModeButton() {
    if (!els.toggleGroupModeBtn) return;
    els.toggleGroupModeBtn.classList.toggle("is-active", isGroupMode);
    els.toggleGroupModeBtn.setAttribute("aria-pressed", isGroupMode ? "true" : "false");
    els.toggleGroupModeBtn.textContent = isGroupMode ? "Grade: ON" : "Grade: OFF";
  }

  function isSkuPinned(codigo) {
    return pinnedSkus.indexOf(codigo) !== -1;
  }

  function togglePinSku(codigo) {
    const idx = pinnedSkus.indexOf(codigo);
    if (idx >= 0) {
      pinnedSkus.splice(idx, 1);
    } else {
      pinnedSkus.unshift(codigo);
    }
    writeStorageJson(STORAGE_PINNED_KEY, pinnedSkus);
    renderHomeHubLists();
    return idx === -1;
  }

  function recordRecentSku(codigo) {
    if (!codigo) return;
    recentSkus = [codigo].concat(recentSkus.filter((s) => s !== codigo)).slice(0, MAX_RECENT_ITEMS);
    writeStorageJson(STORAGE_RECENT_KEY, recentSkus);
  }

  function recordRecentSearch(rawQuery) {
    const clean = String(rawQuery || "").trim().replace(/\s+/g, " ");
    if (clean.length < 2) return;
    const normNew = normalizeText(clean);
    recentSearches = [clean]
      .concat(recentSearches.filter((q) => normalizeText(q) !== normNew))
      .slice(0, MAX_RECENT_SEARCHES);
    writeStorageJson(STORAGE_RECENT_SEARCHES_KEY, recentSearches);
  }

  function clearGhostCompletion() {
    currentGhostRest = "";
    if (els.searchGhostTyped) els.searchGhostTyped.textContent = "";
    if (els.searchGhostRest) els.searchGhostRest.textContent = "";
  }

  function updateGhostCompletion(rawVal, candidateText) {
    if (!els.searchGhostTyped || !els.searchGhostRest || !els.searchInput) return;
    if (
      !rawVal ||
      !candidateText ||
      document.activeElement !== els.searchInput ||
      els.searchInput.scrollLeft > 0 ||
      rawVal.length >= candidateText.length
    ) {
      clearGhostCompletion();
      return;
    }

    const rawLower = rawVal.toLowerCase();
    const candLower = candidateText.toLowerCase();
    if (candLower.indexOf(rawLower) === 0) {
      const rest = candidateText.slice(rawVal.length);
      currentGhostRest = rest;
      els.searchGhostTyped.textContent = rawVal;
      els.searchGhostRest.textContent = rest;
    } else {
      clearGhostCompletion();
    }
  }

  function hideRecentSearchesDropdown() {
    activeDropdownIdx = -1;
    currentDropdownItems = [];
    clearGhostCompletion();
    if (els.recentSearchesDropdown) {
      els.recentSearchesDropdown.hidden = true;
    }
  }

  const AUTOCOMPLETE_NOISE_WORDS = new Set([
    "m", "w", "b", "g", "y", "u", "jr", "nk", "nsw", "df", "np", "ls", "ss",
    "jsy", "torc", "tor", "sho", "bkpk", "ca", "de", "da", "do", "com", "em", "p", "c",
  ]);

  function cleanPhraseWords(str, maxWords) {
    const norm = normalizeText(str);
    if (!norm) return "";
    const parts = norm.split(" ").filter((w) => w.length >= 2 && !AUTOCOMPLETE_NOISE_WORDS.has(w));
    return parts.slice(0, maxWords).join(" ");
  }

  function buildAutocompleteIndex() {
    const freqMap = new Map();

    const addPhrase = function (rawPhrase, weight) {
      const clean = String(rawPhrase || "").trim().replace(/\s+/g, " ");
      if (clean.length < 4) return;
      const prev = freqMap.get(clean) || 0;
      freqMap.set(clean, prev + weight);
    };

    for (const group of siblingsByBase8.values()) {
      const p = group[0];
      if (!p) continue;
      const w = Math.min(group.length, 8);

      const nomeNorm = normalizeText(p.nome);
      const nomeWords = nomeNorm.split(" ").filter((tok) => tok.length >= 2 && !AUTOCOMPLETE_NOISE_WORDS.has(tok));
      const firstType = nomeWords[0] || "";
      const marcaNorm = p.marca && p.marca !== "SEM MARCA" ? normalizeText(p.marca) : "";
      const pubNorm = p.publico && p.publico !== "Unissex" ? normalizeText(p.publico) : "";
      const corFirst = p.cor && p.cor !== "-" ? normalizeText(p.cor).split(" ")[0] : "";

      if (firstType && firstType.length >= 3) {
        if (marcaNorm) {
          addPhrase(firstType + " " + marcaNorm, w * 3);
          if (pubNorm) addPhrase(firstType + " " + marcaNorm + " " + pubNorm, w * 2);
          if (corFirst && corFirst.length >= 3) addPhrase(firstType + " " + marcaNorm + " " + corFirst, w * 2);
        }
        if (pubNorm) {
          addPhrase(firstType + " " + pubNorm, w * 2);
        }
      }

      const shortTitle = cleanPhraseWords(p.nome, 4);
      if (shortTitle && shortTitle.split(" ").length >= 2) {
        addPhrase(shortTitle, w);
      }
    }

    const entries = [];
    for (const [phrase, weight] of freqMap.entries()) {
      entries.push({
        phrase,
        tokens: phrase.split(" "),
        weight,
      });
    }

    entries.sort((a, b) => b.weight - a.weight || a.phrase.localeCompare(b.phrase, "pt-BR"));
    autocompleteIndex = entries;
  }

  function getGoogleStyleSuggestions(rawQuery) {
    const trimmed = String(rawQuery || "").trim();
    const normQ = normalizeText(trimmed);
    if (!normQ) return [];

    const qTokens = normQ.split(" ").filter(Boolean);
    const seen = new Set();
    const results = [];
    const MAX_SUGGESTIONS = 7;

    // 1. Buscas recentes do próprio usuário que combinam com o que está sendo digitado
    for (let i = 0; i < recentSearches.length && results.length < 2; i++) {
      const r = recentSearches[i];
      const rNorm = normalizeText(r);
      if (rNorm && rNorm !== normQ && rNorm.indexOf(normQ) === 0 && !seen.has(rNorm)) {
        seen.add(rNorm);
        results.push({ text: r.toLowerCase(), subtitle: "", isRecent: true });
      }
    }

    // 2. Se estiver digitando números/código (>= 3 caracteres com dígitos), sugere SKUs/referências reais
    const compactQ = normQ.replace(/\s+/g, "");
    if (compactQ.length >= 3 && /\d/.test(compactQ)) {
      for (const group of siblingsByBase8.values()) {
        if (results.length >= MAX_SUGGESTIONS) break;
        const p = group[0];
        const inEmbMode =
          (els.sectorFilter && els.sectorFilter.value === "EMBALAGENS") ||
          (els.categoryFilter && els.categoryFilter.value === "Embalagens");
        if (!p || (hideMarketplace && p.isMarketplace) || (!inEmbMode && p.isEmbalagem)) continue;
        if (p.codigoBase8.indexOf(compactQ) === 0 || p.codigoNorm.indexOf(compactQ) === 0) {
          const codeKey = group.length > 1 ? p.codigoBase8.toUpperCase() : p.codigo;
          const normKey = codeKey.toLowerCase();
          if (!seen.has(normKey)) {
            seen.add(normKey);
            const shortName = p.nome.length > 28 ? p.nome.slice(0, 26) + "…" : p.nome;
            results.push({
              text: codeKey,
              subtitle: shortName + (p.cor && p.cor !== "-" ? " • " + p.cor : ""),
              isRecent: false,
            });
          }
        }
      }
    }

    // 3. Sugestões por prefixo direto estilo Google (ex.: "camiseta ni" -> "camiseta nike")
    for (let i = 0; i < autocompleteIndex.length && results.length < MAX_SUGGESTIONS; i++) {
      const entry = autocompleteIndex[i];
      if (entry.phrase !== normQ && entry.phrase.indexOf(normQ) === 0 && !seen.has(entry.phrase)) {
        seen.add(entry.phrase);
        results.push({ text: entry.phrase, subtitle: "", isRecent: false });
      }
    }

    // 4. Sugestões por palavras em qualquer ordem (ex.: "nike ten" -> "tenis nike")
    if (results.length < MAX_SUGGESTIONS && qTokens.length >= 1) {
      for (let i = 0; i < autocompleteIndex.length && results.length < MAX_SUGGESTIONS; i++) {
        const entry = autocompleteIndex[i];
        if (seen.has(entry.phrase) || entry.phrase === normQ) continue;
        let allMatch = true;
        for (let t = 0; t < qTokens.length; t++) {
          const qt = qTokens[t];
          let matchedWord = false;
          for (let w = 0; w < entry.tokens.length; w++) {
            if (entry.tokens[w].indexOf(qt) === 0) {
              matchedWord = true;
              break;
            }
          }
          if (!matchedWord) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          seen.add(entry.phrase);
          results.push({ text: entry.phrase, subtitle: "", isRecent: false });
        }
      }
    }

    return results;
  }

  function formatAutocompleteHtml(suggestionText, rawQuery) {
    const cleanQ = String(rawQuery || "").trim();
    if (!cleanQ) return escapeHtml(suggestionText);
    const sLower = suggestionText.toLowerCase();
    const qLower = cleanQ.toLowerCase();

    // Estilo Google clássico: trecho já digitado normal + continuação sugerida em negrito
    if (sLower.indexOf(qLower) === 0) {
      const typedPart = suggestionText.slice(0, cleanQ.length);
      const completedPart = suggestionText.slice(cleanQ.length);
      return escapeHtml(typedPart) + "<strong>" + escapeHtml(completedPart) + "</strong>";
    }

    return "<strong>" + escapeHtml(suggestionText) + "</strong>";
  }

  function syncDropdownHighlight() {
    if (!els.recentSearchesList) return;
    const children = els.recentSearchesList.children;
    for (let i = 0; i < children.length; i++) {
      children[i].classList.toggle("is-highlighted", i === activeDropdownIdx);
    }
  }

  function renderSearchDropdown() {
    if (!els.recentSearchesDropdown || !els.recentSearchesList || !els.searchInput) return;
    const rawVal = els.searchInput.value || "";
    const trimmedVal = rawVal.trim();
    activeDropdownIdx = -1;

    // Caso 1: Barra vazia -> exibe Histórico de Buscas Recentes
    if (trimmedVal.length === 0) {
      clearGhostCompletion();
      if (recentSearches.length === 0) {
        els.recentSearchesDropdown.hidden = true;
        currentDropdownItems = [];
        return;
      }

      if (els.recentSearchesHeader) els.recentSearchesHeader.hidden = false;
      els.recentSearchesList.innerHTML = "";
      currentDropdownItems = recentSearches.slice();
      const frag = document.createDocumentFragment();

      for (let i = 0; i < recentSearches.length; i++) {
        const term = recentSearches[i];
        const row = document.createElement("div");
        row.className = "recent-search-item";

        const selectBtn = document.createElement("button");
        selectBtn.type = "button";
        selectBtn.className = "recent-search-select-btn";
        selectBtn.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="12" cy="12" r="9"></circle>' +
          '<polyline points="12 7 12 12 15 15"></polyline>' +
          "</svg>" +
          '<span class="recent-search-text">' +
          escapeHtml(term) +
          "</span>";

        selectBtn.addEventListener("click", function () {
          els.searchInput.value = term;
          recordRecentSearch(term);
          hideRecentSearchesDropdown();
          if (debounceTimer) clearTimeout(debounceTimer);
          executeSearch(false);
          els.searchInput.blur();
        });

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "recent-search-remove-btn";
        removeBtn.setAttribute("aria-label", "Remover busca " + term);
        removeBtn.title = "Remover";
        removeBtn.textContent = "×";
        removeBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          recentSearches = recentSearches.filter((q) => q !== term);
          writeStorageJson(STORAGE_RECENT_SEARCHES_KEY, recentSearches);
          renderSearchDropdown();
        });

        row.appendChild(selectBtn);
        row.appendChild(removeBtn);
        frag.appendChild(row);
      }

      els.recentSearchesList.appendChild(frag);
      els.recentSearchesDropdown.hidden = false;
      return;
    }

    // Caso 2: Digitando -> Autocompletar Inteligente estilo Google!
    const suggestions = getGoogleStyleSuggestions(rawVal);
    currentDropdownItems = suggestions.map((s) => s.text);

    // Atualiza o texto fantasma inline dentro do input se a 1ª sugestão continuar o texto atual
    updateGhostCompletion(rawVal, suggestions.length > 0 ? suggestions[0].text : "");

    if (suggestions.length === 0) {
      els.recentSearchesDropdown.hidden = true;
      return;
    }

    if (els.recentSearchesHeader) els.recentSearchesHeader.hidden = true;
    els.recentSearchesList.innerHTML = "";
    const frag = document.createDocumentFragment();

    for (let i = 0; i < suggestions.length; i++) {
      const item = suggestions[i];
      const row = document.createElement("div");
      row.className = "recent-search-item";

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "recent-search-select-btn";

      const iconSvg = item.isRecent
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15 15"></polyline></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>';

      selectBtn.innerHTML =
        iconSvg +
        '<span class="recent-search-text">' +
        formatAutocompleteHtml(item.text, rawVal) +
        (item.subtitle ? '<span class="recent-search-sub">' + escapeHtml(item.subtitle) + "</span>" : "") +
        "</span>";

      selectBtn.addEventListener("click", function () {
        els.searchInput.value = item.text;
        recordRecentSearch(item.text);
        hideRecentSearchesDropdown();
        if (debounceTimer) clearTimeout(debounceTimer);
        executeSearch(false);
        els.searchInput.blur();
      });

      // Botão estilo Google Mobile (seta diagonal ↖) para jogar o termo na barra e continuar digitando cor/tamanho!
      const fillBtn = document.createElement("button");
      fillBtn.type = "button";
      fillBtn.className = "autocomplete-fill-btn";
      fillBtn.title = "Completar na barra para continuar digitando";
      fillBtn.setAttribute("aria-label", "Completar " + item.text + " na barra de busca");
      fillBtn.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<line x1="17" y1="17" x2="7" y2="7"></line>' +
        '<polyline points="7 17 7 7 17 7"></polyline>' +
        "</svg>";

      fillBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        els.searchInput.value = item.text + " ";
        originalTypedQuery = els.searchInput.value;
        els.searchInput.focus();
        renderSearchDropdown();
        if (debounceTimer) clearTimeout(debounceTimer);
        executeSearch(false);
      });

      row.appendChild(selectBtn);
      row.appendChild(fillBtn);
      frag.appendChild(row);
    }

    els.recentSearchesList.appendChild(frag);
    els.recentSearchesDropdown.hidden = false;
  }

  /**
   * ==========================================================================
   * 2. NORMALIZAÇÃO, PÚBLICO (FEM/MASC/INF/UNISSEX) E INDEXAÇÃO SOB DEMANDA
   * ==========================================================================
   */

  function normalizeText(value) {
    if (!value) return "";
    return String(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[\/\\|,;_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const ABBREV_EXPANSIONS = {
    cla: "claro",
    clar: "claro",
    esc: "escuro",
    masc: "masculino masculina",
    fem: "feminino feminina",
    inf: "infantil",
    juv: "juvenil",
  };

  const MODEL_SUBTYPE_HINTS = {
    tee: ["camiseta", "camisa", "blusa"],
    ss: ["camiseta", "camisa", "manga"],
    jsy: ["camisa", "camiseta"],
    torc: ["camisa", "camiseta", "torcedor"],
    tor: ["camisa", "camiseta", "torcedor"],
    sho: ["short", "bermuda"],
    bkpk: ["mochila", "bolsa"],
    cap: ["bone", "touca"],
  };

  const EMPTY_SET = new Set();
  const SECTOR_SYNONYM_SETS = {
    vestuario: new Set(["roupa", "camiseta", "camisa", "blusa", "bermuda", "short", "calca", "jaqueta", "agasalho", "regata", "top"]),
    calcados: new Set(["tenis", "calcado", "chuteira", "sapato", "chinelo", "sandalia", "sapatilha", "bota"]),
    meias: new Set(["meia", "meiao", "sapatilha"]),
    acessorios: new Set(["acessorio", "mochila", "bone", "bola", "bolsa", "mala", "luva", "garrafa", "squeeze", "pochete"]),
    "equipamentos leves": new Set(["equipamento", "raquete", "oculos", "touca", "natacao", "caneleira", "corda"]),
    "equipamentos pesados": new Set(["equipamento", "patinete", "patins", "peso", "halter", "caneleira", "esteira"]),
  };

  const SECTOR_SHORT_LABELS = {
    VESTUARIO: "Vestuário",
    CALCADOS: "Calçados",
    ACESSORIOS: "Acessórios",
    MEIAS: "Meias",
    ALIMENTOS: "Nutrição",
    "EQUIPAMENTOS LEVES": "Equip. Leves",
    "EQUIPAMENTOS PESADOS": "Equip. Pesados",
    INSUMOS: "Insumos",
    EMBALAGENS: "Embalagens",
  };

  const KNOWN_BRANDS = [
    "NEW BALANCE", "UNDER ARMOUR", "NORD OUTDOOR", "SPIN ROLLER", "ASICS",
    "NIKE", "ADIDAS", "OXER", "PUMA", "OLYMPIKUS", "MIZUNO", "UMBRO",
    "FILA", "ADAMS", "NBA", "BRAZILINE", "BROOKS", "CONVERSE", "SPEEDO",
    "PENALTY", "TOPPER", "REEBOK", "VANS", "CROCS", "HAVAIANAS", "OAKLEY",
    "JORDAN", "COIMBRA", "BEL FIX", "KIKOS", "WILSON", "POKER",
  ];

  const BRAND_ALIASES_IN_NAME = { UA: "UNDER ARMOUR", NB: "NEW BALANCE" };

  const KIDS_VESTUARIO_SIZES = new Set([
    "1", "2", "3", "4", "6", "8", "10", "12", "14", "16",
    "0/1", "2/3", "4/5", "6/7", "8/9",
    "3A4", "4A5", "5A6", "7A8", "9A10", "11A12", "13A14", "15A16",
  ]);

  const KIDS_KEYWORD_RE =
    /\b(infantil|inf|juvenil|juv|jr|junior|kids|kid|baby|bebe|y\s+nk|b\s+nk|g\s+nk|b\s+nsw|g\s+nsw|y\s+nsw|gs|ps|psv|td|tdv)\b/i;
  const FEM_GENERAL_RE =
    /\b(feminin[oa]|fem|mulher|wmns|wms|women|w\s+nk|w\s+nsw|w\s+np)\b/i;
  const FEM_VESTUARIO_RE =
    /\b(legging|saia|vestido|maio|biquini|macaquinho|cropped|top|bra)\b/i;
  const MASC_GENERAL_RE =
    /\b(masculin[oa]|masc|homem|mens|m\s+nk|m\s+nsw|m\s+j|m\s+np|m\s+df)\b/i;
  const MASC_VESTUARIO_RE = /\b(sunga|cueca)\b/i;

  function detectPublicoRuntime(setorNorm, nomeNorm, modeloNorm, tamanhoRaw) {
    const full = nomeNorm + " " + modeloNorm;
    const tam = String(tamanhoRaw || "").trim().toUpperCase();

    if (
      KIDS_KEYWORD_RE.test(full) ||
      (setorNorm === "calcados" && /\b[jk]$/.test(modeloNorm)) ||
      (setorNorm === "vestuario" && KIDS_VESTUARIO_SIZES.has(tam)) ||
      (setorNorm === "calcados" && /^\d+(\.\d+)?$/.test(tam) && parseFloat(tam) >= 14 && parseFloat(tam) <= 32) ||
      (setorNorm === "meias" && /^(16P|19G|21A?|25A?|29A?)$/.test(tam))
    ) {
      return "Infantil";
    }

    if (
      FEM_GENERAL_RE.test(full) ||
      (setorNorm === "vestuario" && FEM_VESTUARIO_RE.test(full)) ||
      (setorNorm === "calcados" && /\bw$/.test(modeloNorm))
    ) {
      return "Feminino";
    }

    if (
      MASC_GENERAL_RE.test(full) ||
      (setorNorm === "vestuario" && MASC_VESTUARIO_RE.test(full)) ||
      (setorNorm === "calcados" && /\bm$/.test(modeloNorm))
    ) {
      return "Masculino";
    }

    return "Unissex";
  }

  function extractCleanWords(normStr) {
    if (!normStr) return [];
    const rawParts = normStr.split(" ").filter(Boolean);
    const out = new Set();
    for (let i = 0; i < rawParts.length; i++) {
      const w = rawParts[i];
      out.add(w);
      if (w.length >= 4 && /^[a-z]+\d+$/.test(w)) {
        out.add(w.replace(/\d+$/, ""));
      }
      if (ABBREV_EXPANSIONS[w]) {
        const exp = ABBREV_EXPANSIONS[w].split(" ");
        for (let j = 0; j < exp.length; j++) out.add(exp[j]);
      }
    }
    return Array.from(out);
  }

  function isPackagingProduct(nome) {
    const n = normalizeText(nome);
    if (/^(folha plotter|trans textransfer|cromotransfer|transfer nr|nr \d)/.test(n)) return false;
    if (/\bsacola nike\b/.test(n)) return false;
    return /\b(embalagem|envelope|env centauro|env presen|caixa de presente|caixa presente|caixa de natal|kit saco|kit sac|saco canguru)\b/.test(n);
  }

  function createLightProduct(codigo, nome, modelo, marca, cor, tamanho, setor, categoria, publico, ean) {
    const codigoNorm = codigo.toLowerCase().trim();
    const isEmbalagem = isPackagingProduct(nome);
    return {
      codigo,
      nome,
      modelo,
      marca,
      cor,
      tamanho,
      setor: isEmbalagem ? "EMBALAGENS" : setor,
      categoria: isEmbalagem ? "Embalagens" : categoria,
      publico: publico || "Unissex",
      ean: ean || "",
      codigoNorm,
      isMarketplace: isMarketplaceSku(codigo),
      isEmbalagem,
      codigoBase8: codigoNorm.length > 8 ? codigoNorm.slice(0, 8) : codigoNorm,
      codigoBase6: codigoNorm.length >= 6 ? codigoNorm.slice(0, 6) : codigoNorm,
      _indexed: false,
      nomeNorm: "",
      modeloNorm: "",
      marcaNorm: "",
      corNorm: "",
      tamanhoNorm: "",
      setorNorm: "",
      primaryWords: null,
      nomeWordsSet: null,
      corWordsSet: null,
      semanticSet: null,
      subtypeHints: null,
    };
  }

  function ensureProductIndexed(p) {
    if (p._indexed) return;
    p.nomeNorm = normalizeText(p.nome);
    p.modeloNorm = normalizeText(p.modelo);
    p.marcaNorm = normalizeText(p.marca);
    p.corNorm = normalizeText(p.cor);
    p.tamanhoNorm = normalizeText(p.tamanho);
    p.setorNorm = normalizeText(p.setor);
    const catNorm = normalizeText(p.categoria);

    let publicoTerms = " " + normalizeText(p.publico);
    if (p.publico === "Infantil") publicoTerms += " juvenil kids inf juv";
    else if (p.publico === "Feminino") publicoTerms += " feminina mulher fem";
    else if (p.publico === "Masculino") publicoTerms += " masculina homem masc";

    // Expande abreviações comuns no nome do produto (ex.: FEM/MASC/INF/PTO/BCO) para casar com busca por extenso
    let extraTerms = "";
    if (/\bfem\b/.test(p.nomeNorm)) extraTerms += " feminino feminina";
    if (/\bmasc\b/.test(p.nomeNorm)) extraTerms += " masculino masculina";
    if (/\b(inf|juv)\b/.test(p.nomeNorm)) extraTerms += " infantil juvenil kids";
    if (/\bpto\b/.test(p.nomeNorm)) extraTerms += " preto";
    if (/\bbco\b/.test(p.nomeNorm)) extraTerms += " branco";

    p.primaryWords = extractCleanWords(
      [p.nomeNorm, p.modeloNorm, p.marcaNorm, p.corNorm, p.setorNorm, catNorm].join(" ") + publicoTerms + extraTerms
    );
    const nw = extractCleanWords(p.nomeNorm + " " + p.modeloNorm);
    p.nomeWordsSet = new Set(nw);
    p.corWordsSet = new Set(extractCleanWords(p.corNorm));
    p.semanticSet = SECTOR_SYNONYM_SETS[p.setorNorm] || EMPTY_SET;

    let hints = null;
    for (let i = 0; i < nw.length; i++) {
      const list = MODEL_SUBTYPE_HINTS[nw[i]];
      if (list) {
        if (!hints) hints = new Set();
        for (let k = 0; k < list.length; k++) hints.add(list[k]);
      }
    }
    if (p.modeloNorm.indexOf("manga curta") !== -1 || p.modeloNorm.indexOf("manga longa") !== -1) {
      if (!hints) hints = new Set();
      hints.add("camiseta");
      hints.add("camisa");
    }
    p.subtypeHints = hints || EMPTY_SET;
    p._indexed = true;
  }

  /**
   * Reconstrói os mapas de lookup rápido por SKU e por família de grade (8 dígitos).
   */
  function rebuildCatalogLookups() {
    productBySku = new Map();
    siblingsByBase8 = new Map();
    siblingsByBase6 = new Map();

    for (let i = 0; i < allProducts.length; i++) {
      const p = allProducts[i];
      productBySku.set(p.codigo, p);

      let group8 = siblingsByBase8.get(p.codigoBase8);
      if (!group8) {
        group8 = [];
        siblingsByBase8.set(p.codigoBase8, group8);
      }
      group8.push(p);

      if (p.codigoBase6 && p.codigoBase6.length === 6) {
        let group6 = siblingsByBase6.get(p.codigoBase6);
        if (!group6) {
          group6 = [];
          siblingsByBase6.set(p.codigoBase6, group6);
        }
        group6.push(p);
      }
    }

    // Ordena a grade de cada família de produto na sequência natural de tamanhos
    for (const group of siblingsByBase8.values()) {
      if (group.length > 1) {
        group.sort((a, b) => compareSizes(a.tamanho, b.tamanho));
      }
    }

    buildAutocompleteIndex();
  }

  /**
   * ==========================================================================
   * 3. PARSER DE CSV E CARREGAMENTO DA BASE
   * ==========================================================================
   */

  function classifyProductCategory(setorNorm, nomeNorm, modeloNorm, explicitCategory) {
    if (explicitCategory) return explicitCategory;
    const text = (nomeNorm + " " + modeloNorm).trim();
    const firstWord = text.split(" ")[0] || "";

    if (setorNorm === "ativos" || /\b(estante|arara|manequim|expositor)\b/.test(text) || firstWord === "ca") {
      return "Mobiliário e Ativos";
    }
    if (setorNorm === "meias" || /\b(meia|meiao|sapatilha pilates)\b/.test(text)) {
      return "Meias e Meiões";
    }
    if (/\b(bola|luva|caneleira|joelheira|tornozeleira|munhequeira)\b/.test(text) && setorNorm !== "calcados") {
      return "Bolas, Luvas e Proteção";
    }
    if (
      firstWord === "chuteira" ||
      (setorNorm === "calcados" && /\b(chuteira|futsal|society|vapor 1[567]|tiempo|phantom|predator|crazyfast|f50)\b/.test(text))
    ) {
      return "Chuteiras";
    }
    if (/\b(chinelo|sandalia|slide|papete|babuche)\b/.test(text)) {
      return "Chinelos e Sandálias";
    }
    if (/\b(bota|coturno|adventure)\b/.test(text) && setorNorm === "calcados") {
      return "Botas e Adventure";
    }
    if (firstWord === "tenis" || setorNorm === "calcados") {
      return "Tênis";
    }
    if (/\b(sunga|maio|biquini|swim|natacao|goggle)\b/.test(text)) {
      return "Natação e Moda Praia";
    }
    if (/\b(camisa|torcedor|torc|jsy|sccp|cruzeiro|flamengo|palmeiras|psg|milao)\b/.test(text) && firstWord !== "camiseta") {
      return "Camisas e Times";
    }
    if (/\b(camiseta|polo|tee|manga curta|manga longa)\b/.test(text) || /\bss\b/.test(modeloNorm)) {
      return "Camisetas e Polos";
    }
    if (/\b(bermuda|shorts|short|calcao|sho)\b/.test(text)) {
      return "Bermudas e Shorts";
    }
    if (/\b(calca|legging)\b/.test(text)) {
      return "Calças e Leggings";
    }
    if (/\b(regata|top|bra|macaquinho|saia|vestido|cropped)\b/.test(text)) {
      return "Regatas, Tops e Saias";
    }
    if (/\b(jaqueta|blusao|moletom|agasalho|conjunto|cortavento|hoodie)\b/.test(text)) {
      return "Jaquetas, Moletons e Conjuntos";
    }
    if (/\b(mochila|bolsa|mala|sacola|pochete|necessaire|gymsack|bkpk|duf)\b/.test(text)) {
      return "Mochilas, Bolsas e Pochetes";
    }
    if (/\b(bone|viseira|gorro|chapeu|cap)\b/.test(text) && setorNorm !== "equipamentos leves") {
      return "Bonés, Viseiras e Gorros";
    }
    if (/\b(bola|luva|caneleira|joelheira|tornozeleira|munhequeira)\b/.test(text)) {
      return "Bolas, Luvas e Proteção";
    }
    if (
      /\b(raquete|beach tennis|oculos|touca|patins|patinete|peso|halter|garrafa|squeeze|toalha|corda|esteira|mola)\b/.test(text) ||
      setorNorm === "equipamentos leves" ||
      setorNorm === "equipamentos pesados"
    ) {
      return "Equipamentos, Raquetes e Fitness";
    }
    if (setorNorm === "vestuario") return "Vestuário (Geral)";
    if (setorNorm === "acessorios") return "Acessórios (Geral)";
    return "Outros";
  }

  function inferBrandFromName(nomeUpper) {
    if (!nomeUpper) return "";
    for (let i = 0; i < KNOWN_BRANDS.length; i++) {
      const b = KNOWN_BRANDS[i];
      if (nomeUpper.indexOf(" " + b + " ") !== -1 || nomeUpper.endsWith(" " + b) || nomeUpper.startsWith(b + " ")) {
        return b;
      }
    }
    const parts = nomeUpper.split(/\s+/);
    for (let i = 0; i < parts.length; i++) {
      if (BRAND_ALIASES_IN_NAME[parts[i]]) return BRAND_ALIASES_IN_NAME[parts[i]];
    }
    return "";
  }

  function deriveModelFromProductName(nomeProduto, marca) {
    if (!nomeProduto) return "-";
    let cleaned = nomeProduto
      .trim()
      .replace(
        /^(TENIS|CAMISETA\s+LS|CAMISETA|CAMISA|CHUTEIRA\s+FUTSAL|CHUTEIRA\s+SOCIETY|CHUTEIRA\s+CAMPO|CHUTEIRA|BERMUDA|SHORTS|SHORT|CALCA\s+LEGGING|CALCA\s+LS|CALCA|REGATA|TOP|JAQUETA|BLUSAO|CHINELO|SANDALIA|BOTA|KIT\s+MEIA|MEIA|MEIAO|SUNGA|MAIO|BONE|MOCHILA|CONJUNTO|CALCAO|LEGGING|POLO|OCULOS|LUVA|RAQUETE|MALA|BOLSA|PATINS)\s+/i,
        ""
      );
    if (marca) {
      const esc = marca.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      cleaned = cleaned.replace(new RegExp("^" + esc + "\\s+", "i"), "");
    }
    cleaned = cleaned.replace(/^(UA|NB)\s+/i, "").trim();
    return cleaned || nomeProduto;
  }

  function splitCSVLine(line, delimiter) {
    if (line.indexOf('"') === -1) return line.split(delimiter);
    const cols = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cols.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    cols.push(cur);
    return cols;
  }

  function parseCSVContent(csvText) {
    if (!csvText) return [];
    const cleanText = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
    const lines = cleanText.split(/\r?\n/);
    if (lines.length < 2) return [];

    const headerLine = lines[0].trim();
    const delimiter = headerLine.indexOf(";") !== -1 && headerLine.indexOf(",") === -1 ? ";" : ",";
    const rawHeaders = splitCSVLine(headerLine, delimiter).map(normalizeText);

    const idx = {
      codigo: rawHeaders.findIndex((h) => ["sku", "codigo", "cod", "referencia"].indexOf(h) !== -1),
      nome: rawHeaders.findIndex((h) => ["nome", "nome do produto", "produto", "descricao"].indexOf(h) !== -1),
      modelo: rawHeaders.findIndex((h) => h === "modelo"),
      marca: rawHeaders.findIndex((h) => ["marca", "fabricante"].indexOf(h) !== -1),
      cor: rawHeaders.findIndex((h) => ["cor", "cores"].indexOf(h) !== -1),
      tamanho: rawHeaders.findIndex((h) => ["tamanho", "tam", "numeracao"].indexOf(h) !== -1),
      setor: rawHeaders.findIndex((h) => h === "nivel 1" || h === "setor" || h === "departamento" || h.indexOf("nivel 1") !== -1),
      categoria: rawHeaders.findIndex((h) => ["nivel 2", "categoria", "subcategoria", "grupo"].indexOf(h) !== -1),
    };

    const records = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = splitCSVLine(line, delimiter);
      const codigo = (idx.codigo >= 0 ? cols[idx.codigo] : cols[0] || "").trim();
      if (!codigo) continue;

      records.push({
        codigo,
        nomeProduto: idx.nome >= 0 ? (cols[idx.nome] || "").trim() : "",
        modelo: idx.modelo >= 0 ? (cols[idx.modelo] || "").trim() : "",
        marca: idx.marca >= 0 ? (cols[idx.marca] || "").trim() : "",
        cor: idx.cor >= 0 ? (cols[idx.cor] || "").trim() : "",
        tamanho: idx.tamanho >= 0 ? (cols[idx.tamanho] || "").trim() : "",
        setor: idx.setor >= 0 ? (cols[idx.setor] || "").trim() : "",
        categoriaExplicita: idx.categoria >= 0 ? (cols[idx.categoria] || "").trim() : "",
      });
    }
    return records;
  }

  function unifyRawTextsIntoCatalog(rawTexts) {
    const mergedBySku = new Map();

    for (let i = 0; i < allProducts.length; i++) {
      const p = allProducts[i];
      if (hideMarketplace && p.isMarketplace) continue;
      mergedBySku.set(p.codigo, {
        codigo: p.codigo,
        nomeProduto: p.nome,
        modelo: p.modelo === "-" ? "" : p.modelo,
        marca: p.marca === "SEM MARCA" ? "" : p.marca,
        cor: p.cor === "-" ? "" : p.cor,
        tamanho: p.tamanho,
        setor: p.setor,
        categoriaExplicita: p.categoria,
      });
    }

    for (let i = 0; i < rawTexts.length; i++) {
      const parsed = parseCSVContent(rawTexts[i]);
      for (let j = 0; j < parsed.length; j++) {
        const r = parsed[j];
        const cur = mergedBySku.get(r.codigo);
        if (!cur) {
          mergedBySku.set(r.codigo, r);
        } else {
          if (r.nomeProduto) cur.nomeProduto = r.nomeProduto;
          if (r.modelo) cur.modelo = r.modelo;
          if (r.marca) cur.marca = r.marca;
          if (r.cor) cur.cor = r.cor;
          if (r.tamanho) cur.tamanho = r.tamanho;
          if (r.setor) cur.setor = r.setor;
          if (r.categoriaExplicita) cur.categoriaExplicita = r.categoriaExplicita;
        }
      }
    }

    const unified = [];
    for (const raw of mergedBySku.values()) {
      let marca = raw.marca;
      if (!marca && raw.nomeProduto) marca = inferBrandFromName(raw.nomeProduto.toUpperCase());
      let nome = raw.nomeProduto;
      if (!nome) {
        const mU = marca.toUpperCase();
        const modU = raw.modelo.toUpperCase();
        nome =
          marca && raw.modelo && modU.indexOf(mU) === 0
            ? raw.modelo
            : [marca, raw.modelo].filter(Boolean).join(" ") || raw.codigo;
      }
      const modelo = raw.modelo || deriveModelFromProductName(raw.nomeProduto, marca);
      const cor = raw.cor || "-";
      const tamanho = raw.tamanho || "UNI";
      const setor = raw.setor || "OUTROS";
      const setorNorm = normalizeText(setor);
      if (setorNorm === "ativos") continue;
      const nomeNorm = normalizeText(nome);
      const modeloNorm = normalizeText(modelo);
      const categoria = classifyProductCategory(setorNorm, nomeNorm, modeloNorm, raw.categoriaExplicita);
      if (categoria === "Mobiliário e Ativos") continue;
      const publico = detectPublicoRuntime(setorNorm, nomeNorm, modeloNorm, tamanho);

      unified.push(
        createLightProduct(raw.codigo, nome, modelo, marca || "SEM MARCA", cor, tamanho, setor, categoria, publico)
      );
    }

    allProducts = unified;
    rebuildCatalogLookups();
    renderSectorQuickChips();
  }

  async function loadInitialCatalog() {
    const prebuilt = window.__CATALOGO_UNIFICADO__;
    if (prebuilt && Array.isArray(prebuilt.items) && prebuilt.items.length > 0) {
      const d = prebuilt.dicts || {};
      const items = prebuilt.items;
      const loaded = new Array(items.length);

      for (let i = 0; i < items.length; i++) {
        const row = items[i];
        const publico = d.publicos
          ? d.publicos[row[8]]
          : row[8] === 1
          ? "Infantil"
          : "Unissex";

        loaded[i] = createLightProduct(
          row[0],
          row[1],
          row[2],
          d.marcas ? d.marcas[row[3]] : row[3],
          d.cores ? d.cores[row[4]] : row[4],
          d.tamanhos ? d.tamanhos[row[5]] : row[5],
          d.setores ? d.setores[row[6]] : row[6],
          d.categorias ? d.categorias[row[7]] : row[7],
          publico,
          row[9] || ""
        );
      }

      allProducts = loaded;
      rebuildCatalogLookups();
      renderSectorQuickChips();
      return;
    }

    const responses = await Promise.all(CSV_FALLBACK_FILES.map((f) => fetch(encodeURI(f))));
    const valid = responses.filter((r) => r.ok);
    if (valid.length === 0) throw new Error("Nenhum arquivo de catálogo encontrado.");
    const texts = await Promise.all(valid.map((r) => r.text()));
    unifyRawTextsIntoCatalog(texts);
  }

  /**
   * ==========================================================================
   * 4. BUSCA INTELIGENTE + TOLERÂNCIA A ERROS (FUZZY / LEVENSHTEIN)
   * ==========================================================================
   */

  function levenshteinBounded(a, b, maxDist) {
    const lenA = a.length;
    const lenB = b.length;
    if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
    if (a === b) return 0;
    if (lenA > lenB) return levenshteinBounded(b, a, maxDist);

    const prev = new Uint16Array(lenA + 1);
    const curr = new Uint16Array(lenA + 1);
    for (let i = 0; i <= lenA; i++) prev[i] = i;

    for (let j = 1; j <= lenB; j++) {
      curr[0] = j;
      let rowMin = curr[0];
      const bChar = b.charCodeAt(j - 1);

      for (let i = 1; i <= lenA; i++) {
        const cost = a.charCodeAt(i - 1) === bChar ? 0 : 1;
        const del = prev[i] + 1;
        const ins = curr[i - 1] + 1;
        const sub = prev[i - 1] + cost;
        let val = del < ins ? del : ins;
        if (sub < val) val = sub;
        curr[i] = val;
        if (val < rowMin) rowMin = val;
      }

      if (rowMin > maxDist) return maxDist + 1;
      for (let i = 0; i <= lenA; i++) prev[i] = curr[i];
    }

    return prev[lenA];
  }

  function scoreTokenAgainstWord(token, word) {
    if (token === word) return 110;
    const tLen = token.length;
    const wLen = word.length;
    if (tLen <= 2) return 0;

    if (wLen > tLen && word.startsWith(token)) return 78;
    if (tLen >= 5 && wLen >= 4 && token.startsWith(word)) return 66;
    if (tLen >= 4 && wLen > tLen && word.indexOf(token) !== -1) return 60;

    if (wLen >= 3) {
      const maxDist = tLen <= 4 ? 1 : 2;
      if (token.charCodeAt(0) === word.charCodeAt(0) || (tLen >= 5 && word.slice(0, 2) === token.slice(0, 2))) {
        const dist = levenshteinBounded(token, word, maxDist);
        if (dist <= maxDist) {
          const maxLen = tLen > wLen ? tLen : wLen;
          if (1 - dist / maxLen >= 0.65) {
            return dist === 1 ? 52 : 44;
          }
        }
      }
    }
    return 0;
  }

  function evaluateProductRelevance(product, queryTokens, compactQuery, wordScoreCaches) {
    if (compactQuery.length >= 4) {
      if (product.codigoNorm === compactQuery || (product.ean && product.ean === compactQuery)) {
        return { matchedCount: queryTokens.length, score: 10000 };
      }
      if (product.codigoBase8 === compactQuery) {
        return { matchedCount: queryTokens.length, score: 9000 };
      }
      if (compactQuery.length === 6 && product.codigoBase6 === compactQuery) {
        return { matchedCount: queryTokens.length, score: 8800 };
      }
    }

    ensureProductIndexed(product);

    let matchedCount = 0;
    let totalScore = 0;

    for (let t = 0; t < queryTokens.length; t++) {
      const token = queryTokens[t];
      const memo = wordScoreCaches[t];
      let bestTokenScore = 0;

      if (product.codigoNorm === token) {
        bestTokenScore = 10000;
      } else if (token.length >= 4 && product.codigoBase8 === token) {
        bestTokenScore = 8500;
      } else if (token.length >= 4 && product.codigoNorm.startsWith(token)) {
        bestTokenScore = 2500;
      } else if (token.length >= 5 && product.codigoNorm.indexOf(token) !== -1) {
        bestTokenScore = 1200;
      }

      if (product.tamanhoNorm === token && 165 > bestTokenScore) {
        bestTokenScore = 165;
      }
      if ((product.corNorm === token || product.marcaNorm === token) && 160 > bestTokenScore) {
        bestTokenScore = 160;
      }

      if (bestTokenScore < 155) {
        const words = product.primaryWords;
        for (let w = 0; w < words.length; w++) {
          const word = words[w];
          let wScore = memo.get(word);
          if (wScore === undefined) {
            wScore = scoreTokenAgainstWord(token, word);
            memo.set(word, wScore);
          }
          if (wScore > 0) {
            let adjusted = wScore;
            if (wScore >= 110) {
              if (product.nomeWordsSet.has(word)) adjusted = 140;
              else if (product.corWordsSet.has(word)) adjusted = 135;
            }
            if (adjusted > bestTokenScore) bestTokenScore = adjusted;
          }
        }
      }

      if (bestTokenScore === 0 && token.length >= 4) {
        if (product.subtypeHints.has(token)) {
          bestTokenScore = 38;
        } else if (product.semanticSet.has(token)) {
          const isShirtQuery = token === "camiseta" || token === "camisa";
          const isOtherGarment =
            isShirtQuery &&
            /\b(legging|bermuda|short|sho|bra|calca|jaqueta)\b/.test(product.nomeNorm + " " + product.modeloNorm);
          bestTokenScore = isOtherGarment ? 12 : 28;
        } else {
          for (const syn of product.semanticSet) {
            if (scoreTokenAgainstWord(token, syn) >= 52) {
              bestTokenScore = 22;
              break;
            }
          }
        }
      }

      if (bestTokenScore > 0) {
        matchedCount++;
        totalScore += bestTokenScore;
      }
    }

    if (queryTokens.length >= 2 && matchedCount === queryTokens.length) {
      const joined = queryTokens.join(" ");
      if (product.nomeNorm.indexOf(joined) !== -1 || product.modeloNorm.indexOf(joined) !== -1) {
        totalScore += 45;
      }
    }

    return { matchedCount, score: totalScore };
  }

  /**
   * ==========================================================================
   * 5. FILTROS EM CASCATA (SETOR, PÚBLICO, CATEGORIA, MARCA, TAMANHO, COR)
   * ==========================================================================
   */

  const APPAREL_SIZE_ORDER = [
    "PP", "P", "P-M", "M", "G", "GG", "GGG", "XGG", "EX", "3GG", "4GG", "G1", "G2", "UNI", "UDE", "OFI",
  ];

  const PUBLICO_ORDER = ["Feminino", "Masculino", "Infantil", "Unissex"];

  function compareSizes(a, b) {
    const idxA = APPAREL_SIZE_ORDER.indexOf(a);
    const idxB = APPAREL_SIZE_ORDER.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;

    const numA = /^\d+(\.\d+)?$/.test(a) ? parseFloat(a) : NaN;
    const numB = /^\d+(\.\d+)?$/.test(b) ? parseFloat(b) : NaN;
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    if (!isNaN(numA)) return -1;
    if (!isNaN(numB)) return 1;

    return a.localeCompare(b, "pt-BR", { numeric: true });
  }

  function setFiltersDrawerOpen(open) {
    isFiltersDrawerOpen = Boolean(open);
    ignoreScrollUntil = Date.now() + 280;

    if (els.filtersDrawer) {
      els.filtersDrawer.classList.toggle("is-open", isFiltersDrawerOpen);
      els.filtersDrawer.setAttribute("aria-hidden", isFiltersDrawerOpen ? "false" : "true");
    }

    if (els.toggleFiltersBtn) {
      els.toggleFiltersBtn.classList.toggle("is-expanded", isFiltersDrawerOpen);
      els.toggleFiltersBtn.setAttribute("aria-expanded", isFiltersDrawerOpen ? "true" : "false");
    }
  }

  function renderSectorQuickChips() {
    if (!els.sectorQuickChips) return;
    const sectorOrder = [
      "VESTUARIO", "CALCADOS", "ACESSORIOS", "MEIAS",
      "ALIMENTOS", "EQUIPAMENTOS LEVES", "EQUIPAMENTOS PESADOS", "EMBALAGENS",
    ];
    const present = new Set();
    for (let i = 0; i < allProducts.length; i++) {
      if (allProducts[i].setor) present.add(allProducts[i].setor);
    }

    const sectors = Array.from(present).sort((a, b) => {
      const ia = sectorOrder.indexOf(a);
      const ib = sectorOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, "pt-BR");
    });

    els.sectorQuickChips.innerHTML = "";
    const frag = document.createDocumentFragment();

    const makeChip = (val, label) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sector-chip-btn" + (els.sectorFilter.value === val ? " active" : "");
      btn.dataset.sectorValue = val;
      btn.textContent = label;
      btn.addEventListener("click", function () {
        ignoreScrollUntil = Date.now() + 280;
        els.sectorFilter.value = els.sectorFilter.value === val ? "" : val;
        executeSearch(true);
      });
      return btn;
    };

    frag.appendChild(makeChip("", "Todos"));
    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      frag.appendChild(makeChip(s, SECTOR_SHORT_LABELS[s] || s));
    }
    els.sectorQuickChips.appendChild(frag);
  }

  function syncSectorChipsActiveState() {
    if (!els.sectorQuickChips) return;
    const cur = els.sectorFilter.value;
    const buttons = els.sectorQuickChips.children;
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      btn.classList.toggle("active", btn.dataset.sectorValue === cur);
    }
  }

  function rebuildSelectOptions(selectEl, defaultLabel, valuesSet, sortFn) {
    if (!selectEl) return;
    const currentValue = selectEl.value;
    if (currentValue) valuesSet.add(currentValue);

    const keys = Array.from(valuesSet).sort(sortFn);
    selectEl.innerHTML = "";

    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = defaultLabel;
    selectEl.appendChild(defaultOpt);

    const frag = document.createDocumentFragment();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = k;
      frag.appendChild(opt);
    }
    selectEl.appendChild(frag);
    selectEl.value = currentValue;
    selectEl.classList.toggle("active-filter", Boolean(currentValue));
  }

  function updateFacetedFilters() {
    const selSector = els.sectorFilter.value;
    const selPublico = els.publicoFilter ? els.publicoFilter.value : "";
    const selCategory = els.categoryFilter.value;
    const selBrand = els.brandFilter.value;
    const selSize = els.sizeFilter.value;
    const selColor = els.colorFilter.value;

    const sectorSet = new Set();
    const publicoSet = new Set();
    const categorySet = new Set();
    const brandSet = new Set();
    const sizeSet = new Set();
    const colorSet = new Set();

    for (let i = 0; i < allProducts.length; i++) {
      const p = allProducts[i];
      if (hideMarketplace && p.isMarketplace) continue;
      const okSector = !selSector || p.setor === selSector;
      const okPub = !selPublico || p.publico === selPublico;
      const okCat = !selCategory || p.categoria === selCategory;
      const okBrand = !selBrand || p.marca === selBrand;
      const okSize = !selSize || p.tamanho === selSize;
      const okColor = !selColor || p.cor === selColor;

      if (okPub && okCat && okBrand && okSize && okColor && p.setor) sectorSet.add(p.setor);
      if (okSector && okCat && okBrand && okSize && okColor && p.publico) publicoSet.add(p.publico);
      if (okSector && okPub && okBrand && okSize && okColor && p.categoria) categorySet.add(p.categoria);
      if (okSector && okPub && okCat && okSize && okColor && p.marca && p.marca !== "SEM MARCA") brandSet.add(p.marca);
      if (okSector && okPub && okCat && okBrand && okColor && p.tamanho && p.tamanho !== "-") sizeSet.add(p.tamanho);
      if (okSector && okPub && okCat && okBrand && okSize && p.cor && p.cor !== "-") colorSet.add(p.cor);
    }

    const alphaSort = (a, b) => a.localeCompare(b, "pt-BR", { numeric: true });
    const pubSort = (a, b) => {
      const ia = PUBLICO_ORDER.indexOf(a);
      const ib = PUBLICO_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      return alphaSort(a, b);
    };

    rebuildSelectOptions(els.sectorFilter, "Todos os setores", sectorSet, alphaSort);
    rebuildSelectOptions(els.publicoFilter, "Todos os públicos", publicoSet, pubSort);
    rebuildSelectOptions(els.categoryFilter, "Todas as categorias", categorySet, alphaSort);
    rebuildSelectOptions(els.brandFilter, "Todas as marcas", brandSet, alphaSort);
    rebuildSelectOptions(els.sizeFilter, "Todos os tamanhos", sizeSet, compareSizes);
    rebuildSelectOptions(els.colorFilter, "Todas as cores", colorSet, alphaSort);

    syncSectorChipsActiveState();
  }

  /**
   * Converte a lista de SKUs encontrados em entradas de exibição:
   * - Modo Grade ON: agrupa pelo radical de 8 dígitos (modelo+cor), trazendo toda a
   *   grade de tamanhos irmãos e deixando pré-selecionado o tamanho que bateu na busca!
   * - Modo Grade OFF: 1 card individual por SKU.
   */
  function buildDisplayEntries(matchedProducts) {
    if (!isGroupMode) {
      return matchedProducts.map((p) => ({
        variants: [p],
        matchedSet: new Set([p.codigo]),
        defaultVariant: p,
      }));
    }

    const groupsMap = new Map();
    const orderedGroups = [];

    for (let i = 0; i < matchedProducts.length; i++) {
      const p = matchedProducts[i];
      const key = p.codigoBase8;
      let grp = groupsMap.get(key);
      if (!grp) {
        const rawSiblings = siblingsByBase8.get(key) || [p];
        const allSiblings = hideMarketplace
          ? rawSiblings.filter((s) => !s.isMarketplace)
          : rawSiblings;
        grp = {
          variants: allSiblings.length ? allSiblings : [p],
          matchedSet: new Set([p.codigo]),
          defaultVariant: p, // O de maior relevância na busca já vem selecionado!
        };
        groupsMap.set(key, grp);
        orderedGroups.push(grp);
      } else {
        grp.matchedSet.add(p.codigo);
      }
    }

    return orderedGroups;
  }

  function executeSearch(shouldRefreshFacets) {
    if (shouldRefreshFacets) updateFacetedFilters();

    const rawQuery = els.searchInput.value || "";
    const selectedSector = els.sectorFilter.value;
    const selectedPublico = els.publicoFilter ? els.publicoFilter.value : "";
    const selectedCategory = els.categoryFilter.value;
    const selectedBrand = els.brandFilter.value;
    const selectedSize = els.sizeFilter.value;
    const selectedColor = els.colorFilter.value;

    const activeFilterLabels = [
      selectedSector ? SECTOR_SHORT_LABELS[selectedSector] || selectedSector : "",
      selectedPublico,
      selectedCategory,
      selectedBrand,
      selectedSize ? "Tam " + selectedSize : "",
      selectedColor,
    ].filter(Boolean);

    const hasAnyDropdown = activeFilterLabels.length > 0;
    const hasAnyQueryOrFilter = Boolean(rawQuery.trim()) || hasAnyDropdown;

    els.clearSearchBtn.hidden = rawQuery.length === 0;
    els.resetFiltersBtn.hidden = !hasAnyQueryOrFilter;

    if (els.activeFilterDot) els.activeFilterDot.hidden = !hasAnyDropdown;
    if (els.toggleFiltersBtn) els.toggleFiltersBtn.classList.toggle("has-active", hasAnyDropdown);

    const normQuery = normalizeText(rawQuery);
    const compactQuery = normQuery.replace(/\s+/g, "");
    const rawTokens = normQuery ? normQuery.split(" ").filter(Boolean) : [];
    const queryTokens = expandStoreSynonyms(rawTokens);
    const isEmbalagensMode = selectedSector === "EMBALAGENS" || selectedCategory === "Embalagens";

    // Sem texto na barra de pesquisa: se clicou em Embalagens, lista todas na hora!
    if (queryTokens.length === 0) {
      if (isEmbalagensMode) {
        const matchedProducts = allProducts
          .filter((p) => {
            if (!p.isEmbalagem) return false;
            if (hideMarketplace && p.isMarketplace) return false;
            if (selectedPublico && p.publico !== selectedPublico) return false;
            if (selectedBrand && p.marca !== selectedBrand) return false;
            if (selectedSize && p.tamanho !== selectedSize) return false;
            if (selectedColor && p.cor !== selectedColor) return false;
            return true;
          })
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

        displayEntries = buildDisplayEntries(matchedProducts);
        els.approxBadge.hidden = true;
        if (els.activeStatusBar) {
          els.activeStatusBar.hidden = false;
          els.activeFiltersSummary.textContent =
            "Embalagens (" + matchedProducts.length + (matchedProducts.length === 1 ? " item)" : " itens)");
        }
        renderInitialBatch();
        return;
      }

      displayEntries = [];
      renderedCount = 0;
      els.productsGrid.innerHTML = "";
      els.loadMoreWrap.hidden = true;
      els.approxBadge.hidden = true;
      if (els.homeHub) els.homeHub.hidden = false;
      els.emptyState.hidden = false;

      renderHomeHubLists();

      if (els.stateIconSearch) els.stateIconSearch.classList.add("state-icon-brand");
      if (els.quickSuggestions) els.quickSuggestions.hidden = false;

      if (hasAnyDropdown) {
        if (els.activeStatusBar) els.activeStatusBar.hidden = false;
        if (els.activeFiltersSummary) {
          els.activeFiltersSummary.textContent = "Filtros: " + activeFilterLabels.join(" • ");
        }
        els.emptyTitle.textContent = "Filtro selecionado! Agora pesquise na barra";
        els.emptyDesc.textContent =
          "Digite nome, modelo, cor, tamanho ou código acima para localizar os produtos.";
      } else {
        if (els.activeStatusBar) els.activeStatusBar.hidden = true;
        els.emptyTitle.textContent = "Comece digitando na barra acima";
        els.emptyDesc.textContent =
          "Digite nome, modelo, cor, tamanho ou código. Toque em ★ num card para fixar itens de balcão aqui!";
      }
      return;
    }

    const basePool = allProducts.filter((p) => {
      if (hideMarketplace && p.isMarketplace) return false;
      if (isEmbalagensMode ? !p.isEmbalagem : p.isEmbalagem) return false;
      if (selectedSector && p.setor !== selectedSector) return false;
      if (selectedPublico && p.publico !== selectedPublico) return false;
      if (selectedCategory && p.categoria !== selectedCategory) return false;
      if (selectedBrand && p.marca !== selectedBrand) return false;
      if (selectedSize && p.tamanho !== selectedSize) return false;
      if (selectedColor && p.cor !== selectedColor) return false;
      return true;
    });

    const wordScoreCaches = queryTokens.map(() => new Map());
    const exactAllTokenMatches = [];
    const partialTokenMatches = [];
    const minFallbackTokens = Math.max(1, queryTokens.length - 1);

    for (let i = 0; i < basePool.length; i++) {
      const product = basePool[i];
      const { matchedCount, score } = evaluateProductRelevance(
        product,
        queryTokens,
        compactQuery,
        wordScoreCaches
      );

      if (matchedCount === queryTokens.length) {
        exactAllTokenMatches.push({ product, matchedCount, score });
      } else if (queryTokens.length >= 2 && matchedCount >= minFallbackTokens) {
        partialTokenMatches.push({ product, matchedCount, score });
      }
    }

    let chosenResults = exactAllTokenMatches;
    let isApproximate = false;

    if (chosenResults.length === 0 && partialTokenMatches.length > 0) {
      chosenResults = partialTokenMatches;
      isApproximate = true;
    }

    chosenResults.sort((a, b) => {
      if (b.matchedCount !== a.matchedCount) return b.matchedCount - a.matchedCount;
      if (b.score !== a.score) return b.score - a.score;
      return a.product.nome.localeCompare(b.product.nome, "pt-BR");
    });

    const matchedProducts = chosenResults.map((entry) => entry.product);
    displayEntries = buildDisplayEntries(matchedProducts);
    els.approxBadge.hidden = !isApproximate;

    if (els.activeStatusBar) {
      if (hasAnyDropdown || isApproximate) {
        els.activeStatusBar.hidden = false;
        els.activeFiltersSummary.textContent = hasAnyDropdown
          ? "Filtros: " + activeFilterLabels.join(" • ")
          : "Exibindo correspondências próximas";
      } else {
        els.activeStatusBar.hidden = true;
      }
    }

    renderInitialBatch();
  }

  /**
   * ==========================================================================
   * 6. IMAGEM PADRÃO CENTAURO — 5 TENTATIVAS DE SKU + CACHE EM MEMÓRIA
   * ==========================================================================
   */

  function getCentauroCandidateUrls(codigo) {
    const sku = String(codigo || "").trim();
    if (!sku) return [];

    let rawAttempts;
    if (sku.length === 8) {
      rawAttempts = [sku];
    } else if (sku.length === 6) {
      // Para códigos de 6 dígitos (referência do modelo sem cor), testa o código puro
      // seguido dos sufixos de cor mais frequentes do padrão Centauro (02=Preto, 31=Preto/Branco, 01=Branco, 05=Marinho...)
      rawAttempts = [
        sku,
        sku + "02",
        sku + "31",
        sku + "01",
        sku + "05",
        sku + "51",
        sku + "07",
        sku + "04",
        sku + "12",
      ];
    } else {
      rawAttempts = [
        sku,
        sku.length > 4 ? sku.slice(0, -4) : "",
        sku.length > 3 ? sku.slice(0, -3) : "",
        sku.length > 2 ? sku.slice(0, -2) : "",
        sku.length > 1 ? sku.slice(0, -1) : "",
      ];
    }

    const seen = new Set();
    const urls = [];
    for (let i = 0; i < rawAttempts.length; i++) {
      const candidate = rawAttempts[i];
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate);
        urls.push(CENTAURO_IMG_BASE + encodeURIComponent(candidate) + ".jpg");
      }
    }
    return urls;
  }

  function applyNoImagePlaceholder(imageBox) {
    imageBox.classList.remove("is-loading");
    imageBox.classList.add("no-image");
    const qrHint = imageBox.querySelector(".qr-hover-badge");
    imageBox.innerHTML = "";

    const placeholder = document.createElement("div");
    placeholder.className = "no-image-placeholder";
    placeholder.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>' +
      '<circle cx="8.5" cy="8.5" r="1.5"></circle>' +
      '<polyline points="21 15 16 10 5 21"></polyline>' +
      '<line x1="3" y1="3" x2="21" y2="21"></line>' +
      "</svg>" +
      "<span>sem imagem</span>";
    imageBox.appendChild(placeholder);
    if (qrHint) imageBox.appendChild(qrHint);
  }

  function attachCentauroImageWithFallback(imageBox, product, isAboveFold) {
    const codigo = product.codigo;
    const cachedValue = imageCache[codigo];

    if (cachedValue === "__NO_IMAGE__") {
      applyNoImagePlaceholder(imageBox);
      return;
    }

    const img = document.createElement("img");
    img.setAttribute("referrerpolicy", "no-referrer");
    img.referrerPolicy = "no-referrer";
    img.loading = isAboveFold ? "eager" : "lazy";
    if (isAboveFold) img.setAttribute("fetchpriority", "high");
    img.decoding = "async";
    img.alt = product.nome + " - " + codigo;
    img.className = "card-img img-hidden";

    const refNode = imageBox.querySelector(".qr-hover-badge") || null;

    if (cachedValue) {
      img.onload = function () {
        imageBox.classList.remove("is-loading");
        img.classList.remove("img-hidden");
      };
      img.onerror = function () {
        delete imageCache[codigo];
        applyNoImagePlaceholder(imageBox);
      };
      img.src = cachedValue;
      imageBox.insertBefore(img, refNode);
      return;
    }

    const candidateUrls = getCentauroCandidateUrls(codigo);
    if (candidateUrls.length === 0) {
      imageCache[codigo] = "__NO_IMAGE__";
      applyNoImagePlaceholder(imageBox);
      return;
    }

    let attemptIndex = 0;

    img.onload = function () {
      imageCache[codigo] = candidateUrls[attemptIndex];
      imageBox.classList.remove("is-loading");
      img.classList.remove("img-hidden");
    };

    img.onerror = function () {
      attemptIndex++;
      if (attemptIndex < candidateUrls.length) {
        img.src = candidateUrls[attemptIndex];
      } else {
        imageCache[codigo] = "__NO_IMAGE__";
        applyNoImagePlaceholder(imageBox);
      }
    };

    img.src = candidateUrls[0];
    imageBox.insertBefore(img, refNode);
  }

  /**
   * ==========================================================================
   * 7. MODAL DE QR CODE + REGISTRO DE ÚLTIMOS CONSULTADOS
   * ==========================================================================
   */

  function syncModalPinState() {
    if (!els.qrModalPinBtn || !activeQrProduct) return;
    const pinned = isSkuPinned(activeQrProduct.codigo);
    els.qrModalPinBtn.classList.toggle("is-pinned", pinned);
    els.qrModalPinBtn.textContent = pinned ? "★" : "☆";
  }

  function setQrZoom(nextScale) {
    const clamped = Math.min(2.2, Math.max(0.55, Math.round(nextScale * 100) / 100));
    qrZoomScale = clamped;
    if (els.qrCanvasBox) {
      els.qrCanvasBox.style.setProperty("--qr-zoom", String(clamped));
    }
    const cardEl = els.qrModal ? els.qrModal.querySelector(".qr-modal-card") : null;
    if (cardEl) {
      cardEl.classList.toggle("is-qr-zoomed", clamped > 1.05);
    }
    const pct = Math.round(clamped * 100);
    if (els.qrZoomLabel) {
      els.qrZoomLabel.textContent =
        pct === 100 ? "Scroll ou pinça p/ zoom (100%)" : "Zoom do QR: " + pct + "%";
    }
    if (els.qrZoomResetBtn) {
      els.qrZoomResetBtn.hidden = pct === 100;
    }
  }

  function renderQrModalVariants(product) {
    if (!els.qrModalVariants) return;

    // 1. Cores disponíveis no mesmo modelo (base 6 dígitos)
    let colorEntries = [];
    if (product.codigoBase6 && product.codigoBase6.length === 6) {
      const allSameModel = siblingsByBase6.get(product.codigoBase6) || [];
      const byBase8 = new Map();
      for (let i = 0; i < allSameModel.length; i++) {
        const item = allSameModel[i];
        if (!byBase8.has(item.codigoBase8)) {
          byBase8.set(item.codigoBase8, item);
        }
      }
      if (byBase8.size > 1) {
        colorEntries = Array.from(byBase8.entries()).map(([base8, sample]) => ({
          base8,
          label: sample.cor && sample.cor !== "-" ? sample.cor : base8.slice(6) || sample.codigo,
        }));
        colorEntries.sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
      }
    }

    // 2. Tamanhos disponíveis na cor atual (base 8 dígitos)
    const sizeVariants = siblingsByBase8.get(product.codigoBase8) || [product];
    const hasColors = colorEntries.length > 1;
    const hasSizes = sizeVariants.length > 1;

    els.qrModalVariants.hidden = !hasColors && !hasSizes;

    if (els.qrModalColorsRow && els.qrModalColorsList) {
      els.qrModalColorsRow.hidden = !hasColors;
      els.qrModalColorsList.innerHTML = "";
      if (hasColors) {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < colorEntries.length; i++) {
          const entry = colorEntries[i];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "qr-variant-chip" + (entry.base8 === product.codigoBase8 ? " is-selected" : "");
          btn.textContent = entry.label;
          btn.addEventListener("click", function () {
            const targetGroup = siblingsByBase8.get(entry.base8) || [];
            const sameSizeMatch = targetGroup.find((v) => v.tamanho === product.tamanho);
            const nextProd = sameSizeMatch || targetGroup[0];
            if (nextProd) openQrModalForProduct(nextProd, true);
          });
          frag.appendChild(btn);
        }
        els.qrModalColorsList.appendChild(frag);
      }
    }

    if (els.qrModalSizesRow && els.qrModalSizesList) {
      els.qrModalSizesRow.hidden = !hasSizes;
      els.qrModalSizesList.innerHTML = "";
      if (hasSizes) {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < sizeVariants.length; i++) {
          const v = sizeVariants[i];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "qr-variant-chip" + (v.codigo === product.codigo ? " is-selected" : "");
          btn.textContent = v.tamanho;
          btn.title = "Tam " + v.tamanho + " (" + v.codigo + ")";
          btn.addEventListener("click", function () {
            openQrModalForProduct(v, true);
          });
          frag.appendChild(btn);
        }
        els.qrModalSizesList.appendChild(frag);
      }
    }
  }

  async function requestScreenWakeLock() {
    if (!("wakeLock" in navigator) || !navigator.wakeLock) return;
    try {
      if (screenWakeLock) return;
      screenWakeLock = await navigator.wakeLock.request("screen");
      screenWakeLock.addEventListener("release", function () {
        screenWakeLock = null;
      });
    } catch (_e) {
      screenWakeLock = null;
    }
  }

  function releaseScreenWakeLock() {
    if (!screenWakeLock) return;
    try {
      screenWakeLock.release();
    } catch (_e) {}
    screenWakeLock = null;
  }

  function renderModalPhoto(product) {
    if (!els.modalPhotoBox || !product) return;
    els.modalPhotoBox.innerHTML = "";
    els.modalPhotoBox.classList.remove("no-image");
    els.modalPhotoBox.classList.add("is-loading");
    attachCentauroImageWithFallback(els.modalPhotoBox, product, true);
  }

  function setModalViewTab(tab) {
    activeModalTab = tab === "photo" ? "photo" : tab === "barcode" ? "barcode" : "qr";
    const isQr = activeModalTab === "qr";
    const isBarcode = activeModalTab === "barcode";
    const isPhoto = activeModalTab === "photo";
    if (els.modalTabQr) {
      els.modalTabQr.classList.toggle("is-active", isQr);
      els.modalTabQr.setAttribute("aria-selected", isQr ? "true" : "false");
    }
    if (els.modalTabBarcode) {
      els.modalTabBarcode.classList.toggle("is-active", isBarcode);
      els.modalTabBarcode.setAttribute("aria-selected", isBarcode ? "true" : "false");
    }
    if (els.modalTabPhoto) {
      els.modalTabPhoto.classList.toggle("is-active", isPhoto);
      els.modalTabPhoto.setAttribute("aria-selected", isPhoto ? "true" : "false");
    }
    if (els.modalQrPanel) els.modalQrPanel.hidden = !isQr;
    if (els.modalBarcodePanel) els.modalBarcodePanel.hidden = !isBarcode;
    if (els.modalPhotoPanel) els.modalPhotoPanel.hidden = !isPhoto;
    if (isPhoto && activeQrProduct) {
      renderModalPhoto(activeQrProduct);
    }
  }

  function openQrModalForProduct(product, preserveZoom, initialTab) {
    if (!els.qrModal || !window.QRCodeGenerator) return;
    const wasHidden = els.qrModal.hidden;
    activeQrProduct = product;
    recordRecentSku(product.codigo);
    if (els.searchInput && els.searchInput.value.trim().length >= 2) {
      recordRecentSearch(els.searchInput.value);
    }

    els.qrCanvasBox.innerHTML = window.QRCodeGenerator.toSVGString(product.codigo, 4);
    if (els.barcodeCanvasBox && window.BarcodeGenerator) {
      try {
        els.barcodeCanvasBox.innerHTML = window.BarcodeGenerator.toSVGString(product.codigo, {
          format: "code128",
          height: 76,
          moduleWidth: 2,
          fontSize: 15,
        });
      } catch (_e) {
        els.barcodeCanvasBox.innerHTML = "";
      }
    }
    if (els.modalBarcodePrintLink) {
      const lbl = product.nome + (product.tamanho ? " (" + product.tamanho + ")" : "");
      els.modalBarcodePrintLink.href =
        "./gerador.html?code=" +
        encodeURIComponent(product.codigo) +
        "&label=" +
        encodeURIComponent(lbl);
    }
    if (!preserveZoom) setQrZoom(1);
    els.qrModalSkuCode.textContent = product.codigo;
    els.qrModalTitle.textContent = product.nome;
    els.qrModalMeta.textContent =
      (product.publico !== "Unissex" ? product.publico.toUpperCase() + " • " : "") +
      "Mod: " +
      product.modelo +
      " • " +
      product.cor +
      " • Tam: " +
      product.tamanho;

    els.qrModalSkuBtn.classList.remove("copied");
    const hint = els.qrModalSkuBtn.querySelector(".sku-action-hint");
    if (hint) hint.textContent = "Copiar";
    if (els.qrCentauroLink) {
      const ref6 = String(product.codigo || "").trim().slice(0, 6);
      if (ref6) {
        els.qrCentauroLink.href = "https://www.centauro.com.br/" + encodeURIComponent(ref6);
        els.qrCentauroLink.hidden = false;
      } else {
        els.qrCentauroLink.hidden = true;
      }
    }
    renderQrModalVariants(product);
    syncModalPinState();

    const targetTab = initialTab || (preserveZoom ? activeModalTab : "qr");
    setModalViewTab(targetTab);

    els.qrModal.hidden = false;
    document.body.classList.add("modal-open");
    requestScreenWakeLock();

    if (wasHidden && typeof window.history !== "undefined" && typeof window.history.pushState === "function") {
      try {
        window.history.pushState({ buscaSkuModal: true }, "");
        modalHistoryPushed = true;
      } catch (_e) {
        modalHistoryPushed = false;
      }
    }
  }

  function closeQrModal(fromPopState) {
    if (!els.qrModal || els.qrModal.hidden) return;
    els.qrModal.hidden = true;
    activeQrProduct = null;
    document.body.classList.remove("modal-open");
    releaseScreenWakeLock();

    if (!fromPopState && modalHistoryPushed) {
      modalHistoryPushed = false;
      try {
        window.history.back();
      } catch (_e) {}
    } else {
      modalHistoryPushed = false;
    }

    if ((els.searchInput.value || "").trim() === "") {
      renderHomeHubLists();
    }
  }

  function buildActiveQrCanvas() {
    if (!activeQrProduct || !window.QRCodeGenerator) return null;
    const matrix = window.QRCodeGenerator.generateMatrix(activeQrProduct.codigo);
    const n = matrix.length;
    const quiet = 4;
    const scale = 14;
    const qrSide = (n + quiet * 2) * scale;
    const footerHeight = 96;

    const canvas = document.createElement("canvas");
    canvas.width = qrSide;
    canvas.height = qrSide + footerHeight;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#000000";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 28px monospace";
    ctx.textAlign = "center";
    ctx.fillText(activeQrProduct.codigo, canvas.width / 2, qrSide + 32);

    ctx.fillStyle = "#4b5563";
    ctx.font = "600 15px sans-serif";
    const shortName =
      activeQrProduct.nome.length > 34
        ? activeQrProduct.nome.slice(0, 31) + "..."
        : activeQrProduct.nome;
    ctx.fillText(
      shortName + " (" + activeQrProduct.tamanho + ")",
      canvas.width / 2,
      qrSide + 64
    );

    return canvas;
  }

  function buildActiveBarcodeCanvas() {
    if (!activeQrProduct || !window.BarcodeGenerator) return null;
    const canvas = document.createElement("canvas");
    const lbl = activeQrProduct.nome + (activeQrProduct.tamanho ? " (" + activeQrProduct.tamanho + ")" : "");
    window.BarcodeGenerator.drawToCanvas(canvas, activeQrProduct.codigo, {
      format: "code128",
      label: lbl,
      scale: 4,
      height: 150,
      fontSize: 28,
    });
    return canvas;
  }

  function downloadActiveQrPng() {
    const isBar = activeModalTab === "barcode";
    const canvas = isBar ? buildActiveBarcodeCanvas() : buildActiveQrCanvas();
    if (!canvas || !activeQrProduct) return;
    const link = document.createElement("a");
    link.download = (isBar ? "BARRAS-" : "QR-") + activeQrProduct.codigo + ".png";
    link.href = canvas.toDataURL("image/png");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  async function shareActiveQrProduct() {
    if (!activeQrProduct) return;
    const isBar = activeModalTab === "barcode";
    const shareText =
      activeQrProduct.nome +
      "\nSKU: " +
      activeQrProduct.codigo +
      " | Cor: " +
      activeQrProduct.cor +
      " | Tam: " +
      activeQrProduct.tamanho;

    if (navigator.share) {
      try {
        const canvas = isBar ? buildActiveBarcodeCanvas() : buildActiveQrCanvas();
        if (canvas && typeof canvas.toBlob === "function") {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
          if (blob && typeof File !== "undefined") {
            const file = new File(
              [blob],
              (isBar ? "BARRAS-" : "QR-") + activeQrProduct.codigo + ".png",
              { type: "image/png" }
            );
            if (!navigator.canShare || navigator.canShare({ files: [file] })) {
              await navigator.share({
                title: "BuscaSKU — " + activeQrProduct.codigo,
                text: shareText,
                files: [file],
              });
              return;
            }
          }
        }
        await navigator.share({
          title: "BuscaSKU — " + activeQrProduct.codigo,
          text: shareText,
        });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }

    // Fallback: copia resumo formatado para colar no WhatsApp
    copySkuToClipboard(shareText, null);
    showToast("Resumo do produto copiado p/ colar no WhatsApp!");
  }

  /**
   * ==========================================================================
   * 8. RENDERIZAÇÃO DE CARDS (MODO GRADE + TAGS DE PÚBLICO + PIN ★) E HUB INICIAL
   * ==========================================================================
   */

  function showToast(htmlMessage) {
    if (!els.copyToast) return;
    els.copyToast.innerHTML = htmlMessage;
    els.copyToast.classList.add("visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.copyToast.classList.remove("visible");
    }, 1800);
  }

  async function copySkuToClipboard(codigo, btnEl) {
    recordRecentSku(codigo);
    if (els.searchInput && els.searchInput.value.trim().length >= 2) {
      recordRecentSearch(els.searchInput.value);
    }
    let copiedOk = false;

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(codigo);
        copiedOk = true;
      } catch (_e) {
        copiedOk = false;
      }
    }

    if (!copiedOk) {
      const tempArea = document.createElement("textarea");
      tempArea.value = codigo;
      tempArea.setAttribute("readonly", "");
      tempArea.style.position = "fixed";
      tempArea.style.opacity = "0";
      tempArea.style.pointerEvents = "none";
      document.body.appendChild(tempArea);
      tempArea.select();
      try {
        document.execCommand("copy");
      } catch (_err) {
        // Ignorado
      }
      document.body.removeChild(tempArea);
    }

    if (navigator && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(20);
      } catch (_v) {
        // Ignorado
      }
    }

    const hintEl = btnEl ? btnEl.querySelector(".sku-action-hint") : null;
    const originalHint = hintEl ? hintEl.dataset.defaultLabel || "Copiar" : "";
    if (btnEl) {
      btnEl.classList.remove("is-pulsing");
      void btnEl.offsetWidth;
      btnEl.classList.add("copied", "is-pulsing");
    }
    if (hintEl) hintEl.textContent = "✓ Copiado";

    if (btnEl) {
      if (btnEl._copyResetTimer) clearTimeout(btnEl._copyResetTimer);
      btnEl._copyResetTimer = setTimeout(() => {
        btnEl.classList.remove("copied", "is-pulsing");
        if (hintEl) hintEl.textContent = originalHint;
      }, 1500);
    }

    showToast("Código <strong>" + escapeHtml(codigo) + "</strong> copiado!");
  }

  function triggerStarPop(starEl) {
    if (!starEl) return;
    starEl.classList.remove("is-popping");
    void starEl.offsetWidth;
    starEl.classList.add("is-popping");
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderHomeMiniCard(product) {
    const row = document.createElement("div");
    row.className = "hub-mini-card";

    const thumb = document.createElement("div");
    thumb.className = "hub-mini-thumb card-image-box is-loading";
    thumb.title = "Toque na foto para abrir o QR Code";
    attachCentauroImageWithFallback(thumb, product, false);
    thumb.addEventListener("click", function () {
      openQrModalForProduct(product);
    });

    const info = document.createElement("div");
    info.className = "hub-mini-info";
    info.innerHTML =
      '<div class="hub-mini-name">' +
      escapeHtml(product.nome) +
      "</div>" +
      '<div class="hub-mini-meta">' +
      (product.publico !== "Unissex" ? escapeHtml(product.publico) + " • " : "") +
      escapeHtml(product.cor) +
      " • Tam: " +
      escapeHtml(product.tamanho) +
      "</div>";

    const actions = document.createElement("div");
    actions.className = "hub-mini-actions";

    const skuBtn = document.createElement("button");
    skuBtn.type = "button";
    skuBtn.className = "hub-sku-btn";
    skuBtn.textContent = product.codigo;
    skuBtn.title = "Toque para copiar o SKU";
    skuBtn.addEventListener("click", function () {
      copySkuToClipboard(product.codigo, skuBtn);
      setTimeout(renderHomeHubLists, 650);
    });

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    const pinned = isSkuPinned(product.codigo);
    pinBtn.className = "hub-pin-btn" + (pinned ? " is-pinned" : "");
    pinBtn.textContent = pinned ? "★" : "☆";
    pinBtn.title = pinned ? "Remover dos fixados" : "Fixar no balcão";
    pinBtn.addEventListener("click", function () {
      const nowPinned = togglePinSku(product.codigo);
      showToast(nowPinned ? "Fixado nos Itens de Balcão ★" : "Removido dos Fixados");
    });

    actions.appendChild(skuBtn);
    actions.appendChild(pinBtn);

    const contentCol = document.createElement("div");
    contentCol.className = "hub-mini-body";
    contentCol.appendChild(info);
    contentCol.appendChild(actions);

    row.appendChild(thumb);
    row.appendChild(contentCol);
    return row;
  }

  function renderHomeHubLists() {
    if (!els.pinnedSection || !els.recentSection || productBySku.size === 0) return;

    // 1. Fixados (Itens de Balcão) com entrada suave em cascata
    const validPinned = pinnedSkus.map((s) => productBySku.get(s)).filter(Boolean);
    els.pinnedSection.hidden = validPinned.length === 0;
    els.pinnedList.innerHTML = "";
    if (validPinned.length > 0) {
      const f = document.createDocumentFragment();
      for (let i = 0; i < validPinned.length; i++) {
        const card = renderHomeMiniCard(validPinned[i]);
        card.style.setProperty("--stagger-delay", Math.min(i, 8) * 35 + "ms");
        f.appendChild(card);
      }
      els.pinnedList.appendChild(f);
    }

    // 2. Últimos Consultados com entrada suave em cascata
    const pinnedSet = new Set(pinnedSkus);
    const validRecent = recentSkus
      .filter((s) => !pinnedSet.has(s))
      .map((s) => productBySku.get(s))
      .filter(Boolean)
      .slice(0, MAX_RECENT_ITEMS);

    els.recentSection.hidden = validRecent.length === 0;
    els.recentList.innerHTML = "";
    if (validRecent.length > 0) {
      const f = document.createDocumentFragment();
      for (let i = 0; i < validRecent.length; i++) {
        const card = renderHomeMiniCard(validRecent[i]);
        card.style.setProperty("--stagger-delay", Math.min(i, 8) * 35 + "ms");
        f.appendChild(card);
      }
      els.recentList.appendChild(f);
    }
  }

  function createProductCard(entry, isAboveFold) {
    let currentVariant = entry.defaultVariant;
    const variants = entry.variants;

    const article = document.createElement("article");
    article.className = "product-card";

    // Bloco Superior: Foto limpa à esquerda (no mobile) + Infos espaçosas à direita
    const topSection = document.createElement("div");
    topSection.className = "card-top-section";

    const imageBox = document.createElement("div");
    imageBox.className = "card-image-box is-loading";
    imageBox.tabIndex = 0;
    imageBox.setAttribute("role", "button");
    imageBox.title = "Toque na foto para exibir o QR Code";

    const qrBadge = document.createElement("span");
    qrBadge.className = "qr-hover-badge";
    qrBadge.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="3" y="3" width="7" height="7"></rect>' +
      '<rect x="14" y="3" width="7" height="7"></rect>' +
      '<rect x="3" y="14" width="7" height="7"></rect>' +
      '<rect x="14" y="14" width="3" height="3"></rect>' +
      '<line x1="21" y1="14" x2="21" y2="14.01"></line>' +
      '<line x1="21" y1="21" x2="21" y2="21.01"></line>' +
      '<line x1="14" y1="21" x2="17" y2="21"></line>' +
      "</svg>" +
      "<span>QR</span>";
    imageBox.appendChild(qrBadge);

    attachCentauroImageWithFallback(imageBox, currentVariant, isAboveFold);

    imageBox.addEventListener("click", function () {
      openQrModalForProduct(currentVariant);
    });
    imageBox.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openQrModalForProduct(currentVariant);
      }
    });

    // Coluna de informações ao lado da imagem (no mobile) / abaixo da imagem (no desktop)
    const infoCol = document.createElement("div");
    infoCol.className = "card-info-col";

    // Linha de tags + Botão Estrela (Fixar) alinhado à direita sem apertar o SKU!
    const metaTopRow = document.createElement("div");
    metaTopRow.className = "card-meta-top-row";

    const badgesWrap = document.createElement("div");
    badgesWrap.className = "card-badges-wrap";

    if (currentVariant.publico && currentVariant.publico !== "Unissex") {
      const pubBadge = document.createElement("span");
      pubBadge.className = "publico-tag is-" + currentVariant.publico.toLowerCase();
      pubBadge.textContent = currentVariant.publico;
      badgesWrap.appendChild(pubBadge);
    }

    if (currentVariant.categoria || currentVariant.setor) {
      const catTag = document.createElement("span");
      catTag.className = "category-inline-tag";
      catTag.textContent = currentVariant.categoria || currentVariant.setor;
      badgesWrap.appendChild(catTag);
    }

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "card-pin-btn";

    function refreshPinVisual() {
      const pinned = isSkuPinned(currentVariant.codigo);
      pinBtn.classList.toggle("is-pinned", pinned);
      pinBtn.textContent = pinned ? "★" : "☆";
      pinBtn.title = pinned ? "Remover dos fixados" : "Fixar nos itens de balcão";
    }
    refreshPinVisual();

    pinBtn.addEventListener("click", function () {
      const nowPinned = togglePinSku(currentVariant.codigo);
      refreshPinVisual();
      if (nowPinned) triggerStarPop(pinBtn);
      showToast(nowPinned ? "Fixado nos Itens de Balcão ★" : "Removido dos Fixados");
    });

    metaTopRow.appendChild(badgesWrap);
    metaTopRow.appendChild(pinBtn);

    const titleEl = document.createElement("h2");
    titleEl.className = "product-name";
    titleEl.textContent = currentVariant.nome;

    const detailsList = document.createElement("div");
    detailsList.className = "card-details-lines";
    detailsList.innerHTML =
      '<div class="detail-line"><span class="detail-label">Modelo:</span> <span class="detail-value">' +
      escapeHtml(currentVariant.modelo) +
      "</span></div>" +
      '<div class="detail-line"><span class="detail-label">Cor:</span> <span class="detail-value">' +
      escapeHtml(currentVariant.cor) +
      "</span></div>";

    infoCol.appendChild(metaTopRow);
    infoCol.appendChild(titleEl);
    infoCol.appendChild(detailsList);

    // Indicador rápido de outras cores do mesmo modelo (base 6 dígitos)
    if (currentVariant.codigoBase6 && currentVariant.codigoBase6.length === 6) {
      const sameModel = siblingsByBase6.get(currentVariant.codigoBase6) || [];
      const distinctColors = new Set();
      for (let c = 0; c < sameModel.length; c++) {
        distinctColors.add(sameModel[c].codigoBase8);
      }
      if (distinctColors.size > 1) {
        const extraCount = distinctColors.size - 1;
        const colorsBtn = document.createElement("button");
        colorsBtn.type = "button";
        colorsBtn.className = "card-colors-btn";
        colorsBtn.title = "Ver outras cores disponíveis deste modelo";
        colorsBtn.innerHTML =
          '<span class="card-colors-dots" aria-hidden="true"><i></i><i></i><i></i></span>' +
          "<span>+" +
          extraCount +
          (extraCount === 1 ? " cor" : " cores") +
          "</span>";
        colorsBtn.addEventListener("click", function () {
          openQrModalForProduct(currentVariant, false, "photo");
        });
        infoCol.appendChild(colorsBtn);
      }
    }

    topSection.appendChild(imageBox);
    topSection.appendChild(infoCol);

    // Bloco Inferior largura total: Botões confortáveis de Tamanho + Barra grande do SKU
    const bottomSection = document.createElement("div");
    bottomSection.className = "card-bottom-section";

    const skuBtn = document.createElement("button");
    skuBtn.type = "button";
    skuBtn.className = "sku-copy-btn";
    const skuValueEl = document.createElement("span");
    skuValueEl.className = "sku-value";
    skuValueEl.textContent = currentVariant.codigo;

    const isRef6 = currentVariant.codigo.length === 6;
    skuBtn.innerHTML =
      '<span class="sku-code-wrap"><span class="sku-label-tiny">' +
      (isRef6 ? "Ref. Modelo (6 díg.)" : "Código / SKU") +
      "</span></span>" +
      '<span class="sku-action-hint" data-default-label="Copiar">Copiar</span>';
    skuBtn.querySelector(".sku-code-wrap").appendChild(skuValueEl);

    skuBtn.addEventListener("click", function () {
      copySkuToClipboard(currentVariant.codigo, skuBtn);
    });

    if (variants.length > 1) {
      const gradeRow = document.createElement("div");
      gradeRow.className = "size-grade-row";

      const gradeLabel = document.createElement("span");
      gradeLabel.className = "size-grade-label";
      gradeLabel.textContent = "Tamanhos:";
      gradeRow.appendChild(gradeLabel);

      const gradeWrap = document.createElement("div");
      gradeWrap.className = "size-grade-selector";

      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        const sBtn = document.createElement("button");
        sBtn.type = "button";
        const isSelected = v.codigo === currentVariant.codigo;
        const isMatched = entry.matchedSet.has(v.codigo);
        sBtn.className =
          "size-grade-btn" +
          (isSelected ? " is-selected" : "") +
          (!isMatched ? " is-dimmed" : "");
        sBtn.textContent = v.tamanho;
        sBtn.title = "Tam " + v.tamanho + " (" + v.codigo + ")";

        sBtn.addEventListener("click", function () {
          currentVariant = v;
          skuValueEl.textContent = v.codigo;
          titleEl.textContent = v.nome;
          refreshPinVisual();
          const allBtns = gradeWrap.children;
          for (let b = 0; b < allBtns.length; b++) {
            allBtns[b].classList.remove("is-selected");
          }
          sBtn.classList.add("is-selected");
        });

        gradeWrap.appendChild(sBtn);
      }

      gradeRow.appendChild(gradeWrap);
      bottomSection.appendChild(gradeRow);
    } else {
      const singleSizeRow = document.createElement("div");
      singleSizeRow.className = "single-size-row";
      singleSizeRow.innerHTML =
        '<span class="size-grade-label">Tamanho:</span>' +
        '<span class="size-pill">' +
        escapeHtml(currentVariant.tamanho) +
        "</span>";
      bottomSection.appendChild(singleSizeRow);
    }

    bottomSection.appendChild(skuBtn);

    article.appendChild(topSection);
    article.appendChild(bottomSection);
    return article;
  }

  function renderInitialBatch() {
    const total = displayEntries.length;
    els.productsGrid.innerHTML = "";
    renderedCount = 0;

    if (total === 0) {
      if (els.homeHub) els.homeHub.hidden = false;
      if (els.pinnedSection) els.pinnedSection.hidden = true;
      if (els.recentSection) els.recentSection.hidden = true;
      els.emptyState.hidden = false;
      els.loadMoreWrap.hidden = true;
      if (els.stateIconSearch) els.stateIconSearch.classList.remove("state-icon-brand");
      if (els.quickSuggestions) els.quickSuggestions.hidden = true;
      els.emptyTitle.textContent = "Nenhum produto encontrado";
      els.emptyDesc.textContent =
        "Tente usar menos palavras, ajustar os filtros ou buscar por parte do modelo ou código.";
      return;
    }

    if (els.homeHub) els.homeHub.hidden = true;
    els.emptyState.hidden = true;
    renderNextBatch();
  }

  function renderNextBatch() {
    if (renderedCount >= displayEntries.length) {
      els.loadMoreWrap.hidden = true;
      return;
    }

    const batchSize = getBatchSize();
    const fragment = document.createDocumentFragment();
    const limit = Math.min(renderedCount + batchSize, displayEntries.length);

    for (let i = renderedCount; i < limit; i++) {
      const card = createProductCard(displayEntries[i], i < 4);
      const batchIndex = i - renderedCount;
      card.style.setProperty("--card-i", String(Math.min(batchIndex, 8)));
      fragment.appendChild(card);
    }

    els.productsGrid.appendChild(fragment);
    renderedCount = limit;

    els.loadMoreWrap.hidden = renderedCount >= displayEntries.length;
  }

  function resetAllFiltersAndSearch() {
    els.searchInput.value = "";
    els.sectorFilter.value = "";
    if (els.publicoFilter) els.publicoFilter.value = "";
    els.categoryFilter.value = "";
    els.brandFilter.value = "";
    els.sizeFilter.value = "";
    els.colorFilter.value = "";
    if (debounceTimer) clearTimeout(debounceTimer);
    executeSearch(true);
  }

  function setupEventListeners() {
    if (typeof window.matchMedia === "function" && window.matchMedia("(min-width: 860px)").matches) {
      els.searchInput.focus();
    }

    // Clicar no logo ou nome BUSCASKU volta para o início do site
    if (els.brandHomeLink) {
      els.brandHomeLink.addEventListener("click", function (ev) {
        ev.preventDefault();
        if (els.qrModal && !els.qrModal.hidden) closeQrModal();
        if (isFiltersDrawerOpen) setFiltersDrawerOpen(false);
        resetAllFiltersAndSearch();
        ignoreScrollUntil = Date.now() + 450;
        if (els.topHeader) els.topHeader.classList.remove("is-scrolled-down");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    // Alternar Modo Dark / Light
    function syncThemeButtonLabel() {
      const lbl = document.getElementById("theme-toggle-label");
      if (!lbl) return;
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      lbl.textContent = isDark ? "Escuro" : "Claro";
    }
    syncThemeButtonLabel();

    if (els.themeToggleBtn) {
      els.themeToggleBtn.addEventListener("click", function () {
        const isDark = document.documentElement.getAttribute("data-theme") === "dark";
        const nextTheme = isDark ? "light" : "dark";
        if (nextTheme === "dark") {
          document.documentElement.setAttribute("data-theme", "dark");
        } else {
          document.documentElement.removeAttribute("data-theme");
        }
        if (els.metaThemeColor) {
          els.metaThemeColor.setAttribute("content", nextTheme === "dark" ? "#0a0b0e" : "#e11d3f");
        }
        try {
          if (window.localStorage) window.localStorage.setItem(STORAGE_THEME_KEY, nextTheme);
        } catch (_e) {}
        syncThemeButtonLabel();
      });
    }

    // Alternar Densidade dos Cards (Padrão / Compacto)
    if (els.toggleDensityBtn) {
      els.toggleDensityBtn.addEventListener("click", function () {
        cardDensity = cardDensity === "compact" ? "default" : "compact";
        try {
          if (window.localStorage) window.localStorage.setItem(STORAGE_DENSITY_KEY, cardDensity);
        } catch (_e) {}
        applyCardDensity();
      });
    }

    // Alternar Efeitos Visuais (Suave / Turbo)
    if (els.toggleMotionBtn) {
      els.toggleMotionBtn.addEventListener("click", function () {
        motionMode = motionMode === "reduced" ? "smooth" : "reduced";
        try {
          if (window.localStorage) window.localStorage.setItem(STORAGE_MOTION_KEY, motionMode);
        } catch (_e) {}
        applyMotionMode();
      });
    }

    // Alternar Modo Grade ON / OFF
    if (els.toggleGroupModeBtn) {
      els.toggleGroupModeBtn.addEventListener("click", function () {
        isGroupMode = !isGroupMode;
        writeStorageJson(STORAGE_GROUP_MODE_KEY, isGroupMode);
        syncGroupModeButton();
        executeSearch(false);
      });
    }

    // Alternar filtro Ocultar Marketplace (códigos M...)
    if (els.toggleMarketplaceBtn) {
      els.toggleMarketplaceBtn.addEventListener("click", function () {
        hideMarketplace = !hideMarketplace;
        writeStorageJson(STORAGE_HIDE_MARKETPLACE_KEY, hideMarketplace);
        syncMarketplaceButton();
        executeSearch(true);
      });
    }

    if (els.toggleFiltersBtn) {
      els.toggleFiltersBtn.addEventListener("click", function () {
        setFiltersDrawerOpen(!isFiltersDrawerOpen);
      });
    }
    if (els.collapseDrawerUpBtn) {
      els.collapseDrawerUpBtn.addEventListener("click", function () {
        setFiltersDrawerOpen(false);
      });
    }

    if (els.searchForm) {
      els.searchForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        if (debounceTimer) clearTimeout(debounceTimer);
        recordRecentSearch(els.searchInput.value);
        hideRecentSearchesDropdown();
        executeSearch(false);
        els.searchInput.blur();
        if (isFiltersDrawerOpen) setFiltersDrawerOpen(false);
      });
    }

    els.searchInput.addEventListener("focus", function () {
      originalTypedQuery = els.searchInput.value;
      renderSearchDropdown();
    });

    els.searchInput.addEventListener("blur", function () {
      clearGhostCompletion();
    });

    els.searchInput.addEventListener("scroll", function () {
      if (els.searchInput.scrollLeft > 0) clearGhostCompletion();
    });

    els.searchInput.addEventListener("keydown", function (ev) {
      // Tab ou Seta Direita no fim do texto aceita o autocompletar fantasma estilo Google!
      if (
        (ev.key === "Tab" || (ev.key === "ArrowRight" && els.searchInput.selectionStart === els.searchInput.value.length)) &&
        currentGhostRest
      ) {
        ev.preventDefault();
        els.searchInput.value = els.searchInput.value + currentGhostRest;
        originalTypedQuery = els.searchInput.value;
        renderSearchDropdown();
        if (debounceTimer) clearTimeout(debounceTimer);
        executeSearch(false);
        return;
      }

      if (
        (ev.key === "ArrowDown" || ev.key === "ArrowUp") &&
        els.recentSearchesDropdown &&
        !els.recentSearchesDropdown.hidden &&
        currentDropdownItems.length > 0
      ) {
        ev.preventDefault();
        clearGhostCompletion();
        if (ev.key === "ArrowDown") {
          activeDropdownIdx = activeDropdownIdx + 1 >= currentDropdownItems.length ? -1 : activeDropdownIdx + 1;
        } else {
          activeDropdownIdx = activeDropdownIdx - 1 < -1 ? currentDropdownItems.length - 1 : activeDropdownIdx - 1;
        }
        els.searchInput.value = activeDropdownIdx >= 0 ? currentDropdownItems[activeDropdownIdx] : originalTypedQuery;
        syncDropdownHighlight();
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          executeSearch(false);
        }, 120);
      }
    });

    els.searchInput.addEventListener("input", function () {
      originalTypedQuery = els.searchInput.value;
      renderSearchDropdown();
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        executeSearch(false);
      }, DEBOUNCE_MS);
    });

    if (els.clearRecentSearchesBtn) {
      els.clearRecentSearchesBtn.addEventListener("click", function () {
        recentSearches = [];
        writeStorageJson(STORAGE_RECENT_SEARCHES_KEY, []);
        hideRecentSearchesDropdown();
      });
    }

    document.addEventListener("click", function (ev) {
      if (
        els.recentSearchesDropdown &&
        !els.recentSearchesDropdown.hidden &&
        els.searchForm &&
        !els.searchForm.contains(ev.target)
      ) {
        hideRecentSearchesDropdown();
      }
    });

    els.clearSearchBtn.addEventListener("click", function () {
      els.searchInput.value = "";
      originalTypedQuery = "";
      els.searchInput.focus();
      if (debounceTimer) clearTimeout(debounceTimer);
      executeSearch(false);
      renderSearchDropdown();
    });

    const onDropdownChange = function () {
      ignoreScrollUntil = Date.now() + 300;
      executeSearch(true);
    };

    els.sectorFilter.addEventListener("change", onDropdownChange);
    if (els.publicoFilter) els.publicoFilter.addEventListener("change", onDropdownChange);
    els.categoryFilter.addEventListener("change", onDropdownChange);
    els.brandFilter.addEventListener("change", onDropdownChange);
    els.sizeFilter.addEventListener("change", onDropdownChange);
    els.colorFilter.addEventListener("change", onDropdownChange);

    els.resetFiltersBtn.addEventListener("click", function () {
      resetAllFiltersAndSearch();
      els.searchInput.focus();
    });

    if (els.quickClearAllBtn) {
      els.quickClearAllBtn.addEventListener("click", resetAllFiltersAndSearch);
    }

    if (els.clearRecentBtn) {
      els.clearRecentBtn.addEventListener("click", function () {
        recentSkus = [];
        writeStorageJson(STORAGE_RECENT_KEY, []);
        renderHomeHubLists();
      });
    }

    if (els.quickSuggestions) {
      els.quickSuggestions.addEventListener("click", function (ev) {
        const pill = ev.target && ev.target.closest ? ev.target.closest(".suggestion-pill") : null;
        if (!pill) return;
        const q = pill.getAttribute("data-query") || "";
        els.searchInput.value = q;
        recordRecentSearch(q);
        hideRecentSearchesDropdown();
        executeSearch(false);
      });
    }

    els.loadMoreBtn.addEventListener("click", renderNextBatch);

    // Recolhimento automático ao rolar a tela para baixo (com proteção contra bounce/corte no mobile)
    if (typeof window.addEventListener === "function") {
      let scrollRafId = 0;

      const handleScrollFrame = function () {
        scrollRafId = 0;
        const currentY = Math.max(0, window.scrollY || window.pageYOffset || 0);
        const delta = currentY - lastScrollY;
        const docHeight = document.documentElement.scrollHeight || 0;
        const viewHeight = window.innerHeight || 0;
        const maxScroll = Math.max(0, docHeight - viewHeight);
        const isAtBottomBounce = maxScroll > 0 && currentY >= maxScroll - 24;

        if (els.scrollTopSearchBtn) {
          els.scrollTopSearchBtn.hidden = currentY < 480;
        }

        if (Date.now() > ignoreScrollUntil) {
          const isCollapsed = Boolean(els.topHeader && els.topHeader.classList.contains("is-scrolled-down"));

          // Só recolhe o cabeçalho quando há conteúdo suficiente para rolar sem causar salto/loop
          if (delta > 16 && currentY > 56 && maxScroll > 160) {
            if (isFiltersDrawerOpen) setFiltersDrawerOpen(false);
            if (els.recentSearchesDropdown && !els.recentSearchesDropdown.hidden) hideRecentSearchesDropdown();
            if (els.topHeader && !isCollapsed) {
              els.topHeader.classList.add("is-scrolled-down");
              ignoreScrollUntil = Date.now() + 300;
            }
          } else if (currentY <= 10 || (delta < -32 && !isAtBottomBounce)) {
            if (els.topHeader && isCollapsed) {
              els.topHeader.classList.remove("is-scrolled-down");
              ignoreScrollUntil = Date.now() + 300;
            }
          }
        }

        lastScrollY = currentY;
      };

      window.addEventListener(
        "scroll",
        function () {
          if (!scrollRafId) {
            scrollRafId = window.requestAnimationFrame(handleScrollFrame);
          }
        },
        { passive: true }
      );

      if (els.scrollTopSearchBtn) {
        els.scrollTopSearchBtn.addEventListener("click", function () {
          ignoreScrollUntil = Date.now() + 450;
          window.scrollTo({ top: 0, behavior: "smooth" });
          if (els.topHeader) els.topHeader.classList.remove("is-scrolled-down");
          setTimeout(() => {
            els.searchInput.focus();
            els.searchInput.select();
          }, 260);
        });
      }
    }

    // Modal de QR Code + Foto Ampliada + Compartilhar + Botão Voltar do celular
    els.qrModalClose.addEventListener("click", function () {
      closeQrModal(false);
    });
    els.qrModal.addEventListener("click", function (ev) {
      if (ev.target === els.qrModal) closeQrModal(false);
    });
    if (els.modalTabQr) {
      els.modalTabQr.addEventListener("click", function () {
        setModalViewTab("qr");
      });
    }
    if (els.modalTabBarcode) {
      els.modalTabBarcode.addEventListener("click", function () {
        setModalViewTab("barcode");
      });
    }
    if (els.modalTabPhoto) {
      els.modalTabPhoto.addEventListener("click", function () {
        setModalViewTab("photo");
      });
    }
    els.qrModalSkuBtn.addEventListener("click", function () {
      if (activeQrProduct) copySkuToClipboard(activeQrProduct.codigo, els.qrModalSkuBtn);
    });
    if (els.qrModalPinBtn) {
      els.qrModalPinBtn.addEventListener("click", function () {
        if (!activeQrProduct) return;
        const nowPinned = togglePinSku(activeQrProduct.codigo);
        syncModalPinState();
        if (nowPinned) triggerStarPop(els.qrModalPinBtn);
        showToast(nowPinned ? "Fixado nos Itens de Balcão ★" : "Removido dos Fixados");
      });
    }
    if (els.qrShareBtn) {
      els.qrShareBtn.addEventListener("click", shareActiveQrProduct);
    }
    els.qrDownloadBtn.addEventListener("click", downloadActiveQrPng);

    window.addEventListener("popstate", function () {
      if (els.qrModal && !els.qrModal.hidden) {
        closeQrModal(true);
      }
    });

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && els.qrModal && !els.qrModal.hidden) {
        requestScreenWakeLock();
      } else if (document.visibilityState !== "visible") {
        releaseScreenWakeLock();
      }
    });

    // Zoom no QR Code: scroll do mouse (desktop), pinça com 2 dedos (mobile) e duplo clique/toque
    if (els.qrCanvasBox) {
      let pinchStartDist = 0;
      let pinchStartScale = 1;

      const getTouchDistance = function (touches) {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.hypot(dx, dy);
      };

      els.qrCanvasBox.addEventListener(
        "wheel",
        function (ev) {
          if (!activeQrProduct) return;
          ev.preventDefault();
          const step = ev.deltaY < 0 ? 0.14 : -0.14;
          setQrZoom(qrZoomScale + step);
        },
        { passive: false }
      );

      els.qrCanvasBox.addEventListener(
        "touchstart",
        function (ev) {
          if (ev.touches.length === 2) {
            ev.preventDefault();
            pinchStartDist = getTouchDistance(ev.touches);
            pinchStartScale = qrZoomScale;
          }
        },
        { passive: false }
      );

      els.qrCanvasBox.addEventListener(
        "touchmove",
        function (ev) {
          if (ev.touches.length === 2 && pinchStartDist > 0) {
            ev.preventDefault();
            const curDist = getTouchDistance(ev.touches);
            setQrZoom(pinchStartScale * (curDist / pinchStartDist));
          }
        },
        { passive: false }
      );

      els.qrCanvasBox.addEventListener("touchend", function (ev) {
        if (ev.touches.length < 2) {
          pinchStartDist = 0;
        }
      });

      els.qrCanvasBox.addEventListener("touchcancel", function () {
        pinchStartDist = 0;
      });

      els.qrCanvasBox.addEventListener("dblclick", function () {
        setQrZoom(qrZoomScale > 1.05 ? 1 : 1.55);
      });
    }

    if (els.qrZoomResetBtn) {
      els.qrZoomResetBtn.addEventListener("click", function () {
        setQrZoom(1);
      });
    }

    if (els.importCsvBtn && els.csvFileInput) {
      els.importCsvBtn.addEventListener("click", function () {
        els.csvFileInput.click();
      });
      els.csvFileInput.addEventListener("change", async function () {
        const files = Array.from(els.csvFileInput.files || []);
        if (files.length === 0) return;
        const texts = await Promise.all(files.map((f) => f.text()));
        unifyRawTextsIntoCatalog(texts);
        executeSearch(true);
        els.csvFileInput.value = "";
      });
    }

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        if (els.recentSearchesDropdown && !els.recentSearchesDropdown.hidden) {
          hideRecentSearchesDropdown();
          return;
        }
        if (els.qrModal && !els.qrModal.hidden) {
          closeQrModal();
          return;
        }
        if (isFiltersDrawerOpen) {
          setFiltersDrawerOpen(false);
          return;
        }
      }
      if (ev.key === "/" && document.activeElement !== els.searchInput && (!els.qrModal || els.qrModal.hidden)) {
        ev.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
      }
    });

    if ("IntersectionObserver" in window && els.scrollSentinel) {
      scrollObserver = new IntersectionObserver(
        function (entries) {
          if (entries[0] && entries[0].isIntersecting && renderedCount < displayEntries.length) {
            renderNextBatch();
          }
        },
        { rootMargin: "420px" }
      );
      scrollObserver.observe(els.scrollSentinel);
    }
  }

  function warmUpIndexInBackground() {
    let cursor = 0;
    const CHUNK = 500;
    function nextSlice() {
      const end = Math.min(cursor + CHUNK, allProducts.length);
      for (; cursor < end; cursor++) {
        ensureProductIndexed(allProducts[cursor]);
      }
      if (cursor < allProducts.length) {
        setTimeout(nextSlice, 35);
      }
    }
    setTimeout(nextSlice, 250);
  }

  function renderRandomQuickSuggestions() {
    if (!els.quickSuggestions) return;
    const listEl = els.quickSuggestions.querySelector(".quick-suggestions-list");
    if (!listEl) return;

    const lastShown = readStorageJson(STORAGE_LAST_SUGGESTIONS_KEY, []);
    const lastSet = new Set(Array.isArray(lastShown) ? lastShown : []);

    // Prioriza exemplos que não apareceram na atualização anterior
    const freshPool = QUICK_SUGGESTIONS_POOL.filter((q) => !lastSet.has(q));
    const source = freshPool.length >= 4 ? freshPool.slice() : QUICK_SUGGESTIONS_POOL.slice();

    for (let i = source.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = source[i];
      source[i] = source[j];
      source[j] = tmp;
    }

    const chosen = source.slice(0, 4);
    writeStorageJson(STORAGE_LAST_SUGGESTIONS_KEY, chosen);

    listEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (let i = 0; i < chosen.length; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suggestion-pill";
      btn.setAttribute("data-query", chosen[i]);
      btn.textContent = chosen[i];
      frag.appendChild(btn);
    }
    listEl.appendChild(frag);
  }

  function setupVoiceSearch() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || !els.voiceSearchBtn || !els.searchForm) return;

    els.voiceSearchBtn.hidden = false;
    els.searchForm.classList.add("has-voice-btn");

    let recognition = null;
    let isListening = false;

    els.voiceSearchBtn.addEventListener("click", function () {
      if (isListening && recognition) {
        try {
          recognition.stop();
        } catch (_e) {}
        return;
      }

      try {
        recognition = new SpeechRec();
        recognition.lang = "pt-BR";
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = function () {
          isListening = true;
          els.voiceSearchBtn.classList.add("is-listening");
          showToast("Ouvindo... fale o produto, cor ou tamanho");
        };

        recognition.onresult = function (event) {
          let transcript = "";
          for (let i = 0; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
          }
          const clean = transcript.trim();
          if (clean) {
            els.searchInput.value = clean;
            originalTypedQuery = clean;
            hideRecentSearchesDropdown();
            if (debounceTimer) clearTimeout(debounceTimer);
            executeSearch(false);
          }
        };

        recognition.onerror = function (ev) {
          if (ev && ev.error === "not-allowed") {
            showToast("Permita o microfone no navegador para usar busca por voz");
          }
        };

        recognition.onend = function () {
          isListening = false;
          els.voiceSearchBtn.classList.remove("is-listening");
          if (els.searchInput.value.trim().length >= 2) {
            recordRecentSearch(els.searchInput.value);
          }
        };

        recognition.start();
      } catch (_err) {
        isListening = false;
        els.voiceSearchBtn.classList.remove("is-listening");
      }
    });
  }

  function setupPwaFeatures() {
    // Indicador de status offline em tempo real
    const syncOnlineStatus = function () {
      if (!els.offlineBadge) return;
      els.offlineBadge.hidden = navigator.onLine !== false;
    };
    syncOnlineStatus();
    window.addEventListener("online", syncOnlineStatus);
    window.addEventListener("offline", function () {
      syncOnlineStatus();
      showToast("Sem internet — operando em modo offline");
    });

    // Botão nativo de instalação do PWA
    const settingsInstallRow = document.getElementById("settings-install-row");
    function setInstallUiVisible(visible) {
      if (els.installPwaBtn) els.installPwaBtn.hidden = !visible;
      if (settingsInstallRow) settingsInstallRow.hidden = !visible;
    }

    window.addEventListener("beforeinstallprompt", function (ev) {
      ev.preventDefault();
      deferredInstallPrompt = ev;
      setInstallUiVisible(true);
    });

    if (els.installPwaBtn) {
      els.installPwaBtn.addEventListener("click", async function () {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        try {
          await deferredInstallPrompt.userChoice;
        } catch (_e) {}
        deferredInstallPrompt = null;
        setInstallUiVisible(false);
      });
    }

    window.addEventListener("appinstalled", function () {
      deferredInstallPrompt = null;
      setInstallUiVisible(false);
      showToast("BuscaSKU instalado na tela inicial!");
    });

    // Registro do Service Worker offline-first
    if ("serviceWorker" in navigator && (window.isSecureContext || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("./sw.js").catch(function () {
          // Ignorado caso rodando via file:// ou HTTP na rede local
        });
      });
    }
  }

  function setupHeaderKebabMenu() {
    const btn = document.getElementById("header-kebab-btn");
    const menu = document.getElementById("header-kebab-menu");
    const mainView = document.getElementById("kebab-view-main");
    const vmView = document.getElementById("kebab-view-vm");
    if (!btn || !menu) return;

    function showView(viewName, animate) {
      if (!mainView || !vmView) return;
      const isVm = viewName === "vm";
      const activeView = isVm ? vmView : mainView;
      mainView.classList.remove("is-entering");
      vmView.classList.remove("is-entering");
      mainView.hidden = isVm;
      vmView.hidden = !isVm;
      if (animate) {
        void activeView.offsetWidth;
        activeView.classList.add("is-entering");
      }
    }

    function setOpen(open) {
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open) showView("main", false);
    }

    btn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      setOpen(menu.hidden);
    });

    menu.addEventListener("click", function (ev) {
      const target = ev.target.closest("button, a");
      if (!target) return;
      if (target.id === "open-vm-view-btn") {
        ev.stopPropagation();
        showView("vm", true);
        return;
      }
      if (target.id === "kebab-vm-back-btn") {
        ev.stopPropagation();
        showView("main", true);
        return;
      }
      if (target.id !== "toggle-group-mode-btn") {
        setOpen(false);
      }
    });

    document.addEventListener("click", function (ev) {
      if (!menu.hidden && !menu.contains(ev.target) && !btn.contains(ev.target)) {
        setOpen(false);
      }
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !menu.hidden) {
        setOpen(false);
      }
    });

    window.addEventListener(
      "scroll",
      function () {
        if (!menu.hidden) setOpen(false);
      },
      { passive: true }
    );
  }

  function setupSettingsModal() {
    const openBtn = document.getElementById("open-settings-btn");
    const modal = document.getElementById("settings-modal");
    const closeBtn = document.getElementById("settings-modal-close");
    if (!openBtn || !modal) return;

    function syncSettingsSkuTotal() {
      const badge = document.getElementById("settings-sku-total");
      if (!badge) return;
      const total = Array.isArray(allProducts) ? allProducts.length : 0;
      badge.textContent = total.toLocaleString("pt-BR") + " SKUs";
    }

    function openSettings() {
      syncSettingsSkuTotal();
      syncDensityButton();
      syncMotionButton();
      modal.hidden = false;
      document.body.classList.add("modal-open");
    }

    syncDensityButton();
    syncMotionButton();

    function closeSettings() {
      if (modal.hidden) return;
      modal.hidden = true;
      document.body.classList.remove("modal-open");
    }

    openBtn.addEventListener("click", openSettings);
    if (closeBtn) closeBtn.addEventListener("click", closeSettings);
    if (els.importCsvBtn) els.importCsvBtn.addEventListener("click", closeSettings);
    modal.addEventListener("click", function (ev) {
      if (ev.target === modal) closeSettings();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !modal.hidden) closeSettings();
    });
  }

  const APP_VERSION = "v4.11";
  const APP_RELEASES = [
    {
      version: "v4.11",
      date: "29/12/2026",
      title: "Sobre o BuscaSKU, Combos ao Vivo, Embalagens & OMS",
      changes: [
        { type: "new", text: "Nova página Sobre o BuscaSKU no menu Ferramentas com guia interativo guiado pelo scroll, simulador real de Código de Barras (PDV) e QR Code (coletor RFID), resumidão das ferramentas da loja e curiosidades." },
        { type: "new", text: "Votação ao vivo (👍 Funcionando / 👎 Caiu) nos Combos Loja com ranking dinâmico sincronizado em tempo real para destacar combos ativos e sinalizar quedas." },
        { type: "new", text: "Categoria Embalagens separada no Catálogo (oculta da busca normal e exibindo todas as embalagens ao tocar no botão) + novas abas Retirada e Tratamento no OMS LOJA 0099." },
        { type: "fix", text: "Corrigido botão Ocultar Marketplace nos filtros e sobreposição das buscas recentes sobre a gaveta de filtros, além de novo efeito cinematográfico de brasas na etiqueta da versão." },
      ],
    },
    {
      version: "v4.10",
      date: "26/12/2026",
      title: "Otimização de Armazenamento & Tema Noturno",
      changes: [
        { type: "fix", text: "Corrigido consumo excessivo de armazenamento em Cookies e dados do site removendo o cache de imagens opacas da CDN no Service Worker (que inflava ~7 MB por foto no Chrome) e limpando automaticamente o cache antigo." },
        { type: "improved", text: "Tema noturno restaurado no Catálogo, OMS LOJA, Gerador e Cronograma (mantendo apenas Combos Loja em tema claro)." },
      ],
    },
    {
      version: "v4.9",
      date: "26/12/2026",
      title: "Combos Loja — Mais Esporte nos seus planos",
      changes: [
        { type: "new", text: "Combos de Natal substituídos pela campanha Mais Esporte nos seus planos (27/12/2026 a 10/01/2027) com os 16 combos vigentes de Vestuário, Outras Modalidades e Futebol." },
        { type: "improved", text: "Guia OM / VM atualizado com alertas de Adidas EVO SL2, ordem de atração de vitrines, apostas de calçados, Aquáticos, Futebol e checklist interativo." },
      ],
    },
    {
      version: "v4.8",
      date: "20/12/2026",
      title: "Visual Premium, Menu Repaginado & Alto FPS",
      changes: [
        { type: "improved", text: "Nova identidade visual com paleta viva e tema grafite profundo, elevando contraste, leitura e acabamento geral da interface." },
        { type: "improved", text: "Menu Ferramentas repaginado com ícones em gradiente, transição suave entre telas e micro-interações otimizadas em 60fps." },
        { type: "new", text: "Novos controles nas Configurações: Densidade dos Cards (Padrão / Compacto) e Efeitos Visuais com Modo Turbo para máximo desempenho, salvos automaticamente no aparelho." },
      ],
    },
    {
      version: "v4.7",
      date: "20/12/2026",
      title: "Cronograma de Inventário Lojas & Exposições VM",
      changes: [
        { type: "new", text: "Nova ferramenta Cronograma de Inventário Lojas: informe apenas o número da loja para consultar o calendário do mês, datas de Inventário Geral/Manual, Conferes RFID e orientações oficiais." },
        { type: "new", text: "Menu Exposições VM com navegação dedicada para Perfil da Lívia (Instagram) e Estratégia de exposição (Google Drive)." },
      ],
    },
    {
      version: "v4.6",
      date: "19/12/2026",
      title: "Reposição / Ruptura Loja Integrado",
      changes: [
        { type: "new", text: "Módulo Reposição / Ruptura Loja integrado ao menu Ferramentas para conferência diária de ruptura crítica a partir de planilhas (.xlsx, .xls, .csv) com leitor de código de barras, filtros avançados e histórico local." },
        { type: "new", text: "Filtro Ocultar Marketplace (códigos M..., ex.: M185YV) adicionado na gaveta de filtros do BuscaSKU, ativo por padrão e salvo no aparelho." },
        { type: "improved", text: "Suporte offline completo (PWA) e navegação rápida de retorno ao BuscaSKU direto no topo da tela de Reposição." },
      ],
    },
    {
      version: "v4.5",
      date: "18/12/2026",
      title: "Gerador de Códigos, Combos Loja & Novo Menu",
      changes: [
        { type: "new", text: "Gerador de Código de Barras (Code 128 e EAN-13) e QR Code com download em PNG, impressão de etiqueta térmica/A4 e histórico rápido." },
        { type: "new", text: "Aba Barras adicionada nos modais de produto do BuscaSKU e do OMS LOJA 0099 (com alternância SKU / EAN)." },
        { type: "new", text: "Combos Loja integrado ao menu Ferramentas com catálogo sazonal de combos ativos e Guia OM / VM." },
        { type: "improved", text: "Menu repaginado com ícones vetoriais e modal de Configurações reunindo Tema, Modo Grade, Importar CSV, Instalar App e contador de SKUs disponíveis." },
        { type: "improved", text: "Identificação do painel de separação atualizada para OMS LOJA 0099." },
        { type: "catalog", text: "Catálogo atualizado com novas planilhas de SKUs e tela de histórico de versões/build no rodapé." },
      ],
    },
  ];

  function setupChangelogModal() {
    const openBtn = document.getElementById("open-changelog-btn");
    const modal = document.getElementById("changelog-modal");
    const closeBtn = document.getElementById("changelog-modal-close");
    const listEl = document.getElementById("changelog-list");
    const headSub = document.getElementById("changelog-current-label");
    if (!openBtn || !modal) return;

    const openBtnText = document.getElementById("footer-version-text");
    if (openBtnText) openBtnText.textContent = APP_VERSION;
    else openBtn.textContent = APP_VERSION;
    if (headSub) headSub.textContent = "Build atual: " + APP_VERSION;

    function typeLabel(t) {
      if (t === "new") return "Novo";
      if (t === "catalog") return "Catálogo";
      if (t === "fix") return "Correção";
      return "Melhoria";
    }

    function renderReleases() {
      if (!listEl) return;
      listEl.innerHTML = APP_RELEASES.map(function (rel, idx) {
        const itemsHtml = rel.changes
          .map(function (ch) {
            return (
              '<li class="changelog-item">' +
              '<span class="changelog-tag is-' +
              escapeHtml(ch.type || "improved") +
              '">' +
              escapeHtml(typeLabel(ch.type)) +
              "</span>" +
              '<span class="changelog-text">' +
              escapeHtml(ch.text) +
              "</span>" +
              "</li>"
            );
          })
          .join("");
        return (
          '<article class="changelog-release">' +
          '<div class="changelog-release-head">' +
          '<div class="changelog-release-badges">' +
          '<span class="changelog-ver-pill">' +
          escapeHtml(rel.version) +
          "</span>" +
          (idx === 0 ? '<span class="changelog-latest-pill">Atual</span>' : "") +
          "</div>" +
          '<span class="changelog-date">' +
          escapeHtml(rel.date) +
          "</span>" +
          "</div>" +
          '<h4 class="changelog-release-title">' +
          escapeHtml(rel.title) +
          "</h4>" +
          '<ul class="changelog-items">' +
          itemsHtml +
          "</ul>" +
          "</article>"
        );
      }).join("");
    }

    function openChangelog() {
      renderReleases();
      modal.hidden = false;
      document.body.classList.add("modal-open");
    }

    function closeChangelog() {
      if (modal.hidden) return;
      modal.hidden = true;
      document.body.classList.remove("modal-open");
    }

    let suppressNextChangelogClick = false;
    openBtn.addEventListener("click", function () {
      if (suppressNextChangelogClick) {
        suppressNextChangelogClick = false;
        return;
      }
      openChangelog();
    });
    if (closeBtn) closeBtn.addEventListener("click", closeChangelog);
    modal.addEventListener("click", function (ev) {
      if (ev.target === modal) closeChangelog();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !modal.hidden) closeChangelog();
    });

    // Simulação cinematográfica de brasas vivas + faíscas (Canvas API) + calor orgânico (GSAP)
    const fireCanvas = document.getElementById("footer-fire-canvas");
    const fireWrap = fireCanvas ? fireCanvas.closest(".footer-fire-wrap") : null;
    const haloEl = fireWrap ? fireWrap.querySelector(".footer-ember-halo") : null;
    const coreEl = fireWrap ? fireWrap.querySelector(".footer-ember-core") : null;
    const reducedMotionMq = window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

    if (fireCanvas) {
      const ctx = fireCanvas.getContext("2d", { alpha: true });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const CSS_W = 152;
      const CSS_H = 74;
      fireCanvas.width = Math.round(CSS_W * dpr);
      fireCanvas.height = Math.round(CSS_H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const W = CSS_W;
      const H = CSS_H;
      const BASE_Y = H - 18;
      const embers = [];
      const sparks = [];
      const motes = [];

      let rafId = null;
      let isVisible = false;
      let isTabActive = !document.hidden;
      let heatRunning = false;
      let haloTween = null;
      let coreTween = null;
      let lastTime = 0;
      let clock = 0;

      function isMotionBlocked() {
        return (
          (reducedMotionMq && reducedMotionMq.matches) ||
          document.documentElement.getAttribute("data-motion") === "reduced"
        );
      }

      function resetEmber(p, initial) {
        const edgeBias = (Math.random() - 0.5) * 2; // -1..1 ao redor da etiqueta
        p.x = W * 0.5 + edgeBias * 38 + (Math.random() - 0.5) * 8;
        p.y = BASE_Y + (Math.random() - 0.5) * 10;
        p.vx = edgeBias * 0.06 + (Math.random() - 0.5) * 0.16;
        p.vy = -(0.28 + Math.random() * 0.48);
        p.r = 1.0 + Math.random() * 1.45;
        p.life = initial ? Math.random() : 1;
        p.decay = 0.0085 + Math.random() * 0.011;
        p.phase = Math.random() * Math.PI * 2;
        p.swayAmp = 0.18 + Math.random() * 0.28;
        p.swayFreq = 1.1 + Math.random() * 1.4;
        if (initial) {
          p.y -= (1 - p.life) * 34;
        }
        return p;
      }

      function resetSpark(p, initial) {
        const spread = (Math.random() - 0.5) * 2;
        p.x = W * 0.5 + spread * 34;
        p.y = BASE_Y - 2 + (Math.random() - 0.5) * 8;
        p.vx = spread * (0.12 + Math.random() * 0.28) + (Math.random() - 0.5) * 0.24;
        p.vy = -(0.65 + Math.random() * 1.05);
        p.r = 0.55 + Math.random() * 0.9;
        p.life = initial ? Math.random() : 1;
        p.decay = 0.016 + Math.random() * 0.024;
        p.phase = Math.random() * Math.PI * 2;
        p.flickerRate = 7 + Math.random() * 9;
        if (initial) {
          p.y -= (1 - p.life) * 38;
        }
        return p;
      }

      function resetMote(p, initial) {
        const angle = Math.random() * Math.PI * 2;
        const rx = 28 + Math.random() * 24;
        const ry = 10 + Math.random() * 12;
        p.x = W * 0.5 + Math.cos(angle) * rx;
        p.y = BASE_Y - 4 + Math.sin(angle) * ry;
        p.vx = (Math.random() - 0.5) * 0.08;
        p.vy = -(0.06 + Math.random() * 0.12);
        p.r = 0.7 + Math.random() * 1.0;
        p.age = initial ? Math.random() : 0;
        p.speed = 0.009 + Math.random() * 0.012;
        return p;
      }

      for (let i = 0; i < 20; i++) embers.push(resetEmber({}, true));
      for (let i = 0; i < 10; i++) sparks.push(resetSpark({}, true));
      for (let i = 0; i < 8; i++) motes.push(resetMote({}, true));

      // Iluminação pulsante e irregular via GSAP (simulando calor vivo)
      function pulseHalo() {
        if (!heatRunning || !haloEl || !window.gsap) return;
        haloTween = window.gsap.to(haloEl, {
          opacity: 0.42 + Math.random() * 0.36,
          scaleX: 0.93 + Math.random() * 0.14,
          scaleY: 0.9 + Math.random() * 0.18,
          x: (Math.random() - 0.5) * 3.2,
          y: (Math.random() - 0.5) * 2.2,
          duration: 0.35 + Math.random() * 0.65,
          ease: "sine.inOut",
          onComplete: pulseHalo,
        });
      }

      function pulseCore() {
        if (!heatRunning || !coreEl || !window.gsap) return;
        coreTween = window.gsap.to(coreEl, {
          opacity: 0.34 + Math.random() * 0.42,
          scaleX: 0.92 + Math.random() * 0.15,
          scaleY: 0.88 + Math.random() * 0.2,
          duration: 0.24 + Math.random() * 0.48,
          ease: "power1.inOut",
          onComplete: pulseCore,
        });
      }

      function startHeat() {
        if (heatRunning || isMotionBlocked()) return;
        heatRunning = true;
        if (window.gsap) {
          pulseHalo();
          pulseCore();
        }
      }

      function stopHeat() {
        heatRunning = false;
        if (haloTween) {
          haloTween.kill();
          haloTween = null;
        }
        if (coreTween) {
          coreTween.kill();
          coreTween = null;
        }
        if (window.gsap) {
          if (haloEl) window.gsap.killTweensOf(haloEl);
          if (coreEl) window.gsap.killTweensOf(coreEl);
        }
      }

      function drawEmberFrame(now) {
        if (!isVisible || !isTabActive || isMotionBlocked()) {
          ctx.clearRect(0, 0, W, H);
          rafId = null;
          lastTime = 0;
          return;
        }

        const dt = lastTime ? Math.min((now - lastTime) / 16.667, 2.2) : 1;
        lastTime = now;
        clock += 0.032 * dt;

        ctx.clearRect(0, 0, W, H);
        ctx.globalCompositeOperation = "lighter";

        // 1. Pequenos pontos de luz que aparecem e desaparecem naturalmente
        for (let i = 0; i < motes.length; i++) {
          const m = motes[i];
          m.age += m.speed * dt;
          if (m.age >= 1) {
            resetMote(m, false);
            continue;
          }
          m.x += m.vx * dt;
          m.y += m.vy * dt;
          const alpha = Math.sin(m.age * Math.PI) * 0.72;
          if (alpha <= 0.02) continue;

          const haloR = m.r * 3.4;
          const grad = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, haloR);
          grad.addColorStop(0, "rgba(255, 224, 155, " + alpha.toFixed(3) + ")");
          grad.addColorStop(0.45, "rgba(255, 132, 34, " + (alpha * 0.45).toFixed(3) + ")");
          grad.addColorStop(1, "rgba(255, 70, 0, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(m.x, m.y, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        // 2. Brasas alaranjadas subindo ao redor da etiqueta
        for (let i = 0; i < embers.length; i++) {
          const e = embers[i];
          e.life -= e.decay * dt;
          if (e.life <= 0 || e.y < 3) {
            resetEmber(e, false);
            continue;
          }
          e.x += (e.vx + Math.sin(clock * e.swayFreq + e.phase) * e.swayAmp) * dt;
          e.y += e.vy * dt;
          e.vy *= 0.996;

          const fadeIn = Math.min(1, (1 - e.life) * 5.5);
          const alpha = Math.max(0, Math.min(1, e.life * fadeIn));
          const flicker = 0.78 + 0.22 * Math.sin(clock * 4.5 + e.phase);
          const a = alpha * flicker;
          const radius = e.r * (0.45 + e.life * 0.65);

          // Halo quente suave ao redor da brasa
          const glowR = radius * 3.6;
          const grad = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, glowR);
          const gCh = Math.floor(88 + 122 * e.life);
          grad.addColorStop(0, "rgba(255, " + Math.min(245, gCh + 35) + ", 120, " + (a * 0.92).toFixed(3) + ")");
          grad.addColorStop(0.4, "rgba(255, " + gCh + ", 18, " + (a * 0.44).toFixed(3) + ")");
          grad.addColorStop(1, "rgba(200, 32, 0, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(e.x, e.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          // Núcleo incandescente da brasa
          ctx.fillStyle = "rgba(255, 240, 195, " + (a * 0.85).toFixed(3) + ")";
          ctx.beginPath();
          ctx.arc(e.x, e.y, Math.max(0.45, radius * 0.48), 0, Math.PI * 2);
          ctx.fill();
        }

        // 3. Faíscas rápidas e aleatórias com micro-rastro direcional
        for (let i = 0; i < sparks.length; i++) {
          const s = sparks[i];
          s.life -= s.decay * dt;
          if (s.life <= 0 || s.y < 2) {
            resetSpark(s, false);
            continue;
          }
          const prevX = s.x;
          const prevY = s.y;
          s.x += (s.vx + Math.sin(clock * 2.2 + s.phase) * 0.22) * dt;
          s.y += s.vy * dt;
          s.vx *= 0.99;

          const shimmer = 0.52 + 0.48 * Math.sin(clock * s.flickerRate + s.phase);
          const a = Math.max(0, Math.min(1, s.life * shimmer));
          const gCh = Math.floor(135 + 110 * s.life);

          ctx.strokeStyle = "rgba(255, " + gCh + ", 42, " + (a * 0.78).toFixed(3) + ")";
          ctx.lineWidth = Math.max(0.6, s.r * (0.5 + s.life * 0.55));
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(prevX, prevY);
          ctx.lineTo(s.x, s.y);
          ctx.stroke();

          ctx.fillStyle = "rgba(255, 248, 210, " + (a * 0.95).toFixed(3) + ")";
          ctx.beginPath();
          ctx.arc(s.x, s.y, Math.max(0.4, s.r * 0.55), 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalCompositeOperation = "source-over";
        rafId = requestAnimationFrame(drawEmberFrame);
      }

      function syncEngine() {
        if (isVisible && isTabActive && !isMotionBlocked()) {
          startHeat();
          if (!rafId) {
            lastTime = 0;
            rafId = requestAnimationFrame(drawEmberFrame);
          }
        } else {
          stopHeat();
          if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          lastTime = 0;
          ctx.clearRect(0, 0, W, H);
        }
      }

      let io = null;
      if ("IntersectionObserver" in window) {
        io = new IntersectionObserver(
          function (entries) {
            isVisible = Boolean(entries[0] && entries[0].isIntersecting);
            syncEngine();
          },
          { threshold: 0.05 }
        );
        io.observe(fireCanvas);
      } else {
        isVisible = true;
        syncEngine();
      }

      const handleVisChange = function () {
        isTabActive = !document.hidden;
        syncEngine();
      };
      document.addEventListener("visibilitychange", handleVisChange);

      let motionObs = null;
      if (typeof MutationObserver !== "undefined") {
        motionObs = new MutationObserver(syncEngine);
        motionObs.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-motion"],
        });
      }

      const handleMqChange = function () {
        syncEngine();
      };
      if (reducedMotionMq && typeof reducedMotionMq.addEventListener === "function") {
        reducedMotionMq.addEventListener("change", handleMqChange);
      }

      // Garante que o GSAP inicie assim que o script defer carregar
      window.addEventListener("load", function () {
        if (isVisible && isTabActive && !isMotionBlocked() && !haloTween) {
          heatRunning = false;
          startHeat();
        }
      }, { once: true });

      // Limpeza adequada de partículas, tweens, observers e Canvas ao sair da página
      window.addEventListener("pagehide", function () {
        stopHeat();
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (io) io.disconnect();
        if (motionObs) motionObs.disconnect();
        document.removeEventListener("visibilitychange", handleVisChange);
        if (reducedMotionMq && typeof reducedMotionMq.removeEventListener === "function") {
          reducedMotionMq.removeEventListener("change", handleMqChange);
        }
        embers.length = 0;
        sparks.length = 0;
        motes.length = 0;
        ctx.clearRect(0, 0, W, H);
      });

      // Easter egg: segurar o botão v4.11 faz o fogo/brasas crescerem pela tela e depois voltar ao normal
      (function setupHoldFireSurge() {
        let surgeCanvas = null;
        let sCtx = null;
        let sW = 0;
        let sH = 0;
        let sDpr = 1;
        let surgeRaf = null;
        let surgeLastTime = 0;
        let surgeClock = 0;
        let holdTimer = null;
        let peakTimer = null;
        let isHolding = false;
        let surgeTriggered = false;
        let surgeTween = null;
        const surgeState = { level: 0 };

        const sPlumes = [];
        const sEmbers = [];
        const sSparks = [];
        const MAX_PLUMES = 26;
        const MAX_EMBERS = 84;
        const MAX_SPARKS = 42;

        function ensureSurgeCanvas() {
          if (!surgeCanvas) {
            surgeCanvas = document.createElement("canvas");
            surgeCanvas.id = "footer-fire-surge-canvas";
            surgeCanvas.className = "footer-fire-surge-canvas";
            surgeCanvas.setAttribute("aria-hidden", "true");
            document.body.appendChild(surgeCanvas);
            sCtx = surgeCanvas.getContext("2d", { alpha: true });
          }
          sDpr = Math.min(window.devicePixelRatio || 1, 2);
          sW = window.innerWidth || 1024;
          sH = window.innerHeight || 768;
          surgeCanvas.width = Math.round(sW * sDpr);
          surgeCanvas.height = Math.round(sH * sDpr);
          sCtx.setTransform(sDpr, 0, 0, sDpr, 0, 0);
          surgeCanvas.style.display = "block";
        }

        function getOrigin() {
          const rect = openBtn.getBoundingClientRect();
          return {
            x: rect.left + rect.width * 0.5,
            y: rect.top + rect.height * 0.5,
          };
        }

        function spawnSurgePlume(origin, lvl) {
          const spreadX = (36 + lvl * Math.min(sW * 0.34, 340)) * (Math.random() - 0.5) * 2;
          return {
            x: origin.x + spreadX * 0.55,
            y: origin.y + 8 + (Math.random() - 0.5) * 16,
            vx: spreadX * 0.004 + (Math.random() - 0.5) * 0.6,
            vy: -(1.6 + lvl * 4.2 + Math.random() * 2.2),
            r: 22 + lvl * 64 + Math.random() * 28,
            life: 1,
            decay: 0.014 + Math.random() * 0.012,
            phase: Math.random() * Math.PI * 2,
          };
        }

        function spawnSurgeEmber(origin, lvl) {
          const spreadX = (42 + lvl * Math.min(sW * 0.44, 460)) * (Math.random() - 0.5) * 2;
          return {
            x: origin.x + spreadX * 0.65,
            y: origin.y + 4 + (Math.random() - 0.5) * 14,
            vx: (Math.random() - 0.5) * (0.9 + lvl * 1.4),
            vy: -(1.2 + lvl * 3.8 + Math.random() * 2.4),
            r: 1.2 + Math.random() * (1.8 + lvl * 1.6),
            life: 1,
            decay: 0.009 + Math.random() * 0.013,
            phase: Math.random() * Math.PI * 2,
            sway: 0.4 + Math.random() * 0.9,
          };
        }

        function spawnSurgeSpark(origin, lvl) {
          const spreadX = (36 + lvl * Math.min(sW * 0.38, 380)) * (Math.random() - 0.5) * 2;
          return {
            x: origin.x + spreadX * 0.5,
            y: origin.y + (Math.random() - 0.5) * 12,
            vx: (Math.random() - 0.5) * (1.6 + lvl * 2.8),
            vy: -(2.4 + lvl * 6.2 + Math.random() * 3.4),
            r: 0.7 + Math.random() * 1.4,
            life: 1,
            decay: 0.015 + Math.random() * 0.022,
            phase: Math.random() * Math.PI * 2,
          };
        }

        function animateSurgeLevel(target, duration, ease, onComplete) {
          if (surgeTween) {
            surgeTween.kill();
            surgeTween = null;
          }
          if (window.gsap) {
            surgeTween = window.gsap.to(surgeState, {
              level: target,
              duration: duration,
              ease: ease,
              onComplete: onComplete,
            });
          } else {
            // Fallback suave sem GSAP
            const start = surgeState.level;
            const t0 = performance.now();
            const durMs = Math.max(100, duration * 1000);
            let cancelled = false;
            surgeTween = {
              kill: function () {
                cancelled = true;
              },
            };
            function step(now) {
              if (cancelled) return;
              const p = Math.min(1, (now - t0) / durMs);
              const eased = target > start ? p * (2 - p) : 1 - Math.pow(1 - p, 2);
              surgeState.level = start + (target - start) * eased;
              if (p < 1) {
                requestAnimationFrame(step);
              } else if (typeof onComplete === "function") {
                onComplete();
              }
            }
            requestAnimationFrame(step);
          }
        }

        function coolDownSurge() {
          isHolding = false;
          clearTimeout(holdTimer);
          clearTimeout(peakTimer);
          if (surgeState.level > 0.005) {
            animateSurgeLevel(0, 1.45, "power2.out");
          }
        }

        function stopSurgeImmediately() {
          isHolding = false;
          clearTimeout(holdTimer);
          clearTimeout(peakTimer);
          if (surgeTween) {
            surgeTween.kill();
            surgeTween = null;
          }
          surgeState.level = 0;
          sPlumes.length = 0;
          sEmbers.length = 0;
          sSparks.length = 0;
          if (surgeRaf) {
            cancelAnimationFrame(surgeRaf);
            surgeRaf = null;
          }
          if (sCtx) sCtx.clearRect(0, 0, sW, sH);
          if (surgeCanvas) surgeCanvas.style.display = "none";
        }

        function drawSurgeFrame(now) {
          if (isMotionBlocked()) {
            stopSurgeImmediately();
            return;
          }
          const dt = surgeLastTime ? Math.min((now - surgeLastTime) / 16.667, 2.2) : 1;
          surgeLastTime = now;
          surgeClock += 0.045 * dt;

          const lvl = surgeState.level;
          const origin = getOrigin();

          // Gera novas partículas proporcionalmente ao nível atual do calor
          if (lvl > 0.03) {
            const targetPlumes = Math.floor(4 + lvl * (MAX_PLUMES - 4));
            const targetEmbers = Math.floor(10 + lvl * (MAX_EMBERS - 10));
            const targetSparks = Math.floor(5 + lvl * (MAX_SPARKS - 5));

            if (sPlumes.length < targetPlumes) {
              sPlumes.push(spawnSurgePlume(origin, lvl));
            }
            for (let k = 0; k < 2 && sEmbers.length < targetEmbers; k++) {
              sEmbers.push(spawnSurgeEmber(origin, lvl));
            }
            if (sSparks.length < targetSparks && Math.random() < 0.7) {
              sSparks.push(spawnSurgeSpark(origin, lvl));
            }
          }

          sCtx.clearRect(0, 0, sW, sH);
          sCtx.globalCompositeOperation = "lighter";

          // 1. Clarão atmosférico de calor crescendo a partir da etiqueta
          if (lvl > 0.01) {
            const flicker = 0.92 + 0.08 * Math.sin(surgeClock * 5.2);
            const bloomR = (110 + lvl * Math.max(sW * 0.52, sH * 0.62)) * flicker;
            const bloomGrad = sCtx.createRadialGradient(
              origin.x,
              origin.y + 10,
              6,
              origin.x,
              origin.y - lvl * sH * 0.14,
              bloomR
            );
            bloomGrad.addColorStop(0, "rgba(255, 196, 86, " + (lvl * 0.42).toFixed(3) + ")");
            bloomGrad.addColorStop(0.28, "rgba(255, 96, 16, " + (lvl * 0.3).toFixed(3) + ")");
            bloomGrad.addColorStop(0.62, "rgba(210, 32, 0, " + (lvl * 0.14).toFixed(3) + ")");
            bloomGrad.addColorStop(1, "rgba(140, 12, 0, 0)");
            sCtx.fillStyle = bloomGrad;
            sCtx.fillRect(0, 0, sW, sH);
          }

          // 2. Plumas volumétricas quentes subindo
          for (let i = sPlumes.length - 1; i >= 0; i--) {
            const p = sPlumes[i];
            p.life -= p.decay * dt;
            if (p.life <= 0) {
              sPlumes.splice(i, 1);
              continue;
            }
            p.x += (p.vx + Math.sin(surgeClock * 1.6 + p.phase) * 0.8) * dt;
            p.y += p.vy * dt;
            p.vy *= 0.992;

            const a = Math.sin(p.life * Math.PI) * (0.28 + lvl * 0.2);
            const rad = p.r * (0.55 + (1 - p.life) * 0.65);
            const g = sCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
            g.addColorStop(0, "rgba(255, 210, 110, " + (a * 0.72).toFixed(3) + ")");
            g.addColorStop(0.42, "rgba(255, 94, 14, " + (a * 0.45).toFixed(3) + ")");
            g.addColorStop(1, "rgba(180, 20, 0, 0)");
            sCtx.fillStyle = g;
            sCtx.beginPath();
            sCtx.arc(p.x, p.y, rad, 0, Math.PI * 2);
            sCtx.fill();
          }

          // 3. Brasas vivas subindo e girando
          for (let i = sEmbers.length - 1; i >= 0; i--) {
            const e = sEmbers[i];
            e.life -= e.decay * dt;
            if (e.life <= 0 || e.y < -20) {
              sEmbers.splice(i, 1);
              continue;
            }
            e.x += (e.vx + Math.sin(surgeClock * 2.1 + e.phase) * e.sway) * dt;
            e.y += e.vy * dt;
            e.vy *= 0.994;

            const a = Math.min(1, e.life * 1.4) * (0.72 + 0.28 * Math.sin(surgeClock * 6 + e.phase));
            const r = e.r * (0.45 + e.life * 0.65);
            const halo = r * 4.2;
            const gCh = Math.floor(85 + 135 * e.life);
            const grad = sCtx.createRadialGradient(e.x, e.y, 0, e.x, e.y, halo);
            grad.addColorStop(0, "rgba(255, " + Math.min(250, gCh + 35) + ", 140, " + (a * 0.95).toFixed(3) + ")");
            grad.addColorStop(0.4, "rgba(255, " + gCh + ", 18, " + (a * 0.45).toFixed(3) + ")");
            grad.addColorStop(1, "rgba(200, 28, 0, 0)");
            sCtx.fillStyle = grad;
            sCtx.beginPath();
            sCtx.arc(e.x, e.y, halo, 0, Math.PI * 2);
            sCtx.fill();
          }

          // 4. Faíscas incandescentes rápidas com rastro
          for (let i = sSparks.length - 1; i >= 0; i--) {
            const s = sSparks[i];
            s.life -= s.decay * dt;
            if (s.life <= 0 || s.y < -20) {
              sSparks.splice(i, 1);
              continue;
            }
            const px = s.x;
            const py = s.y;
            s.x += (s.vx + Math.sin(surgeClock * 3 + s.phase) * 0.5) * dt;
            s.y += s.vy * dt;
            s.vx *= 0.985;

            const a = Math.min(1, s.life * 1.3);
            sCtx.strokeStyle = "rgba(255, 210, 95, " + (a * 0.85).toFixed(3) + ")";
            sCtx.lineWidth = Math.max(0.7, s.r * (0.5 + s.life * 0.6));
            sCtx.lineCap = "round";
            sCtx.beginPath();
            sCtx.moveTo(px, py);
            sCtx.lineTo(s.x, s.y);
            sCtx.stroke();
          }

          sCtx.globalCompositeOperation = "source-over";

          if (lvl > 0.004 || sPlumes.length > 0 || sEmbers.length > 0 || sSparks.length > 0) {
            surgeRaf = requestAnimationFrame(drawSurgeFrame);
          } else {
            surgeRaf = null;
            surgeLastTime = 0;
            sCtx.clearRect(0, 0, sW, sH);
            if (surgeCanvas) surgeCanvas.style.display = "none";
          }
        }

        function startSurge() {
          if (isMotionBlocked()) return;
          surgeTriggered = true;
          suppressNextChangelogClick = true;
          ensureSurgeCanvas();
          try {
            if (navigator.vibrate) navigator.vibrate(15);
          } catch (_v) {}

          animateSurgeLevel(1, 2.0, "power1.inOut", function () {
            // Atingiu o auge: mantém brevemente e depois volta suavemente ao normal
            clearTimeout(peakTimer);
            peakTimer = setTimeout(function () {
              coolDownSurge();
            }, 950);
          });

          if (!surgeRaf) {
            surgeLastTime = 0;
            surgeRaf = requestAnimationFrame(drawSurgeFrame);
          }
        }

        openBtn.addEventListener("pointerdown", function (ev) {
          if (ev.button !== undefined && ev.button !== 0) return;
          if (isMotionBlocked()) return;
          isHolding = true;
          surgeTriggered = false;
          clearTimeout(holdTimer);
          clearTimeout(peakTimer);
          holdTimer = setTimeout(function () {
            if (isHolding) startSurge();
          }, 180);
        });

        const endHold = function () {
          if (!isHolding && !surgeTriggered) return;
          clearTimeout(holdTimer);
          if (surgeTriggered) {
            coolDownSurge();
          }
          isHolding = false;
        };

        window.addEventListener("pointerup", endHold);
        window.addEventListener("pointercancel", endHold);
        window.addEventListener("blur", endHold);
        openBtn.addEventListener("contextmenu", function (ev) {
          if (isHolding || surgeTriggered) ev.preventDefault();
        });
        window.addEventListener("resize", function () {
          if (surgeCanvas && surgeCanvas.style.display === "block") {
            ensureSurgeCanvas();
          }
        });
        window.addEventListener("pagehide", stopSurgeImmediately);
      })();
    }
  }

  async function init() {
    loadUserPreferences();
    renderRandomQuickSuggestions();
    setupEventListeners();
    setupVoiceSearch();
    setupPwaFeatures();
    setupHeaderKebabMenu();
    setupSettingsModal();
    setupChangelogModal();
    try {
      await loadInitialCatalog();
      try {
        const initialQ = new URLSearchParams(window.location.search).get("q");
        if (initialQ && els.searchInput) {
          els.searchInput.value = initialQ.trim();
        }
      } catch (_e) {}
      executeSearch(true);
      warmUpIndexInBackground();
    } catch (err) {
      console.error("Erro ao inicializar a base de produtos:", err);
      els.emptyState.hidden = false;
      els.emptyTitle.textContent = "Não foi possível carregar os arquivos de produtos";
      els.emptyDesc.textContent = String(err && err.message ? err.message : err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
