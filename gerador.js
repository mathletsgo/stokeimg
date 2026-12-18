/**
 * ============================================================================
 * GERADOR DE CÓDIGO DE BARRAS E QR — LÓGICA DA PÁGINA (gerador.js)
 * - Code 128, EAN-13 (com auto-cálculo/correção de DV) e QR Code offline
 * - Busca rápida no catálogo local (catalogo.js)
 * - Download PNG em alta resolução (Barras, QR ou etiqueta combinada)
 * - Impressão de etiqueta térmica (50x30 / 60x40) e folha A4 em grade
 * - Histórico rápido em localStorage
 * ============================================================================
 */
(function () {
  "use strict";

  const THEME_STORAGE_KEY = "cent_sku_theme_v1";
  const HISTORY_STORAGE_KEY = "buscasku_generator_history_v1";
  const MAX_HISTORY = 25;

  const $ = (sel) => document.querySelector(sel);

  const els = {
    themeBtn: $("#theme-toggle-btn"),
    codeInput: $("#gen-code-input"),
    labelInput: $("#gen-label-input"),
    pasteBtn: $("#gen-paste-btn"),
    clearBtn: $("#gen-clear-btn"),
    suggestions: $("#gen-catalog-suggestions"),
    formatGroup: $("#gen-format-group"),
    sizeGroup: $("#gen-size-group"),
    emptyState: $("#gen-empty-state"),
    previewContent: $("#gen-preview-content"),
    formatBadge: $("#gen-format-badge"),
    labelPreview: $("#gen-label-preview"),
    alertBox: $("#gen-alert-box"),
    alertText: $("#gen-alert-text"),
    fixEanBtn: $("#gen-fix-ean-btn"),
    barcodeWrap: $("#gen-barcode-wrap"),
    barcodeSvg: $("#gen-barcode-svg"),
    qrWrap: $("#gen-qr-wrap"),
    qrSvg: $("#gen-qr-svg"),
    qrCaption: $("#gen-qr-caption"),
    downloadBtn: $("#gen-download-btn"),
    printOpenBtn: $("#gen-print-open-btn"),
    copyBtn: $("#gen-copy-btn"),
    saveHistoryBtn: $("#gen-save-history-btn"),
    printPanel: $("#gen-print-panel"),
    printCloseBtn: $("#gen-print-close-btn"),
    printPaper: $("#gen-print-paper"),
    printCopies: $("#gen-print-copies"),
    printGoBtn: $("#gen-print-go-btn"),
    printSheet: $("#gen-print-sheet"),
    historyCount: $("#gen-history-count"),
    historyClearBtn: $("#gen-history-clear-btn"),
    historyEmpty: $("#gen-history-empty"),
    historyList: $("#gen-history-list"),
    toast: $("#gen-toast"),
  };

  let activeFormat = "both"; // both | code128 | ean13 | qr
  let activeSize = "md"; // sm | md | lg
  let lastRenderState = null;
  let suggestedEanFix = null;
  let toastTimer = null;
  let catalogIndex = null;

  /* ==========================================================================
   * 1. TEMA & TOAST
   * ========================================================================== */
  function toggleTheme() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const meta = document.getElementById("meta-theme-color");
    if (isDark) {
      document.documentElement.removeAttribute("data-theme");
      if (meta) meta.setAttribute("content", "#d90429");
      try { localStorage.setItem(THEME_STORAGE_KEY, "light"); } catch (_e) { }
    } else {
      document.documentElement.setAttribute("data-theme", "dark");
      if (meta) meta.setAttribute("content", "#0f172a");
      try { localStorage.setItem(THEME_STORAGE_KEY, "dark"); } catch (_e) { }
    }
  }

  function showToast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove("show");
    }, 2400);
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ==========================================================================
   * 2. BUSCA RÁPIDA NO CATÁLOGO LOCAL (catalogo.js)
   * ========================================================================== */
  function normalizeText(v) {
    return String(v || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function ensureCatalogIndex() {
    if (catalogIndex !== null) return catalogIndex;
    catalogIndex = [];
    const data = window.__CATALOGO_UNIFICADO__;
    if (!data || !Array.isArray(data.items) || !data.dicts) return catalogIndex;
    const { cores = [], tamanhos = [], marcas = [] } = data.dicts;
    for (let i = 0; i < data.items.length; i++) {
      const row = data.items[i];
      const codigo = String(row[0] || "");
      const nome = String(row[1] || "");
      const cor = cores[row[4]] || "";
      const tam = tamanhos[row[5]] || "";
      const marca = marcas[row[3]] || "";
      catalogIndex.push({
        codigo: codigo,
        nome: nome,
        cor: cor,
        tam: tam,
        marca: marca,
        search: normalizeText(codigo + " " + nome + " " + marca + " " + cor + " " + tam),
      });
    }
    return catalogIndex;
  }

  function updateCatalogSuggestions(query) {
    const q = normalizeText(query);
    if (q.length < 3) {
      els.suggestions.hidden = true;
      els.suggestions.innerHTML = "";
      return;
    }
    const items = ensureCatalogIndex();
    if (!items.length) return;

    const terms = q.split(/\s+/).filter(Boolean);
    const hits = [];
    for (let i = 0; i < items.length && hits.length < 6; i++) {
      const it = items[i];
      // Se já é exatamente igual ao código digitado, não polui a tela
      if (it.codigo.toLowerCase() === q) continue;
      let ok = true;
      for (let t = 0; t < terms.length; t++) {
        if (it.search.indexOf(terms[t]) === -1) {
          ok = false;
          break;
        }
      }
      if (ok) hits.push(it);
    }

    if (!hits.length) {
      els.suggestions.hidden = true;
      els.suggestions.innerHTML = "";
      return;
    }

    els.suggestions.innerHTML = hits
      .map(function (it) {
        const meta = [it.cor, it.tam ? "Tam " + it.tam : ""].filter(Boolean).join(" • ");
        return (
          '<button type="button" class="gen-suggestion-item" data-code="' +
          escHtml(it.codigo) +
          '" data-label="' +
          escHtml(it.nome + (meta ? " • " + meta : "")) +
          '">' +
          '<div class="gen-suggestion-top">' +
          '<span class="gen-suggestion-sku">' +
          escHtml(it.codigo) +
          "</span>" +
          '<span class="gen-suggestion-size">' +
          escHtml(meta) +
          "</span>" +
          "</div>" +
          '<div class="gen-suggestion-name">' +
          escHtml(it.nome) +
          "</div>" +
          "</button>"
        );
      })
      .join("");
    els.suggestions.hidden = false;
  }

  /* ==========================================================================
   * 3. RENDERIZAÇÃO AO VIVO (CODE 128, EAN-13 E QR CODE)
   * ========================================================================== */
  function setAlert(message, isError, fixValue) {
    suggestedEanFix = fixValue || null;
    if (!message) {
      els.alertBox.hidden = true;
      els.alertBox.classList.remove("is-error");
      els.fixEanBtn.hidden = true;
      return;
    }
    els.alertText.textContent = message;
    els.alertBox.classList.toggle("is-error", Boolean(isError));
    els.fixEanBtn.hidden = !fixValue;
    if (fixValue) {
      els.fixEanBtn.textContent = "Corrigir para " + fixValue;
    }
    els.alertBox.hidden = false;
  }

  function renderPreview() {
    const rawCode = (els.codeInput.value || "").trim();
    const label = (els.labelInput.value || "").trim();
    els.clearBtn.hidden = !rawCode;

    if (!rawCode) {
      els.emptyState.hidden = false;
      els.previewContent.hidden = true;
      lastRenderState = null;
      return;
    }

    els.emptyState.hidden = true;
    els.previewContent.hidden = false;

    if (label) {
      els.labelPreview.textContent = label;
      els.labelPreview.hidden = false;
    } else {
      els.labelPreview.hidden = true;
    }

    const wantBarcode = activeFormat === "both" || activeFormat === "code128" || activeFormat === "ean13";
    const wantQr = activeFormat === "both" || activeFormat === "qr";

    let barcodeRes = null;
    let barcodeSvgStr = "";
    let qrSvgStr = "";
    let alertMsg = "";
    let alertIsError = false;
    let fixValue = null;

    if (wantBarcode && window.BarcodeGenerator) {
      const barMode = activeFormat === "ean13" ? "ean13" : activeFormat === "code128" ? "code128" : "auto";
      barcodeRes = window.BarcodeGenerator.encode(rawCode, barMode);
      if (barcodeRes.error) {
        alertMsg = barcodeRes.error;
        alertIsError = true;
        fixValue = barcodeRes.suggestedValue || null;
        els.barcodeWrap.hidden = true;
        els.barcodeSvg.innerHTML = "";
      } else {
        if (barcodeRes.warning) {
          alertMsg = barcodeRes.warning;
          alertIsError = false;
        }
        barcodeSvgStr = window.BarcodeGenerator.toSVGString(barcodeRes.text, {
          format: barcodeRes.format,
          height: 82,
          moduleWidth: 2,
          fontSize: 15,
        });
        els.barcodeSvg.innerHTML = barcodeSvgStr;
        els.barcodeWrap.hidden = false;
      }
    } else {
      els.barcodeWrap.hidden = true;
      els.barcodeSvg.innerHTML = "";
    }

    const effectiveCode = barcodeRes && !barcodeRes.error ? barcodeRes.text : rawCode;

    if (wantQr && window.QRCodeGenerator) {
      try {
        qrSvgStr = window.QRCodeGenerator.toSVGString(effectiveCode, 4);
        els.qrSvg.innerHTML = qrSvgStr;
        els.qrCaption.textContent = effectiveCode;
        els.qrWrap.hidden = false;
      } catch (err) {
        els.qrWrap.hidden = true;
        els.qrSvg.innerHTML = "";
        if (!alertMsg) {
          alertMsg = err && err.message ? err.message : "Texto muito longo para QR Code.";
          alertIsError = true;
        }
      }
    } else {
      els.qrWrap.hidden = true;
      els.qrSvg.innerHTML = "";
    }

    setAlert(alertMsg, alertIsError, fixValue);

    // Badge de formato
    const badges = [];
    if (barcodeRes && !barcodeRes.error) {
      badges.push(barcodeRes.format === "ean13" ? "EAN-13 ✓" : "Code 128");
    }
    if (qrSvgStr) {
      badges.push("QR Code");
    }
    els.formatBadge.textContent = badges.length ? badges.join(" + ") : "Aguardando código válido";

    const hasValidOutput = Boolean(barcodeSvgStr || qrSvgStr);
    els.downloadBtn.disabled = !hasValidOutput;
    els.printOpenBtn.disabled = !hasValidOutput;

    lastRenderState = hasValidOutput
      ? {
          code: effectiveCode,
          rawCode: rawCode,
          label: label,
          format: activeFormat,
          barcodeFormat: barcodeRes && !barcodeRes.error ? barcodeRes.format : null,
          barcodeSvg: barcodeSvgStr,
          qrSvg: qrSvgStr,
        }
      : null;
  }

  /* ==========================================================================
   * 4. EXPORTAÇÃO PNG EM ALTA RESOLUÇÃO
   * ========================================================================== */
  function buildExportCanvas(state) {
    if (!state) return null;

    // Apenas código de barras
    if (state.barcodeFormat && !state.qrSvg) {
      const canvas = document.createElement("canvas");
      window.BarcodeGenerator.drawToCanvas(canvas, state.code, {
        format: state.barcodeFormat,
        label: state.label,
        scale: 4,
        height: 150,
        fontSize: 28,
      });
      return canvas;
    }

    // Apenas QR Code
    if (!state.barcodeFormat && state.qrSvg) {
      const matrix = window.QRCodeGenerator.generateMatrix(state.code);
      const n = matrix.length;
      const quiet = 4;
      const scale = 14;
      const qrSide = (n + quiet * 2) * scale;
      const topPad = state.label ? 48 : 10;
      const footerH = 74;

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(qrSide, 420);
      canvas.height = topPad + qrSide + footerH;
      const ctx = canvas.getContext("2d");

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (state.label) {
        ctx.fillStyle = "#0f172a";
        ctx.font = "700 20px 'Plus Jakarta Sans', sans-serif";
        ctx.textAlign = "center";
        const shortLbl = state.label.length > 38 ? state.label.slice(0, 35) + "..." : state.label;
        ctx.fillText(shortLbl, canvas.width / 2, 32);
      }

      const startX = Math.floor((canvas.width - qrSide) / 2);
      ctx.fillStyle = "#000000";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (matrix[r][c]) {
            ctx.fillRect(startX + (c + quiet) * scale, topPad + (r + quiet) * scale, scale, scale);
          }
        }
      }

      ctx.fillStyle = "#0f172a";
      ctx.font = "700 26px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(state.code, canvas.width / 2, topPad + qrSide + 38);
      return canvas;
    }

    // Combinado: Código de Barras + QR Code lado a lado
    const barCanvas = document.createElement("canvas");
    window.BarcodeGenerator.drawToCanvas(barCanvas, state.code, {
      format: state.barcodeFormat,
      scale: 3,
      height: 140,
      fontSize: 24,
    });

    const matrix = window.QRCodeGenerator.generateMatrix(state.code);
    const n = matrix.length;
    const quiet = 4;
    const qrScale = Math.max(4, Math.floor(200 / (n + quiet * 2)));
    const qrSide = (n + quiet * 2) * qrScale;

    const pad = 28;
    const gap = 24;
    const titleH = state.label ? 44 : 0;
    const contentH = Math.max(barCanvas.height, qrSide);

    const canvas = document.createElement("canvas");
    canvas.width = pad * 2 + barCanvas.width + gap + qrSide;
    canvas.height = pad * 2 + titleH + contentH;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (state.label) {
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 22px 'Plus Jakarta Sans', sans-serif";
      ctx.textAlign = "center";
      const shortLbl = state.label.length > 56 ? state.label.slice(0, 53) + "..." : state.label;
      ctx.fillText(shortLbl, canvas.width / 2, pad + 24);
    }

    const barY = pad + titleH + Math.floor((contentH - barCanvas.height) / 2);
    ctx.drawImage(barCanvas, pad, barY);

    const qrX = pad + barCanvas.width + gap;
    const qrY = pad + titleH + Math.floor((contentH - qrSide) / 2);
    ctx.fillStyle = "#000000";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          ctx.fillRect(qrX + (c + quiet) * qrScale, qrY + (r + quiet) * qrScale, qrScale, qrScale);
        }
      }
    }

    return canvas;
  }

  function downloadPng() {
    if (!lastRenderState) return;
    try {
      const canvas = buildExportCanvas(lastRenderState);
      if (!canvas) return;
      const safeName = lastRenderState.code.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40) || "codigo";
      const prefix =
        lastRenderState.format === "qr"
          ? "QR-"
          : lastRenderState.format === "both"
          ? "ETIQUETA-"
          : "BARRAS-";
      const link = document.createElement("a");
      link.download = prefix + safeName + ".png";
      link.href = canvas.toDataURL("image/png");
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      saveToHistory(lastRenderState, true);
      showToast("PNG baixado com sucesso!");
    } catch (err) {
      showToast("Erro ao gerar PNG: " + (err && err.message ? err.message : "tente novamente"));
    }
  }

  /* ==========================================================================
   * 5. IMPRESSÃO DE ETIQUETAS (TÉRMICA 50x30 / 60x40 & FOLHA A4)
   * ========================================================================== */
  function injectDynamicPageStyle(paper) {
    let styleEl = document.getElementById("gen-dynamic-page-style");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "gen-dynamic-page-style";
      document.head.appendChild(styleEl);
    }
    if (paper === "thermal-50x30") {
      styleEl.textContent = "@media print { @page { size: 50mm 30mm; margin: 0; } }";
    } else if (paper === "thermal-60x40") {
      styleEl.textContent = "@media print { @page { size: 60mm 40mm; margin: 0; } }";
    } else {
      styleEl.textContent = "@media print { @page { size: A4 portrait; margin: 6mm; } }";
    }
  }

  function printLabels() {
    if (!lastRenderState) return;
    const paper = els.printPaper.value || "a4-grid";
    const copies = Math.max(1, Math.min(60, parseInt(els.printCopies.value, 10) || 1));
    els.printCopies.value = String(copies);

    injectDynamicPageStyle(paper);

    const titleHtml = lastRenderState.label
      ? '<div class="gen-print-label-title">' + escHtml(lastRenderState.label) + "</div>"
      : "";

    const barHtml = lastRenderState.barcodeSvg
      ? '<div class="gen-print-label-bar">' + lastRenderState.barcodeSvg + "</div>"
      : "";

    const qrHtml = lastRenderState.qrSvg
      ? '<div class="gen-print-label-qr">' +
        lastRenderState.qrSvg +
        (!lastRenderState.barcodeSvg
          ? '<div class="gen-print-label-code-text">' + escHtml(lastRenderState.code) + "</div>"
          : "") +
        "</div>"
      : "";

    const singleLabel =
      '<div class="gen-print-label">' +
      titleHtml +
      '<div class="gen-print-label-codes">' +
      barHtml +
      qrHtml +
      "</div>" +
      "</div>";

    els.printSheet.className = "gen-print-sheet paper-" + paper;
    els.printSheet.innerHTML = singleLabel.repeat(copies);

    saveToHistory(lastRenderState, true);
    window.print();
  }

  /* ==========================================================================
   * 6. HISTÓRICO RÁPIDO (localStorage)
   * ========================================================================== */
  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }

  function persistHistory(items) {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY)));
    } catch (_e) { }
  }

  function saveToHistory(state, silent) {
    if (!state || !state.code) return;
    const list = loadHistory().filter(function (item) {
      return !(item.code === state.code && item.format === state.format);
    });
    list.unshift({
      code: state.code,
      label: state.label || "",
      format: state.format,
      savedAt: Date.now(),
    });
    persistHistory(list);
    renderHistory();
    if (!silent) showToast("Salvo no histórico!");
  }

  function formatFormatTag(fmt) {
    if (fmt === "code128") return "Code 128";
    if (fmt === "ean13") return "EAN-13";
    if (fmt === "qr") return "QR Code";
    return "Barras + QR";
  }

  function formatTimeShort(ts) {
    try {
      const d = new Date(ts);
      return (
        d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) +
        " " +
        d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
      );
    } catch (_e) {
      return "";
    }
  }

  function renderHistory() {
    const list = loadHistory();
    els.historyCount.textContent = String(list.length);
    els.historyClearBtn.hidden = list.length === 0;
    els.historyEmpty.hidden = list.length > 0;
    els.historyList.hidden = list.length === 0;

    if (!list.length) {
      els.historyList.innerHTML = "";
      return;
    }

    els.historyList.innerHTML = list
      .map(function (item, idx) {
        const sub = [item.label, formatTimeShort(item.savedAt)].filter(Boolean).join(" • ");
        return (
          '<div class="gen-history-item" data-idx="' +
          idx +
          '" role="button" tabindex="0">' +
          '<div class="gen-history-info">' +
          '<div class="gen-history-top">' +
          '<span class="gen-history-code">' +
          escHtml(item.code) +
          "</span>" +
          '<span class="gen-history-fmt">' +
          escHtml(formatFormatTag(item.format)) +
          "</span>" +
          "</div>" +
          (sub ? '<div class="gen-history-sub">' + escHtml(sub) + "</div>" : "") +
          "</div>" +
          '<button type="button" class="gen-history-del" data-del="' +
          idx +
          '" aria-label="Remover do histórico" title="Remover">&times;</button>' +
          "</div>"
        );
      })
      .join("");
  }

  /* ==========================================================================
   * 7. SELETORES DE FORMATO / TAMANHO & EVENTOS
   * ========================================================================== */
  function setFormat(fmt) {
    activeFormat = fmt;
    els.formatGroup.querySelectorAll(".gen-seg-btn").forEach(function (btn) {
      const active = btn.getAttribute("data-format") === fmt;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
    renderPreview();
  }

  function setSize(sz) {
    activeSize = sz;
    els.previewContent.classList.remove("is-size-sm", "is-size-md", "is-size-lg");
    els.previewContent.classList.add("is-size-" + sz);
    els.sizeGroup.querySelectorAll(".gen-seg-btn").forEach(function (btn) {
      const active = btn.getAttribute("data-size") === sz;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
  }

  function bindEvents() {
    if (els.themeBtn) els.themeBtn.addEventListener("click", toggleTheme);

    els.codeInput.addEventListener("input", function () {
      renderPreview();
      updateCatalogSuggestions(els.codeInput.value);
    });

    els.codeInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        ev.preventDefault();
        els.suggestions.hidden = true;
        if (lastRenderState) saveToHistory(lastRenderState, false);
      } else if (ev.key === "Escape") {
        els.suggestions.hidden = true;
      }
    });

    els.labelInput.addEventListener("input", renderPreview);

    els.clearBtn.addEventListener("click", function () {
      els.codeInput.value = "";
      els.labelInput.value = "";
      els.suggestions.hidden = true;
      renderPreview();
      els.codeInput.focus();
    });

    els.pasteBtn.addEventListener("click", async function () {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          els.codeInput.value = text.trim();
          els.suggestions.hidden = true;
          renderPreview();
          showToast("Código colado!");
        }
      } catch (_e) {
        els.codeInput.focus();
        showToast("Use Ctrl+V ou toque e segure para colar.");
      }
    });

    els.suggestions.addEventListener("click", function (ev) {
      const btn = ev.target.closest(".gen-suggestion-item");
      if (!btn) return;
      els.codeInput.value = btn.getAttribute("data-code") || "";
      els.labelInput.value = btn.getAttribute("data-label") || "";
      els.suggestions.hidden = true;
      renderPreview();
    });

    document.addEventListener("click", function (ev) {
      if (!ev.target.closest(".gen-field")) {
        els.suggestions.hidden = true;
      }
    });

    els.formatGroup.addEventListener("click", function (ev) {
      const btn = ev.target.closest(".gen-seg-btn");
      if (!btn) return;
      setFormat(btn.getAttribute("data-format"));
    });

    els.sizeGroup.addEventListener("click", function (ev) {
      const btn = ev.target.closest(".gen-seg-btn");
      if (!btn) return;
      setSize(btn.getAttribute("data-size"));
    });

    els.fixEanBtn.addEventListener("click", function () {
      if (!suggestedEanFix) return;
      els.codeInput.value = suggestedEanFix;
      renderPreview();
      showToast("Dígito verificador corrigido!");
    });

    els.downloadBtn.addEventListener("click", downloadPng);

    els.copyBtn.addEventListener("click", async function () {
      if (!lastRenderState) return;
      try {
        await navigator.clipboard.writeText(lastRenderState.code);
        showToast("Código copiado: " + lastRenderState.code);
      } catch (_e) {
        showToast("Não foi possível copiar automaticamente.");
      }
    });

    els.saveHistoryBtn.addEventListener("click", function () {
      if (lastRenderState) saveToHistory(lastRenderState, false);
    });

    els.printOpenBtn.addEventListener("click", function () {
      els.printPanel.hidden = !els.printPanel.hidden;
    });

    els.printCloseBtn.addEventListener("click", function () {
      els.printPanel.hidden = true;
    });

    els.printPanel.addEventListener("click", function (ev) {
      const preset = ev.target.closest(".gen-preset-btn");
      if (!preset) return;
      els.printCopies.value = preset.getAttribute("data-copies") || "1";
    });

    els.printGoBtn.addEventListener("click", printLabels);

    els.historyList.addEventListener("click", function (ev) {
      const delBtn = ev.target.closest(".gen-history-del");
      if (delBtn) {
        ev.stopPropagation();
        const delIdx = parseInt(delBtn.getAttribute("data-del"), 10);
        const list = loadHistory();
        if (!isNaN(delIdx) && delIdx >= 0 && delIdx < list.length) {
          list.splice(delIdx, 1);
          persistHistory(list);
          renderHistory();
        }
        return;
      }
      const itemEl = ev.target.closest(".gen-history-item");
      if (!itemEl) return;
      const idx = parseInt(itemEl.getAttribute("data-idx"), 10);
      const list = loadHistory();
      const item = list[idx];
      if (!item) return;
      els.codeInput.value = item.code || "";
      els.labelInput.value = item.label || "";
      setFormat(item.format || "both");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    els.historyClearBtn.addEventListener("click", function () {
      persistHistory([]);
      renderHistory();
      showToast("Histórico limpo.");
    });
  }

  function applyQueryParams() {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code") || params.get("sku") || "";
      const label = params.get("label") || "";
      const format = params.get("format") || "";
      if (code) els.codeInput.value = code.trim();
      if (label) els.labelInput.value = label.trim();
      if (["both", "code128", "ean13", "qr"].includes(format)) {
        setFormat(format);
      } else {
        renderPreview();
      }
    } catch (_e) {
      renderPreview();
    }
  }

  bindEvents();
  renderHistory();
  applyQueryParams();
})();
