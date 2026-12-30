/**
 * ============================================================================
 * BUSCASKU — SINCRONIZAÇÃO EM TEMPO REAL (FIREBASE REALTIME DATABASE REST + SSE)
 * - Zero dependências externas, leve e 100% compatível com PWA / Vercel estático.
 * - Qualquer aparelho que sobe um PDF publica a lista ativa na nuvem.
 * - Todos os outros aparelhos recebem a lista, as marcações (Escolhido / Ruptura)
 *   com o nome de quem marcou, e quem está online em tempo real.
 * ============================================================================
 */
(function () {
  "use strict";

  const STORAGE_URL_KEY = "buscasku_firebase_url_v1";
  const STORAGE_USER_NAME_KEY = "buscasku_picker_name_v1";
  const STORAGE_CLIENT_ID_KEY = "buscasku_client_id_v1";
  const ACTIVE_PATH = "lista_ativa";
  const HEARTBEAT_MS = 15000;
  const PRESENCE_TTL_MS = 45000;

  let eventSource = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let currentState = null;
  let stateCallback = null;
  let statusCallback = null;

  function normalizeDbUrl(raw) {
    if (!raw) return "";
    let url = String(raw).trim().replace(/\/+$/, "");
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) {
      url = "https://" + url;
    }
    return url;
  }

  function getDbUrl() {
    const fromConfig = normalizeDbUrl(window.BUSCASKU_FIREBASE_URL);
    if (fromConfig) return fromConfig;
    try {
      return normalizeDbUrl(localStorage.getItem(STORAGE_URL_KEY));
    } catch (_e) {
      return "";
    }
  }

  function setDbUrl(raw) {
    const clean = normalizeDbUrl(raw);
    try {
      if (clean) localStorage.setItem(STORAGE_URL_KEY, clean);
      else localStorage.removeItem(STORAGE_URL_KEY);
    } catch (_e) {}
    return clean;
  }

  function getUserName() {
    try {
      return String(localStorage.getItem(STORAGE_USER_NAME_KEY) || "").trim();
    } catch (_e) {
      return "";
    }
  }

  function setUserName(raw) {
    const clean = String(raw || "").trim().slice(0, 24);
    try {
      if (clean) localStorage.setItem(STORAGE_USER_NAME_KEY, clean);
      else localStorage.removeItem(STORAGE_USER_NAME_KEY);
    } catch (_e) {}
    if (isConfigured()) {
      sendHeartbeat();
    }
    return clean;
  }

  function getClientId() {
    try {
      let id = sessionStorage.getItem(STORAGE_CLIENT_ID_KEY);
      if (!id) {
        id = "dev_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now().toString(36);
        sessionStorage.setItem(STORAGE_CLIENT_ID_KEY, id);
      }
      return id;
    } catch (_e) {
      return "dev_" + Math.random().toString(36).slice(2, 10);
    }
  }

  function isConfigured() {
    return Boolean(getDbUrl());
  }

  // Firebase não permite . # $ [ ] / em chaves de objeto
  function encodeKey(key) {
    return String(key || "")
      .replace(/%/g, "%25")
      .replace(/\./g, "%2E")
      .replace(/#/g, "%23")
      .replace(/\$/g, "%24")
      .replace(/\[/g, "%5B")
      .replace(/\]/g, "%5D")
      .replace(/\//g, "%2F");
  }

  function decodeKey(safeKey) {
    try {
      return decodeURIComponent(String(safeKey || ""));
    } catch (_e) {
      return String(safeKey || "");
    }
  }

  function parseMarkMap(obj) {
    const keys = [];
    const byMap = {};
    const qtyMap = {};
    if (!obj || typeof obj !== "object") return { keys, byMap, qtyMap };
    for (const [k, v] of Object.entries(obj)) {
      if (!v) continue;
      const decoded = decodeKey(k);
      keys.push(decoded);
      if (typeof v === "object") {
        if (v.by) byMap[decoded] = String(v.by).trim();
        const q = Number(v.qty);
        if (Number.isFinite(q) && q > 0) qtyMap[decoded] = Math.floor(q);
      }
    }
    return { keys, byMap, qtyMap };
  }

  function getOnlineUsersFromState() {
    if (!currentState || !currentState.presence || typeof currentState.presence !== "object") {
      return [];
    }
    const now = Date.now();
    const list = [];
    for (const [id, entry] of Object.entries(currentState.presence)) {
      if (!entry || typeof entry !== "object") continue;
      const lastSeen = Number(entry.lastSeen || 0);
      if (now - lastSeen <= PRESENCE_TTL_MS) {
        list.push({
          id,
          name: String(entry.name || "Sem nome").trim() || "Sem nome",
          lastSeen,
        });
      }
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }

  function emitStatus(status) {
    if (typeof statusCallback === "function") {
      try {
        statusCallback(status, getOnlineUsersFromState());
      } catch (_e) {}
    }
  }

  function emitState(changeType) {
    if (typeof stateCallback !== "function") return;
    const chosen = parseMarkMap(currentState && currentState.chosen);
    const rupture = parseMarkMap(currentState && currentState.rupture);
    const hard = parseMarkMap(currentState && currentState.hard);
    const onlineUsers = getOnlineUsersFromState();

    try {
      stateCallback(
        {
          ...(currentState || {}),
          chosenKeys: chosen.keys,
          chosenBy: chosen.byMap,
          chosenQty: chosen.qtyMap,
          ruptureKeys: rupture.keys,
          ruptureBy: rupture.byMap,
          hardKeys: hard.keys,
          hardBy: hard.byMap,
          onlineUsers,
        },
        { type: changeType }
      );
    } catch (err) {
      console.error("[BuscaSkuSync] Erro no callback de estado:", err);
    }
  }

  function applyPathUpdate(path, data, suppressEmit) {
    if (!path || path === "/") {
      currentState = data && typeof data === "object" ? data : { chosen: {}, rupture: {}, hard: {}, presence: {} };
      if (!currentState.chosen || typeof currentState.chosen !== "object") currentState.chosen = {};
      if (!currentState.rupture || typeof currentState.rupture !== "object") currentState.rupture = {};
      if (!currentState.hard || typeof currentState.hard !== "object") currentState.hard = {};
      if (!currentState.presence || typeof currentState.presence !== "object") currentState.presence = {};
      if (!suppressEmit) {
        emitState("list");
        emitStatus("connected");
      }
      return "list";
    }

    if (!currentState) currentState = { chosen: {}, rupture: {}, hard: {}, presence: {} };
    const parts = path.replace(/^\/+/, "").split("/");
    const rootKey = parts[0];

    if (rootKey === "chosen" || rootKey === "rupture" || rootKey === "hard") {
      if (parts.length === 1) {
        currentState[rootKey] = data && typeof data === "object" ? data : {};
      } else {
        if (!currentState[rootKey] || typeof currentState[rootKey] !== "object") {
          currentState[rootKey] = {};
        }
        const itemKey = parts[1];
        if (data === null || data === false) {
          delete currentState[rootKey][itemKey];
        } else {
          currentState[rootKey][itemKey] = data;
        }
      }
      if (!suppressEmit) emitState("marks");
      return "marks";
    } else if (rootKey === "presence") {
      if (parts.length === 1) {
        currentState.presence = data && typeof data === "object" ? data : {};
      } else {
        if (!currentState.presence || typeof currentState.presence !== "object") {
          currentState.presence = {};
        }
        const devId = parts[1];
        if (data === null) {
          delete currentState.presence[devId];
        } else {
          currentState.presence[devId] = data;
        }
      }
      if (!suppressEmit) {
        emitState("presence");
        emitStatus("connected");
      }
      return "presence";
    } else if (parts.length === 1) {
      currentState[rootKey] = data;
      if (!suppressEmit) emitState("list");
      return "list";
    }
    return null;
  }

  async function sendHeartbeat() {
    const dbUrl = getDbUrl();
    if (!dbUrl) return;
    const clientId = getClientId();
    const payload = {
      name: getUserName() || "Separador",
      lastSeen: Date.now(),
    };
    try {
      await fetch(`${dbUrl}/${ACTIVE_PATH}/presence/${encodeURIComponent(clientId)}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (_e) {}
  }

  function removePresence() {
    const dbUrl = getDbUrl();
    if (!dbUrl) return;
    const clientId = getClientId();
    try {
      fetch(`${dbUrl}/${ACTIVE_PATH}/presence/${encodeURIComponent(clientId)}.json`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => {});
    } catch (_e) {}
  }

  function startHeartbeat() {
    stopHeartbeat();
    sendHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (!document.hidden) {
        sendHeartbeat();
      }
      emitStatus(eventSource && eventSource.readyState === 1 ? "connected" : "offline");
    }, HEARTBEAT_MS);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function disconnect() {
    stopHeartbeat();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (eventSource) {
      try {
        eventSource.close();
      } catch (_e) {}
      eventSource = null;
    }
  }

  function connectStream() {
    disconnect();
    const dbUrl = getDbUrl();
    if (!dbUrl) {
      emitStatus("unconfigured");
      return;
    }

    emitStatus("connecting");
    const streamUrl = `${dbUrl}/${ACTIVE_PATH}.json`;

    try {
      eventSource = new EventSource(streamUrl);
    } catch (err) {
      console.error("[BuscaSkuSync] Falha ao abrir EventSource:", err);
      emitStatus("offline");
      return;
    }

    eventSource.onopen = function () {
      emitStatus("connected");
      startHeartbeat();
    };

    eventSource.addEventListener("put", function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        applyPathUpdate(msg.path, msg.data);
      } catch (err) {
        console.error("[BuscaSkuSync] Erro ao processar evento put:", err);
      }
    });

    eventSource.addEventListener("patch", function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.data && typeof msg.data === "object") {
          const basePath = msg.path === "/" ? "" : msg.path;
          const rank = { presence: 1, marks: 2, list: 3 };
          let topChange = null;
          for (const [k, v] of Object.entries(msg.data)) {
            const kind = applyPathUpdate(`${basePath}/${k}`, v, true);
            if (kind && (!topChange || rank[kind] > rank[topChange])) {
              topChange = kind;
            }
          }
          if (topChange) {
            emitState(topChange);
            if (topChange === "presence" || topChange === "list") {
              emitStatus("connected");
            }
          }
        }
      } catch (err) {
        console.error("[BuscaSkuSync] Erro ao processar evento patch:", err);
      }
    });

    eventSource.addEventListener("cancel", function () {
      emitStatus("offline");
      disconnect();
    });

    eventSource.onerror = function () {
      emitStatus("offline");
      disconnect();
      reconnectTimer = setTimeout(connectStream, 4000);
    };
  }

  function subscribe(onStateChange, onStatusChange) {
    stateCallback = onStateChange;
    statusCallback = onStatusChange;
    connectStream();
  }

  async function publishActiveList(record, chosenArray, ruptureArray, hardArray) {
    const dbUrl = getDbUrl();
    if (!dbUrl || !record) return false;

    const myName = getUserName() || "Separador";
    const chosenMap = {};
    (chosenArray || []).forEach((k) => {
      chosenMap[encodeKey(k)] = { by: myName, at: Date.now() };
    });

    const ruptureMap = {};
    (ruptureArray || []).forEach((k) => {
      ruptureMap[encodeKey(k)] = { by: myName, at: Date.now() };
    });

    const hardMap = {};
    (hardArray || []).forEach((k) => {
      hardMap[encodeKey(k)] = { by: myName, at: Date.now() };
    });

    const presenceMap = (currentState && currentState.presence) ? currentState.presence : {};
    presenceMap[getClientId()] = { name: myName, lastSeen: Date.now() };

    // Omite record.images (base64 pesados do PDF) — os aparelhos carregam fotos da CDN Centauro
    const payload = {
      id: record.id,
      name: record.name,
      savedAt: record.savedAt || Date.now(),
      pdfDateTime: record.pdfDateTime || "",
      items: Array.isArray(record.items) ? record.items : [],
      rawRowCount: record.rawRowCount || 0,
      rawImageCount: record.rawImageCount || 0,
      mismatch: Boolean(record.mismatch),
      alignedByPosition: Boolean(record.alignedByPosition),
      missingPhotoCount: record.missingPhotoCount || 0,
      pageCount: record.pageCount || 1,
      chosen: chosenMap,
      rupture: ruptureMap,
      hard: hardMap,
      presence: presenceMap,
      uploadedBy: myName,
      updatedAt: Date.now(),
    };

    try {
      const res = await fetch(`${dbUrl}/${ACTIVE_PATH}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao publicar lista ativa:", err);
      return false;
    }
  }

  async function setChosen(itemKey, isChosen, qty) {
    const dbUrl = getDbUrl();
    if (!dbUrl || !itemKey) return false;
    const safeKey = encodeKey(itemKey);
    const safeQty = Math.max(1, Math.floor(Number(qty) || 1));
    const body = JSON.stringify({
      by: getUserName() || "Separador",
      at: Date.now(),
      qty: safeQty,
    });
    try {
      const reqs = [
        fetch(`${dbUrl}/${ACTIVE_PATH}/chosen/${encodeURIComponent(safeKey)}.json`, {
          method: isChosen ? "PUT" : "DELETE",
          headers: isChosen ? { "Content-Type": "application/json" } : undefined,
          body: isChosen ? body : undefined,
        }),
      ];
      if (isChosen) {
        reqs.push(
          fetch(`${dbUrl}/${ACTIVE_PATH}/rupture/${encodeURIComponent(safeKey)}.json`, {
            method: "DELETE",
          }),
          fetch(`${dbUrl}/${ACTIVE_PATH}/hard/${encodeURIComponent(safeKey)}.json`, {
            method: "DELETE",
          })
        );
      }
      await Promise.all(reqs);
      return true;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao sincronizar escolhido:", err);
      return false;
    }
  }

  async function setRupture(itemKey, isRupture) {
    const dbUrl = getDbUrl();
    if (!dbUrl || !itemKey) return false;
    const safeKey = encodeKey(itemKey);
    const body = JSON.stringify({ by: getUserName() || "Separador", at: Date.now() });
    try {
      const reqs = [
        fetch(`${dbUrl}/${ACTIVE_PATH}/rupture/${encodeURIComponent(safeKey)}.json`, {
          method: isRupture ? "PUT" : "DELETE",
          headers: isRupture ? { "Content-Type": "application/json" } : undefined,
          body: isRupture ? body : undefined,
        }),
      ];
      if (isRupture) {
        reqs.push(
          fetch(`${dbUrl}/${ACTIVE_PATH}/chosen/${encodeURIComponent(safeKey)}.json`, {
            method: "DELETE",
          })
        );
      }
      await Promise.all(reqs);
      return true;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao sincronizar ruptura:", err);
      return false;
    }
  }

  async function setHard(itemKey, isHard) {
    const dbUrl = getDbUrl();
    if (!dbUrl || !itemKey) return false;
    const safeKey = encodeKey(itemKey);
    const body = JSON.stringify({ by: getUserName() || "Separador", at: Date.now() });
    try {
      await fetch(`${dbUrl}/${ACTIVE_PATH}/hard/${encodeURIComponent(safeKey)}.json`, {
        method: isHard ? "PUT" : "DELETE",
        headers: isHard ? { "Content-Type": "application/json" } : undefined,
        body: isHard ? body : undefined,
      });
      return true;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao sincronizar difícil:", err);
      return false;
    }
  }

  async function clearChosen() {
    const dbUrl = getDbUrl();
    if (!dbUrl) return false;
    try {
      const res = await fetch(`${dbUrl}/${ACTIVE_PATH}/chosen.json`, { method: "DELETE" });
      return res.ok;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao limpar escolhidos:", err);
      return false;
    }
  }

  async function clearRupture() {
    const dbUrl = getDbUrl();
    if (!dbUrl) return false;
    try {
      const res = await fetch(`${dbUrl}/${ACTIVE_PATH}/rupture.json`, { method: "DELETE" });
      return res.ok;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao limpar rupturas:", err);
      return false;
    }
  }

  /* ── Ocorrências persistentes por SKU (/ocorrencias_sku) ── */
  const ISSUES_PATH = "ocorrencias_sku";
  let issuesSource = null;
  let issuesReconnectTimer = null;
  let issuesCallback = null;
  let currentIssues = {};

  function decodeIssuesMap(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v === "object" && v.type) {
        out[decodeKey(k)] = v;
      }
    }
    return out;
  }

  function emitIssues() {
    if (typeof issuesCallback === "function") {
      issuesCallback({ ...currentIssues });
    }
  }

  function disconnectIssues() {
    if (issuesSource) {
      try {
        issuesSource.close();
      } catch (_e) {}
      issuesSource = null;
    }
    clearTimeout(issuesReconnectTimer);
    issuesReconnectTimer = null;
  }

  function connectIssuesStream() {
    disconnectIssues();
    const dbUrl = getDbUrl();
    if (!dbUrl) return;
    try {
      issuesSource = new EventSource(`${dbUrl}/${ISSUES_PATH}.json`);
    } catch (_e) {
      return;
    }
    issuesSource.addEventListener("put", function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        const path = msg.path || "/";
        if (path === "/") {
          currentIssues = decodeIssuesMap(msg.data);
        } else {
          const seg = path.replace(/^\/+/, "").split("/")[0];
          if (seg) {
            const dk = decodeKey(seg);
            if (msg.data && typeof msg.data === "object" && msg.data.type) {
              currentIssues[dk] = msg.data;
            } else {
              delete currentIssues[dk];
            }
          }
        }
        emitIssues();
      } catch (_e) {}
    });
    issuesSource.addEventListener("patch", function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.data && typeof msg.data === "object") {
          for (const [k, v] of Object.entries(msg.data)) {
            const dk = decodeKey(k);
            if (v && typeof v === "object" && v.type) {
              currentIssues[dk] = v;
            } else {
              delete currentIssues[dk];
            }
          }
          emitIssues();
        }
      } catch (_e) {}
    });
    issuesSource.onerror = function () {
      disconnectIssues();
      issuesReconnectTimer = setTimeout(connectIssuesStream, 6000);
    };
  }

  function subscribeIssues(onIssuesChange) {
    issuesCallback = onIssuesChange;
    connectIssuesStream();
  }

  async function setItemIssue(itemKey, type, reason) {
    const dbUrl = getDbUrl();
    if (!dbUrl || !itemKey) return false;
    const safeKey = encodeKey(itemKey);
    const payload = {
      type: type === "not_found" ? "not_found" : "defect",
      reason: String(reason || "").trim().slice(0, 180),
      by: getUserName() || "Separador",
      at: Date.now(),
    };
    try {
      const res = await fetch(`${dbUrl}/${ISSUES_PATH}/${encodeURIComponent(safeKey)}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao salvar ocorrência:", err);
      return false;
    }
  }

  async function clearItemIssue(itemKey) {
    const dbUrl = getDbUrl();
    if (!dbUrl || !itemKey) return false;
    const safeKey = encodeKey(itemKey);
    try {
      const res = await fetch(`${dbUrl}/${ISSUES_PATH}/${encodeURIComponent(safeKey)}.json`, {
        method: "DELETE",
      });
      return res.ok;
    } catch (err) {
      console.error("[BuscaSkuSync] Erro ao remover ocorrência:", err);
      return false;
    }
  }

  /* ── Listas auxiliares em tempo real: Retirada (/retirada_ativa) e Tratamento (/tratamento_ativo) ── */
  function createNodeSubscriber(nodePath) {
    let source = null;
    let timer = null;
    let callback = null;
    let state = null;

    function emit() {
      if (typeof callback === "function") {
        try {
          callback(state && typeof state === "object" ? { ...state } : null);
        } catch (err) {
          console.error(`[BuscaSkuSync] Erro no callback de ${nodePath}:`, err);
        }
      }
    }

    function stop() {
      if (source) {
        try {
          source.close();
        } catch (_e) {}
        source = null;
      }
      clearTimeout(timer);
      timer = null;
    }

    function connect() {
      stop();
      const dbUrl = getDbUrl();
      if (!dbUrl) return;
      try {
        source = new EventSource(`${dbUrl}/${nodePath}.json`);
      } catch (_e) {
        return;
      }
      source.addEventListener("put", function (ev) {
        try {
          const msg = JSON.parse(ev.data);
          const path = msg.path || "/";
          if (path === "/") {
            state = msg.data && typeof msg.data === "object" ? msg.data : null;
          } else {
            if (!state || typeof state !== "object") state = {};
            const seg = path.replace(/^\/+/, "").split("/")[0];
            if (seg) {
              if (msg.data === null) delete state[seg];
              else state[seg] = msg.data;
            }
          }
          emit();
        } catch (_e) {}
      });
      source.addEventListener("patch", function (ev) {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.data && typeof msg.data === "object") {
            if (!state || typeof state !== "object") state = {};
            for (const [k, v] of Object.entries(msg.data)) {
              if (v === null) delete state[k];
              else state[k] = v;
            }
            emit();
          }
        } catch (_e) {}
      });
      source.onerror = function () {
        stop();
        timer = setTimeout(connect, 6000);
      };
    }

    return {
      subscribe(cb) {
        callback = cb;
        connect();
      },
      disconnect: stop,
    };
  }

  const pickupSub = createNodeSubscriber("retirada_ativa");
  const treatmentSub = createNodeSubscriber("tratamento_ativo");

  function disconnectAll() {
    disconnect();
    disconnectIssues();
    pickupSub.disconnect();
    treatmentSub.disconnect();
  }

  window.addEventListener("pagehide", removePresence);
  window.addEventListener("beforeunload", removePresence);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && isConfigured()) {
      sendHeartbeat();
    }
  });

  window.BuscaSkuSync = {
    getDbUrl,
    setDbUrl,
    getUserName,
    setUserName,
    isConfigured,
    subscribe,
    disconnect: disconnectAll,
    publishActiveList,
    setChosen,
    setRupture,
    setHard,
    clearChosen,
    clearRupture,
    subscribeIssues,
    setItemIssue,
    clearItemIssue,
    subscribePickup: pickupSub.subscribe,
    subscribeTreatment: treatmentSub.subscribe,
  };
})();
