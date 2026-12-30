/**
 * ============================================================================
 * SOBRE O BUSCASKU — SCROLL STORYTELLING + SIMULADOR REAL PDV / COLETOR RFID
 * - Zero dependências externas (usa BarcodeGenerator e QRCodeGenerator locais)
 * - Sincronizado com o tema claro/escuro (cent_sku_theme_v1)
 * ============================================================================
 */
(function () {
  "use strict";

  const STORAGE_THEME_KEY = "cent_sku_theme_v1";
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const DEMO_PRODUCTS = [
    {
      query: "tenis nike revolution preto",
      brand: "NIKE",
      category: "Calçados",
      name: "Tênis Nike Revolution 7 Masculino",
      color: "Cor: Preto / Branco",
      sizes: [
        { label: "39", sku: "985741020039" },
        { label: "40", sku: "985741020040" },
        { label: "41", sku: "985741020041" },
        { label: "42", sku: "985741020042" },
      ],
    },
    {
      query: "cam nike dry masc preta",
      brand: "NIKE",
      category: "Vestuário",
      name: "Camiseta Nike Dri-FIT Park Masculina",
      color: "Cor: Preto",
      sizes: [
        { label: "P", sku: "962114020001" },
        { label: "M", sku: "962114020002" },
        { label: "G", sku: "962114020003" },
        { label: "GG", sku: "962114020004" },
      ],
    },
    {
      query: "berm oxer treino G",
      brand: "OXER",
      category: "Vestuário",
      name: "Bermuda Oxer Treino Leve Masculina",
      color: "Cor: Grafite",
      sizes: [
        { label: "P", sku: "974308310001" },
        { label: "M", sku: "974308310002" },
        { label: "G", sku: "974308310003" },
        { label: "GG", sku: "974308310004" },
      ],
    },
  ];

  let activeStep = 1;
  let activePresetIdx = 0;
  let activeSizeIdx = 2; // 41 ou G por padrão
  let activeCodeMode = "pdv"; // "pdv" | "rfid"
  let ignoreObserverUntil = 0;

  /* ── 1. Tema claro / escuro sincronizado ── */
  function applyTheme(isDark) {
    const meta = $("#meta-theme-color");
    if (isDark) {
      document.documentElement.setAttribute("data-theme", "dark");
      if (meta) meta.setAttribute("content", "#0a0b0e");
    } else {
      document.documentElement.removeAttribute("data-theme");
      if (meta) meta.setAttribute("content", "#e11d3f");
    }
    try {
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? "dark" : "light");
    } catch (_e) {}
  }

  const themeBtn = $("#theme-toggle-btn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      applyTheme(!isDark);
    });
  }

  /* ── 2. Code 128 real na etiqueta do Hero ── */
  function renderHeroTicketBarcode() {
    const el = $("#hero-ticket-barcode");
    if (!el || !window.BarcodeGenerator) return;
    try {
      el.innerHTML = window.BarcodeGenerator.toSVGString("BUSCASKU", {
        format: "code128",
        height: 44,
        moduleWidth: 1.8,
        showText: true,
        fontSize: 12,
      });
    } catch (_err) {}
  }

  /* ── 3. Simulador Interativo (Busca + Grade + Code 128 PDV + QR RFID) ── */
  function getCurrentSelection() {
    const prod = DEMO_PRODUCTS[activePresetIdx] || DEMO_PRODUCTS[0];
    const safeSizeIdx = Math.min(activeSizeIdx, prod.sizes.length - 1);
    const sizeObj = prod.sizes[safeSizeIdx] || prod.sizes[0];
    return { prod, sizeObj, safeSizeIdx };
  }

  function renderLiveCodes() {
    const { prod, sizeObj, safeSizeIdx } = getCurrentSelection();

    // Etapa 2 (Busca + grade)
    const qEl = $("#sim-search-query");
    const bEl = $("#sim-p-brand");
    const cEl = $("#sim-p-cat");
    const nEl = $("#sim-p-name");
    const colEl = $("#sim-p-color");
    const skuPrev = $("#sim-sku-preview");
    const sizesList = $("#sim-sizes-list");

    if (qEl) qEl.textContent = prod.query;
    if (bEl) bEl.textContent = prod.brand;
    if (cEl) cEl.textContent = prod.category;
    if (nEl) nEl.textContent = prod.name;
    if (colEl) colEl.textContent = prod.color;
    if (skuPrev) skuPrev.textContent = sizeObj.sku;

    const buildSizeButtons = (container) => {
      if (!container) return;
      container.innerHTML = prod.sizes
        .map(
          (sz, idx) =>
            `<button type="button" class="sim-size-btn${idx === safeSizeIdx ? " is-active" : ""}" data-size-idx="${idx}">${sz.label}</button>`
        )
        .join("");
    };
    buildSizeButtons(sizesList);
    buildSizeButtons($("#sim-live-sizes"));

    // Etapas 3 e 4 (Painel real PDV / RFID)
    const liveName = $("#sim-live-name");
    const liveSize = $("#sim-live-size");
    const liveSku = $("#sim-live-sku");
    if (liveName) liveName.textContent = prod.name;
    if (liveSize) liveSize.textContent = sizeObj.label;
    if (liveSku) liveSku.textContent = sizeObj.sku;

    const barSvg = $("#sim-barcode-svg");
    if (barSvg && window.BarcodeGenerator) {
      try {
        barSvg.innerHTML = window.BarcodeGenerator.toSVGString(sizeObj.sku, {
          format: "code128",
          height: 76,
          moduleWidth: 2,
          showText: true,
          fontSize: 14,
        });
      } catch (_err) {}
    }

    const qrSvg = $("#sim-qr-svg");
    if (qrSvg && window.QRCodeGenerator) {
      try {
        qrSvg.innerHTML = window.QRCodeGenerator.toSVGString(sizeObj.sku, 4);
      } catch (_err) {}
    }

    // Presets ativos
    $$("[data-preset]").forEach((btn) => {
      btn.classList.toggle("is-active", Number(btn.dataset.preset) === activePresetIdx);
    });
  }

  function setCodeMode(mode) {
    activeCodeMode = mode === "rfid" ? "rfid" : "pdv";
    const isPdv = activeCodeMode === "pdv";
    const barPanel = $("#sim-barcode-panel");
    const qrPanel = $("#sim-qr-panel");
    const pdvBtn = $("#sim-mode-pdv");
    const rfidBtn = $("#sim-mode-rfid");

    if (barPanel) barPanel.hidden = !isPdv;
    if (qrPanel) qrPanel.hidden = isPdv;
    if (pdvBtn) {
      pdvBtn.classList.toggle("is-active", isPdv);
      pdvBtn.setAttribute("aria-selected", String(isPdv));
    }
    if (rfidBtn) {
      rfidBtn.classList.toggle("is-active", !isPdv);
      rfidBtn.setAttribute("aria-selected", String(!isPdv));
    }
  }

  const STEP_META = {
    1: { label: "ETAPA 01 · SITUAÇÃO NO CAIXA", view: "1" },
    2: { label: "ETAPA 02 · BUSCA E GRADE NO BUSCASKU", view: "2" },
    3: { label: "ETAPA 03 · CÓDIGO DE BARRAS NO PDV", view: "3", mode: "pdv" },
    4: { label: "ETAPA 04 · QR CODE NO COLETOR RFID", view: "3", mode: "rfid" },
  };

  function setStep(stepNum) {
    const clamped = Math.max(1, Math.min(4, Number(stepNum) || 1));
    activeStep = clamped;
    const meta = STEP_META[clamped];

    $$(".flow-step").forEach((el) => {
      const isAct = Number(el.dataset.step) === clamped;
      el.classList.toggle("is-active", isAct);
      if (isAct) el.setAttribute("aria-current", "step");
      else el.removeAttribute("aria-current");
    });

    $$("[data-step-btn]").forEach((btn) => {
      const isAct = Number(btn.dataset.stepBtn) === clamped;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-selected", String(isAct));
    });

    const lbl = $("#sim-stage-label");
    const ind = $("#sim-stage-step-indicator");
    if (lbl) lbl.textContent = meta.label;
    if (ind) ind.textContent = `${clamped} / 4`;

    $$("[data-sim-view]").forEach((v) => {
      v.hidden = v.dataset.simView !== meta.view;
    });

    if (meta.mode) {
      setCodeMode(meta.mode);
    }
  }

  // Interações delegadas
  document.addEventListener("click", (ev) => {
    const gotoBtn = ev.target.closest("[data-goto-step]");
    if (gotoBtn) {
      ignoreObserverUntil = Date.now() + 700;
      setStep(Number(gotoBtn.dataset.gotoStep));
      return;
    }

    const pillBtn = ev.target.closest("[data-step-btn]");
    if (pillBtn) {
      ignoreObserverUntil = Date.now() + 700;
      setStep(Number(pillBtn.dataset.stepBtn));
      return;
    }

    const stepEl = ev.target.closest(".flow-step");
    if (stepEl) {
      ignoreObserverUntil = Date.now() + 700;
      setStep(Number(stepEl.dataset.step));
      if (window.innerWidth <= 900) {
        const stage = $("#sim-stage");
        if (stage) {
          const reduced =
            document.documentElement.getAttribute("data-motion") === "reduced" ||
            (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
          stage.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
        }
      }
      return;
    }

    const presetBtn = ev.target.closest("[data-preset]");
    if (presetBtn) {
      activePresetIdx = Number(presetBtn.dataset.preset) || 0;
      activeSizeIdx = 2;
      renderLiveCodes();
      return;
    }

    const sizeBtn = ev.target.closest("[data-size-idx]");
    if (sizeBtn) {
      activeSizeIdx = Number(sizeBtn.dataset.sizeIdx) || 0;
      renderLiveCodes();
      return;
    }

    const modeBtn = ev.target.closest("[data-sim-mode]");
    if (modeBtn) {
      const nextMode = modeBtn.dataset.simMode;
      setCodeMode(nextMode);
      ignoreObserverUntil = Date.now() + 700;
      setStep(nextMode === "rfid" ? 4 : 3);
      return;
    }

    const copyBtn = ev.target.closest("#sim-copy-sku-btn");
    if (copyBtn) {
      const { sizeObj } = getCurrentSelection();
      const showResult = (ok) => {
        copyBtn.textContent = ok ? "Copiado ✓" : "Erro";
        setTimeout(() => {
          copyBtn.textContent = "Copiar";
        }, 1400);
      };
      const fallbackCopy = () => {
        try {
          const ta = document.createElement("textarea");
          ta.value = sizeObj.sku;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand("copy");
          document.body.removeChild(ta);
          showResult(Boolean(ok));
        } catch (_err) {
          showResult(false);
        }
      };
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard.writeText(sizeObj.sku).then(
          () => showResult(true),
          () => fallbackCopy()
        );
      } else {
        fallbackCopy();
      }
    }
  });

  // Acessibilidade de teclado nas etapas
  $$(".flow-step").forEach((el) => {
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        ignoreObserverUntil = Date.now() + 700;
        setStep(Number(el.dataset.step));
      }
    });
  });

  /* ── 4. Barra de progresso de scroll (GPU composite) ── */
  (function initScrollProgress() {
    const bar = $("#sobre-progress-bar");
    if (!bar) return;
    let rafId = null;

    function update() {
      rafId = null;
      const doc = document.documentElement;
      const max = Math.max(1, (doc.scrollHeight || 0) - window.innerHeight);
      const ratio = Math.max(0, Math.min(1, (window.scrollY || 0) / max));
      bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    window.addEventListener(
      "scroll",
      () => {
        if (!rafId) rafId = window.requestAnimationFrame(update);
      },
      { passive: true }
    );
    update();
  })();

  /* ── 5. Scroll Reveal + Sync das etapas no desktop ── */
  (function initObservers() {
    const revealEls = $$("[data-reveal]");
    const reduced =
      document.documentElement.getAttribute("data-motion") === "reduced" ||
      (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    if (reduced || !("IntersectionObserver" in window)) {
      revealEls.forEach((el) => el.classList.add("is-visible"));
    } else {
      const revealObs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-visible");
              revealObs.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.1, rootMargin: "0px 0px -36px 0px" }
      );
      revealEls.forEach((el) => revealObs.observe(el));
    }

    if ("IntersectionObserver" in window) {
      const stepObs = new IntersectionObserver(
        (entries) => {
          if (Date.now() < ignoreObserverUntil) return;
          if (window.innerWidth <= 900) return; // no mobile o palco fica no topo, controlada pelos pills/clique
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              const s = Number(entry.target.dataset.step);
              if (s && s !== activeStep) {
                setStep(s);
              }
            }
          });
        },
        { rootMargin: "-36% 0px -42% 0px", threshold: 0.1 }
      );
      $$(".flow-step").forEach((el) => stepObs.observe(el));
    }
  })();

  renderHeroTicketBarcode();
  renderLiveCodes();
  setStep(1);
})();
