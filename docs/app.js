(() => {
  const STORAGE_KEY = "hand_led_supabase_settings_v1";

  const els = {
    connectionBadge: document.getElementById("connectionBadge"),
    demoBtn: document.getElementById("demoBtn"),
    refreshBtn: document.getElementById("refreshBtn"),
    toggleSettingsBtn: document.getElementById("toggleSettingsBtn"),
    settingsPanel: document.getElementById("settingsPanel"),
    settingsForm: document.getElementById("settingsForm"),
    supabaseUrlInput: document.getElementById("supabaseUrlInput"),
    supabaseKeyInput: document.getElementById("supabaseKeyInput"),
    clearSettingsBtn: document.getElementById("clearSettingsBtn"),
    settingsMessage: document.getElementById("settingsMessage"),
    headerBulb: document.getElementById("headerBulb"),
    statusBadge: document.getElementById("statusBadge"),
    ledOrb: document.getElementById("ledOrb"),
    statusText: document.getElementById("statusText"),
    pwmText: document.getElementById("pwmText"),
    brightnessText: document.getElementById("brightnessText"),
    brightnessBar: document.getElementById("brightnessBar"),
    latestTimeText: document.getElementById("latestTimeText"),
    latestDateText: document.getElementById("latestDateText"),
    totalCountText: document.getElementById("totalCountText"),
    onOffSummaryText: document.getElementById("onOffSummaryText"),
    limitSelect: document.getElementById("limitSelect"),
    statusFilter: document.getElementById("statusFilter"),
    dateFilter: document.getElementById("dateFilter"),
    clearDateBtn: document.getElementById("clearDateBtn"),
    exportCsvBtn: document.getElementById("exportCsvBtn"),
    logsTableBody: document.getElementById("logsTableBody"),
    chartCanvas: document.getElementById("brightnessChart"),
  };

  let supabaseClient = null;
  let realtimeChannel = null;
  let pollTimer = null;
  let demoTimer = null;
  let isDemoMode = false;
  let allLogs = []; // เรียงจากเก่า -> ใหม่ (สูงสุด 200 รายการล่าสุด)

  // สร้างกราฟ Chart.js
  const chartCtx = els.chartCanvas.getContext("2d");
  const gradient = chartCtx.createLinearGradient(0, 0, 0, 320);
  gradient.addColorStop(0, "rgba(250, 204, 21, 0.45)");
  gradient.addColorStop(1, "rgba(56, 189, 248, 0.02)");

  const chart = new Chart(chartCtx, {
    type: "line",
    data: {
      labels: [],
      datasets: [
        {
          label: "ความสว่าง LED (%)",
          data: [],
          borderColor: "#facc15",
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.28,
          pointRadius: 4,
          pointHoverRadius: 7,
          pointBackgroundColor: [],
          pointBorderColor: "#0b1120",
          pointBorderWidth: 1.5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      scales: {
        y: {
          min: 0,
          max: 100,
          ticks: {
            color: "#94a3b8",
            callback: (val) => `${val}%`,
          },
          grid: { color: "rgba(148, 163, 184, 0.12)" },
        },
        x: {
          ticks: {
            color: "#94a3b8",
            maxTicksLimit: 10,
          },
          grid: { color: "rgba(148, 163, 184, 0.06)" },
        },
      },
      plugins: {
        legend: {
          labels: { color: "#e2e8f0" },
        },
        tooltip: {
          callbacks: {
            afterLabel: (ctx) => {
              const limit = Number(els.limitSelect.value) || 50;
              const slice = allLogs.slice(-limit);
              const row = slice[ctx.dataIndex];
              if (!row) return "";
              const stateLabel = row.status === "ON" ? "เปิดไฟ (ON)" : "ปิดไฟ (OFF)";
              return [
                `สถานะ: ${stateLabel}`,
                `PWM: ${row.pwm_value} / 255`,
                `วัน/เดือน/ปี: ${formatDisplayDate(row)}`,
              ];
            },
          },
        },
      },
    },
  });

  function setConnectionStatus(kind, text) {
    els.connectionBadge.className = `status-pill status-${kind}`;
    els.connectionBadge.textContent = text;
  }

  function getActiveConfig() {
    const fileCfg = window.APP_CONFIG || {};
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    } catch {
      saved = {};
    }

    const url = (saved.url || fileCfg.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const key = (saved.key || fileCfg.SUPABASE_ANON_KEY || "").trim();
    const table = (fileCfg.TABLE_NAME || "led_logs").trim() || "led_logs";
    return { url, key, table };
  }

  function formatDisplayDate(row) {
    if (row.log_date && /^\d{4}-\d{2}-\d{2}$/.test(row.log_date)) {
      const [y, m, d] = row.log_date.split("-");
      return `${d}/${m}/${y}`;
    }
    const dt = new Date(row.created_at);
    if (Number.isNaN(dt.getTime())) return "--/--/----";
    return dt.toLocaleDateString("en-GB");
  }

  function formatDisplayTime(row) {
    if (row.log_time) {
      return String(row.log_time).slice(0, 8);
    }
    const dt = new Date(row.created_at);
    if (Number.isNaN(dt.getTime())) return "--:--:--";
    return dt.toLocaleTimeString("en-GB", { hour12: false });
  }

  function formatIsoDate(row) {
    if (row.log_date && /^\d{4}-\d{2}-\d{2}$/.test(row.log_date)) {
      return row.log_date;
    }
    const dt = new Date(row.created_at);
    if (Number.isNaN(dt.getTime())) return "";
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function updateLedVisual(pct) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const intensity = clamped / 100;

    if (clamped > 0) {
      const glow = Math.round(12 + intensity * 26);
      const alpha = (0.35 + intensity * 0.65).toFixed(2);
      const color = `rgba(250, 204, 21, ${alpha})`;
      els.ledOrb.style.background = `radial-gradient(circle, #fef08a 10%, ${color} 70%)`;
      els.ledOrb.style.boxShadow = `0 0 ${glow}px rgba(250, 204, 21, ${alpha})`;
      els.headerBulb.style.background = `radial-gradient(circle, #fef08a 15%, ${color} 80%)`;
      els.headerBulb.style.boxShadow = `0 0 ${glow}px rgba(250, 204, 21, ${alpha})`;
    } else {
      els.ledOrb.style.background = "#1e293b";
      els.ledOrb.style.boxShadow = "none";
      els.headerBulb.style.background = "#1e293b";
      els.headerBulb.style.boxShadow = "none";
    }
  }

  function renderDashboard() {
    const latest = allLogs[allLogs.length - 1];

    if (latest) {
      const isOn = latest.status === "ON" && latest.brightness_pct > 0;
      els.statusBadge.textContent = isOn ? "ON" : "OFF";
      els.statusBadge.className = `badge ${isOn ? "badge-on" : "badge-off"}`;
      els.statusText.textContent = isOn ? "เปิดไฟ (ON)" : "ปิดไฟ (OFF)";
      els.pwmText.textContent = `PWM: ${latest.pwm_value} / 255`;
      els.brightnessText.textContent = `${latest.brightness_pct}%`;
      els.brightnessBar.style.width = `${latest.brightness_pct}%`;
      els.latestTimeText.textContent = formatDisplayTime(latest);
      els.latestDateText.textContent = formatDisplayDate(latest);
      updateLedVisual(latest.brightness_pct);
    } else {
      els.statusBadge.textContent = "OFF";
      els.statusBadge.className = "badge badge-off";
      els.statusText.textContent = "ปิดไฟ (OFF)";
      els.pwmText.textContent = "PWM: 0 / 255";
      els.brightnessText.textContent = "0%";
      els.brightnessBar.style.width = "0%";
      els.latestTimeText.textContent = "--:--:--";
      els.latestDateText.textContent = "--/--/----";
      updateLedVisual(0);
    }

    const onCount = allLogs.filter((r) => r.status === "ON").length;
    const offCount = allLogs.length - onCount;
    els.totalCountText.textContent = String(allLogs.length);
    els.onOffSummaryText.textContent = `เปิด: ${onCount} ครั้ง • ปิด: ${offCount} ครั้ง`;

    // อัปเดตกราฟ
    const limit = Number(els.limitSelect.value) || 50;
    const chartRows = allLogs.slice(-limit);
    chart.data.labels = chartRows.map((r) => formatDisplayTime(r));
    chart.data.datasets[0].data = chartRows.map((r) => r.brightness_pct);
    chart.data.datasets[0].pointBackgroundColor = chartRows.map((r) =>
      r.status === "ON" ? "#22c55e" : "#64748b"
    );
    chart.update("none");

    renderTable();
  }

  function getFilteredRows() {
    const statusWant = els.statusFilter.value;
    const dateWant = els.dateFilter.value;

    return allLogs
      .slice()
      .reverse()
      .filter((row) => {
        if (statusWant !== "ALL" && row.status !== statusWant) return false;
        if (dateWant && formatIsoDate(row) !== dateWant) return false;
        return true;
      });
  }

  function renderTable() {
    const rows = getFilteredRows().slice(0, 100);
    els.logsTableBody.replaceChildren();

    if (rows.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.className = "empty-cell";
      td.textContent = allLogs.length === 0
        ? 'ยังไม่มีข้อมูล — เชื่อมต่อ Supabase หรือกด "โหมดทดสอบกราฟ (Demo)" ด้านบน'
        : "ไม่พบข้อมูลที่ตรงกับตัวกรอง";
      tr.appendChild(td);
      els.logsTableBody.appendChild(tr);
      return;
    }

    rows.forEach((row, idx) => {
      const tr = document.createElement("tr");

      const tdIndex = document.createElement("td");
      tdIndex.className = "mono";
      tdIndex.textContent = String(idx + 1);

      const tdStatus = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `badge ${row.status === "ON" ? "badge-on" : "badge-off"}`;
      badge.textContent = row.status === "ON" ? "เปิด (ON)" : "ปิด (OFF)";
      tdStatus.appendChild(badge);

      const tdPct = document.createElement("td");
      tdPct.className = "mono";
      tdPct.textContent = `${row.brightness_pct}%`;

      const tdPwm = document.createElement("td");
      tdPwm.className = "mono";
      tdPwm.textContent = String(row.pwm_value);

      const tdDate = document.createElement("td");
      tdDate.className = "mono";
      tdDate.textContent = formatDisplayDate(row);

      const tdTime = document.createElement("td");
      tdTime.className = "mono";
      tdTime.textContent = formatDisplayTime(row);

      tr.append(tdIndex, tdStatus, tdPct, tdPwm, tdDate, tdTime);
      els.logsTableBody.appendChild(tr);
    });
  }

  function pushIncomingRow(row) {
    if (!row) return;
    if (row.id != null && allLogs.some((item) => item.id === row.id)) {
      return;
    }
    allLogs.push(row);
    if (allLogs.length > 200) {
      allLogs = allLogs.slice(-200);
    }
    renderDashboard();
  }

  async function fetchInitialLogs(cfg) {
    if (!supabaseClient) return;
    const { data, error } = await supabaseClient
      .from(cfg.table)
      .select("id, status, brightness_pct, pwm_value, log_date, log_time, created_at")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      console.error("Supabase query error:", error);
      setConnectionStatus("error", `เชื่อมต่อไม่สำเร็จ: ${error.message}`);
      return;
    }

    allLogs = (data || []).slice().reverse();
    renderDashboard();
  }

  function cleanupRealtime() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (realtimeChannel && supabaseClient) {
      supabaseClient.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
  }

  async function connectSupabase() {
    stopDemo();
    cleanupRealtime();

    const cfg = getActiveConfig();
    if (!cfg.url || !cfg.key) {
      setConnectionStatus("idle", "รอตั้งค่า Supabase");
      els.settingsPanel.hidden = false;
      renderDashboard();
      return;
    }

    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      setConnectionStatus("error", "โหลด Supabase SDK ไม่สำเร็จ");
      return;
    }

    setConnectionStatus("idle", "กำลังเชื่อมต่อ Supabase...");
    supabaseClient = window.supabase.createClient(cfg.url, cfg.key);
    await fetchInitialLogs(cfg);

    realtimeChannel = supabaseClient
      .channel("led-logs-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: cfg.table },
        (payload) => {
          pushIncomingRow(payload.new);
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionStatus("live", "เชื่อมต่อเรียลไทม์ (Live)");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionStatus("error", "Realtime ขาดการเชื่อมต่อ (ใช้รีเฟรชอัตโนมัติ)");
        }
      });

    // ดึงซิงก์เสริมทุก 8 วินาที เผื่อเครือข่ายบล็อก WebSocket
    pollTimer = setInterval(() => {
      fetchInitialLogs(cfg);
    }, 8000);
  }

  function startDemo() {
    cleanupRealtime();
    isDemoMode = true;
    els.demoBtn.classList.add("btn-active");
    els.demoBtn.textContent = "หยุดโหมดทดสอบ (Demo)";
    setConnectionStatus("demo", "โหมดทดสอบกราฟ (Demo)");

    const now = new Date();
    allLogs = [];
    const sampleLevels = [0, 22, 48, 76, 95, 65, 30, 0, 15, 58, 88, 100];
    sampleLevels.forEach((pct, i) => {
      const t = new Date(now.getTime() - (sampleLevels.length - i) * 2000);
      allLogs.push(makeLocalRow(pct, t, i + 1));
    });
    renderDashboard();

    let step = 0;
    demoTimer = setInterval(() => {
      step += 1;
      const pct = step % 6 === 0 ? 0 : Math.max(8, Math.round(50 + 48 * Math.sin(step * 0.7)));
      pushIncomingRow(makeLocalRow(pct, new Date(), Date.now() + step));
    }, 1200);
  }

  function stopDemo() {
    if (demoTimer) {
      clearInterval(demoTimer);
      demoTimer = null;
    }
    if (isDemoMode) {
      isDemoMode = false;
      els.demoBtn.classList.remove("btn-active");
      els.demoBtn.textContent = "โหมดทดสอบกราฟ (Demo)";
    }
  }

  function makeLocalRow(pct, dateObj, id) {
    const pwm = Math.round((pct / 100) * 255);
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return {
      id,
      status: pct > 0 ? "ON" : "OFF",
      brightness_pct: pct,
      pwm_value: pwm,
      log_date: `${y}-${m}-${d}`,
      log_time: dateObj.toLocaleTimeString("en-GB", { hour12: false }),
      created_at: dateObj.toISOString(),
    };
  }

  function exportCsv() {
    const rows = getFilteredRows();
    if (rows.length === 0) return;
    const header = ["status", "brightness_pct", "pwm_value", "date", "time", "created_at"];
    const lines = [header.join(",")];
    rows.forEach((r) => {
      lines.push([
        r.status,
        r.brightness_pct,
        r.pwm_value,
        formatDisplayDate(r),
        formatDisplayTime(r),
        r.created_at,
      ].join(","));
    });
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `led_logs_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  // Event Listeners
  els.toggleSettingsBtn.addEventListener("click", () => {
    els.settingsPanel.hidden = !els.settingsPanel.hidden;
  });

  els.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const url = els.supabaseUrlInput.value.trim().replace(/\/+$/, "");
    const key = els.supabaseKeyInput.value.trim();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ url, key }));
    els.settingsMessage.textContent = "บันทึกการตั้งค่าแล้ว กำลังเชื่อมต่อ Supabase...";
    els.settingsPanel.hidden = true;
    connectSupabase();
  });

  els.clearSettingsBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    els.supabaseUrlInput.value = "";
    els.supabaseKeyInput.value = "";
    els.settingsMessage.textContent = "ล้างค่าที่บันทึกในเบราว์เซอร์แล้ว";
    allLogs = [];
    connectSupabase();
  });

  els.demoBtn.addEventListener("click", () => {
    if (isDemoMode) {
      stopDemo();
      allLogs = [];
      connectSupabase();
    } else {
      startDemo();
    }
  });

  els.refreshBtn.addEventListener("click", () => {
    if (!isDemoMode) {
      fetchInitialLogs(getActiveConfig());
    }
  });

  els.limitSelect.addEventListener("change", renderDashboard);
  els.statusFilter.addEventListener("change", renderTable);
  els.dateFilter.addEventListener("change", renderTable);
  els.clearDateBtn.addEventListener("click", () => {
    els.dateFilter.value = "";
    renderTable();
  });
  els.exportCsvBtn.addEventListener("click", exportCsv);

  // เริ่มต้นโหลดค่าและเชื่อมต่อ
  const initialCfg = getActiveConfig();
  els.supabaseUrlInput.value = initialCfg.url;
  els.supabaseKeyInput.value = initialCfg.key;
  connectSupabase();
})();

