(() => {
  "use strict";

  const STORAGE_KEY = "nutri_tracker_state_v1";
  const CLOUD_KEY = "nutri_tracker_cloud_v1";

  const MEALS = [
    { key: "breakfast", label: "早餐" },
    { key: "lunch", label: "午餐" },
    { key: "dinner", label: "晚餐" },
    { key: "snack", label: "點心" },
  ];

  const MACRO_PRESETS = {
    balanced: { p: 0.2, f: 0.3, c: 0.5 },
    high_protein: { p: 0.3, f: 0.25, c: 0.45 },
    low_carb: { p: 0.25, f: 0.35, c: 0.4 },
  };

  let foodDb = [];
  let selectedFood = null;
  let aiDraftItems = [];
  let trendDays = 7;
  let kcalWeightChart = null;
  let microChart = null;
  let syncTimer = null;

  const todayStr = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const shiftDate = (dateStr, delta) => {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d + delta);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  };

  const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const round1 = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? null : Math.round(Number(n) * 10) / 10);
  const round2 = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? null : Math.round(Number(n) * 100) / 100);
  const fmtVal = (v, unit = "") => (v === null || v === undefined ? "—" : `${v}${unit ? " " + unit : ""}`);

  function defaultState() {
    return {
      entries: [], // {id, date, meal, name, grams, kcal, protein, carbs, fat, sugar, calcium, iron, source, deleted?, updatedAt}
      weights: {}, // { "YYYY-MM-DD": { value: 60.5, updatedAt: ms } }
      customFoods: [], // {id, n, a, c, s, pop, k, p, f, cb, sg, ca, fe, baseGrams, updatedAt, deleted?}
      combos: [], // {id, name, items: [...], updatedAt, deleted?}
      profile: {
        sex: "female",
        age: 32,
        height: 162,
        weight: 58,
        activity: 1.375,
        goalMode: 0,
        macroPreset: "balanced",
      },
      goals: {
        kcal: 1800,
        protein: 90,
        carbs: 225,
        fat: 60,
        sugar: 45,
        calcium: 1000,
        iron: 15,
      },
      updatedAt: Date.now(),
    };
  }

  let state = loadState();
  let cloudCfg = loadCloudCfg();
  let currentDate = todayStr();

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...defaultState(),
        ...parsed,
        profile: { ...defaultState().profile, ...(parsed.profile || {}) },
        goals: { ...defaultState().goals, ...(parsed.goals || {}) },
      };
    } catch {
      return defaultState();
    }
  }

  function saveState(triggerCloud = true) {
    state.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (triggerCloud && cloudCfg.gasUrl && cloudCfg.pin) {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => syncWithCloud(true), 1200);
    }
  }

  function loadCloudCfg() {
    try {
      const raw = localStorage.getItem(CLOUD_KEY);
      return raw ? JSON.parse(raw) : { gasUrl: "", pin: "" };
    } catch {
      return { gasUrl: "", pin: "" };
    }
  }

  function saveCloudCfg(cfg) {
    cloudCfg = cfg;
    localStorage.setItem(CLOUD_KEY, JSON.stringify(cfg));
    updateSyncBadge();
  }

  // Toast
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // Modals
  function openModal(id) {
    document.getElementById(id).classList.add("open");
  }
  function closeModal(id) {
    document.getElementById(id).classList.remove("open");
  }

  // ========== 載入食品資料庫 ==========
  async function loadFoodDatabase() {
    const metaEl = document.getElementById("foodSearchMeta");
    try {
      const res = await fetch("./data/foods.json");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      foodDb = data.items || [];
      metaEl.textContent = `已載入 ${foodDb.length.toLocaleString()} 筆台灣食品資料（TFDA 2025 + 營養誌精選）`;
      renderSearchResults();
    } catch (err) {
      metaEl.textContent = `無法載入 ./data/foods.json（若直接雙擊本機檔案請透過簡易伺服器或 GitHub Pages 開啟）。仍可使用自訂食物與 AI 估算。`;
      console.warn(err);
    }
  }

  // ========== 份量快選建議 ==========
  function getPortionPresets(food) {
    const name = (food.n || "") + " " + (food.c || "");
    if (food.baseGrams && food.baseGrams !== 100) {
      return [
        { label: `1 份 (${food.baseGrams}g)`, g: food.baseGrams },
        { label: `半份 (${Math.round(food.baseGrams / 2)}g)`, g: Math.round(food.baseGrams / 2) },
        { label: "100g", g: 100 },
      ];
    }
    if (/蛋/.test(name)) {
      return [{ label: "1 顆 (55g)", g: 55 }, { label: "2 顆 (110g)", g: 110 }, { label: "100g", g: 100 }];
    }
    if (/飯|粥|麵|冬粉|米粉|燕麥|穀物/.test(name)) {
      return [{ label: "半碗 (80g)", g: 80 }, { label: "1 碗 (160g)", g: 160 }, { label: "大碗 (220g)", g: 220 }, { label: "100g", g: 100 }];
    }
    if (/吐司|麵包|饅頭/.test(name)) {
      return [{ label: "1 片/半顆 (50g)", g: 50 }, { label: "2 片/1 顆 (100g)", g: 100 }];
    }
    if (/奶|豆漿|茶|咖啡|飲|汁|優酪乳/.test(name)) {
      return [{ label: "1 杯 (240ml)", g: 240 }, { label: "超商瓶 (400ml)", g: 400 }, { label: "手搖大杯 (650ml)", g: 650 }, { label: "100ml", g: 100 }];
    }
    if (/肉|魚|蝦|雞|豬|牛|豆腐|豆干/.test(name)) {
      return [{ label: "半份 (50g)", g: 50 }, { label: "1 份掌心 (100g)", g: 100 }, { label: "大份 (150g)", g: 150 }];
    }
    if (/蔬菜|水果/.test(name)) {
      return [{ label: "1 份 (100g)", g: 100 }, { label: "1 盤/大份 (150g)", g: 150 }, { label: "半份 (50g)", g: 50 }];
    }
    return [{ label: "50g", g: 50 }, { label: "100g", g: 100 }, { label: "150g", g: 150 }, { label: "200g", g: 200 }];
  }

  // ========== 渲染今日儀表板 ==========
  function getDayEntries(dateStr) {
    return state.entries.filter((e) => !e.deleted && e.date === dateStr);
  }

  function renderToday() {
    document.getElementById("currentDateInput").value = currentDate;
    const entries = getDayEntries(currentDate);
    const g = state.goals;

    let kcal = 0, protein = 0, carbs = 0, fat = 0;
    let sugar = 0, calcium = 0, iron = 0;
    let missSugar = 0, missCa = 0, missFe = 0;

    for (const e of entries) {
      kcal += Number(e.kcal) || 0;
      protein += Number(e.protein) || 0;
      carbs += Number(e.carbs) || 0;
      fat += Number(e.fat) || 0;

      if (e.sugar === null || e.sugar === undefined || e.sugar === "") missSugar++;
      else sugar += Number(e.sugar) || 0;

      if (e.calcium === null || e.calcium === undefined || e.calcium === "") missCa++;
      else calcium += Number(e.calcium) || 0;

      if (e.iron === null || e.iron === undefined || e.iron === "") missFe++;
      else iron += Number(e.iron) || 0;
    }

    kcal = Math.round(kcal);
    protein = round1(protein);
    carbs = round1(carbs);
    fat = round1(fat);
    sugar = round1(sugar);
    calcium = Math.round(calcium);
    iron = round1(iron);

    // 圓環
    const circ = 2 * Math.PI * 56; // 351.86
    const ratio = g.kcal > 0 ? Math.min(kcal / g.kcal, 1.2) : 0;
    const ring = document.getElementById("kcalRingFg");
    ring.style.strokeDashoffset = circ * (1 - Math.min(ratio, 1));
    ring.classList.toggle("over", kcal > g.kcal);

    document.getElementById("sumKcal").textContent = kcal;
    document.getElementById("sumKcalSub").textContent = `目標 ${g.kcal} kcal`;
    const remain = g.kcal - kcal;
    document.getElementById("sumKcalRemain").textContent = remain >= 0 ? `剩餘 ${remain}` : `超出 ${Math.abs(remain)}`;

    // 三大營養素
    const setBar = (textId, barId, val, target) => {
      document.getElementById(textId).textContent = `${val} / ${target} g`;
      const pct = target > 0 ? Math.min(100, (val / target) * 100) : 0;
      document.getElementById(barId).style.width = `${pct}%`;
    };
    setBar("sumProteinText", "barProtein", protein, g.protein);
    setBar("sumCarbsText", "barCarbs", carbs, g.carbs);
    setBar("sumFatText", "barFat", fat, g.fat);

    // 糖（上限警示）
    const sugarPct = g.sugar > 0 ? Math.round((sugar / g.sugar) * 100) : 0;
    const sugarOver = sugar > g.sugar;
    document.getElementById("sumSugar").textContent = `${sugar} g`;
    document.getElementById("sugarPct").textContent = `${sugarPct}%`;
    document.getElementById("sugarTargetText").textContent = sugarOver ? `已超標（上限 ${g.sugar} g）` : `上限 ${g.sugar} g`;
    const barSugar = document.getElementById("barSugar");
    barSugar.style.width = `${Math.min(100, sugarPct)}%`;
    barSugar.style.background = sugarOver ? "var(--sugar)" : "var(--sugar-ok)";
    document.getElementById("cardSugar").classList.toggle("warn", sugarOver);

    // 鈣
    const caPct = g.calcium > 0 ? Math.round((calcium / g.calcium) * 100) : 0;
    document.getElementById("sumCalcium").textContent = `${calcium} mg`;
    document.getElementById("calciumPct").textContent = `${caPct}%`;
    document.getElementById("calciumTargetText").textContent = `目標 ${g.calcium} mg`;
    document.getElementById("barCalcium").style.width = `${Math.min(100, caPct)}%`;

    // 鐵
    const fePct = g.iron > 0 ? Math.round((iron / g.iron) * 100) : 0;
    document.getElementById("sumIron").textContent = `${iron} mg`;
    document.getElementById("ironPct").textContent = `${fePct}%`;
    document.getElementById("ironTargetText").textContent = `目標 ${g.iron} mg`;
    document.getElementById("barIron").style.width = `${Math.min(100, fePct)}%`;

    // 缺漏提示
    const noticeEl = document.getElementById("missingMicroNotice");
    if (missSugar || missCa || missFe) {
      const parts = [];
      if (missSugar) parts.push(`糖缺 ${missSugar} 筆`);
      if (missCa) parts.push(`鈣缺 ${missCa} 筆`);
      if (missFe) parts.push(`鐵缺 ${missFe} 筆`);
      noticeEl.style.display = "block";
      noticeEl.textContent = `註：今日紀錄含部分來源未標示微量數值之品項（${parts.join("、")}），未計入為 0，判讀時請留意。`;
    } else {
      noticeEl.style.display = "none";
    }

    renderWeightBar();
    renderMealSections(entries);
  }

  function renderWeightBar() {
    const input = document.getElementById("dailyWeightInput");
    const hint = document.getElementById("weightDiffHint");
    const wObj = state.weights[currentDate];
    input.value = wObj && wObj.value ? wObj.value : "";

    const prevDates = Object.keys(state.weights)
      .filter((d) => d < currentDate && state.weights[d]?.value)
      .sort();
    const prevDate = prevDates[prevDates.length - 1];

    if (wObj && wObj.value) {
      if (prevDate) {
        const diff = round1(wObj.value - state.weights[prevDate].value);
        const sign = diff > 0 ? "+" : "";
        hint.textContent = `已紀錄 ${wObj.value} kg（較 ${prevDate} ${sign}${diff} kg）`;
      } else {
        hint.textContent = `已紀錄 ${wObj.value} kg`;
      }
    } else if (prevDate) {
      hint.textContent = `尚未填寫；上次紀錄為 ${prevDate}：${state.weights[prevDate].value} kg`;
    } else {
      hint.textContent = "尚未填寫今日體重";
    }
  }

  function renderMealSections(entries) {
    const container = document.getElementById("mealSections");
    container.innerHTML = "";

    for (const meal of MEALS) {
      const list = entries.filter((e) => e.meal === meal.key);
      const sumK = Math.round(list.reduce((s, e) => s + (Number(e.kcal) || 0), 0));
      const sumP = round1(list.reduce((s, e) => s + (Number(e.protein) || 0), 0));

      const card = document.createElement("div");
      card.className = "card meal-card";
      card.innerHTML = `
        <div class="meal-header">
          <div>
            <span class="meal-title">${meal.label}</span>
            <span class="meal-meta">${sumK} kcal · 蛋白 ${sumP}g</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-sm" data-copy-yesterday="${meal.key}" title="複製昨日同餐">複製昨日</button>
            <button class="btn btn-sm btn-soft" data-add-meal="${meal.key}">+ 新增</button>
          </div>
        </div>
        <div class="entry-list"></div>
      `;

      const listEl = card.querySelector(".entry-list");
      if (list.length === 0) {
        listEl.innerHTML = `<div class="empty-hint">尚無紀錄</div>`;
      } else {
        for (const e of list) {
          const tagCls = e.source === "AI" ? "tag-ai" : e.source === "自訂" ? "tag-custom" : "";
          const row = document.createElement("div");
          row.className = "entry-item";
          row.innerHTML = `
            <div class="entry-main">
              <div class="entry-name">
                <span>${escapeHtml(e.name)}</span>
                <span class="muted">${e.grams}g</span>
                ${e.source ? `<span class="tag ${tagCls}">${escapeHtml(e.source)}</span>` : ""}
              </div>
              <div class="entry-sub">
                <strong>${Math.round(e.kcal)} kcal</strong> ·
                蛋白 ${e.protein}g / 碳水 ${e.carbs}g / 脂肪 ${e.fat}g ·
                糖 ${fmtVal(e.sugar, "g")} / 鈣 ${fmtVal(e.calcium, "mg")} / 鐵 ${fmtVal(e.iron, "mg")}
              </div>
            </div>
            <button class="btn btn-sm btn-danger" data-del-entry="${e.id}" aria-label="刪除">✕</button>
          `;
          listEl.appendChild(row);
        }
      }
      container.appendChild(card);
    }

    // 綁定事件
    container.querySelectorAll("[data-add-meal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("addMealSelect").value = btn.dataset.addMeal;
        openAddFoodModal();
      });
    });

    container.querySelectorAll("[data-copy-yesterday]").forEach((btn) => {
      btn.addEventListener("click", () => copyYesterdayMeal(btn.dataset.copyYesterday));
    });

    container.querySelectorAll("[data-del-entry]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = state.entries.find((x) => x.id === btn.dataset.delEntry);
        if (item) {
          item.deleted = true;
          item.updatedAt = Date.now();
          saveState();
          renderToday();
          showToast("已刪除紀錄");
        }
      });
    });
  }

  function copyYesterdayMeal(mealKey) {
    const yest = shiftDate(currentDate, -1);
    const items = state.entries.filter((e) => !e.deleted && e.date === yest && e.meal === mealKey);
    if (items.length === 0) {
      showToast("昨日此餐無紀錄可複製");
      return;
    }
    const now = Date.now();
    for (const src of items) {
      state.entries.push({
        ...src,
        id: uid(),
        date: currentDate,
        deleted: false,
        updatedAt: now,
      });
    }
    saveState();
    renderToday();
    showToast(`已複製昨日 ${items.length} 筆紀錄`);
  }

  // ========== 搜尋與新增飲食 ==========
  function openAddFoodModal() {
    selectedFood = null;
    document.getElementById("selectedFoodPanel").style.display = "none";
    document.getElementById("foodSearchInput").value = "";
    renderSearchResults();
    openModal("addFoodModal");
    setTimeout(() => document.getElementById("foodSearchInput").focus(), 100);
  }

  function getAllSearchableFoods() {
    const activeCustom = state.customFoods.filter((x) => !x.deleted);
    return [...activeCustom, ...foodDb];
  }

  function renderSearchResults() {
    const q = document.getElementById("foodSearchInput").value.trim().toLowerCase();
    const filter = document.getElementById("searchSourceFilter").value;
    const container = document.getElementById("foodSearchResults");

    let list = getAllSearchableFoods();
    if (filter === "custom") list = list.filter((f) => f.s === "自訂");
    else if (filter === "pop") list = list.filter((f) => f.pop === 1);
    else if (filter === "tfda") list = list.filter((f) => f.s === "TFDA");

    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      list = list.filter((f) => {
        const hay = `${f.n} ${f.a || ""} ${f.c || ""}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
      // 名稱開頭符合排最前，其次自訂與常見精選
      list.sort((a, b) => {
        const aStarts = a.n.toLowerCase().startsWith(q) ? 1 : 0;
        const bStarts = b.n.toLowerCase().startsWith(q) ? 1 : 0;
        if (aStarts !== bStarts) return bStarts - aStarts;
        const aCust = a.s === "自訂" ? 2 : a.pop ? 1 : 0;
        const bCust = b.s === "自訂" ? 2 : b.pop ? 1 : 0;
        return bCust - aCust;
      });
    }

    const top = list.slice(0, 60);
    container.innerHTML = "";
    if (top.length === 0) {
      container.innerHTML = `<div style="padding:14px;text-align:center;" class="muted">找不到符合的食物，可試試「自訂食物」或首頁的「AI 一句話估算」。</div>`;
      return;
    }

    for (const f of top) {
      const row = document.createElement("div");
      row.className = "search-row";
      const badge =
        f.s === "自訂"
          ? `<span class="tag tag-custom">自訂</span>`
          : f.pop
          ? `<span class="tag tag-pop">精選</span>`
          : `<span class="tag">${escapeHtml(f.s)}</span>`;
      row.innerHTML = `
        <div style="min-width:0;">
          <div style="font-weight:600;font-size:0.9rem;">${escapeHtml(f.n)} ${badge}</div>
          <div class="muted" style="font-size:0.75rem;">
            每100g：${f.k ?? "—"} kcal · 蛋白 ${f.p ?? "—"}g · 糖 ${fmtVal(f.sg, "g")} · 鈣 ${fmtVal(f.ca, "mg")} · 鐵 ${fmtVal(f.fe, "mg")}
          </div>
        </div>
        <span class="muted" style="white-space:nowrap;">選擇 ▸</span>
      `;
      row.addEventListener("click", () => selectFoodForAdd(f));
      container.appendChild(row);
    }
  }

  function selectFoodForAdd(food) {
    selectedFood = food;
    document.getElementById("selectedFoodPanel").style.display = "block";
    document.getElementById("selFoodName").textContent = food.n;
    document.getElementById("selFoodSourceTag").textContent = food.s;

    const presets = getPortionPresets(food);
    const chipsEl = document.getElementById("portionChips");
    chipsEl.innerHTML = "";
    const defaultG = presets[0]?.g || 100;
    document.getElementById("selFoodGrams").value = defaultG;

    for (const p of presets) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = p.label;
      btn.addEventListener("click", () => {
        document.getElementById("selFoodGrams").value = p.g;
        updateSelectedFoodPreview();
      });
      chipsEl.appendChild(btn);
    }
    updateSelectedFoodPreview();
  }

  function calcScaledFood(food, grams) {
    const ratio = grams / 100;
    const scale = (v, rFn = round1) => (v === null || v === undefined ? null : rFn(v * ratio));
    return {
      kcal: Math.round((food.k || 0) * ratio),
      protein: scale(food.p ?? 0, round1),
      carbs: scale(food.cb ?? 0, round1),
      fat: scale(food.f ?? 0, round1),
      sugar: scale(food.sg, round1),
      calcium: scale(food.ca, round1),
      iron: scale(food.fe, round2),
    };
  }

  function updateSelectedFoodPreview() {
    if (!selectedFood) return;
    const grams = Math.max(1, Number(document.getElementById("selFoodGrams").value) || 100);
    const s = calcScaledFood(selectedFood, grams);
    document.getElementById("selFoodPreview").innerHTML = `
      <div><strong>${grams}g 換算結果：</strong>${s.kcal} kcal</div>
      <div class="muted" style="margin-top:3px;">
        蛋白質 ${s.protein}g · 碳水 ${s.carbs}g · 脂肪 ${s.fat}g<br/>
        糖 ${fmtVal(s.sugar, "g")} · 鈣 ${fmtVal(s.calcium, "mg")} · 鐵 ${fmtVal(s.iron, "mg")}
      </div>
    `;
  }

  // ========== AI 一句話估算 ==========
  async function handleAiEstimate() {
    const prompt = document.getElementById("aiPromptInput").value.trim();
    const meal = document.getElementById("aiMealSelect").value;
    if (!prompt) {
      showToast("請先輸入餐點描述，例如：一碗滷肉飯加燙青菜");
      return;
    }
    if (!cloudCfg.gasUrl || !cloudCfg.pin) {
      showToast("請先到「TDEE／同步」頁填入 GAS 網址與通行碼以啟用 AI 估算");
      switchTab("settings");
      return;
    }

    const btn = document.getElementById("aiEstimateBtn");
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "估算中...";

    try {
      const res = await callGasApi({ action: "ai_estimate", prompt });
      if (!res.ok || !Array.isArray(res.items) || res.items.length === 0) {
        throw new Error(res.error || "AI 未回傳有效項目");
      }
      aiDraftItems = res.items.map((it) => ({
        meal,
        name: it.name || "未命名餐點",
        grams: Number(it.grams) || 100,
        kcal: Number(it.kcal) || 0,
        protein: round1(it.protein) ?? 0,
        carbs: round1(it.carbs) ?? 0,
        fat: round1(it.fat) ?? 0,
        sugar: it.sugar === null || it.sugar === undefined ? null : round1(it.sugar),
        calcium: it.calcium === null || it.calcium === undefined ? null : round1(it.calcium),
        iron: it.iron === null || it.iron === undefined ? null : round2(it.iron),
        note: it.note || "",
      }));
      renderAiPreviewModal(prompt);
      openModal("aiPreviewModal");
    } catch (err) {
      showToast(`AI 估算失敗：${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function renderAiPreviewModal(prompt) {
    document.getElementById("aiPreviewMeta").textContent = `原始輸入：「${prompt}」 — 以下為 AI 拆解結果，可直接微調數字或刪除多餘項目：`;
    const listEl = document.getElementById("aiPreviewList");
    listEl.innerHTML = "";

    aiDraftItems.forEach((it, idx) => {
      const box = document.createElement("div");
      box.className = "ai-preview-item";
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <input type="text" value="${escapeHtml(it.name)}" data-ai-field="name" data-idx="${idx}" style="font-weight:700;" />
          <button class="btn btn-sm btn-danger" data-ai-remove="${idx}">移除</button>
        </div>
        <div class="form-grid" style="grid-template-columns:repeat(4, minmax(0,1fr));gap:6px;">
          <div><label class="field-label">克數(g)</label><input type="number" value="${it.grams}" data-ai-field="grams" data-idx="${idx}" /></div>
          <div><label class="field-label">熱量(kcal)</label><input type="number" value="${it.kcal}" data-ai-field="kcal" data-idx="${idx}" /></div>
          <div><label class="field-label">蛋白(g)</label><input type="number" step="0.1" value="${it.protein}" data-ai-field="protein" data-idx="${idx}" /></div>
          <div><label class="field-label">碳水(g)</label><input type="number" step="0.1" value="${it.carbs}" data-ai-field="carbs" data-idx="${idx}" /></div>
          <div><label class="field-label">脂肪(g)</label><input type="number" step="0.1" value="${it.fat}" data-ai-field="fat" data-idx="${idx}" /></div>
          <div><label class="field-label">糖(g)</label><input type="number" step="0.1" value="${it.sugar ?? ""}" data-ai-field="sugar" data-idx="${idx}" /></div>
          <div><label class="field-label">鈣(mg)</label><input type="number" step="0.1" value="${it.calcium ?? ""}" data-ai-field="calcium" data-idx="${idx}" /></div>
          <div><label class="field-label">鐵(mg)</label><input type="number" step="0.1" value="${it.iron ?? ""}" data-ai-field="iron" data-idx="${idx}" /></div>
        </div>
        ${it.note ? `<div class="muted" style="margin-top:5px;">備註：${escapeHtml(it.note)}</div>` : ""}
      `;
      listEl.appendChild(box);
    });

    listEl.querySelectorAll("[data-ai-field]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const i = Number(inp.dataset.idx);
        const f = inp.dataset.aiField;
        if (f === "name") aiDraftItems[i].name = inp.value;
        else aiDraftItems[i][f] = inp.value === "" ? null : Number(inp.value);
      });
    });

    listEl.querySelectorAll("[data-ai-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        aiDraftItems.splice(Number(btn.dataset.aiRemove), 1);
        renderAiPreviewModal(prompt);
      });
    });
  }

  // ========== 常吃組合 & 自訂食物 ==========
  function renderLibrary() {
    // 組合
    const comboEl = document.getElementById("comboList");
    const combos = state.combos.filter((c) => !c.deleted);
    if (combos.length === 0) {
      comboEl.innerHTML = `<div class="empty-hint">尚未建立常吃組合。先在「今日紀錄」記完一餐，再按右上角「+ 建立組合」即可一鍵打包！</div>`;
    } else {
      comboEl.innerHTML = "";
      for (const c of combos) {
        const totalK = Math.round(c.items.reduce((s, i) => s + (Number(i.kcal) || 0), 0));
        const row = document.createElement("div");
        row.className = "entry-item";
        row.style.marginBottom = "8px";
        row.innerHTML = `
          <div class="entry-main">
            <div class="entry-name">${escapeHtml(c.name)} <span class="muted">(${c.items.length} 項 · ${totalK} kcal)</span></div>
            <div class="entry-sub">${c.items.map((i) => `${escapeHtml(i.name)} ${i.grams}g`).join("、")}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <select class="combo-meal-pick" data-combo-meal="${c.id}" style="width:auto;padding:5px 7px;font-size:0.8rem;">
              <option value="breakfast">早餐</option>
              <option value="lunch">午餐</option>
              <option value="dinner">晚餐</option>
              <option value="snack">點心</option>
            </select>
            <button class="btn btn-sm btn-primary" data-apply-combo="${c.id}">加入今日</button>
            <button class="btn btn-sm btn-danger" data-del-combo="${c.id}">✕</button>
          </div>
        `;
        comboEl.appendChild(row);
      }

      comboEl.querySelectorAll("[data-apply-combo]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const combo = state.combos.find((x) => x.id === btn.dataset.applyCombo);
          const meal = comboEl.querySelector(`[data-combo-meal="${combo.id}"]`).value;
          const now = Date.now();
          for (const it of combo.items) {
            state.entries.push({ ...it, id: uid(), date: currentDate, meal, deleted: false, updatedAt: now });
          }
          saveState();
          renderToday();
          showToast(`已將「${combo.name}」加入 ${currentDate}`);
        });
      });

      comboEl.querySelectorAll("[data-del-combo]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const combo = state.combos.find((x) => x.id === btn.dataset.delCombo);
          if (combo) {
            combo.deleted = true;
            combo.updatedAt = Date.now();
            saveState();
            renderLibrary();
          }
        });
      });
    }

    // 自訂食物
    const cfEl = document.getElementById("customFoodList");
    const customs = state.customFoods.filter((x) => !x.deleted);
    if (customs.length === 0) {
      cfEl.innerHTML = `<div class="empty-hint">尚未建立自訂食物。</div>`;
    } else {
      cfEl.innerHTML = "";
      for (const f of customs) {
        const row = document.createElement("div");
        row.className = "entry-item";
        row.style.marginBottom = "8px";
        row.innerHTML = `
          <div class="entry-main">
            <div class="entry-name">${escapeHtml(f.n)} <span class="tag tag-custom">每份 ${f.baseGrams || 100}g</span></div>
            <div class="entry-sub">每100g：${f.k} kcal · 蛋白 ${f.p}g · 碳水 ${f.cb}g · 脂肪 ${f.f}g · 糖 ${fmtVal(f.sg, "g")} · 鈣 ${fmtVal(f.ca, "mg")} · 鐵 ${fmtVal(f.fe, "mg")}</div>
          </div>
          <button class="btn btn-sm btn-danger" data-del-custom="${f.id}">✕</button>
        `;
        cfEl.appendChild(row);
      }

      cfEl.querySelectorAll("[data-del-custom]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = state.customFoods.find((x) => x.id === btn.dataset.delCustom);
          if (f) {
            f.deleted = true;
            f.updatedAt = Date.now();
            saveState();
            renderLibrary();
          }
        });
      });
    }
  }

  // ========== 趨勢與體重圖表 ==========
  function renderTrends() {
    const dates = [];
    const end = todayStr();
    for (let i = trendDays - 1; i >= 0; i--) {
      dates.push(shiftDate(end, -i));
    }

    const kcalArr = [];
    const weightArr = [];
    const sugarArr = [];
    const caArr = [];
    const feArr = [];
    let loggedDays = 0, sugarOverDays = 0, totalKcal = 0;

    for (const d of dates) {
      const list = getDayEntries(d);
      const k = Math.round(list.reduce((s, e) => s + (Number(e.kcal) || 0), 0));
      const sg = round1(list.reduce((s, e) => s + (Number(e.sugar) || 0), 0));
      const ca = Math.round(list.reduce((s, e) => s + (Number(e.calcium) || 0), 0));
      const fe = round1(list.reduce((s, e) => s + (Number(e.iron) || 0), 0));
      kcalArr.push(k);
      sugarArr.push(sg);
      caArr.push(ca);
      feArr.push(fe);
      weightArr.push(state.weights[d]?.value ?? null);

      if (list.length > 0) {
        loggedDays++;
        totalKcal += k;
        if (sg > state.goals.sugar) sugarOverDays++;
      }
    }

    const validWeights = weightArr.filter((w) => w !== null);
    const weightDelta =
      validWeights.length >= 2
        ? `${round1(validWeights[validWeights.length - 1] - validWeights[0]) > 0 ? "+" : ""}${round1(validWeights[validWeights.length - 1] - validWeights[0])} kg`
        : validWeights.length === 1
        ? `${validWeights[0]} kg`
        : "尚無體重";

    document.getElementById("trendStatsGrid").innerHTML = `
      <div class="micro-card">
        <div class="micro-head"><span>平均熱量（有紀錄日）</span></div>
        <div class="micro-val">${loggedDays ? Math.round(totalKcal / loggedDays) : 0} kcal</div>
        <div class="micro-sub">共紀錄 ${loggedDays} / ${trendDays} 天</div>
      </div>
      <div class="micro-card">
        <div class="micro-head"><span>區間體重變化</span></div>
        <div class="micro-val">${weightDelta}</div>
        <div class="micro-sub">共 ${validWeights.length} 筆體重</div>
      </div>
      <div class="micro-card ${sugarOverDays > 0 ? "warn" : ""}">
        <div class="micro-head"><span>糖超標天數</span></div>
        <div class="micro-val">${sugarOverDays} 天</div>
        <div class="micro-sub">上限 ${state.goals.sugar} g</div>
      </div>
    `;

    if (typeof Chart === "undefined") return;

    const labels = dates.map((d) => d.slice(5));
    const ctx1 = document.getElementById("kcalWeightChart").getContext("2d");
    if (kcalWeightChart) kcalWeightChart.destroy();
    kcalWeightChart = new Chart(ctx1, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "攝取熱量 (kcal)",
            data: kcalArr,
            backgroundColor: "rgba(27, 107, 83, 0.55)",
            borderRadius: 6,
            yAxisID: "y",
          },
          {
            label: "體重 (kg)",
            data: weightArr,
            type: "line",
            borderColor: "#dc2626",
            backgroundColor: "#dc2626",
            spanGaps: true,
            tension: 0.25,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { position: "left", title: { display: true, text: "kcal" } },
          y1: { position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "kg" } },
        },
      },
    });

    const ctx2 = document.getElementById("microChart").getContext("2d");
    if (microChart) microChart.destroy();
    microChart = new Chart(ctx2, {
      type: "line",
      data: {
        labels,
        datasets: [
          { label: "糖 (g)", data: sugarArr, borderColor: "#dc2626", tension: 0.25, yAxisID: "y" },
          { label: "鐵 (mg)", data: feArr, borderColor: "#b45309", tension: 0.25, yAxisID: "y" },
          { label: "鈣 (mg)", data: caArr, borderColor: "#0284c7", tension: 0.25, yAxisID: "y1" },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { position: "left", title: { display: true, text: "糖(g) / 鐵(mg)" } },
          y1: { position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "鈣(mg)" } },
        },
      },
    });
  }

  // ========== TDEE 試算與設定 ==========
  function calcTdeeFromInputs() {
    const sex = document.getElementById("tdeeSex").value;
    const age = Number(document.getElementById("tdeeAge").value) || 30;
    const height = Number(document.getElementById("tdeeHeight").value) || 165;
    const weight = Number(document.getElementById("tdeeWeight").value) || 60;
    const activity = Number(document.getElementById("tdeeActivity").value) || 1.375;
    const goalMode = Number(document.getElementById("tdeeGoalMode").value) || 0;
    const presetKey = document.getElementById("tdeeMacroPreset").value;
    const preset = MACRO_PRESETS[presetKey] || MACRO_PRESETS.balanced;

    const bmr = Math.round(10 * weight + 6.25 * height - 5 * age + (sex === "male" ? 5 : -161));
    const tdee = Math.round(bmr * activity);
    const targetKcal = Math.max(1200, tdee + goalMode);

    const protein = Math.round((targetKcal * preset.p) / 4);
    const fat = Math.round((targetKcal * preset.f) / 9);
    const carbs = Math.round((targetKcal * preset.c) / 4);
    const sugar = Math.round((targetKcal * 0.1) / 4);
    const calcium = 1000;
    const iron = sex === "male" ? 10 : 15;

    document.getElementById("tdeeCalcSummary").textContent =
      `BMR 基礎代謝：${bmr} kcal ｜ TDEE 每日總消耗：${tdee} kcal ｜ 建議攝取：${targetKcal} kcal`;
    document.getElementById("tdeeCalcDetail").textContent =
      `建議目標：蛋白質 ${protein}g · 碳水 ${carbs}g · 脂肪 ${fat}g ｜ 糖上限 ${sugar}g · 鈣 ${calcium}mg · 鐵 ${iron}mg`;

    return {
      profile: { sex, age, height, weight, activity, goalMode, macroPreset: presetKey },
      goals: { kcal: targetKcal, protein, carbs, fat, sugar, calcium, iron },
    };
  }

  function renderSettings() {
    const p = state.profile;
    document.getElementById("tdeeSex").value = p.sex;
    document.getElementById("tdeeAge").value = p.age;
    document.getElementById("tdeeHeight").value = p.height;
    document.getElementById("tdeeWeight").value = p.weight;
    document.getElementById("tdeeActivity").value = String(p.activity);
    document.getElementById("tdeeGoalMode").value = String(p.goalMode);
    document.getElementById("tdeeMacroPreset").value = p.macroPreset;
    calcTdeeFromInputs();

    const g = state.goals;
    document.getElementById("goalKcal").value = g.kcal;
    document.getElementById("goalProtein").value = g.protein;
    document.getElementById("goalCarbs").value = g.carbs;
    document.getElementById("goalFat").value = g.fat;
    document.getElementById("goalSugar").value = g.sugar;
    document.getElementById("goalCalcium").value = g.calcium;
    document.getElementById("goalIron").value = g.iron;

    document.getElementById("gasUrlInput").value = cloudCfg.gasUrl || "";
    document.getElementById("gasPinInput").value = cloudCfg.pin || "";
    updateSyncBadge();
  }

  // ========== Google Apps Script 跨裝置同步 ==========
  function updateSyncBadge(status = null) {
    const btn = document.getElementById("syncStatusBtn");
    const txt = document.getElementById("syncStatusText");
    const cfgBadge = document.getElementById("cloudConfigBadge");

    if (!cloudCfg.gasUrl || !cloudCfg.pin) {
      btn.className = "sync-badge";
      txt.textContent = "本機模式";
      cfgBadge.textContent = "未設定";
      return;
    }
    cfgBadge.textContent = "已設定";
    if (status === "syncing") {
      btn.className = "sync-badge syncing";
      txt.textContent = "同步中...";
    } else if (status === "error") {
      btn.className = "sync-badge";
      txt.textContent = "同步異常";
    } else {
      btn.className = "sync-badge online";
      txt.textContent = "雲端已連線";
    }
  }

  async function callGasApi(payload) {
    if (!cloudCfg.gasUrl || !cloudCfg.pin) {
      throw new Error("尚未設定 GAS 網址或通行碼");
    }
    // 使用 text/plain 避免觸發 GAS 不支援的 CORS OPTIONS preflight
    const res = await fetch(cloudCfg.gasUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...payload, pin: cloudCfg.pin }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return data;
  }

  function mergeById(localArr, remoteArr) {
    const map = new Map();
    for (const item of [...(remoteArr || []), ...(localArr || [])]) {
      const prev = map.get(item.id);
      if (!prev || (item.updatedAt || 0) >= (prev.updatedAt || 0)) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  }

  function mergeWeights(localW, remoteW) {
    const merged = { ...(remoteW || {}) };
    for (const [d, obj] of Object.entries(localW || {})) {
      if (!merged[d] || (obj.updatedAt || 0) >= (merged[d].updatedAt || 0)) {
        merged[d] = obj;
      }
    }
    return merged;
  }

  async function syncWithCloud(silent = false) {
    if (!cloudCfg.gasUrl || !cloudCfg.pin) return;
    updateSyncBadge("syncing");
    try {
      const res = await callGasApi({ action: "sync", state });
      if (res.state) {
        const r = res.state;
        state.entries = mergeById(state.entries, r.entries);
        state.customFoods = mergeById(state.customFoods, r.customFoods);
        state.combos = mergeById(state.combos, r.combos);
        state.weights = mergeWeights(state.weights, r.weights);
        if ((r.updatedAt || 0) > (state.updatedAt || 0)) {
          if (r.profile) state.profile = { ...state.profile, ...r.profile };
          if (r.goals) state.goals = { ...state.goals, ...r.goals };
        }
        saveState(false);
        renderToday();
        renderLibrary();
        renderSettings();
      }
      updateSyncBadge("online");
      const nowTxt = new Date().toLocaleTimeString("zh-TW", { hour12: false });
      document.getElementById("cloudLogMsg").textContent = `上次同步成功：${nowTxt}`;
      if (!silent) showToast("雲端雙向同步完成");
    } catch (err) {
      updateSyncBadge("error");
      document.getElementById("cloudLogMsg").textContent = `同步失敗：${err.message}`;
      if (!silent) showToast(`同步失敗：${err.message}`);
    }
  }

  // ========== 匯出工具 ==========
  function downloadFile(filename, content, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function exportEntriesCsv() {
    const rows = [["日期", "餐別", "食物名稱", "克數(g)", "熱量(kcal)", "蛋白質(g)", "碳水(g)", "脂肪(g)", "糖(g)", "鈣(mg)", "鐵(mg)", "來源"]];
    const mealMap = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "點心" };
    state.entries
      .filter((e) => !e.deleted)
      .sort((a, b) => a.date.localeCompare(b.date))
      .forEach((e) => {
        rows.push([
          e.date,
          mealMap[e.meal] || e.meal,
          `"${String(e.name).replace(/"/g, '""')}"`,
          e.grams,
          e.kcal,
          e.protein,
          e.carbs,
          e.fat,
          e.sugar ?? "",
          e.calcium ?? "",
          e.iron ?? "",
          e.source || "",
        ]);
      });
    downloadFile(`飲食紀錄_${todayStr()}.csv`, "\uFEFF" + rows.map((r) => r.join(",")).join("\n"), "text/csv;charset=utf-8");
  }

  function exportWeightsCsv() {
    const rows = [["日期", "體重(kg)"]];
    Object.keys(state.weights)
      .sort()
      .forEach((d) => {
        if (state.weights[d]?.value) rows.push([d, state.weights[d].value]);
      });
    downloadFile(`體重紀錄_${todayStr()}.csv`, "\uFEFF" + rows.map((r) => r.join(",")).join("\n"), "text/csv;charset=utf-8");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ========== 分頁切換與事件初始化 ==========
  function switchTab(tabName) {
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.getElementById(`tab-${tabName}`).classList.add("active");
    document.querySelector(`.nav-btn[data-tab="${tabName}"]`).classList.add("active");

    if (tabName === "today") renderToday();
    else if (tabName === "library") renderLibrary();
    else if (tabName === "trends") renderTrends();
    else if (tabName === "settings") renderSettings();
  }

  function bindEvents() {
    // 底部導覽
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // 關閉彈窗
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bg) => {
      bg.addEventListener("click", (e) => {
        if (e.target === bg) bg.classList.remove("open");
      });
    });

    // 頂部同步按鈕
    document.getElementById("syncStatusBtn").addEventListener("click", () => {
      if (cloudCfg.gasUrl && cloudCfg.pin) syncWithCloud(false);
      else switchTab("settings");
    });

    // 日期切換
    document.getElementById("prevDayBtn").addEventListener("click", () => {
      currentDate = shiftDate(currentDate, -1);
      renderToday();
    });
    document.getElementById("nextDayBtn").addEventListener("click", () => {
      currentDate = shiftDate(currentDate, 1);
      renderToday();
    });
    document.getElementById("todayBtn").addEventListener("click", () => {
      currentDate = todayStr();
      renderToday();
    });
    document.getElementById("currentDateInput").addEventListener("change", (e) => {
      if (e.target.value) {
        currentDate = e.target.value;
        renderToday();
      }
    });

    // 體重儲存
    document.getElementById("saveWeightBtn").addEventListener("click", () => {
      const val = Number(document.getElementById("dailyWeightInput").value);
      if (!val || val < 20 || val > 250) {
        showToast("請輸入有效體重（20–250 kg）");
        return;
      }
      state.weights[currentDate] = { value: round1(val), updatedAt: Date.now() };
      saveState();
      renderWeightBar();
      showToast(`已儲存 ${currentDate} 體重：${round1(val)} kg`);
    });

    // 新增飲食彈窗
    document.getElementById("openAddModalBtn").addEventListener("click", openAddFoodModal);
    document.getElementById("foodSearchInput").addEventListener("input", renderSearchResults);
    document.getElementById("searchSourceFilter").addEventListener("change", renderSearchResults);
    document.getElementById("selFoodGrams").addEventListener("input", updateSelectedFoodPreview);

    document.getElementById("confirmAddFoodBtn").addEventListener("click", () => {
      if (!selectedFood) return;
      const grams = Math.max(1, Number(document.getElementById("selFoodGrams").value) || 100);
      const meal = document.getElementById("addMealSelect").value;
      const scaled = calcScaledFood(selectedFood, grams);
      state.entries.push({
        id: uid(),
        date: currentDate,
        meal,
        name: selectedFood.n,
        grams,
        ...scaled,
        source: selectedFood.s,
        deleted: false,
        updatedAt: Date.now(),
      });
      saveState();
      closeModal("addFoodModal");
      renderToday();
      showToast(`已加入：${selectedFood.n} (${grams}g)`);
    });

    // AI 估算
    document.getElementById("aiEstimateBtn").addEventListener("click", handleAiEstimate);
    document.getElementById("aiPromptInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleAiEstimate();
    });
    document.getElementById("confirmAiAddBtn").addEventListener("click", () => {
      if (aiDraftItems.length === 0) {
        closeModal("aiPreviewModal");
        return;
      }
      const now = Date.now();
      for (const it of aiDraftItems) {
        state.entries.push({
          id: uid(),
          date: currentDate,
          meal: it.meal,
          name: it.name,
          grams: Number(it.grams) || 100,
          kcal: Number(it.kcal) || 0,
          protein: round1(it.protein) ?? 0,
          carbs: round1(it.carbs) ?? 0,
          fat: round1(it.fat) ?? 0,
          sugar: it.sugar === null || it.sugar === "" ? null : round1(it.sugar),
          calcium: it.calcium === null || it.calcium === "" ? null : round1(it.calcium),
          iron: it.iron === null || it.iron === "" ? null : round2(it.iron),
          source: "AI",
          deleted: false,
          updatedAt: now,
        });
      }
      saveState();
      document.getElementById("aiPromptInput").value = "";
      closeModal("aiPreviewModal");
      renderToday();
      showToast(`已加入 ${aiDraftItems.length} 筆 AI 估算項目`);
    });

    // 自訂食物
    document.getElementById("openNewCustomBtn").addEventListener("click", () => openModal("customFoodModal"));
    document.getElementById("saveCustomFoodBtn").addEventListener("click", () => {
      const name = document.getElementById("cfName").value.trim();
      const baseG = Number(document.getElementById("cfGrams").value) || 100;
      const kcal = Number(document.getElementById("cfKcal").value);
      if (!name || Number.isNaN(kcal)) {
        showToast("請填寫食物名稱與熱量");
        return;
      }
      const factor = 100 / baseG;
      const optScale = (id, fn = round1) => {
        const v = document.getElementById(id).value;
        return v === "" ? null : fn(Number(v) * factor);
      };
      state.customFoods.push({
        id: `custom_${uid()}`,
        n: name,
        a: "",
        c: "自訂",
        s: "自訂",
        pop: 1,
        baseGrams: baseG,
        k: round1(kcal * factor),
        p: round1((Number(document.getElementById("cfProtein").value) || 0) * factor),
        cb: round1((Number(document.getElementById("cfCarbs").value) || 0) * factor),
        f: round1((Number(document.getElementById("cfFat").value) || 0) * factor),
        sg: optScale("cfSugar", round1),
        ca: optScale("cfCalcium", round1),
        fe: optScale("cfIron", round2),
        deleted: false,
        updatedAt: Date.now(),
      });
      saveState();
      closeModal("customFoodModal");
      renderLibrary();
      showToast(`已建立自訂食物：${name}`);
    });

    // 建立常吃組合
    const refreshComboPreview = () => {
      const meal = document.getElementById("comboSourceMeal").value;
      const items = getDayEntries(currentDate).filter((e) => e.meal === meal);
      document.getElementById("comboPreviewText").textContent =
        items.length > 0
          ? `將打包 ${currentDate} 的 ${items.length} 筆項目：${items.map((i) => `${i.name}(${i.grams}g)`).join("、")}`
          : `${currentDate} 的此餐尚無紀錄，請先在「今日紀錄」新增餐點。`;
    };
    document.getElementById("openNewComboBtn").addEventListener("click", () => {
      document.getElementById("comboNameInput").value = "";
      refreshComboPreview();
      openModal("comboModal");
    });
    document.getElementById("comboSourceMeal").addEventListener("change", refreshComboPreview);
    document.getElementById("saveComboBtn").addEventListener("click", () => {
      const name = document.getElementById("comboNameInput").value.trim();
      const meal = document.getElementById("comboSourceMeal").value;
      const items = getDayEntries(currentDate).filter((e) => e.meal === meal);
      if (!name || items.length === 0) {
        showToast("請輸入組合名稱並確認所選餐別已有項目");
        return;
      }
      state.combos.push({
        id: `combo_${uid()}`,
        name,
        items: items.map(({ name, grams, kcal, protein, carbs, fat, sugar, calcium, iron, source }) => ({
          name, grams, kcal, protein, carbs, fat, sugar, calcium, iron, source,
        })),
        deleted: false,
        updatedAt: Date.now(),
      });
      saveState();
      closeModal("comboModal");
      renderLibrary();
      showToast(`已儲存常吃組合：${name}`);
    });

    // 趨勢區間與匯出
    document.getElementById("range7Btn").addEventListener("click", () => {
      trendDays = 7;
      document.getElementById("range7Btn").classList.add("btn-primary");
      document.getElementById("range30Btn").classList.remove("btn-primary");
      renderTrends();
    });
    document.getElementById("range30Btn").addEventListener("click", () => {
      trendDays = 30;
      document.getElementById("range30Btn").classList.add("btn-primary");
      document.getElementById("range7Btn").classList.remove("btn-primary");
      renderTrends();
    });
    document.getElementById("exportEntriesCsvBtn").addEventListener("click", exportEntriesCsv);
    document.getElementById("exportWeightsCsvBtn").addEventListener("click", exportWeightsCsv);
    document.getElementById("exportJsonBtn").addEventListener("click", () => {
      downloadFile(`營養紀錄完整備份_${todayStr()}.json`, JSON.stringify(state, null, 2), "application/json");
    });
    document.getElementById("importJsonInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          state = { ...defaultState(), ...parsed };
          saveState();
          renderToday();
          renderTrends();
          showToast("已成功還原 JSON 備份");
        } catch {
          showToast("JSON 檔案格式不正確");
        }
      };
      reader.readAsText(file);
    });

    // TDEE 與目標
    ["tdeeSex", "tdeeAge", "tdeeHeight", "tdeeWeight", "tdeeActivity", "tdeeGoalMode", "tdeeMacroPreset"].forEach((id) => {
      document.getElementById(id).addEventListener("input", calcTdeeFromInputs);
      document.getElementById(id).addEventListener("change", calcTdeeFromInputs);
    });
    document.getElementById("applyTdeeBtn").addEventListener("click", () => {
      const calc = calcTdeeFromInputs();
      state.profile = calc.profile;
      state.goals = calc.goals;
      saveState();
      renderSettings();
      renderToday();
      showToast("已套用 TDEE 試算結果為每日目標");
    });
    document.getElementById("syncLatestWeightToTdeeBtn").addEventListener("click", () => {
      const dates = Object.keys(state.weights).filter((d) => state.weights[d]?.value).sort();
      if (dates.length === 0) {
        showToast("尚無體重紀錄");
        return;
      }
      const latest = state.weights[dates[dates.length - 1]].value;
      document.getElementById("tdeeWeight").value = latest;
      calcTdeeFromInputs();
      showToast(`已帶入最新體重：${latest} kg`);
    });
    document.getElementById("saveGoalsBtn").addEventListener("click", () => {
      state.goals = {
        kcal: Number(document.getElementById("goalKcal").value) || 1800,
        protein: Number(document.getElementById("goalProtein").value) || 90,
        carbs: Number(document.getElementById("goalCarbs").value) || 200,
        fat: Number(document.getElementById("goalFat").value) || 60,
        sugar: Number(document.getElementById("goalSugar").value) || 45,
        calcium: Number(document.getElementById("goalCalcium").value) || 1000,
        iron: Number(document.getElementById("goalIron").value) || 15,
      };
      saveState();
      renderToday();
      showToast("已儲存自訂每日目標");
    });

    // 雲端同步設定
    document.getElementById("saveCloudBtn").addEventListener("click", () => {
      const gasUrl = document.getElementById("gasUrlInput").value.trim();
      const pin = document.getElementById("gasPinInput").value.trim();
      saveCloudCfg({ gasUrl, pin });
      showToast("已儲存雲端連線設定");
    });
    document.getElementById("testCloudBtn").addEventListener("click", async () => {
      const gasUrl = document.getElementById("gasUrlInput").value.trim();
      const pin = document.getElementById("gasPinInput").value.trim();
      saveCloudCfg({ gasUrl, pin });
      try {
        const res = await callGasApi({ action: "ping" });
        document.getElementById("cloudLogMsg").textContent = `連線成功！雲端試算表：${res.sheetName || "已就緒"}（Gemini Key：${res.hasGeminiKey ? "已設定" : "尚未設定"}）`;
        showToast("GAS 連線測試成功");
      } catch (err) {
        document.getElementById("cloudLogMsg").textContent = `連線失敗：${err.message}`;
        showToast(`連線失敗：${err.message}`);
      }
    });
    document.getElementById("syncNowBtn").addEventListener("click", () => syncWithCloud(false));
  }

  // 啟動
  bindEvents();
  renderToday();
  renderSettings();
  loadFoodDatabase();
  if (cloudCfg.gasUrl && cloudCfg.pin) {
    syncWithCloud(true);
  }
})();
