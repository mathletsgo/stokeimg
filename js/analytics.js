/* BuscaSKU — Telemetria anônima leve (zero dados pessoais / sem IP ou GPS) */
(function () {
  "use strict";

  const UID_KEY = "buscasku_anon_uid_v1";
  const IGNORE_KEY = "buscasku_analytics_ignore_v1";
  const GEO_CACHE_KEY = "buscasku_geo_cache_v1";
  const DEDUP_PREFIX = "buscasku_hit_ts_";
  const DEDUP_WINDOW_MS = 60 * 1000;

  const BR_UF = {
    acre: "AC",
    alagoas: "AL",
    amapa: "AP",
    amazonas: "AM",
    bahia: "BA",
    ceara: "CE",
    "distrito federal": "DF",
    "espirito santo": "ES",
    goias: "GO",
    maranhao: "MA",
    "mato grosso": "MT",
    "mato grosso do sul": "MS",
    "minas gerais": "MG",
    para: "PA",
    paraiba: "PB",
    parana: "PR",
    pernambuco: "PE",
    piaui: "PI",
    "rio de janeiro": "RJ",
    "rio grande do norte": "RN",
    "rio grande do sul": "RS",
    rondonia: "RO",
    roraima: "RR",
    "santa catarina": "SC",
    "sao paulo": "SP",
    sergipe: "SE",
    tocantins: "TO",
  };

  function normRegion(region) {
    const raw = String(region || "").trim();
    if (!raw) return "";
    if (raw.length === 2) return raw.toUpperCase();
    const key = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/^state of\s+/i, "")
      .replace(/^estado de\s+/i, "")
      .trim();
    return BR_UF[key] || raw.slice(0, 18);
  }

  function formatCityState(city, region) {
    const c = String(city || "").trim();
    const r = normRegion(region);
    if (c && r) return c + ", " + r;
    return c || r || "";
  }

  function detectPage() {
    try {
      const attr =
        document.documentElement &&
        document.documentElement.getAttribute("data-page");
      if (attr) {
        return attr === "none" ? "" : attr;
      }
      const path = String(window.location.pathname || "").toLowerCase();
      if (path.includes("painel-acessos")) return "";
      if (path.includes("separacao")) return "oms";
      if (path.includes("gerador")) return "gerador";
      if (path.includes("combos-loja") || path.includes("combos-natal")) return "combos";
      if (path.includes("ruptura-loja")) return "ruptura";
      if (path.includes("cronograma")) return "cronograma";
      return "catalogo";
    } catch (_e) {
      return "catalogo";
    }
  }

  function getAnonUid() {
    try {
      let uid = localStorage.getItem(UID_KEY);
      if (!uid || uid.length < 6) {
        const rand = Math.random().toString(36).slice(2, 8);
        const tail = Date.now().toString(36).slice(-3);
        uid = (rand + tail).slice(0, 8).toLowerCase();
        localStorage.setItem(UID_KEY, uid);
      }
      return uid;
    } catch (_e) {
      return "anon" + Math.random().toString(36).slice(2, 6);
    }
  }

  function isIgnoredDevice() {
    try {
      return localStorage.getItem(IGNORE_KEY) === "1";
    } catch (_e) {
      return false;
    }
  }

  function shouldDedup(page) {
    try {
      const key = DEDUP_PREFIX + page;
      const prev = Number(sessionStorage.getItem(key) || 0);
      const now = Date.now();
      if (prev && now - prev < DEDUP_WINDOW_MS) return true;
      sessionStorage.setItem(key, String(now));
      return false;
    } catch (_e) {
      return false;
    }
  }

  function formatLocalDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function detectDeviceType() {
    try {
      const ua = navigator.userAgent || "";
      if (/Mobi|Android|iPhone|iPad|iPod/i.test(ua) || window.innerWidth < 860) {
        return "Mobile";
      }
      return "Desktop";
    } catch (_e) {
      return "Mobile";
    }
  }

  function detectMode() {
    try {
      const standalone =
        (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
        window.navigator.standalone === true;
      return standalone ? "PWA" : "Web";
    } catch (_e) {
      return "Web";
    }
  }

  function getDbUrl() {
    const raw = String(window.BUSCASKU_FIREBASE_URL || "").trim().replace(/\/+$/, "");
    if (!raw) return "";
    return /^https?:\/\//i.test(raw) ? raw : "https://" + raw;
  }

  function fetchJsonTimeout(url, timeoutMs) {
    return new Promise(function (resolve) {
      let done = false;
      const timer = setTimeout(function () {
        if (!done) {
          done = true;
          resolve(null);
        }
      }, timeoutMs);
      fetch(url, { cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(data);
          }
        })
        .catch(function () {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(null);
          }
        });
    });
  }

  async function getApproxLocation() {
    try {
      const cached = sessionStorage.getItem(GEO_CACHE_KEY);
      if (cached !== null) return cached;
    } catch (_e) {}

    let loc = "";
    const g1 = await fetchJsonTimeout("https://get.geojs.io/v1/ip/geo.json", 2500);
    if (g1 && (g1.city || g1.region)) {
      loc = formatCityState(g1.city, g1.region);
    }
    if (!loc) {
      const g2 = await fetchJsonTimeout("https://ipwho.is/", 2500);
      if (g2 && g2.success !== false && (g2.city || g2.region || g2.region_code)) {
        loc = formatCityState(g2.city, g2.region_code || g2.region);
      }
    }

    try {
      if (loc) sessionStorage.setItem(GEO_CACHE_KEY, loc);
    } catch (_e) {}
    return loc;
  }

  async function sendHit() {
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (isIgnoredDevice()) return;

      const page = detectPage();
      if (!page) return;

      const dbUrl = getDbUrl();
      if (!dbUrl) return;

      if (shouldDedup(page)) return;

      const now = new Date();
      const dayKey = formatLocalDate(now);
      const loc = await getApproxLocation();
      const payload = {
        ts: now.getTime(),
        h: now.getHours(),
        p: page,
        u: getAnonUid(),
        d: detectDeviceType(),
        m: detectMode(),
      };
      if (loc) payload.l = loc;

      fetch(dbUrl + "/acessos/" + encodeURIComponent(dayKey) + ".json", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(function () {});
    } catch (_e) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", sendHit, { once: true });
  } else {
    sendHit();
  }
})();
