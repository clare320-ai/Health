(() => {
  "use strict";

  const STORAGE_KEY = "nutri_tracker_state_v1";
  const CLOUD_KEY = "nutri_tracker_cloud_v1";
  const THEME_KEY = "nutri_tracker_theme_v1";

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

  const ICON_MOON = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  const ICON_SUN = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';

  let aiDraftItems = [];
  let aiDraftSources = [];
  let trendDays = 7;
  let kcalWeightChart = null;
  let microChart = null;
  let microChart2 = null;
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
  const fmtVal = (v, unit = "") => (v === null || v === undefined || v === "" ? "—" : `${v}${unit ? " " + unit : ""}`);

  function defaultState() {
    return {
      entries: [], // {id, date, meal, name, grams, kcal, protein, carbs, fat, sugar, sodium, calcium, iron, magnesium, zinc, vitaminC, vitaminB, source, deleted?, updatedAt}
      weights: {},
      combos: [],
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
        sodium: 2400,
        calcium: 1000,
        iron: 15,
        magnesium: 320,
        zinc: 12,
        vitaminC: 100,
        vitaminB: 100,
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

  // 主題深淺切換
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "light";
    applyTheme(saved);
  }
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const btn = document.getElementById("themeToggleBtn");
    if (btn) btn.innerHTML = theme === "dark" ? ICON_SUN : ICON_MOON;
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

  // ========== 首頁常見組合下拉選單 ==========
  function renderQuickComboDropdown() {
    const sel = document.getElementById("quickComboSelect");
    const btn = document.getElementById("quickAddComboBtn");
    const combos = state.combos.filter((c) => !c.deleted);
    sel.innerHTML = "";
    if (combos.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "尚無常吃組合（請先於「常吃組合」建立）";
      sel.appendChild(opt);
      btn.disabled = true;
      return;
    }
    btn.disabled = false;
    const ph = document.createElement("option");
    ph.value = "";
    ph.textContent = "選擇常見組合快速加入...";
    sel.appendChild(ph);
    for (const c of combos) {
      const totalK = Math.round(c.items.reduce((s, i) => s + (Number(i.kcal) || 0), 0));
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = `${c.name}（${totalK} kcal · ${c.items.length} 項）`;
      sel.appendChild(opt);
    }
  }

  function applyComboToDate(comboId, meal) {
    const combo = state.combos.find((x) => x.id === comboId && !x.deleted);
    if (!combo) {
      showToast("請先選擇一個常見組合");
      return;
    }
    const now = Date.now();
    for (const it of combo.items) {
      state.entries.push({ ...it, id: uid(), date: currentDate, meal, deleted: false, updatedAt: now });
    }
    saveState();
    renderToday();
    showToast(`已將「${combo.name}」加入 ${currentDate}`);
  }

  // ========== 渲染今日儀表板 ==========
  function getDayEntries(dateStr) {
    return state.entries.filter((e) => !e.deleted && e.date === dateStr);
  }

  function renderToday() {
    document.getElementById("currentDateInput").value = currentDate;
    renderQuickComboDropdown();
    const entries = getDayEntries(currentDate);
    const g = state.goals;

    let kcal = 0, protein = 0, carbs = 0, fat = 0;
    let sugar = 0, sodium = 0, calcium = 0, iron = 0, magnesium = 0, zinc = 0, vitC = 0, vitB = 0;
    let missSugar = 0, missNa = 0, missCa = 0, missFe = 0, missMg = 0, missZn = 0, missC = 0, missB = 0;

    for (const e of entries) {
      kcal += Number(e.kcal) || 0;
      protein += Number(e.protein) || 0;
      carbs += Number(e.carbs) || 0;
      fat += Number(e.fat) || 0;

      if (e.sugar === null || e.sugar === undefined || e.sugar === "") missSugar++;
      else sugar += Number(e.sugar) || 0;

      if (e.sodium === null || e.sodium === undefined || e.sodium === "") missNa++;
      else sodium += Number(e.sodium) || 0;

      if (e.calcium === null || e.calcium === undefined || e.calcium === "") missCa++;
      else calcium += Number(e.calcium) || 0;

      if (e.iron === null || e.iron === undefined || e.iron === "") missFe++;
      else iron += Number(e.iron) || 0;

      if (e.magnesium === null || e.magnesium === undefined || e.magnesium === "") missMg++;
      else magnesium += Number(e.magnesium) || 0;

      if (e.zinc === null || e.zinc === undefined || e.zinc === "") missZn++;
      else zinc += Number(e.zinc) || 0;

      if (e.vitaminC === null || e.vitaminC === undefined || e.vitaminC === "") missC++;
      else vitC += Number(e.vitaminC) || 0;

      if (e.vitaminB === null || e.vitaminB === undefined || e.vitaminB === "") missB++;
      else vitB += Number(e.vitaminB) || 0;
    }

    kcal = Math.round(kcal);
    protein = round1(protein);
    carbs = round1(carbs);
    fat = round1(fat);
    sugar = round1(sugar);
    sodium = Math.round(sodium);
    calcium = Math.round(calcium);
    iron = round1(iron);
    magnesium = Math.round(magnesium);
    zinc = round1(zinc);
    vitC = round1(vitC);
    vitB = Math.round(vitB);

    // 熱量圓環 (r = 58 -> 周長 364.42)
    const circ = 2 * Math.PI * 58;
    const ratio = g.kcal > 0 ? Math.min(kcal / g.kcal, 1.2) : 0;
    const ring = document.getElementById("kcalRingFg");
    ring.style.strokeDashoffset = circ * (1 - Math.min(ratio, 1));
    ring.classList.toggle("over", kcal > g.kcal);

    document.getElementById("sumKcal").textContent = kcal;
    document.getElementById("sumKcalSub").textContent = `目標 ${g.kcal}`;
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

    // 1. 糖（上限）
    const sugarPct = g.sugar > 0 ? Math.round((sugar / g.sugar) * 100) : 0;
    const sugarOver = sugar > g.sugar;
    document.getElementById("sumSugar").textContent = `${sugar} g`;
    document.getElementById("sugarPct").textContent = `${sugarPct}%`;
    document.getElementById("sugarTargetText").textContent = sugarOver ? `已超標（上限 ${g.sugar} g）` : `上限 ${g.sugar} g`;
    const barSugar = document.getElementById("barSugar");
    barSugar.style.width = `${Math.min(100, sugarPct)}%`;
    barSugar.style.background = sugarOver ? "var(--sugar)" : "var(--sugar-ok)";
    document.getElementById("cardSugar").classList.toggle("warn", sugarOver);

    // 2. 鈉（上限）
    const naTarget = g.sodium || 2400;
    const naPct = naTarget > 0 ? Math.round((sodium / naTarget) * 100) : 0;
    const naOver = sodium > naTarget;
    document.getElementById("sumSodium").textContent = `${sodium} mg`;
    document.getElementById("sodiumPct").textContent = `${naPct}%`;
    document.getElementById("sodiumTargetText").textContent = naOver ? `已超標（上限 ${naTarget} mg）` : `上限 ${naTarget} mg`;
    const barSodium = document.getElementById("barSodium");
    barSodium.style.width = `${Math.min(100, naPct)}%`;
    barSodium.style.background = naOver ? "var(--sodium)" : "var(--sodium-ok)";
    document.getElementById("cardSodium").classList.toggle("warn", naOver);

    // 3. 鈣
    const caPct = g.calcium > 0 ? Math.round((calcium / g.calcium) * 100) : 0;
    document.getElementById("sumCalcium").textContent = `${calcium} mg`;
    document.getElementById("calciumPct").textContent = `${caPct}%`;
    document.getElementById("calciumTargetText").textContent = `目標 ${g.calcium} mg`;
    document.getElementById("barCalcium").style.width = `${Math.min(100, caPct)}%`;

    // 4. 鐵
    const fePct = g.iron > 0 ? Math.round((iron / g.iron) * 100) : 0;
    document.getElementById("sumIron").textContent = `${iron} mg`;
    document.getElementById("ironPct").textContent = `${fePct}%`;
    document.getElementById("ironTargetText").textContent = `目標 ${g.iron} mg`;
    document.getElementById("barIron").style.width = `${Math.min(100, fePct)}%`;

    // 5. 鎂
    const mgTarget = g.magnesium || 320;
    const mgPct = mgTarget > 0 ? Math.round((magnesium / mgTarget) * 100) : 0;
    document.getElementById("sumMagnesium").textContent = `${magnesium} mg`;
    document.getElementById("magnesiumPct").textContent = `${mgPct}%`;
    document.getElementById("magnesiumTargetText").textContent = `目標 ${mgTarget} mg`;
    document.getElementById("barMagnesium").style.width = `${Math.min(100, mgPct)}%`;

    // 6. 鋅
    const znTarget = g.zinc || 12;
    const znPct = znTarget > 0 ? Math.round((zinc / znTarget) * 100) : 0;
    document.getElementById("sumZinc").textContent = `${zinc} mg`;
    document.getElementById("zincPct").textContent = `${znPct}%`;
    document.getElementById("zincTargetText").textContent = `目標 ${znTarget} mg`;
    document.getElementById("barZinc").style.width = `${Math.min(100, znPct)}%`;

    // 7. 維生素C
    const cTarget = g.vitaminC || 100;
    const cPct = cTarget > 0 ? Math.round((vitC / cTarget) * 100) : 0;
    document.getElementById("sumVitC").textContent = `${vitC} mg`;
    document.getElementById("vitcPct").textContent = `${cPct}%`;
    document.getElementById("vitcTargetText").textContent = `目標 ${cTarget} mg`;
    document.getElementById("barVitC").style.width = `${Math.min(100, cPct)}%`;

    // 8. 維生素B群 (%DRI)
    const bTarget = g.vitaminB || 100;
    const bPct = bTarget > 0 ? Math.round((vitB / bTarget) * 100) : 0;
    document.getElementById("sumVitB").textContent = `${vitB} %`;
    document.getElementById("vitbPct").textContent = `${bPct}%`;
    document.getElementById("vitbTargetText").textContent = `目標 ${bTarget} %DRI`;
    document.getElementById("barVitB").style.width = `${Math.min(100, bPct)}%`;

    // 缺漏提示（相容舊紀錄）
    const noticeEl = document.getElementById("missingMicroNotice");
    if (missSugar || missNa || missCa || missFe || missMg || missZn || missC || missB) {
      const parts = [];
      if (missSugar) parts.push(`糖缺 ${missSugar} 筆`);
      if (missNa) parts.push(`鈉缺 ${missNa} 筆`);
      if (missCa) parts.push(`鈣缺 ${missCa} 筆`);
      if (missFe) parts.push(`鐵缺 ${missFe} 筆`);
      if (missMg) parts.push(`鎂缺 ${missMg} 筆`);
      if (missZn) parts.push(`鋅缺 ${missZn} 筆`);
      if (missC) parts.push(`維生素C缺 ${missC} 筆`);
      if (missB) parts.push(`維生素B群缺 ${missB} 筆`);
      noticeEl.style.display = "block";
      noticeEl.textContent = `註：今日紀錄含部分未填寫微量數值之舊紀錄（${parts.join("、")}），未計入為 0。`;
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
      const sumNa = Math.round(list.reduce((s, e) => s + (Number(e.sodium) || 0), 0));

      const card = document.createElement("div");
      card.className = "card meal-card";
      card.innerHTML = `
        <div class="meal-header">
          <div class="meal-title-wrap">
            <span class="meal-title">${meal.label}</span>
            <span class="meal-kcal-pill">${sumK} kcal</span>
            <span class="meal-meta">蛋白質 ${sumP}g · 鈉 ${sumNa}mg</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-sm" data-copy-yesterday="${meal.key}" title="複製昨日同餐">複製昨日</button>
            <button class="btn btn-sm btn-soft" data-focus-ai="${meal.key}">+ AI 記這餐</button>
          </div>
        </div>
        <div class="entry-list"></div>
      `;

      const listEl = card.querySelector(".entry-list");
      if (list.length === 0) {
        listEl.innerHTML = `<div class="empty-hint">尚無紀錄</div>`;
      } else {
        for (const e of list) {
          const row = document.createElement("div");
          row.className = "entry-item";
          row.innerHTML = `
            <div class="entry-main">
              <div class="entry-name">
                <span>${escapeHtml(e.name)}</span>
                <span class="muted">${e.grams}g</span>
                <span class="tag tag-ai">${escapeHtml(e.source || "AI")}</span>
              </div>
              <div class="entry-sub">
                蛋白質 ${e.protein}g · 碳水 ${e.carbs}g · 脂肪 ${e.fat}g · 糖 ${fmtVal(e.sugar, "g")} · 鈉 ${fmtVal(e.sodium, "mg")}<br/>
                鈣 ${fmtVal(e.calcium, "mg")} · 鐵 ${fmtVal(e.iron, "mg")} · 鎂 ${fmtVal(e.magnesium, "mg")} · 鋅 ${fmtVal(e.zinc, "mg")} · 維生素C ${fmtVal(e.vitaminC, "mg")} · 維生素B群 ${fmtVal(e.vitaminB, "%")}
              </div>
            </div>
            <div class="entry-right">
              <span class="entry-kcal-tag">
                <span class="entry-kcal-num">${Math.round(e.kcal)}</span>
                <span class="entry-kcal-unit">kcal</span>
              </span>
              <button class="btn btn-sm btn-danger" data-del-entry="${e.id}" aria-label="刪除">✕</button>
            </div>
          `;
          listEl.appendChild(row);
        }
      }
      container.appendChild(card);
    }

    container.querySelectorAll("[data-focus-ai]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("aiMealSelect").value = btn.dataset.focusAi;
        document.getElementById("aiQuickCard").scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => document.getElementById("aiPromptInput").focus(), 250);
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

  // ========== AI 聯網查詢與估算 ==========
  async function handleAiEstimate() {
    const prompt = document.getElementById("aiPromptInput").value.trim();
    const meal = document.getElementById("aiMealSelect").value;
    if (!prompt) {
      showToast("請先輸入餐點描述，例如：7-11 肉鬆御飯糰");
      return;
    }
    if (!cloudCfg.gasUrl || !cloudCfg.pin) {
      showToast("請先到「TDEE／同步」頁填入 GAS 網址與通行碼以啟用 AI 查詢");
      switchTab("settings");
      return;
    }

    const btn = document.getElementById("aiEstimateBtn");
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "查詢估算中...";

    try {
      const res = await callGasApi({ action: "ai_estimate", prompt });
      if (!res.ok || !Array.isArray(res.items) || res.items.length === 0) {
        throw new Error(res.error || "AI 未回傳有效項目");
      }
      aiDraftSources = Array.isArray(res.sources) ? res.sources : [];
      aiDraftItems = res.items.map((it) => ({
        meal,
        name: it.name || "未命名餐點",
        grams: Number(it.grams) || 100,
        kcal: Number(it.kcal) || 0,
        protein: round1(it.protein) ?? 0,
        carbs: round1(it.carbs) ?? 0,
        fat: round1(it.fat) ?? 0,
        sugar: it.sugar === null || it.sugar === undefined ? null : round1(it.sugar),
        sodium: it.sodium === null || it.sodium === undefined ? null : Math.round(Number(it.sodium)),
        calcium: it.calcium === null || it.calcium === undefined ? null : round1(it.calcium),
        iron: it.iron === null || it.iron === undefined ? null : round2(it.iron),
        magnesium: it.magnesium === null || it.magnesium === undefined ? null : round1(it.magnesium),
        zinc: it.zinc === null || it.zinc === undefined ? null : round2(it.zinc),
        vitaminC: it.vitaminC === null || it.vitaminC === undefined ? null : round1(it.vitaminC),
        vitaminB: it.vitaminB === null || it.vitaminB === undefined ? null : round1(it.vitaminB),
        note: it.note || "",
      }));
      renderAiPreviewModal(prompt);
      openModal("aiPreviewModal");
    } catch (err) {
      showToast(`AI 查詢失敗：${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function renderAiPreviewModal(prompt) {
    document.getElementById("aiPreviewMeta").textContent = `查詢內容：「${prompt}」 — 以下為 AI 查詢與估算結果，可直接微調數字或移除項目：`;

    const srcEl = document.getElementById("aiPreviewSources");
    if (aiDraftSources.length > 0) {
      srcEl.style.display = "block";
      srcEl.innerHTML =
        `<strong>AI 參考來源：</strong>` +
        aiDraftSources
          .map((s) => `<a href="${escapeHtml(s.uri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)}</a>`)
          .join("");
    } else {
      srcEl.style.display = "none";
      srcEl.innerHTML = "";
    }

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
        <div class="form-grid" style="grid-template-columns:repeat(auto-fit, minmax(100px, 1fr));gap:6px;">
          <div><label class="field-label">克數(g)</label><input type="number" value="${it.grams}" data-ai-field="grams" data-idx="${idx}" /></div>
          <div><label class="field-label">熱量(kcal)</label><input type="number" value="${it.kcal}" data-ai-field="kcal" data-idx="${idx}" /></div>
          <div><label class="field-label">蛋白質(g)</label><input type="number" step="0.1" value="${it.protein}" data-ai-field="protein" data-idx="${idx}" /></div>
          <div><label class="field-label">碳水(g)</label><input type="number" step="0.1" value="${it.carbs}" data-ai-field="carbs" data-idx="${idx}" /></div>
          <div><label class="field-label">脂肪(g)</label><input type="number" step="0.1" value="${it.fat}" data-ai-field="fat" data-idx="${idx}" /></div>
          <div><label class="field-label">糖(g)</label><input type="number" step="0.1" value="${it.sugar ?? ""}" data-ai-field="sugar" data-idx="${idx}" /></div>
          <div><label class="field-label">鈉(mg)</label><input type="number" step="1" value="${it.sodium ?? ""}" data-ai-field="sodium" data-idx="${idx}" /></div>
          <div><label class="field-label">鈣(mg)</label><input type="number" step="0.1" value="${it.calcium ?? ""}" data-ai-field="calcium" data-idx="${idx}" /></div>
          <div><label class="field-label">鐵(mg)</label><input type="number" step="0.1" value="${it.iron ?? ""}" data-ai-field="iron" data-idx="${idx}" /></div>
          <div><label class="field-label">鎂(mg)</label><input type="number" step="0.1" value="${it.magnesium ?? ""}" data-ai-field="magnesium" data-idx="${idx}" /></div>
          <div><label class="field-label">鋅(mg)</label><input type="number" step="0.1" value="${it.zinc ?? ""}" data-ai-field="zinc" data-idx="${idx}" /></div>
          <div><label class="field-label">維生素C(mg)</label><input type="number" step="0.1" value="${it.vitaminC ?? ""}" data-ai-field="vitaminC" data-idx="${idx}" /></div>
          <div><label class="field-label">維生素B群(%DRI)</label><input type="number" step="1" value="${it.vitaminB ?? ""}" data-ai-field="vitaminB" data-idx="${idx}" /></div>
        </div>
        ${it.note ? `<div class="muted" style="margin-top:6px;">依據：${escapeHtml(it.note)}</div>` : ""}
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

  // ========== 常吃組合頁 ==========
  function renderLibrary() {
    renderQuickComboDropdown();
    const comboEl = document.getElementById("comboList");
    const combos = state.combos.filter((c) => !c.deleted);
    if (combos.length === 0) {
      comboEl.innerHTML = `<div class="empty-hint">尚未建立常吃組合。先在「今日紀錄」用 AI 記完一餐，再點右上角「+ 從今日打包組合」即可一鍵存檔！</div>`;
      return;
    }

    comboEl.innerHTML = "";
    for (const c of combos) {
      const totalK = Math.round(c.items.reduce((s, i) => s + (Number(i.kcal) || 0), 0));
      const row = document.createElement("div");
      row.className = "entry-item";
      row.style.marginBottom = "8px";
      row.innerHTML = `
        <div class="entry-main">
          <div class="entry-name">${escapeHtml(c.name)} <span class="meal-kcal-pill">${totalK} kcal</span></div>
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
        const meal = comboEl.querySelector(`[data-combo-meal="${btn.dataset.applyCombo}"]`).value;
        applyComboToDate(btn.dataset.applyCombo, meal);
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
    const sodiumArr = [];
    const caArr = [];
    const feArr = [];
    const mgArr = [];
    const znArr = [];
    const vitCArr = [];
    const vitBArr = [];
    let loggedDays = 0, sugarOverDays = 0, sodiumOverDays = 0, totalKcal = 0;

    for (const d of dates) {
      const list = getDayEntries(d);
      const k = Math.round(list.reduce((s, e) => s + (Number(e.kcal) || 0), 0));
      const sg = round1(list.reduce((s, e) => s + (Number(e.sugar) || 0), 0));
      const na = Math.round(list.reduce((s, e) => s + (Number(e.sodium) || 0), 0));
      const ca = Math.round(list.reduce((s, e) => s + (Number(e.calcium) || 0), 0));
      const fe = round1(list.reduce((s, e) => s + (Number(e.iron) || 0), 0));
      const mg = Math.round(list.reduce((s, e) => s + (Number(e.magnesium) || 0), 0));
      const zn = round1(list.reduce((s, e) => s + (Number(e.zinc) || 0), 0));
      const vc = round1(list.reduce((s, e) => s + (Number(e.vitaminC) || 0), 0));
      const vb = Math.round(list.reduce((s, e) => s + (Number(e.vitaminB) || 0), 0));

      kcalArr.push(k);
      sugarArr.push(sg);
      sodiumArr.push(na);
      caArr.push(ca);
      feArr.push(fe);
      mgArr.push(mg);
      znArr.push(zn);
      vitCArr.push(vc);
      vitBArr.push(vb);
      weightArr.push(state.weights[d]?.value ?? null);

      if (list.length > 0) {
        loggedDays++;
        totalKcal += k;
        if (sg > state.goals.sugar) sugarOverDays++;
        if (na > (state.goals.sodium || 2400)) sodiumOverDays++;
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
      <div class="micro-card ${sugarOverDays > 0 || sodiumOverDays > 0 ? "warn" : ""}">
        <div class="micro-head"><span>糖／鈉超標天數</span></div>
        <div class="micro-val">糖 ${sugarOverDays} 天 · 鈉 ${sodiumOverDays} 天</div>
        <div class="micro-sub">上限 ${state.goals.sugar}g / ${state.goals.sodium || 2400}mg</div>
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
            backgroundColor: "rgba(15, 118, 110, 0.55)",
            borderRadius: 6,
            yAxisID: "y",
          },
          {
            label: "體重 (kg)",
            data: weightArr,
            type: "line",
            borderColor: "#ea580c",
            backgroundColor: "#ea580c",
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
          { label: "鈉 (mg)", data: sodiumArr, borderColor: "#e11d48", borderDash: [4, 4], tension: 0.25, yAxisID: "y1" },
          { label: "鈣 (mg)", data: caArr, borderColor: "#0284c7", tension: 0.25, yAxisID: "y1" },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { position: "left", title: { display: true, text: "糖(g) / 鐵(mg)" } },
          y1: { position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "鈉 / 鈣 (mg)" } },
        },
      },
    });

    const ctx3 = document.getElementById("microChart2").getContext("2d");
    if (microChart2) microChart2.destroy();
    microChart2 = new Chart(ctx3, {
      type: "line",
      data: {
        labels,
        datasets: [
          { label: "鋅 (mg)", data: znArr, borderColor: "#4f46e5", tension: 0.25, yAxisID: "y" },
          { label: "維生素C (mg)", data: vitCArr, borderColor: "#ea580c", tension: 0.25, yAxisID: "y" },
          { label: "維生素B群 (%DRI)", data: vitBArr, borderColor: "#9333ea", tension: 0.25, yAxisID: "y" },
          { label: "鎂 (mg)", data: mgArr, borderColor: "#0d9488", tension: 0.25, yAxisID: "y1" },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { position: "left", title: { display: true, text: "鋅 / 維生素C(mg) / B群(%)" } },
          y1: { position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "鎂(mg)" } },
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
    const sodium = 2400;
    const calcium = 1000;
    const iron = sex === "male" ? 10 : 15;
    const magnesium = sex === "male" ? 380 : 320;
    const zinc = sex === "male" ? 15 : 12;
    const vitaminC = 100;
    const vitaminB = 100;

    document.getElementById("tdeeCalcSummary").textContent =
      `BMR 基礎代謝：${bmr} kcal ｜ TDEE 每日總消耗：${tdee} kcal ｜ 建議攝取：${targetKcal} kcal`;
    document.getElementById("tdeeCalcDetail").textContent =
      `建議目標：蛋白質 ${protein}g · 碳水 ${carbs}g · 脂肪 ${fat}g ｜ 糖上限 ${sugar}g · 鈉上限 ${sodium}mg · 鈣 ${calcium}mg · 鐵 ${iron}mg · 鎂 ${magnesium}mg · 鋅 ${zinc}mg · 維生素C ${vitaminC}mg · 維生素B群 ${vitaminB}%`;

    return {
      profile: { sex, age, height, weight, activity, goalMode, macroPreset: presetKey },
      goals: { kcal: targetKcal, protein, carbs, fat, sugar, sodium, calcium, iron, magnesium, zinc, vitaminC, vitaminB },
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
    document.getElementById("goalSodium").value = g.sodium ?? 2400;
    document.getElementById("goalCalcium").value = g.calcium;
    document.getElementById("goalIron").value = g.iron;
    document.getElementById("goalMagnesium").value = g.magnesium ?? 320;
    document.getElementById("goalZinc").value = g.zinc ?? 12;
    document.getElementById("goalVitC").value = g.vitaminC ?? 100;
    document.getElementById("goalVitB").value = g.vitaminB ?? 100;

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
    const rows = [
      ["日期", "餐別", "食物名稱", "克數(g)", "熱量(kcal)", "蛋白質(g)", "碳水(g)", "脂肪(g)", "糖(g)", "鈉(mg)", "鈣(mg)", "鐵(mg)", "鎂(mg)", "鋅(mg)", "維生素C(mg)", "維生素B群(%DRI)", "來源"],
    ];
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
          e.sodium ?? "",
          e.calcium ?? "",
          e.iron ?? "",
          e.magnesium ?? "",
          e.zinc ?? "",
          e.vitaminC ?? "",
          e.vitaminB ?? "",
          e.source || "AI",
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
    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      const curr = document.documentElement.getAttribute("data-theme") || "light";
      applyTheme(curr === "dark" ? "light" : "dark");
    });

    // 首頁常見組合下拉直接加入
    document.getElementById("quickAddComboBtn").addEventListener("click", () => {
      const comboId = document.getElementById("quickComboSelect").value;
      const meal = document.getElementById("aiMealSelect").value;
      applyComboToDate(comboId, meal);
    });

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bg) => {
      bg.addEventListener("click", (e) => {
        if (e.target === bg) bg.classList.remove("open");
      });
    });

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

    // AI 查詢與估算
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
          sodium: it.sodium === null || it.sodium === "" ? null : Math.round(Number(it.sodium)),
          calcium: it.calcium === null || it.calcium === "" ? null : round1(it.calcium),
          iron: it.iron === null || it.iron === "" ? null : round2(it.iron),
          magnesium: it.magnesium === null || it.magnesium === "" ? null : round1(it.magnesium),
          zinc: it.zinc === null || it.zinc === "" ? null : round2(it.zinc),
          vitaminC: it.vitaminC === null || it.vitaminC === "" ? null : round1(it.vitaminC),
          vitaminB: it.vitaminB === null || it.vitaminB === "" ? null : round1(it.vitaminB),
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

    // 建立常吃組合
    const refreshComboPreview = () => {
      const meal = document.getElementById("comboSourceMeal").value;
      const items = getDayEntries(currentDate).filter((e) => e.meal === meal);
      document.getElementById("comboPreviewText").textContent =
        items.length > 0
          ? `將打包 ${currentDate} 的 ${items.length} 筆項目：${items.map((i) => `${i.name}(${i.grams}g)`).join("、")}`
          : `${currentDate} 的此餐尚無紀錄，請先在「今日紀錄」用 AI 新增餐點。`;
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
        items: items.map(({ name, grams, kcal, protein, carbs, fat, sugar, sodium, calcium, iron, magnesium, zinc, vitaminC, vitaminB, source }) => ({
          name, grams, kcal, protein, carbs, fat, sugar, sodium, calcium, iron, magnesium, zinc, vitaminC, vitaminB, source,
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
        sodium: Number(document.getElementById("goalSodium").value) || 2400,
        calcium: Number(document.getElementById("goalCalcium").value) || 1000,
        iron: Number(document.getElementById("goalIron").value) || 15,
        magnesium: Number(document.getElementById("goalMagnesium").value) || 320,
        zinc: Number(document.getElementById("goalZinc").value) || 12,
        vitaminC: Number(document.getElementById("goalVitC").value) || 100,
        vitaminB: Number(document.getElementById("goalVitB").value) || 100,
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
        document.getElementById("cloudLogMsg").textContent = `連線成功！雲端試算表：${res.sheetName || "已就緒"}（Gemini Key：${res.hasGeminiKey ? "已設定" : "尚未設定"}，模型：${res.model || "預設"}）`;
        showToast("GAS 連線測試成功");
      } catch (err) {
        document.getElementById("cloudLogMsg").textContent = `連線失敗：${err.message}`;
        showToast(`連線失敗：${err.message}`);
      }
    });
    document.getElementById("syncNowBtn").addEventListener("click", () => syncWithCloud(false));
  }

  // 啟動
  initTheme();
  bindEvents();
  renderToday();
  renderSettings();
  if (cloudCfg.gasUrl && cloudCfg.pin) {
    syncWithCloud(true);
  }
})();
