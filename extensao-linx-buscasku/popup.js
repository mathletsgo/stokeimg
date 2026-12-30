(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const STATUS_LABELS = {
    idle: "Aguardando",
    syncing: "Sincronizando",
    synced: "Sincronizado",
    paused: "Pausado",
    auth_required: "Login Linx",
    error: "Erro",
  };

  function formatTime(ts) {
    if (!ts) return "—";
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function render(config, state) {
    const st = state || {};
    const cfg = config || {};
    const status = st.status || "idle";

    $("store-label").textContent = st.store ? `Loja ${st.store}` : "Linx OMS In Store";
    $("status-text").textContent = STATUS_LABELS[status] || status;
    $("status-pill").className = `status-pill is-${status}`;
    $("status-msg").textContent = st.message || "Pronto";

    $("stat-waiting").textContent = String(st.waitingOrders ?? 0);
    $("stat-picking").textContent = String(st.pickingOrders ?? 0);
    $("stat-skus").textContent = String(st.skuCount ?? 0);
    if ($("stat-pickup")) $("stat-pickup").textContent = String(st.pickupReadyOrders ?? 0);
    if ($("stat-treatment")) $("stat-treatment").textContent = String(st.treatmentOrders ?? 0);

    const overdue = Number(st.overdueOrders || 0);
    const soon = Number(st.dueSoonOrders || 0);
    const slaEl = $("sla-alert");
    if (overdue > 0 || soon > 0) {
      const parts = [];
      if (overdue > 0) parts.push(`${overdue} ${overdue === 1 ? "atrasado" : "atrasados"}`);
      if (soon > 0) parts.push(`${soon} ${soon === 1 ? "vence em breve" : "vencem em breve"}`);
      slaEl.textContent = parts.join(" · ");
      slaEl.className = `sla-alert ${overdue > 0 ? "is-overdue" : "is-soon"}`;
      slaEl.hidden = false;
    } else {
      slaEl.hidden = true;
    }

    $("opt-enabled").checked = Boolean(cfg.enabled);
    $("opt-interval").value = String(cfg.intervalMin ?? 60);
    $("opt-waiting").checked = Boolean(cfg.includeWaiting);
    $("opt-picking").checked = Boolean(cfg.includePicking);
    if ($("opt-pickup")) $("opt-pickup").checked = cfg.includePickupReady !== false;
    if ($("opt-treatment")) $("opt-treatment").checked = cfg.includeTreatment !== false;

    $("last-sync").textContent = `Último envio: ${formatTime(st.lastSyncAt)}`;
    $("last-check").textContent = `Última checagem: ${formatTime(st.lastCheckAt)}`;
    $("next-check").textContent = cfg.enabled
      ? `Próxima checagem: ${formatTime(st.nextCheckAt)}`
      : "Próxima checagem: pausada";

    const btn = $("btn-sync");
    const busy = status === "syncing";
    btn.disabled = busy;
    btn.textContent = busy ? "Sincronizando..." : "Sincronizar agora";
  }

  function refresh() {
    chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res) => {
      if (chrome.runtime.lastError || !res) return;
      render(res.config, res.state);
    });
  }

  function updateConfig(patch, syncNow) {
    chrome.runtime.sendMessage({ type: "UPDATE_CONFIG", patch, syncNow: Boolean(syncNow) }, (res) => {
      if (chrome.runtime.lastError || !res) return;
      render(res.config, res.state);
    });
  }

  $("opt-enabled").addEventListener("change", (ev) => {
    updateConfig({ enabled: ev.target.checked }, ev.target.checked);
  });

  $("opt-interval").addEventListener("change", (ev) => {
    updateConfig({ intervalMin: Number(ev.target.value) || 60 }, false);
  });

  $("opt-waiting").addEventListener("change", (ev) => {
    updateConfig({ includeWaiting: ev.target.checked }, true);
  });

  $("opt-picking").addEventListener("change", (ev) => {
    updateConfig({ includePicking: ev.target.checked }, true);
  });

  if ($("opt-pickup")) {
    $("opt-pickup").addEventListener("change", (ev) => {
      updateConfig({ includePickupReady: ev.target.checked }, true);
    });
  }

  if ($("opt-treatment")) {
    $("opt-treatment").addEventListener("change", (ev) => {
      updateConfig({ includeTreatment: ev.target.checked }, true);
    });
  }

  $("btn-sync").addEventListener("click", () => {
    $("btn-sync").disabled = true;
    $("btn-sync").textContent = "Sincronizando...";
    chrome.runtime.sendMessage({ type: "SYNC_NOW" }, (res) => {
      if (chrome.runtime.lastError || !res) {
        refresh();
        return;
      }
      render(res.config, res.state);
    });
  });

  chrome.storage.onChanged.addListener(() => {
    refresh();
  });

  refresh();
})();
