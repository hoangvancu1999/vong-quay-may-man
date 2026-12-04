(() => {
  "use strict";

  const STORAGE_KEY = "vong_quay_may_man_state_v4";
  const SITE_UNLOCK_KEY = "vong_quay_site_unlocked_v1";
  const AUTH_SESSION_KEY = "vong_quay_btc_unlocked_v1";
  const BTC_PASSCODE = "cu123456789";
  const RTDB_CANDIDATES = [
    "https://vong-quay-may-man-hvc26-default-rtdb.asia-southeast1.firebasedatabase.app",
    "https://vong-quay-may-man-hvc26-default-rtdb.firebaseio.com"
  ];

  const PRIZE_META = [
    { id: "moc-khoa", name: "Móc khoá", icon: "🔑", color: "#ef4444" },
    { id: "tep", name: "Tệp", icon: "📁", color: "#f97316" },
    { id: "gom", name: "Gôm", icon: "🧽", color: "#f59e0b" },
    { id: "but-muc", name: "Bút mực", icon: "🖋️", color: "#10b981" },
    { id: "but-chi", name: "Bút chì", icon: "✏️", color: "#06b6d4" },
    { id: "thuoc", name: "Thước", icon: "📏", color: "#3b82f6" },
    { id: "hop-mau", name: "Hộp màu", icon: "🎨", color: "#6366f1" },
    { id: "gau-bong", name: "Gấu bông", icon: "🧸", color: "#ec4899" },
    { id: "sen-da", name: "Sen đá", icon: "🪴", color: "#22c55e" },
    { id: "tui", name: "Túi", icon: "👜", color: "#8b5cf6" },
    { id: "keo", name: "Kẹo", icon: "🍬", color: "#e11d48", isCandy: true }
  ];

  const DEFAULT_QUANTITIES = {
    morning: {
      "moc-khoa": 7,
      tep: 15,
      gom: 5,
      "but-muc": 15,
      "but-chi": 10,
      thuoc: 8,
      "hop-mau": 6,
      "gau-bong": 2,
      "sen-da": 30,
      tui: 9,
      keo: 150
    },
    afternoon: {
      "moc-khoa": 7,
      tep: 15,
      gom: 5,
      "but-muc": 15,
      "but-chi": 10,
      thuoc: 7,
      "hop-mau": 6,
      "gau-bong": 2,
      "sen-da": 30,
      tui: 8,
      keo: 150
    }
  };

  const DEFAULT_RATES = {
    "moc-khoa": 3.3,
    tep: 7.1,
    gom: 2.4,
    "but-muc": 7.1,
    "but-chi": 4.7,
    thuoc: 3.8,
    "hop-mau": 2.8,
    "gau-bong": 0.9,
    "sen-da": 14.1,
    tui: 3.8,
    keo: 50
  };

  function buildDefaultBearSlots(sessionKey) {
    if (sessionKey === "morning") {
      return [
        { id: "slot-1", time: "09:00", awarded: false },
        { id: "slot-2", time: "11:00", awarded: false }
      ];
    }
    return [
      { id: "slot-1", time: "14:00", awarded: false },
      { id: "slot-2", time: "16:00", awarded: false }
    ];
  }

  function buildDefaultSession(sessionKey) {
    const qtyMap = DEFAULT_QUANTITIES[sessionKey];
    return {
      candyUnlimited: true,
      bearScheduleEnabled: sessionKey === "morning",
      bearSlotsList: buildDefaultBearSlots(sessionKey),
      spinBag: [],
      spinBagSignature: "",
      items: PRIZE_META.map((meta) => ({
        ...meta,
        qty: qtyMap[meta.id],
        rate: DEFAULT_RATES[meta.id]
      }))
    };
  }

  function createDefaultState() {
    return {
      activeSession: "morning",
      hideOutOfStock: false,
      sessions: {
        morning: buildDefaultSession("morning"),
        afternoon: buildDefaultSession("afternoon")
      },
      history: [],
      lastSpin: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.sessions || !parsed.sessions.morning || !parsed.sessions.afternoon) {
        return createDefaultState();
      }
      return parsed;
    } catch {
      return createDefaultState();
    }
  }

  let state = loadState();
  let activeRtdbBaseUrl = null;
  let cloudEventSource = null;
  let cloudSyncTimeout = null;

  function setSyncStatus(text) {
    if (syncStatusText) {
      syncStatusText.textContent = text;
    }
  }

  function pushStateToCloud() {
    if (!activeRtdbBaseUrl) return;
    if (cloudSyncTimeout) clearTimeout(cloudSyncTimeout);
    cloudSyncTimeout = setTimeout(() => {
      const payload = {
        ...state,
        _updatedAt: Date.now()
      };
      fetch(`${activeRtdbBaseUrl}/vong_quay_state.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
        .then((res) => {
          if (res.ok) {
            setSyncStatus("🟢 Đã đồng bộ nhiều máy (Cloud Realtime)");
          }
        })
        .catch(() => {
          setSyncStatus("🟡 Đang dùng bộ nhớ máy (Mất mạng / Offline)");
        });
    }, 120);
  }

  function saveState(skipCloud = false) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors gracefully
    }
    if (!skipCloud) {
      pushStateToCloud();
    }
  }

  function applyRemoteState(remoteData) {
    if (!remoteData || !remoteData.sessions || !remoteData.sessions.morning || !remoteData.sessions.afternoon) {
      return;
    }
    state = {
      activeSession: remoteData.activeSession || "morning",
      hideOutOfStock: Boolean(remoteData.hideOutOfStock),
      sessions: remoteData.sessions,
      history: Array.isArray(remoteData.history) ? remoteData.history : [],
      lastSpin: remoteData.lastSpin || null
    };
    saveState(true);
    if (!isSpinning) {
      refreshAllUI();
    }
  }

  function startCloudListener(baseUrl) {
    if (cloudEventSource) {
      cloudEventSource.close();
    }
    try {
      cloudEventSource = new EventSource(`${baseUrl}/vong_quay_state.json`);
      cloudEventSource.addEventListener("put", (e) => {
        try {
          const parsed = JSON.parse(e.data);
          if (parsed && parsed.data) {
            applyRemoteState(parsed.data);
          }
        } catch {
          // Ignore malformed SSE event
        }
      });
      cloudEventSource.onerror = () => {
        setSyncStatus("🟡 Đang kết nối lại đồng bộ...");
      };
      cloudEventSource.onopen = () => {
        setSyncStatus("🟢 Đã đồng bộ nhiều máy (Cloud Realtime)");
      };
    } catch {
      // Fallback if EventSource not supported
    }
  }

  async function initCloudSync() {
    for (const baseUrl of RTDB_CANDIDATES) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetch(`${baseUrl}/vong_quay_state.json`, {
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const data = await res.json();
        activeRtdbBaseUrl = baseUrl;
        if (data && data.sessions) {
          applyRemoteState(data);
        } else {
          pushStateToCloud();
        }
        setSyncStatus("🟢 Đã đồng bộ nhiều máy (Cloud Realtime)");
        startCloudListener(baseUrl);
        return;
      } catch {
        clearTimeout(timer);
      }
    }
    setSyncStatus("🟡 Chế độ lưu cục bộ (chưa bật Firebase Database / Offline)");
  }

  // DOM References
  const wheelCanvas = document.getElementById("wheelCanvas");
  const wheelCtx = wheelCanvas.getContext("2d");
  const confettiCanvas = document.getElementById("confettiCanvas");
  const confettiCtx = confettiCanvas.getContext("2d");
  const pointerEl = document.querySelector(".pointer");

  const sessionBadge = document.getElementById("sessionBadge");
  const sessionBadgeText = document.getElementById("sessionBadgeText");
  const spinBtn = document.getElementById("spinBtn");
  const centerSpinBtn = document.getElementById("centerSpinBtn");
  const emptyNotice = document.getElementById("emptyNotice");

  const winModal = document.getElementById("winModal");
  const winCard = document.getElementById("winCard");
  const winBadge = document.getElementById("winBadge");
  const winPrizeIcon = document.getElementById("winPrizeIcon");
  const winPrizeName = document.getElementById("winPrizeName");
  const winPrizeNote = document.getElementById("winPrizeNote");
  const closeWinBtn = document.getElementById("closeWinBtn");

  const openSettingsBtn = document.getElementById("openSettingsBtn");
  const settingsModal = document.getElementById("settingsModal");
  const closeSettingsBtn = document.getElementById("closeSettingsBtn");
  const lockBtcBtn = document.getElementById("lockBtcBtn");
  const syncStatusText = document.getElementById("syncStatusText");
  const authModal = document.getElementById("authModal");
  const siteLockOverlay = document.getElementById("siteLockOverlay");
  const siteLockForm = document.getElementById("siteLockForm");
  const siteLockInput = document.getElementById("siteLockInput");
  const toggleSiteLockVisBtn = document.getElementById("toggleSiteLockVisBtn");
  const siteLockError = document.getElementById("siteLockError");
  const authForm = document.getElementById("authForm");
  const authPasswordInput = document.getElementById("authPasswordInput");
  const toggleAuthVisBtn = document.getElementById("toggleAuthVisBtn");
  const authErrorMsg = document.getElementById("authErrorMsg");
  const cancelAuthBtn = document.getElementById("cancelAuthBtn");
  const switchMorningBtn = document.getElementById("switchMorningBtn");
  const switchAfternoonBtn = document.getElementById("switchAfternoonBtn");
  const undoBtn = document.getElementById("undoBtn");
  const resetBtn = document.getElementById("resetBtn");
  const hideOutOfStockToggle = document.getElementById("hideOutOfStockToggle");
  const hideOutOfStockLabel = document.getElementById("hideOutOfStockLabel");
  const summarySessionName = document.getElementById("summarySessionName");
  const totalRemainingCount = document.getElementById("totalRemainingCount");
  const totalRateBadge = document.getElementById("totalRateBadge");
  const rebalanceRatesBtn = document.getElementById("rebalanceRatesBtn");
  const candyGroupRateInput = document.getElementById("candyGroupRateInput");
  const giftsGroupRateInput = document.getElementById("giftsGroupRateInput");
  const inventoryList = document.getElementById("inventoryList");
  const historyCount = document.getElementById("historyCount");
  const historyTableBody = document.getElementById("historyTableBody");
  const exportCsvBtn = document.getElementById("exportCsvBtn");

  const confirmModal = document.getElementById("confirmModal");
  const cancelConfirmBtn = document.getElementById("cancelConfirmBtn");
  const acceptConfirmBtn = document.getElementById("acceptConfirmBtn");

  // Wheel Runtime State
  let currentRotation = 0;
  let isSpinning = false;
  let audioCtx = null;

  function getAudioContext() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTickSound() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.03);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  function playWinFanfare() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const start = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const t = start + idx * 0.1;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }

  function playSpecialFanfare() {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Celebratory brass-like ascending jackpot chord
    const fanfare = [
      { freq: 523.25, t: 0, dur: 0.22 },
      { freq: 659.25, t: 0.08, dur: 0.22 },
      { freq: 783.99, t: 0.16, dur: 0.22 },
      { freq: 1046.5, t: 0.26, dur: 0.55 },
      { freq: 1318.5, t: 0.36, dur: 0.65 },
      { freq: 1567.98, t: 0.48, dur: 0.75 }
    ];
    fanfare.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.freq, now + n.t);
      gain.gain.setValueAtTime(0.001, now + n.t);
      gain.gain.linearRampToValueAtTime(0.24, now + n.t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.dur + 0.03);
    });

    // Firework boom + crackle bursts using noise buffer
    [0.05, 0.35, 0.65].forEach((offset) => {
      const bufferSize = Math.floor(ctx.sampleRate * 0.25);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.06));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(750, now + offset);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.28, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.24);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now + offset);
    });
  }

  // Confetti System
  let confettiParticles = [];
  let confettiAnimId = null;

  function resizeConfettiCanvas() {
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  }

  function launchConfetti() {
    resizeConfettiCanvas();
    const colors = ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#ec4899", "#8b5cf6", "#fde047"];
    confettiParticles = Array.from({ length: 140 }, () => ({
      x: Math.random() * confettiCanvas.width,
      y: -20 - Math.random() * 140,
      w: 7 + Math.random() * 7,
      h: 5 + Math.random() * 6,
      vx: (Math.random() - 0.5) * 6,
      vy: 2.5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.22,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    if (confettiAnimId) cancelAnimationFrame(confettiAnimId);
    const step = () => {
      confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
      confettiParticles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.08;
        p.vx *= 0.99;
        p.rot += p.vRot;

        confettiCtx.save();
        confettiCtx.translate(p.x, p.y);
        confettiCtx.rotate(p.rot);
        confettiCtx.fillStyle = p.color;
        confettiCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        confettiCtx.restore();
      });

      confettiParticles = confettiParticles.filter((p) => p.y < confettiCanvas.height + 30);
      if (confettiParticles.length > 0) {
        confettiAnimId = requestAnimationFrame(step);
      } else {
        confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
        confettiAnimId = null;
      }
    };
    confettiAnimId = requestAnimationFrame(step);
  }

  function launchSpecialExplosion() {
    resizeConfettiCanvas();
    const colors = ["#fde047", "#ef4444", "#f97316", "#ec4899", "#38bdf8", "#a855f7", "#ffffff"];
    const w = confettiCanvas.width;
    const h = confettiCanvas.height;

    const addBurst = (ox, oy, count) => {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 4 + Math.random() * 12;
        confettiParticles.push({
          x: ox,
          y: oy,
          w: 8 + Math.random() * 9,
          h: 6 + Math.random() * 8,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 3,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.35,
          color: colors[Math.floor(Math.random() * colors.length)]
        });
      }
    };

    confettiParticles = [];
    addBurst(w * 0.5, h * 0.45, 130);
    setTimeout(() => addBurst(w * 0.22, h * 0.35, 95), 220);
    setTimeout(() => addBurst(w * 0.78, h * 0.35, 95), 420);

    if (confettiAnimId) cancelAnimationFrame(confettiAnimId);
    const step = () => {
      confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
      confettiParticles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.14;
        p.vx *= 0.985;
        p.rot += p.vRot;

        confettiCtx.save();
        confettiCtx.translate(p.x, p.y);
        confettiCtx.rotate(p.rot);
        confettiCtx.fillStyle = p.color;
        confettiCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        confettiCtx.restore();
      });

      confettiParticles = confettiParticles.filter((p) => p.y < confettiCanvas.height + 40);
      if (confettiParticles.length > 0) {
        confettiAnimId = requestAnimationFrame(step);
      } else {
        confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
        confettiAnimId = null;
      }
    };
    confettiAnimId = requestAnimationFrame(step);
  }

  // Helpers
  function getActiveSession() {
    return state.sessions[state.activeSession];
  }

  function isItemAvailable(item, session = getActiveSession()) {
    return item.qty > 0 || (Boolean(item.isCandy) && Boolean(session.candyUnlimited));
  }

  function getVisibleItems() {
    const session = getActiveSession();
    if (state.hideOutOfStock) {
      return session.items.filter((item) => isItemAvailable(item, session));
    }
    return session.items;
  }

  function getEligibleItems() {
    const session = getActiveSession();
    return session.items.filter((item) => isItemAvailable(item, session));
  }

  function normalizeAngle(angle) {
    const twoPi = Math.PI * 2;
    return ((angle % twoPi) + twoPi) % twoPi;
  }

  function ensureBearSlotsList(session, sessionKey = state.activeSession) {
    if (Array.isArray(session.bearSlotsList)) {
      return session.bearSlotsList;
    }
    if (session.bearSlots && typeof session.bearSlots === "object") {
      session.bearSlotsList = Object.entries(session.bearSlots).map(([time, awarded], idx) => ({
        id: `slot-${idx + 1}`,
        time,
        awarded: Boolean(awarded)
      }));
    } else {
      session.bearSlotsList = buildDefaultBearSlots(sessionKey);
    }
    return session.bearSlotsList;
  }

  function parseTimeMinutes(timeStr) {
    const [hh, mm] = String(timeStr || "00:00").split(":").map((n) => parseInt(n, 10));
    if (Number.isNaN(hh) || Number.isNaN(mm)) return 9999;
    return hh * 60 + mm;
  }

  function getPendingBearSlot(sessionKey, session, now = new Date()) {
    if (!session.bearScheduleEnabled) return null;
    const bearItem = session.items.find((it) => it.id === "gau-bong");
    if (!bearItem || bearItem.qty <= 0) return null;

    const mins = now.getHours() * 60 + now.getMinutes();
    const list = ensureBearSlotsList(session, sessionKey);
    const sorted = [...list].sort((a, b) => parseTimeMinutes(a.time) - parseTimeMinutes(b.time));

    const match = sorted.find((slot) => !slot.awarded && mins >= parseTimeMinutes(slot.time));
    return match ? match.id : null;
  }

  function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y !== 0) {
      const t = y;
      y = x % y;
      x = t;
    }
    return x || 1;
  }

  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function buildExactSpinBag(session) {
    const candyItem = session.items.find((it) => it.isCandy);
    const candyRate = candyItem && isItemAvailable(candyItem, session) ? getItemWeight(candyItem) : 0;
    const giftsRate = session.items
      .filter((it) => !it.isCandy && isItemAvailable(it, session))
      .reduce((sum, it) => sum + getItemWeight(it), 0);

    const total = candyRate + giftsRate;
    if (total <= 0) {
      return { bag: [], signature: "0:0" };
    }

    // Scale to integer tenths-of-percent (1000 = 100.0%) so ratios like 90/10 become exact 9:1
    const cUnits = Math.round((candyRate / total) * 1000);
    const gUnits = Math.max(0, 1000 - cUnits);
    const divisor = gcd(cUnits, gUnits);
    const candyCount = cUnits / divisor;
    const giftCount = gUnits / divisor;

    const bag = [];
    for (let i = 0; i < candyCount; i++) bag.push("candy");
    for (let i = 0; i < giftCount; i++) bag.push("gift");
    shuffleArray(bag);

    return {
      bag,
      signature: `${cUnits}:${gUnits}`
    };
  }

  function popNextSpinCategory(session) {
    const candyItem = session.items.find((it) => it.isCandy);
    const candyRate = candyItem && isItemAvailable(candyItem, session) ? getItemWeight(candyItem) : 0;
    const giftsRate = session.items
      .filter((it) => !it.isCandy && isItemAvailable(it, session))
      .reduce((sum, it) => sum + getItemWeight(it), 0);
    const total = candyRate + giftsRate;
    const cUnits = total > 0 ? Math.round((candyRate / total) * 1000) : 0;
    const gUnits = total > 0 ? Math.max(0, 1000 - cUnits) : 0;
    const currentSig = `${cUnits}:${gUnits}`;

    if (!Array.isArray(session.spinBag) || session.spinBag.length === 0 || session.spinBagSignature !== currentSig) {
      const built = buildExactSpinBag(session);
      session.spinBag = built.bag;
      session.spinBagSignature = built.signature;
    }

    return session.spinBag.pop() || null;
  }

  function pickWinnerForSpin(sessionKey, session, eligibleItems) {
    const bearSlot = getPendingBearSlot(sessionKey, session);
    if (bearSlot) {
      const bearItem = session.items.find((it) => it.id === "gau-bong");
      if (bearItem) {
        return { winner: bearItem, bearSlot, poppedCategory: null };
      }
    }

    let pool = eligibleItems;
    if (session.bearScheduleEnabled) {
      const nonBear = eligibleItems.filter((it) => it.id !== "gau-bong");
      if (nonBear.length > 0) {
        pool = nonBear;
      }
    }

    const candyEligible = pool.find((it) => it.isCandy);
    const giftEligible = pool.filter((it) => !it.isCandy);

    if (candyEligible && giftEligible.length > 0) {
      const category = popNextSpinCategory(session);
      if (category === "candy") {
        return { winner: candyEligible, bearSlot: null, poppedCategory: "candy" };
      }
      if (category === "gift") {
        return {
          winner: pickWeightedWinner(giftEligible, session),
          bearSlot: null,
          poppedCategory: "gift"
        };
      }
    }

    return {
      winner: pickWeightedWinner(pool, session),
      bearSlot: null,
      poppedCategory: null
    };
  }

  function getItemWeight(item) {
    const rate = Number(item.rate);
    if (!Number.isNaN(rate) && rate >= 0) {
      return rate;
    }
    return Math.max(0, Number(item.qty) || 0);
  }

  function pickWeightedWinner(eligibleItems, session) {
    let weights = eligibleItems.map((item) => getItemWeight(item));
    let totalWeight = weights.reduce((sum, w) => sum + w, 0);

    // Fallback to remaining quantity if all configured rates are 0
    if (totalWeight <= 0) {
      weights = eligibleItems.map((item) =>
        item.isCandy && session.candyUnlimited ? Math.max(1, item.qty) : Math.max(1, item.qty)
      );
      totalWeight = weights.reduce((sum, w) => sum + w, 0);
    }

    let r = Math.random() * totalWeight;
    for (let i = 0; i < eligibleItems.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        return eligibleItems[i];
      }
    }
    return eligibleItems[eligibleItems.length - 1];
  }

  // Canvas Rendering
  function resizeWheelCanvas() {
    const frame = wheelCanvas.parentElement;
    const size = frame.clientWidth;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    wheelCanvas.width = size * dpr;
    wheelCanvas.height = size * dpr;
    wheelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWheel();
  }

  function drawWheel() {
    const frame = wheelCanvas.parentElement;
    const size = frame.clientWidth;
    if (!size) return;

    const cx = size / 2;
    const cy = size / 2;
    const outerRadius = size / 2 - 4;
    const wheelRadius = outerRadius - 12;

    wheelCtx.clearRect(0, 0, size, size);

    // Outer metallic/golden rim
    const rimGrad = wheelCtx.createLinearGradient(0, 0, size, size);
    rimGrad.addColorStop(0, "#fbbf24");
    rimGrad.addColorStop(0.5, "#f59e0b");
    rimGrad.addColorStop(1, "#d97706");
    wheelCtx.beginPath();
    wheelCtx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
    wheelCtx.fillStyle = rimGrad;
    wheelCtx.fill();

    // Decorative rim bulbs
    const bulbCount = 24;
    for (let i = 0; i < bulbCount; i++) {
      const a = (i * Math.PI * 2) / bulbCount;
      const bx = cx + Math.cos(a) * (outerRadius - 6);
      const by = cy + Math.sin(a) * (outerRadius - 6);
      wheelCtx.beginPath();
      wheelCtx.arc(bx, by, 3.2, 0, Math.PI * 2);
      wheelCtx.fillStyle = i % 2 === 0 ? "#ffffff" : "#fef08a";
      wheelCtx.fill();
    }

    const visibleItems = getVisibleItems();
    const session = getActiveSession();

    if (visibleItems.length === 0) {
      wheelCtx.beginPath();
      wheelCtx.arc(cx, cy, wheelRadius, 0, Math.PI * 2);
      wheelCtx.fillStyle = "#e2e8f0";
      wheelCtx.fill();
      wheelCtx.fillStyle = "#475569";
      wheelCtx.font = "700 18px sans-serif";
      wheelCtx.textAlign = "center";
      wheelCtx.textBaseline = "middle";
      wheelCtx.fillText("Đã hết quà", cx, cy - 55);
      return;
    }

    const sliceAngle = (Math.PI * 2) / visibleItems.length;

    visibleItems.forEach((item, index) => {
      const startAngle = currentRotation + index * sliceAngle;
      const endAngle = startAngle + sliceAngle;
      const available = isItemAvailable(item, session);

      wheelCtx.save();
      wheelCtx.beginPath();
      wheelCtx.moveTo(cx, cy);
      wheelCtx.arc(cx, cy, wheelRadius, startAngle, endAngle);
      wheelCtx.closePath();

      wheelCtx.fillStyle = available ? item.color : "#94a3b8";
      wheelCtx.globalAlpha = available ? 1 : 0.48;
      wheelCtx.fill();

      wheelCtx.globalAlpha = 1;
      wheelCtx.lineWidth = 2.5;
      wheelCtx.strokeStyle = "#ffffff";
      wheelCtx.stroke();

      // Label text along radial bisector
      const midAngle = startAngle + sliceAngle / 2;
      wheelCtx.translate(cx, cy);
      wheelCtx.rotate(midAngle);
      wheelCtx.textAlign = "right";
      wheelCtx.textBaseline = "middle";

      const fontSize = Math.max(12, Math.min(20, Math.round(wheelRadius * 0.075)));
      wheelCtx.font = `800 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      wheelCtx.fillStyle = available ? "#ffffff" : "#e2e8f0";
      wheelCtx.shadowColor = "rgba(0, 0, 0, 0.38)";
      wheelCtx.shadowBlur = 4;
      wheelCtx.shadowOffsetX = 0;
      wheelCtx.shadowOffsetY = 1;

      const labelText = `${item.icon} ${item.name}`;
      wheelCtx.fillText(labelText, wheelRadius - 16, 0, wheelRadius * 0.62);
      wheelCtx.restore();
    });
  }

  // UI Sync
  function updateMainHeaderAndControls() {
    const isMorning = state.activeSession === "morning";
    sessionBadgeText.textContent = isMorning ? "Ca Sáng" : "Ca Chiều";
    sessionBadge.classList.toggle("afternoon", !isMorning);

    const eligible = getEligibleItems();
    const canSpin = eligible.length > 0 && !isSpinning;
    spinBtn.disabled = !canSpin;
    centerSpinBtn.disabled = !canSpin;
    emptyNotice.classList.toggle("hidden", eligible.length > 0);
  }

  function renderInventoryList() {
    const session = getActiveSession();
    const isMorning = state.activeSession === "morning";

    switchMorningBtn.classList.toggle("active", isMorning);
    switchAfternoonBtn.classList.toggle("active", !isMorning);
    summarySessionName.textContent = isMorning ? "Ca Sáng" : "Ca Chiều";

    hideOutOfStockToggle.checked = state.hideOutOfStock;
    hideOutOfStockLabel.textContent = state.hideOutOfStock
      ? "Đang ẩn ô hết quà"
      : "Đang hiện làm mờ";

    undoBtn.disabled = !state.lastSpin || isSpinning;

    let totalQty = 0;
    let hasUnlimited = false;
    let totalRate = 0;
    session.items.forEach((item) => {
      if (item.isCandy && session.candyUnlimited) {
        hasUnlimited = true;
      } else {
        totalQty += item.qty;
      }
      totalRate += getItemWeight(item);
    });
    totalRemainingCount.textContent = hasUnlimited ? `${totalQty} + Kẹo ∞` : `${totalQty}`;

    const roundedTotalRate = Math.round(totalRate * 10) / 10;
    totalRateBadge.innerHTML = `Tổng tỉ lệ: <strong>${roundedTotalRate}%</strong>`;
    totalRateBadge.classList.toggle("warn", Math.abs(roundedTotalRate - 100) > 0.2);

    const candyItem = session.items.find((it) => it.isCandy);
    const candyRate = candyItem ? getItemWeight(candyItem) : 0;
    const giftsRate = session.items
      .filter((it) => !it.isCandy)
      .reduce((sum, it) => sum + getItemWeight(it), 0);
    if (document.activeElement !== candyGroupRateInput) {
      candyGroupRateInput.value = Math.round(candyRate * 10) / 10;
    }
    if (document.activeElement !== giftsGroupRateInput) {
      giftsGroupRateInput.value = Math.round(giftsRate * 10) / 10;
    }

    const eligibleItems = getEligibleItems();
    const eligibleWeightSum = eligibleItems.reduce((sum, it) => sum + getItemWeight(it), 0);

    inventoryList.innerHTML = "";
    session.items.forEach((item) => {
      const card = document.createElement("div");
      const zeroClass = !isItemAvailable(item, session) ? "zero" : "";
      card.className = `inv-item ${zeroClass}`;

      const top = document.createElement("div");
      top.className = "inv-top";

      const nameWrap = document.createElement("div");
      nameWrap.className = "inv-name-wrap";
      const swatch = document.createElement("span");
      swatch.className = "inv-swatch";
      swatch.style.background = item.color;
      const label = document.createElement("span");
      label.textContent = `${item.icon} ${item.name}`;
      nameWrap.append(swatch, label);

      const controls = document.createElement("div");
      controls.className = "inv-controls";

      const minusBtn = document.createElement("button");
      minusBtn.type = "button";
      minusBtn.className = "qty-btn";
      minusBtn.textContent = "−";
      minusBtn.addEventListener("click", () => updateItemQty(item.id, item.qty - 1));

      const qtyInput = document.createElement("input");
      qtyInput.type = "number";
      qtyInput.min = "0";
      qtyInput.className = "qty-input";
      qtyInput.value = item.qty;
      qtyInput.addEventListener("change", () => {
        const val = parseInt(qtyInput.value, 10);
        updateItemQty(item.id, Number.isNaN(val) ? 0 : val);
      });

      const plusBtn = document.createElement("button");
      plusBtn.type = "button";
      plusBtn.className = "qty-btn";
      plusBtn.textContent = "+";
      plusBtn.addEventListener("click", () => updateItemQty(item.id, item.qty + 1));

      controls.append(minusBtn, qtyInput, plusBtn);
      top.append(nameWrap, controls);
      card.appendChild(top);

      const rateRow = document.createElement("div");
      rateRow.className = "rate-row";

      const rateLabelWrap = document.createElement("div");
      rateLabelWrap.className = "rate-label-wrap";
      const rateTitle = document.createElement("span");
      rateTitle.textContent = "Tỉ lệ (%):";

      const effectiveShare = document.createElement("span");
      effectiveShare.className = "rate-effective";
      if (!isItemAvailable(item, session)) {
        effectiveShare.textContent = "(Hết quà: 0%)";
      } else if (eligibleWeightSum > 0) {
        const pct = ((getItemWeight(item) / eligibleWeightSum) * 100).toFixed(1);
        effectiveShare.textContent = `(Thực tế: ${pct}%)`;
      } else {
        const pct = (100 / Math.max(1, eligibleItems.length)).toFixed(1);
        effectiveShare.textContent = `(Thực tế: ${pct}%)`;
      }
      rateLabelWrap.append(rateTitle, effectiveShare);

      const rateInputWrap = document.createElement("div");
      rateInputWrap.className = "rate-input-wrap";
      const rateInput = document.createElement("input");
      rateInput.type = "number";
      rateInput.min = "0";
      rateInput.max = "100";
      rateInput.step = "0.1";
      rateInput.className = "rate-input";
      rateInput.value = getItemWeight(item);
      rateInput.addEventListener("input", () => {
        const val = parseFloat(rateInput.value);
        if (!Number.isNaN(val) && val >= 0) {
          item.rate = Math.round(val * 10) / 10;
          saveState();
          const newTotal = session.items.reduce((s, it) => s + getItemWeight(it), 0);
          const rounded = Math.round(newTotal * 10) / 10;
          totalRateBadge.innerHTML = `Tổng tỉ lệ: <strong>${rounded}%</strong>`;
          totalRateBadge.classList.toggle("warn", Math.abs(rounded - 100) > 0.2);
        }
      });
      rateInput.addEventListener("change", () => {
        const val = parseFloat(rateInput.value);
        updateItemRate(item.id, Number.isNaN(val) ? 0 : val);
      });
      const pctUnit = document.createElement("span");
      pctUnit.className = "pct-unit";
      pctUnit.textContent = "%";

      rateInputWrap.append(rateInput, pctUnit);
      rateRow.append(rateLabelWrap, rateInputWrap);
      card.appendChild(rateRow);

      if (item.isCandy) {
        const candyRow = document.createElement("div");
        candyRow.className = "candy-extra";

        const candyText = document.createElement("span");
        candyText.textContent = "Kẹo không giới hạn:";

        const switchLabel = document.createElement("label");
        switchLabel.className = "switch";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(session.candyUnlimited);
        checkbox.addEventListener("change", () => {
          session.candyUnlimited = checkbox.checked;
          saveState();
          refreshAllUI();
        });
        const slider = document.createElement("span");
        slider.className = "slider";
        const statusText = document.createElement("span");
        statusText.className = "switch-label";
        statusText.textContent = session.candyUnlimited ? "Bật (∞)" : "Tắt";

        switchLabel.append(checkbox, slider, statusText);
        candyRow.append(candyText, switchLabel);
        card.appendChild(candyRow);
      }

      if (item.id === "gau-bong") {
        const slotsList = ensureBearSlotsList(session, state.activeSession);
        const bearRow = document.createElement("div");
        bearRow.className = "candy-extra bear-extra";

        const bearTop = document.createElement("div");
        bearTop.className = "bear-schedule-top";

        const bearText = document.createElement("span");
        bearText.textContent = "Hẹn giờ quà đặc biệt:";

        const switchLabel = document.createElement("label");
        switchLabel.className = "switch";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(session.bearScheduleEnabled);
        checkbox.addEventListener("change", () => {
          session.bearScheduleEnabled = checkbox.checked;
          saveState();
          refreshAllUI();
        });
        const slider = document.createElement("span");
        slider.className = "slider";
        const statusText = document.createElement("span");
        statusText.className = "switch-label";
        statusText.textContent = session.bearScheduleEnabled ? "Bật" : "Tắt";

        switchLabel.append(checkbox, slider, statusText);
        bearTop.append(bearText, switchLabel);
        bearRow.appendChild(bearTop);

        if (session.bearScheduleEnabled) {
          const slotsWrap = document.createElement("div");
          slotsWrap.className = "bear-slots-editor";

          slotsList.forEach((slot) => {
            const slotRow = document.createElement("div");
            slotRow.className = "bear-slot-row";

            const timeInput = document.createElement("input");
            timeInput.type = "time";
            timeInput.className = "bear-time-input";
            timeInput.value = slot.time;
            timeInput.addEventListener("change", () => {
              if (timeInput.value) {
                slot.time = timeInput.value;
                saveState();
                refreshAllUI();
              }
            });

            const stateBadge = document.createElement("button");
            stateBadge.type = "button";
            stateBadge.className = `slot-status-btn ${slot.awarded ? "awarded" : ""}`;
            stateBadge.textContent = slot.awarded ? "Đã trúng (Reset)" : "Chờ đến giờ";
            stateBadge.title = "Bấm để chuyển trạng thái chờ / đã trúng";
            stateBadge.addEventListener("click", () => {
              slot.awarded = !slot.awarded;
              saveState();
              refreshAllUI();
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "slot-del-btn";
            delBtn.textContent = "✕";
            delBtn.title = "Xóa mốc giờ này";
            delBtn.addEventListener("click", () => {
              session.bearSlotsList = slotsList.filter((s) => s.id !== slot.id);
              saveState();
              refreshAllUI();
            });

            slotRow.append(timeInput, stateBadge, delBtn);
            slotsWrap.appendChild(slotRow);
          });

          const addSlotBtn = document.createElement("button");
          addSlotBtn.type = "button";
          addSlotBtn.className = "add-slot-btn";
          addSlotBtn.textContent = "+ Thêm mốc giờ";
          addSlotBtn.addEventListener("click", () => {
            slotsList.push({
              id: `slot-${Date.now()}`,
              time: isMorning ? "10:00" : "15:00",
              awarded: false
            });
            saveState();
            refreshAllUI();
          });

          bearRow.append(slotsWrap, addSlotBtn);
        }

        card.appendChild(bearRow);
      }

      inventoryList.appendChild(card);
    });
  }

  function renderHistoryTable() {
    historyCount.textContent = state.history.length;
    if (state.history.length === 0) {
      historyTableBody.innerHTML =
        '<tr><td colspan="4" class="history-empty">Chưa có lượt quay nào.</td></tr>';
      return;
    }

    historyTableBody.innerHTML = "";
    const recentFirst = [...state.history].reverse();
    recentFirst.forEach((entry, idx) => {
      const tr = document.createElement("tr");
      const num = state.history.length - idx;
      const cells = [
        String(num),
        entry.time,
        entry.session === "morning" ? "Ca Sáng" : "Ca Chiều",
        entry.itemName
      ];
      cells.forEach((text) => {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      });
      historyTableBody.appendChild(tr);
    });
  }

  function refreshAllUI() {
    updateMainHeaderAndControls();
    drawWheel();
    renderInventoryList();
    renderHistoryTable();
  }

  function updateItemQty(itemId, newQty) {
    const session = getActiveSession();
    const target = session.items.find((it) => it.id === itemId);
    if (!target) return;
    target.qty = Math.max(0, newQty);
    saveState();
    refreshAllUI();
  }

  function updateItemRate(itemId, newRate) {
    const session = getActiveSession();
    const target = session.items.find((it) => it.id === itemId);
    if (!target) return;
    target.rate = Math.max(0, Math.round(newRate * 10) / 10);
    saveState();
    refreshAllUI();
  }

  function rebalanceRatesByQty() {
    const session = getActiveSession();
    const weights = session.items.map((it) =>
      it.isCandy && session.candyUnlimited ? Math.max(1, it.qty) : Math.max(0, it.qty)
    );
    const total = weights.reduce((s, w) => s + w, 0);
    if (total <= 0) return;

    session.items.forEach((it, idx) => {
      it.rate = Math.round((weights[idx] / total) * 1000) / 10;
    });
    saveState();
    refreshAllUI();
  }

  function applyGroupRateSplit(candyPct) {
    const session = getActiveSession();
    const clampedCandy = Math.max(0, Math.min(100, Math.round(candyPct * 10) / 10));
    const giftsTarget = Math.max(0, Math.round((100 - clampedCandy) * 10) / 10);

    const candyItem = session.items.find((it) => it.isCandy);
    if (candyItem) {
      candyItem.rate = clampedCandy;
    }

    const nonCandy = session.items.filter((it) => !it.isCandy);
    let baseWeights = nonCandy.map((it) => getItemWeight(it));
    let baseSum = baseWeights.reduce((s, w) => s + w, 0);

    if (baseSum <= 0) {
      baseWeights = nonCandy.map((it) => Math.max(1, Number(it.qty) || 0));
      baseSum = baseWeights.reduce((s, w) => s + w, 0);
    }

    nonCandy.forEach((it, idx) => {
      it.rate = baseSum > 0 ? Math.round((baseWeights[idx] / baseSum) * giftsTarget * 10) / 10 : 0;
    });

    saveState();
    refreshAllUI();
  }

  // Spin Execution
  function startSpin() {
    if (isSpinning) return;
    const session = getActiveSession();
    const eligible = getEligibleItems();
    if (eligible.length === 0) return;

    getAudioContext();
    isSpinning = true;
    updateMainHeaderAndControls();

    const { winner, bearSlot, poppedCategory } = pickWinnerForSpin(state.activeSession, session, eligible);
    const visibleItems = getVisibleItems();
    const winnerIndex = visibleItems.findIndex((it) => it.id === winner.id);
    const sliceAngle = (Math.PI * 2) / visibleItems.length;

    // Aim strictly inside the winning slice (random jitter within +/-22% of slice width)
    const jitter = (Math.random() - 0.5) * sliceAngle * 0.44;
    const desiredMod = normalizeAngle(-Math.PI / 2 - (winnerIndex + 0.5) * sliceAngle + jitter);
    const currentMod = normalizeAngle(currentRotation);
    const deltaMod = normalizeAngle(desiredMod - currentMod);
    const extraSpins = 6 + Math.floor(Math.random() * 3); // 6 to 8 full spins

    const startRotation = currentRotation;
    const targetRotation = startRotation + extraSpins * Math.PI * 2 + deltaMod;
    const duration = 4500;
    const startTime = performance.now();

    let lastSliceUnderPointer = Math.floor(
      normalizeAngle(-Math.PI / 2 - startRotation) / sliceAngle
    );

    const animate = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // Quartic ease-out for smooth deceleration
      const eased = 1 - Math.pow(1 - t, 4);
      currentRotation = startRotation + (targetRotation - startRotation) * eased;

      const currentSlice = Math.floor(
        normalizeAngle(-Math.PI / 2 - currentRotation) / sliceAngle
      );
      if (currentSlice !== lastSliceUnderPointer && t < 0.995) {
        lastSliceUnderPointer = currentSlice;
        playTickSound();
        pointerEl.classList.remove("ticking");
        void pointerEl.offsetWidth;
        pointerEl.classList.add("ticking");
      }

      drawWheel();

      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        currentRotation = targetRotation;
        finishSpin(winner, bearSlot, poppedCategory);
      }
    };

    requestAnimationFrame(animate);
  }

  function formatTimestamp(date) {
    return date.toLocaleString("vi-VN", {
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  function finishSpin(winner, bearSlot = null, poppedCategory = null) {
    const sessionKey = state.activeSession;
    const session = state.sessions[sessionKey];
    const target = session.items.find((it) => it.id === winner.id);
    const wasUnlimited = Boolean(target?.isCandy && session.candyUnlimited);

    if (target && !wasUnlimited) {
      target.qty = Math.max(0, target.qty - 1);
    }

    if (bearSlot) {
      const slotsList = ensureBearSlotsList(session, sessionKey);
      const matched = slotsList.find((s) => s.id === bearSlot);
      if (matched) {
        matched.awarded = true;
      }
    }

    const historyEntry = {
      id: Date.now(),
      time: formatTimestamp(new Date()),
      session: sessionKey,
      itemId: winner.id,
      itemName: winner.name,
      wasUnlimited
    };
    state.history.push(historyEntry);
    state.lastSpin = {
      session: sessionKey,
      itemId: winner.id,
      wasUnlimited,
      bearSlot,
      poppedCategory,
      historyId: historyEntry.id
    };

    isSpinning = false;
    saveState();
    refreshAllUI();

    const isSpecialBear = winner.id === "gau-bong";
    winCard.classList.toggle("special-win", isSpecialBear);
    winBadge.textContent = isSpecialBear
      ? "💥 NỔ HŨ! QUÀ ĐẶC BIỆT 💥"
      : "🎉 CHÚC MỪNG BẠN ĐÃ TRÚNG 🎉";
    winPrizeNote.textContent = isSpecialBear
      ? "Chúc mừng bạn đã trúng phần quà đặc biệt GẤU BÔNG!"
      : "Hãy nhận phần quà của bạn từ Ban Tổ Chức nhé!";

    winPrizeIcon.textContent = winner.icon;
    winPrizeName.textContent = winner.name;
    winModal.classList.remove("hidden");

    if (isSpecialBear) {
      playSpecialFanfare();
      launchSpecialExplosion();
    } else {
      playWinFanfare();
      launchConfetti();
    }
  }

  function undoLastSpin() {
    if (!state.lastSpin || isSpinning) return;
    const { session: sessionKey, itemId, wasUnlimited, bearSlot, poppedCategory, historyId } = state.lastSpin;
    const targetSession = state.sessions[sessionKey];
    const item = targetSession?.items.find((it) => it.id === itemId);

    if (item && !wasUnlimited) {
      item.qty += 1;
    }
    if (bearSlot && targetSession) {
      const slotsList = ensureBearSlotsList(targetSession, sessionKey);
      const matched = slotsList.find((s) => s.id === bearSlot);
      if (matched) {
        matched.awarded = false;
      }
    }
    if (poppedCategory && Array.isArray(targetSession?.spinBag)) {
      targetSession.spinBag.push(poppedCategory);
    }

    state.history = state.history.filter((entry) => entry.id !== historyId);
    state.lastSpin = null;
    saveState();
    refreshAllUI();
  }

  function exportHistoryCsv() {
    const header = ["STT", "Thời gian", "Ca", "Món quà trúng"];
    const rows = state.history.map((entry, idx) => [
      idx + 1,
      entry.time,
      entry.session === "morning" ? "Ca Sáng" : "Ca Chiều",
      entry.itemName
    ]);

    const csvLines = [header, ...rows].map((row) =>
      row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")
    );
    const csvContent = "\uFEFF" + csvLines.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `lich-su-vong-quay-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Event Listeners
  spinBtn.addEventListener("click", startSpin);
  centerSpinBtn.addEventListener("click", startSpin);

  closeWinBtn.addEventListener("click", () => {
    winModal.classList.add("hidden");
  });

  winModal.addEventListener("click", (e) => {
    if (e.target === winModal) {
      winModal.classList.add("hidden");
    }
  });

  function isSiteUnlocked() {
    try {
      return sessionStorage.getItem(SITE_UNLOCK_KEY) === "1";
    } catch {
      return false;
    }
  }

  function initSiteGate() {
    if (isSiteUnlocked()) {
      siteLockOverlay.classList.add("hidden");
    } else {
      siteLockOverlay.classList.remove("hidden");
      setTimeout(() => siteLockInput.focus(), 50);
    }
  }

  siteLockForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (siteLockInput.value === BTC_PASSCODE) {
      try {
        sessionStorage.setItem(SITE_UNLOCK_KEY, "1");
      } catch {
        // Ignore
      }
      siteLockError.classList.add("hidden");
      siteLockOverlay.classList.add("hidden");
      resizeWheelCanvas();
      resizeConfettiCanvas();
    } else {
      siteLockError.classList.remove("hidden");
      siteLockInput.select();
    }
  });

  toggleSiteLockVisBtn.addEventListener("click", () => {
    siteLockInput.type = siteLockInput.type === "password" ? "text" : "password";
  });

  function isBtcUnlocked() {
    try {
      return sessionStorage.getItem(AUTH_SESSION_KEY) === "1";
    } catch {
      return false;
    }
  }

  function openBtcPanel() {
    renderInventoryList();
    renderHistoryTable();
    settingsModal.classList.remove("hidden");
  }

  openSettingsBtn.addEventListener("click", () => {
    if (isBtcUnlocked()) {
      openBtcPanel();
    } else {
      authPasswordInput.value = "";
      authPasswordInput.type = "password";
      authErrorMsg.classList.add("hidden");
      authModal.classList.remove("hidden");
      setTimeout(() => authPasswordInput.focus(), 50);
    }
  });

  authForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (authPasswordInput.value === BTC_PASSCODE) {
      try {
        sessionStorage.setItem(AUTH_SESSION_KEY, "1");
      } catch {
        // Ignore
      }
      authModal.classList.add("hidden");
      openBtcPanel();
    } else {
      authErrorMsg.classList.remove("hidden");
      authPasswordInput.select();
    }
  });

  toggleAuthVisBtn.addEventListener("click", () => {
    authPasswordInput.type = authPasswordInput.type === "password" ? "text" : "password";
  });

  cancelAuthBtn.addEventListener("click", () => {
    authModal.classList.add("hidden");
  });

  authModal.addEventListener("click", (e) => {
    if (e.target === authModal) {
      authModal.classList.add("hidden");
    }
  });

  lockBtcBtn.addEventListener("click", () => {
    try {
      sessionStorage.removeItem(AUTH_SESSION_KEY);
    } catch {
      // Ignore
    }
    settingsModal.classList.add("hidden");
  });

  closeSettingsBtn.addEventListener("click", () => {
    settingsModal.classList.add("hidden");
  });

  settingsModal.addEventListener("click", (e) => {
    if (e.target === settingsModal) {
      settingsModal.classList.add("hidden");
    }
  });

  switchMorningBtn.addEventListener("click", () => {
    if (isSpinning) return;
    state.activeSession = "morning";
    saveState();
    refreshAllUI();
  });

  switchAfternoonBtn.addEventListener("click", () => {
    if (isSpinning) return;
    state.activeSession = "afternoon";
    saveState();
    refreshAllUI();
  });

  hideOutOfStockToggle.addEventListener("change", () => {
    state.hideOutOfStock = hideOutOfStockToggle.checked;
    saveState();
    refreshAllUI();
  });

  undoBtn.addEventListener("click", undoLastSpin);
  exportCsvBtn.addEventListener("click", exportHistoryCsv);
  rebalanceRatesBtn.addEventListener("click", rebalanceRatesByQty);

  candyGroupRateInput.addEventListener("change", () => {
    const val = parseFloat(candyGroupRateInput.value);
    if (!Number.isNaN(val)) {
      applyGroupRateSplit(val);
    }
  });

  giftsGroupRateInput.addEventListener("change", () => {
    const val = parseFloat(giftsGroupRateInput.value);
    if (!Number.isNaN(val)) {
      applyGroupRateSplit(100 - val);
    }
  });

  resetBtn.addEventListener("click", () => {
    confirmModal.classList.remove("hidden");
  });

  cancelConfirmBtn.addEventListener("click", () => {
    confirmModal.classList.add("hidden");
  });

  acceptConfirmBtn.addEventListener("click", () => {
    state = createDefaultState();
    currentRotation = 0;
    saveState();
    refreshAllUI();
    confirmModal.classList.add("hidden");
  });

  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA";

    if (e.code === "Escape") {
      if (!confirmModal.classList.contains("hidden")) {
        confirmModal.classList.add("hidden");
      } else if (!authModal.classList.contains("hidden")) {
        authModal.classList.add("hidden");
      } else if (!winModal.classList.contains("hidden")) {
        winModal.classList.add("hidden");
      } else if (!settingsModal.classList.contains("hidden")) {
        settingsModal.classList.add("hidden");
      }
      return;
    }

    if (e.code === "Space" && !isTyping) {
      e.preventDefault();
      if (!winModal.classList.contains("hidden")) {
        winModal.classList.add("hidden");
        return;
      }
      if (
        siteLockOverlay.classList.contains("hidden") &&
        authModal.classList.contains("hidden") &&
        settingsModal.classList.contains("hidden") &&
        confirmModal.classList.contains("hidden")
      ) {
        startSpin();
      }
    }
  });

  window.addEventListener("resize", () => {
    resizeWheelCanvas();
    resizeConfettiCanvas();
  });

  // Initial Render & Cloud Sync
  initSiteGate();
  resizeWheelCanvas();
  resizeConfettiCanvas();
  refreshAllUI();
  initCloudSync();
})();
