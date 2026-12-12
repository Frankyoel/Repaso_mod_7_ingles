// Lógica interactiva — Módulo 7 (Bootstrap 5 + Drawers estilo Flutter, offline)

(function () {
  "use strict";

  const STORAGE_KEY = "modulo7_progress_v1";

  const VIEW_TITLES = {
    home: "Inicio y Plan Express",
    guide: "Guía Rápida (7.A–7.E)",
    flashcards: "Aprender y Repasar",
    inversion: "Entrenador 7.E · Inversión",
    part1: "Parte 1 · Texto (6 huecos / 8 opc.)",
    part2: "Parte 2 · Phrasal Verbs",
    part3: "Parte 3 · Párrafo (4 opciones)",
    part4: "Parte 4 · Palabras Pequeñas"
  };

  const state = {
    view: "home",
    duoOn: true,
    timerOn: false,
    timerSeconds: 0,
    timerId: null,
    guideTab: "7A",
    invTab: "A",

    fc: {
      deck: "ALL",
      queue: [],
      flipped: false,
      sessionDone: 0
    },

    p1Idx: 0,
    p1Answers: {},
    p1ActiveBlank: "1",
    p1Checked: {},
    p1Flags: {},

    p2Idx: 0,
    p2MemoMode: true,
    p2FocusMode: true,
    p2CurrentItem: 0,
    p2Answers: {},
    p2Checked: {},
    p2Hints: {},
    p2Flags: {},

    p3Idx: 0,
    p3ActiveBlank: 1,
    p3Answers: {},
    p3Checked: {},
    p3Flags: {},

    p4Idx: 0,
    p4PracticeMode: true,
    p4Answers: {},
    p4ActiveBlank: "1",
    p4Checked: {},
    p4Hints: {},
    p4Flags: {},

    invAnswers: {},
    invChecked: {},

    progress: {
      mastered: {},
      failed: {},
      scores: {}
    }
  };

  // === DICTIONARY MATCHER (LONGEST PHRASE FIRST) ===
  const dictEntries = Object.keys(window.DUO_DICT).sort((a, b) => b.length - a.length);
  const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const duoRegex = new RegExp(
    "(?<![A-Za-z0-9-])(" + dictEntries.map(escapeRegExp).join("|") + ")(?![A-Za-z0-9-])",
    "gi"
  );

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderDuoText(text) {
    const safe = escapeHtml(text);
    return safe.replace(duoRegex, (match) => {
      const key = match.toLowerCase();
      if (!window.DUO_DICT[key]) return match;
      return `<span class="duo-word" data-key="${escapeHtml(key)}">${match}</span>`;
    });
  }

  function normalizeText(s) {
    return String(s || "")
      .trim()
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[.,!?;:]+$/g, "")
      .replace(/\s+/g, " ");
  }

  // === PERSISTENCE ===
  const saveBadge = document.getElementById("saveStatus");
  let saveDebounce = null;

  function setSaveBadge(text, ok) {
    if (!saveBadge) return;
    saveBadge.textContent = text;
    saveBadge.className = ok
      ? "badge text-bg-success"
      : "badge text-bg-light border text-dark";
  }

  function updateDrawerStats() {
    const el = document.getElementById("drawerProgressText");
    if (!el) return;
    const total = window.FLASHCARDS.length;
    const mastered = Object.keys(state.progress.mastered).filter((k) => state.progress.mastered[k]).length;
    el.textContent = `${mastered} / ${total} tarjetas dominadas`;
  }

  async function loadProgress() {
    let localData = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localData = JSON.parse(raw);
    } catch (_) {}

    if (location.protocol.startsWith("http")) {
      try {
        const res = await fetch("/api/progress", { cache: "no-store" });
        if (res.ok) {
          const serverData = await res.json();
          if (serverData && (serverData.mastered || serverData.scores || serverData.failed)) {
            state.progress = {
              mastered: serverData.mastered || {},
              failed: serverData.failed || {},
              scores: serverData.scores || {}
            };
            setSaveBadge("Rust + Guardado", true);
            updateDrawerStats();
            return;
          }
        }
      } catch (_) {}
    }

    if (localData) {
      state.progress = {
        mastered: localData.mastered || {},
        failed: localData.failed || {},
        scores: localData.scores || {}
      };
      setSaveBadge("Guardado local", true);
    }
    updateDrawerStats();
  }

  function saveProgress() {
    updateDrawerStats();
    const payload = JSON.stringify(state.progress);
    try {
      localStorage.setItem(STORAGE_KEY, payload);
    } catch (_) {}

    if (!location.protocol.startsWith("http")) {
      setSaveBadge("Guardado local", true);
      return;
    }

    setSaveBadge("Guardando...", false);
    clearTimeout(saveDebounce);
    saveDebounce = setTimeout(async () => {
      try {
        const res = await fetch("/api/progress", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload
        });
        setSaveBadge(res.ok ? "Rust + Guardado" : "Guardado local", true);
      } catch (_) {
        setSaveBadge("Guardado local", true);
      }
    }, 250);
  }

  // === SPEECH ===
  function speakEnglish(text) {
    if (!("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-US";
      utter.rate = 0.94;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  // === DUOLINGO TOOLTIP ===
  const tooltip = document.getElementById("duoTooltip");
  const tipWord = document.getElementById("duoTipWord");
  const tipCat = document.getElementById("duoTipCat");
  const tipEs = document.getElementById("duoTipEs");
  const tipNote = document.getElementById("duoTipNote");
  const tipSpeak = document.getElementById("duoTipSpeak");
  let hideTipTimer = null;
  let currentSpeakWord = "";

  function showTooltipForElement(el) {
    if (!state.duoOn) return;
    const key = el.getAttribute("data-key");
    const entry = window.DUO_DICT[key];
    if (!entry) return;

    clearTimeout(hideTipTimer);
    currentSpeakWord = el.textContent.trim();
    tipWord.textContent = currentSpeakWord;
    tipCat.textContent = entry.cat || "Módulo 7";
    tipEs.textContent = entry.es;
    tipNote.textContent = entry.tip || "";
    tooltip.classList.remove("hidden");

    const rect = el.getBoundingClientRect();
    const tipRect = tooltip.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(12, Math.min(left, window.innerWidth - tipRect.width - 12));
    let top = rect.top - tipRect.height - 10;
    if (top < 12) top = rect.bottom + 10;
    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  }

  function scheduleHideTooltip() {
    clearTimeout(hideTipTimer);
    hideTipTimer = setTimeout(() => tooltip.classList.add("hidden"), 180);
  }

  document.addEventListener("mouseover", (e) => {
    const target = e.target.closest(".duo-word");
    if (target && state.duoOn) showTooltipForElement(target);
  });

  document.addEventListener("mouseout", (e) => {
    const target = e.target.closest(".duo-word");
    if (target) scheduleHideTooltip();
  });

  document.addEventListener("click", (e) => {
    const target = e.target.closest(".duo-word");
    if (target && state.duoOn && !target.closest("button")) {
      showTooltipForElement(target);
      return;
    }
    if (!e.target.closest("#duoTooltip") && !e.target.closest(".duo-word")) {
      tooltip.classList.add("hidden");
    }
  });

  tooltip.addEventListener("mouseenter", () => clearTimeout(hideTipTimer));
  tooltip.addEventListener("mouseleave", scheduleHideTooltip);
  tipSpeak.addEventListener("click", () => {
    if (currentSpeakWord) speakEnglish(currentSpeakWord);
  });

  // === TOPBAR & DRAWER CONTROLS ===
  const duoToggle = document.getElementById("duoToggle");
  const timerToggle = document.getElementById("timerToggle");
  const timerDisplay = document.getElementById("timerDisplay");
  const timerResetBtn = document.getElementById("timerResetBtn");
  const currentViewTitle = document.getElementById("currentViewTitle");
  const navDrawerEl = document.getElementById("navDrawer");

  function syncDuoClass() {
    document.body.classList.toggle("duo-on", state.duoOn);
    if (!state.duoOn) tooltip.classList.add("hidden");
  }

  duoToggle.addEventListener("change", () => {
    state.duoOn = duoToggle.checked;
    syncDuoClass();
  });

  function updateTimerDisplay() {
    const m = String(Math.floor(state.timerSeconds / 60)).padStart(2, "0");
    const s = String(state.timerSeconds % 60).padStart(2, "0");
    timerDisplay.textContent = `${m}:${s}`;
  }

  timerToggle.addEventListener("change", () => {
    state.timerOn = timerToggle.checked;
    timerDisplay.classList.toggle("hidden", !state.timerOn);
    timerResetBtn.classList.toggle("hidden", !state.timerOn);
    clearInterval(state.timerId);
    if (state.timerOn) {
      updateTimerDisplay();
      state.timerId = setInterval(() => {
        state.timerSeconds += 1;
        updateTimerDisplay();
      }, 1000);
    }
  });

  timerResetBtn.addEventListener("click", () => {
    state.timerSeconds = 0;
    updateTimerDisplay();
  });

  // === RIGHT DRAWER: DICTIONARY SEARCH ===
  function initDictionarySearch() {
    const searchInput = document.getElementById("dictSearch");
    const resultsBox = document.getElementById("dictResults");
    if (!searchInput || !resultsBox) return;

    function renderDictMatches(query) {
      const q = normalizeText(query);
      const keys = Object.keys(window.DUO_DICT);
      const filtered = q
        ? keys.filter((k) => {
            const item = window.DUO_DICT[k];
            return k.includes(q) || normalizeText(item.es).includes(q);
          }).slice(0, 10)
        : ["take over", "double-edged sword", "two-factor authentication", "misleading", "biased", "no sooner", "never before", "fall for"];

      if (filtered.length === 0) {
        resultsBox.innerHTML = `<div class="small text-muted">No encontré coincidencias con "${escapeHtml(query)}".</div>`;
        return;
      }

      resultsBox.innerHTML = filtered.map((k) => {
        const item = window.DUO_DICT[k];
        return `
          <div class="card border shadow-none bg-light">
            <div class="card-body p-2">
              <div class="d-flex justify-content-between align-items-center gap-1">
                <strong class="text-pm small">${escapeHtml(k)}</strong>
                <span class="badge text-bg-secondary" style="font-size:0.68rem;">${escapeHtml(item.cat)}</span>
              </div>
              <div class="fw-bold small mt-1">${escapeHtml(item.es)}</div>
              ${item.tip ? `<div class="text-muted" style="font-size:0.76rem;">${escapeHtml(item.tip)}</div>` : ""}
            </div>
          </div>
        `;
      }).join("");
    }

    searchInput.addEventListener("input", () => renderDictMatches(searchInput.value));
    renderDictMatches("");
  }

  // === NAVIGATION ===
  const drawerButtons = document.querySelectorAll(".nav-item-btn");

  function closeNavDrawer() {
    if (!navDrawerEl || !window.bootstrap) return;
    const inst = window.bootstrap.Offcanvas.getInstance(navDrawerEl);
    if (inst) inst.hide();
  }

  function switchView(viewName) {
    state.view = viewName;
    if (currentViewTitle) {
      currentViewTitle.textContent = VIEW_TITLES[viewName] || "Módulo 7";
    }
    drawerButtons.forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${viewName}`));
    tooltip.classList.add("hidden");
    closeNavDrawer();
    renderCurrentView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  drawerButtons.forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  function renderCurrentView() {
    switch (state.view) {
      case "home": renderHome(); break;
      case "guide": renderGuide(); break;
      case "flashcards": renderFlashcards(); break;
      case "inversion": renderInversionView(); break;
      case "part1": renderPart1(); break;
      case "part2": renderPart2(); break;
      case "part3": renderPart3(); break;
      case "part4": renderPart4(); break;
    }
  }

  // === VIEW 1: HOME (CLEAN & FOCUSED) ===
  function renderHome() {
    const el = document.getElementById("view-home");
    const totalFc = window.FLASHCARDS.length;
    const masteredCount = Object.keys(state.progress.mastered).filter((k) => state.progress.mastered[k]).length;
    const failedCount = Object.keys(state.progress.failed).filter((k) => state.progress.failed[k]).length;
    const completedSims = Object.keys(state.progress.scores).length;
    const pct = totalFc ? Math.round((masteredCount / totalFc) * 100) : 0;

    el.innerHTML = `
      <div class="card border-0 shadow-sm mb-3">
        <div class="card-body p-4">
          <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
            <div>
              <span class="badge text-bg-primary mb-2">Tu progreso general</span>
              <h2 class="h4 fw-bold text-pm mb-1">Enfócate en un paso a la vez</h2>
            </div>
            <button type="button" class="btn btn-outline-primary btn-sm" data-bs-toggle="offcanvas" data-bs-target="#navDrawer">
              ☰ Cambiar de sección
            </button>
          </div>
          <p class="text-muted small mb-3">
            Usa el switch <strong>Duolingo ES</strong> arriba si quieres ver traducciones al pasar el cursor, y abre <strong>📚 Ayuda</strong> cuando necesites buscar una palabra o activar el reloj.
          </p>

          <div class="d-flex justify-content-between small fw-semibold mb-1">
            <span>Tarjetas dominadas</span>
            <span>${masteredCount} / ${totalFc} (${pct}%)</span>
          </div>
          <div class="progress mb-3" style="height: 10px;">
            <div class="progress-bar bg-success" role="progressbar" style="width: ${pct}%;"></div>
          </div>

          <div class="row g-2 text-center">
            <div class="col-4">
              <div class="border rounded-3 bg-light p-2">
                <div class="fs-5 fw-bold text-pm">${masteredCount}</div>
                <div class="small text-muted">Dominadas</div>
              </div>
            </div>
            <div class="col-4">
              <div class="border rounded-3 bg-light p-2">
                <div class="fs-5 fw-bold text-warning">${failedCount}</div>
                <div class="small text-muted">Por reforzar</div>
              </div>
            </div>
            <div class="col-4">
              <div class="border rounded-3 bg-light p-2">
                <div class="fs-5 fw-bold text-success">${completedSims}</div>
                <div class="small text-muted">Simulacros</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="card border-0 shadow-sm">
        <div class="card-body p-4">
          <span class="badge text-bg-warning mb-2">Plan Express para Hoy (30–40 min)</span>
          <h3 class="h5 fw-bold text-pm mb-3">Ruta recomendada sin saturarte</h3>

          <div class="list-group">
            <div class="list-group-item d-flex justify-content-between align-items-center flex-wrap gap-2 py-3">
              <div>
                <div class="fw-bold text-pm">1. Guía Rápida (10 min)</div>
                <div class="small text-muted">Repasa 1 bloque a la vez de 7.A, 7.B, 7.C y las reglas clave de 7.E.</div>
              </div>
              <button class="btn btn-pm btn-sm" data-goto="guide">Empezar →</button>
            </div>
            <div class="list-group-item d-flex justify-content-between align-items-center flex-wrap gap-2 py-3">
              <div>
                <div class="fw-bold text-pm">2. Aprender y Repasar + Entrenador 7.E (10 min)</div>
                <div class="small text-muted">Fija vocabulario con tarjetas inteligentes y practica inversión paso a paso.</div>
              </div>
              <div class="d-flex gap-2">
                <button class="btn btn-outline-primary btn-sm" data-goto="flashcards">Tarjetas</button>
                <button class="btn btn-outline-primary btn-sm" data-goto="inversion">7.E</button>
              </div>
            </div>
            <div class="list-group-item d-flex justify-content-between align-items-center flex-wrap gap-2 py-3">
              <div>
                <div class="fw-bold text-pm">3. Simulacro Partes 1 y 3 (10 min)</div>
                <div class="small text-muted">Texto largo (6 huecos / 8 opciones) y párrafo con opciones A–D enfocadas.</div>
              </div>
              <div class="d-flex gap-2">
                <button class="btn btn-outline-primary btn-sm" data-goto="part1">Parte 1</button>
                <button class="btn btn-outline-primary btn-sm" data-goto="part3">Parte 3</button>
              </div>
            </div>
            <div class="list-group-item d-flex justify-content-between align-items-center flex-wrap gap-2 py-3">
              <div>
                <div class="fw-bold text-pm">4. Simulacro Partes 2 y 4 (10 min)</div>
                <div class="small text-muted">Phrasal verbs 1 a la vez + palabras pequeñas y conectores.</div>
              </div>
              <div class="d-flex gap-2">
                <button class="btn btn-outline-primary btn-sm" data-goto="part2">Parte 2</button>
                <button class="btn btn-outline-primary btn-sm" data-goto="part4">Parte 4</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    el.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.goto));
    });
  }

  // === VIEW 2: GUIDE (ACCORDION, 1 BLOCK OPEN AT A TIME) ===
  function renderGuide() {
    const el = document.getElementById("view-guide");
    const sheet = window.CHEAT_SHEETS.find((s) => s.id === state.guideTab) || window.CHEAT_SHEETS[0];

    const pillsHtml = window.CHEAT_SHEETS.map((s) => `
      <li class="nav-item">
        <button type="button" class="nav-link ${s.id === state.guideTab ? "active" : ""}" data-gtab="${s.id}">
          ${escapeHtml(s.id)}
        </button>
      </li>
    `).join("");

    const accItemsHtml = sheet.blocks.map((b, idx) => {
      const collapseId = `guideCol-${sheet.id}-${idx}`;
      const isFirst = idx === 0;
      let innerHtml = "";
      if (b.type === "grid") {
        innerHtml = `
          <div class="row g-2">
            ${b.items.map((it) => `
              <div class="col-md-6">
                <div class="border rounded-3 bg-light p-3 h-100">
                  <div class="fw-bold text-pm small mb-1">${escapeHtml(it.label)}</div>
                  <div class="small">${renderDuoText(it.text)}</div>
                </div>
              </div>
            `).join("")}
          </div>
        `;
      } else if (b.type === "tips") {
        innerHtml = `
          <ul class="mb-0 ps-3">
            ${b.tips.map((t) => `<li class="mb-2 small">${renderDuoText(t)}</li>`).join("")}
          </ul>
        `;
      } else {
        innerHtml = b.rows.map((r) => `
          <div class="border rounded-3 bg-light p-2 px-3 mb-2">
            <div class="fw-semibold text-pm small">${renderDuoText(r.en)}</div>
            <div class="small text-muted">${escapeHtml(r.es)}</div>
          </div>
        `).join("");
      }

      return `
        <div class="accordion-item">
          <h2 class="accordion-header">
            <button class="accordion-button ${isFirst ? "" : "collapsed"} fw-semibold" type="button" data-bs-toggle="collapse" data-bs-target="#${collapseId}" aria-expanded="${isFirst}">
              ${escapeHtml(b.heading)}
            </button>
          </h2>
          <div id="${collapseId}" class="accordion-collapse collapse ${isFirst ? "show" : ""}" data-bs-parent="#guideAccordion">
            <div class="accordion-body">${innerHtml}</div>
          </div>
        </div>
      `;
    }).join("");

    el.innerHTML = `
      <div class="card border-0 shadow-sm mb-3">
        <div class="card-body p-3 p-md-4">
          <ul class="nav nav-pills gap-2 mb-3">${pillsHtml}</ul>
          <span class="badge text-bg-light border text-pm mb-2">${escapeHtml(sheet.badge)}</span>
          <h2 class="h4 fw-bold text-pm mb-1">${escapeHtml(sheet.title)}</h2>
          <p class="text-muted small mb-0">${escapeHtml(sheet.summary)}</p>
        </div>
      </div>

      <div class="accordion shadow-sm" id="guideAccordion">${accItemsHtml}</div>

      ${state.guideTab === "7E" ? `
        <div class="d-flex justify-content-end mt-3">
          <button type="button" class="btn btn-pm" id="goInvTrainerBtn">⚡ Practicar estos ejercicios en Entrenador 7.E →</button>
        </div>
      ` : ""}
    `;

    el.querySelectorAll("[data-gtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.guideTab = btn.dataset.gtab;
        renderGuide();
      });
    });

    const goInvBtn = document.getElementById("goInvTrainerBtn");
    if (goInvBtn) {
      goInvBtn.addEventListener("click", () => switchView("inversion"));
    }
  }

  // === VIEW 3: INVERSION TRAINER (SEPARATED FROM GUIDE, 1 BLOCK AT A TIME) ===
  function renderInversionView() {
    const el = document.getElementById("view-inversion");
    const d = window.INVERSION_DRILLS;

    const tabs = [
      { id: "A", label: "Bloque A · Elige A o B (8)" },
      { id: "B", label: "Bloque B · Corrige el error (6)" },
      { id: "C", label: "Bloque C · Reescribe (10)" }
    ];

    let bodyHtml = "";
    if (state.invTab === "A") {
      bodyHtml = `
        <div class="d-grid gap-3">
          ${d.choose.map((item, idx) => {
            const sel = state.invAnswers[item.id];
            const chk = state.invChecked[item.id];
            return `
              <div class="card border ${chk === true ? "border-success bg-success-subtle" : chk === false ? "border-danger bg-danger-subtle" : ""}">
                <div class="card-body p-3">
                  <div class="fw-semibold mb-2">${idx + 1}. ${escapeHtml(item.q)}</div>
                  <div class="row g-2">
                    <div class="col-md-6">
                      <button type="button" class="btn w-100 text-start ${sel === "a" ? "btn-pm" : "btn-outline-secondary"} ${chk !== undefined && item.ans === "a" ? "border-success border-2" : ""}" data-invc="${item.id}" data-val="a">
                        <strong>A)</strong> ${escapeHtml(item.a)}
                      </button>
                    </div>
                    <div class="col-md-6">
                      <button type="button" class="btn w-100 text-start ${sel === "b" ? "btn-pm" : "btn-outline-secondary"} ${chk !== undefined && item.ans === "b" ? "border-success border-2" : ""}" data-invc="${item.id}" data-val="b">
                        <strong>B)</strong> ${escapeHtml(item.b)}
                      </button>
                    </div>
                  </div>
                  ${chk !== undefined ? `<div class="small mt-2 fw-semibold ${chk ? "text-success" : "text-danger"}">${chk ? "✓ ¡Correcto! " : "✗ Revisa: "}${escapeHtml(item.exp)}</div>` : ""}
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="mt-3">
          <button type="button" class="btn btn-pm" id="checkInvChoose">Corregir Bloque A</button>
        </div>
      `;
    } else if (state.invTab === "B") {
      bodyHtml = `
        <div class="d-grid gap-3">
          ${d.correct.map((item, idx) => {
            const val = state.invAnswers[item.id] || "";
            const chk = state.invChecked[item.id];
            return `
              <div class="card border ${chk === true ? "border-success" : chk === false ? "border-danger" : ""}">
                <div class="card-body p-3">
                  <div class="mb-2"><strong>${idx + 1}.</strong> <span class="text-danger text-decoration-line-through">${escapeHtml(item.wrong)}</span></div>
                  <input type="text" class="form-control ${chk === true ? "is-valid" : chk === false ? "is-invalid" : ""}" data-invinp="${item.id}" value="${escapeHtml(val)}" placeholder="Escribe la oración corregida..." />
                  ${chk !== undefined ? `<div class="small mt-2 ${chk ? "text-success" : "text-danger"}">${chk ? "¡Perfecto! " : `Correcta: "${escapeHtml(item.answer)}" — `}${escapeHtml(item.exp)}</div>` : ""}
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="mt-3">
          <button type="button" class="btn btn-pm" id="checkInvCorrect">Corregir Bloque B</button>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="d-grid gap-3">
          ${d.rewrite.map((item, idx) => {
            const val = state.invAnswers[item.id] || "";
            const chk = state.invChecked[item.id];
            return `
              <div class="card border ${chk === true ? "border-success" : chk === false ? "border-danger" : ""}">
                <div class="card-body p-3">
                  <div class="fw-semibold">${idx + 1}. ${escapeHtml(item.prompt)}</div>
                  <div class="small text-muted mb-2">Pista: ${escapeHtml(item.clue)}</div>
                  <input type="text" class="form-control ${chk === true ? "is-valid" : chk === false ? "is-invalid" : ""}" data-invinp="${item.id}" value="${escapeHtml(val)}" placeholder="Escribe la transformación invertida..." />
                  ${chk !== undefined ? `<div class="small mt-2 ${chk ? "text-success" : "text-danger"}">${chk ? "¡Excelente! " : `Modelo: "${escapeHtml(item.accept[0])}" — `}${escapeHtml(item.exp)}</div>` : ""}
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="mt-3">
          <button type="button" class="btn btn-pm" id="checkInvRewrite">Corregir Bloque C</button>
        </div>
      `;
    }

    el.innerHTML = `
      <div class="card border-0 shadow-sm">
        <div class="card-body p-3 p-md-4">
          <span class="badge text-bg-warning mb-2">Unit 7.E · Práctica enfocada por bloques</span>
          <h2 class="h4 fw-bold text-pm mb-3">Entrenador de Inversión</h2>
          <ul class="nav nav-pills gap-2 mb-4">
            ${tabs.map((t) => `
              <li class="nav-item">
                <button type="button" class="nav-link ${state.invTab === t.id ? "active" : ""}" data-invtab="${t.id}">${escapeHtml(t.label)}</button>
              </li>
            `).join("")}
          </ul>
          ${bodyHtml}
        </div>
      </div>
    `;

    el.querySelectorAll("[data-invtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.invTab = btn.dataset.invtab;
        renderInversionView();
      });
    });

    el.querySelectorAll("[data-invc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.invAnswers[btn.dataset.invc] = btn.dataset.val;
        delete state.invChecked[btn.dataset.invc];
        renderInversionView();
      });
    });

    el.querySelectorAll("[data-invinp]").forEach((inp) => {
      inp.addEventListener("input", () => {
        state.invAnswers[inp.dataset.invinp] = inp.value;
      });
    });

    const btnA = document.getElementById("checkInvChoose");
    if (btnA) {
      btnA.addEventListener("click", () => {
        d.choose.forEach((it) => { state.invChecked[it.id] = state.invAnswers[it.id] === it.ans; });
        renderInversionView();
      });
    }
    const btnB = document.getElementById("checkInvCorrect");
    if (btnB) {
      btnB.addEventListener("click", () => {
        d.correct.forEach((it) => { state.invChecked[it.id] = normalizeText(state.invAnswers[it.id]) === normalizeText(it.answer); });
        renderInversionView();
      });
    }
    const btnC = document.getElementById("checkInvRewrite");
    if (btnC) {
      btnC.addEventListener("click", () => {
        d.rewrite.forEach((it) => {
          const user = normalizeText(state.invAnswers[it.id]);
          state.invChecked[it.id] = it.accept.some((a) => normalizeText(a) === user);
        });
        renderInversionView();
      });
    }
  }

  // === VIEW 4: FLASHCARDS (CLEAN DECK SELECTOR + SINGLE CARD) ===
  function buildFcQueue(deck) {
    let list = window.FLASHCARDS.slice();
    if (deck === "FAILED") {
      list = list.filter((c) => state.progress.failed[c.id]);
    } else if (deck !== "ALL") {
      list = list.filter((c) => c.deck === deck);
    }
    list.sort((a, b) => {
      const ma = state.progress.mastered[a.id] ? 1 : 0;
      const mb = state.progress.mastered[b.id] ? 1 : 0;
      return ma - mb;
    });
    state.fc.queue = list.map((c) => c.id);
    state.fc.flipped = false;
  }

  function renderFlashcards() {
    const el = document.getElementById("view-flashcards");
    if (state.fc.queue.length === 0 && state.fc.sessionDone === 0) {
      buildFcQueue(state.fc.deck);
    }

    const failedCount = Object.keys(state.progress.failed).filter((k) => state.progress.failed[k]).length;
    const decks = [
      { id: "ALL", label: "Todas las tarjetas (72)" },
      { id: "7A", label: "7.A Medios y Periodismo" },
      { id: "7B", label: "7.B Fake News y Redacción" },
      { id: "7C", label: "7.C IA y Ciberseguridad" },
      { id: "7E", label: "7.E Inversión Gramatical" },
      { id: "PHRASAL", label: "Phrasal Verbs" },
      { id: "FAILED", label: `Solo Falladas (${failedCount})` }
    ];

    const currentId = state.fc.queue[0];
    const card = window.FLASHCARDS.find((c) => c.id === currentId);

    el.innerHTML = `
      <div class="card border-0 shadow-sm mb-3">
        <div class="card-body p-3 p-md-4 d-flex justify-content-between align-items-center flex-wrap gap-3">
          <div>
            <span class="badge text-bg-success mb-1">Repetición Espaciada</span>
            <h2 class="h5 fw-bold text-pm mb-0">Aprender y Repasar</h2>
          </div>
          <div class="d-flex align-items-center gap-2">
            <label for="fcDeckSelect" class="small fw-semibold text-muted text-nowrap">Mazo:</label>
            <select id="fcDeckSelect" class="form-select form-select-sm" style="min-width: 210px;">
              ${decks.map((d) => `<option value="${d.id}" ${state.fc.deck === d.id ? "selected" : ""}>${escapeHtml(d.label)}</option>`).join("")}
            </select>
          </div>
        </div>
      </div>

      ${!card ? `
        <div class="card border-0 shadow-sm text-center p-5">
          <h3 class="h4 fw-bold text-success">¡Mazo completado!</h3>
          <p class="text-muted">No quedan tarjetas pendientes en este filtro.</p>
          <div>
            <button type="button" class="btn btn-pm" id="fcRestartBtn">Volver a repasar este mazo</button>
          </div>
        </div>
      ` : `
        <div class="mx-auto" style="max-width: 620px;">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <span class="badge text-bg-light border text-pm">${escapeHtml(card.deck)} · Quedan ${state.fc.queue.length} en cola</span>
            <button type="button" class="btn btn-outline-secondary btn-sm" id="fcSpeakBtn">🔊 Escuchar</button>
          </div>

          <div class="flashcard shadow-sm" id="fcCard">
            <div class="fs-2 fw-bold text-pm mb-2">${escapeHtml(card.term)}</div>
            <div class="fs-6 text-dark" style="max-width: 500px;">${renderDuoText(card.context)}</div>
            ${!state.fc.flipped ? `
              <div class="small text-muted mt-4">👆 Toca la tarjeta para ver significado y pista</div>
            ` : `
              <div class="border-top w-100 mt-4 pt-3">
                <div class="fs-4 fw-bold text-success mb-1">${escapeHtml(card.es)}</div>
                <div class="small text-dark mb-2">${escapeHtml(card.def)}</div>
                <span class="badge text-bg-warning text-wrap p-2">💡 ${escapeHtml(card.tip)}</span>
              </div>
            `}
          </div>

          <div class="d-flex justify-content-center flex-wrap gap-2 mt-3">
            <button type="button" class="btn btn-outline-danger" id="fcAgainBtn">❌ No me la sé</button>
            <button type="button" class="btn btn-outline-warning" id="fcAlmostBtn">🤔 Casi</button>
            <button type="button" class="btn btn-success" id="fcKnowBtn">✅ ¡Dominada!</button>
          </div>
        </div>
      `}
    `;

    document.getElementById("fcDeckSelect").addEventListener("change", (e) => {
      state.fc.deck = e.target.value;
      state.fc.sessionDone = 0;
      buildFcQueue(state.fc.deck);
      renderFlashcards();
    });

    const restartBtn = document.getElementById("fcRestartBtn");
    if (restartBtn) {
      restartBtn.addEventListener("click", () => {
        state.fc.sessionDone = 0;
        buildFcQueue(state.fc.deck);
        renderFlashcards();
      });
    }

    if (!card) return;

    document.getElementById("fcCard").addEventListener("click", (e) => {
      if (e.target.closest(".duo-word")) return;
      state.fc.flipped = !state.fc.flipped;
      renderFlashcards();
    });

    document.getElementById("fcSpeakBtn").addEventListener("click", () => {
      speakEnglish(`${card.term}. ${card.context}`);
    });

    document.getElementById("fcAgainBtn").addEventListener("click", () => {
      state.progress.failed[card.id] = true;
      delete state.progress.mastered[card.id];
      const top = state.fc.queue.shift();
      state.fc.queue.splice(Math.min(2, state.fc.queue.length), 0, top);
      state.fc.flipped = false;
      saveProgress();
      renderFlashcards();
    });

    document.getElementById("fcAlmostBtn").addEventListener("click", () => {
      const top = state.fc.queue.shift();
      state.fc.queue.splice(Math.min(5, state.fc.queue.length), 0, top);
      state.fc.flipped = false;
      renderFlashcards();
    });

    document.getElementById("fcKnowBtn").addEventListener("click", () => {
      state.progress.mastered[card.id] = true;
      delete state.progress.failed[card.id];
      state.fc.queue.shift();
      state.fc.sessionDone += 1;
      state.fc.flipped = false;
      saveProgress();
      renderFlashcards();
    });
  }

  // === SHARED PARAGRAPH RENDERER ===
  function renderParagraphWithBlanks(paragraph, renderer) {
    const parts = paragraph.split(/(\{\{\d+\}\})/g);
    return parts.map((part) => {
      const m = part.match(/^\{\{(\d+)\}\}$/);
      if (m) return renderer(m[1]);
      return renderDuoText(part);
    }).join("");
  }

  // === VIEW 5: PART 1 (6 BLANKS / 8 OPTIONS) ===
  function renderPart1() {
    const el = document.getElementById("view-part1");
    const sim = window.EXAM_PART1[state.p1Idx];
    const ansMap = state.p1Answers[sim.id] || {};
    const chkMap = state.p1Checked[sim.id];
    const flagMap = state.p1Flags[sim.id] || {};

    const usedWords = Object.values(ansMap);
    const totalBlanks = Object.keys(sim.answers).length;
    let correctCount = 0;
    if (chkMap) {
      Object.keys(sim.answers).forEach((k) => { if (chkMap[k]) correctCount += 1; });
    }

    const textHtml = sim.paragraphs.map((p) => `
      <p>${renderParagraphWithBlanks(p, (num) => {
        const val = ansMap[num];
        const isActive = state.p1ActiveBlank === num;
        const isFlagged = !!flagMap[num];
        let cls = "blank-slot";
        if (isActive) cls += " active";
        if (val) cls += " filled";
        if (isFlagged) cls += " flagged";
        if (chkMap) cls += chkMap[num] ? " correct" : " wrong";
        return `<button type="button" class="${cls}" data-p1blank="${num}">${isFlagged ? "⚑ " : ""}(${num}) ${val ? escapeHtml(val) : "______"}</button>`;
      })}</p>
    `).join("");

    const bankHtml = sim.options.map((opt) => {
      const isUsed = usedWords.includes(opt);
      return `<button type="button" class="bank-chip ${isUsed ? "used" : ""}" data-p1opt="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`;
    }).join("");

    el.innerHTML = `
      <div class="card border-0 shadow-sm mb-3">
        <div class="card-body p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div>
              <span class="badge text-bg-light border text-pm mb-1">${escapeHtml(sim.unit)} · 6 huecos / 8 opciones</span>
              <h2 class="h5 fw-bold text-pm mb-0">${escapeHtml(sim.title)}</h2>
            </div>
            <select id="p1SimSelect" class="form-select form-select-sm" style="width: auto; min-width: 170px;">
              ${window.EXAM_PART1.map((s, idx) => `<option value="${idx}" ${idx === state.p1Idx ? "selected" : ""}>${escapeHtml(s.title.split("·")[0].trim())}</option>`).join("")}
            </select>
          </div>

          <div class="reading-box mb-3">${textHtml}</div>

          <div class="card bg-light border">
            <div class="card-body p-3">
              <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                <span class="small text-muted">Espacio activo: <strong class="text-pm">(${escapeHtml(state.p1ActiveBlank)})</strong> — elige una de las 8 opciones:</span>
                <button type="button" class="btn btn-outline-warning btn-sm" id="p1FlagBtn">⚑ ${flagMap[state.p1ActiveBlank] ? "Quitar duda" : `Marcar duda (${state.p1ActiveBlank})`}</button>
              </div>
              <div class="d-flex flex-wrap gap-2">${bankHtml}</div>
            </div>
          </div>

          <div class="d-flex flex-wrap gap-2 mt-3">
            <button type="button" class="btn btn-pm" id="p1CheckBtn">Corregir simulacro</button>
            ${chkMap ? `<button type="button" class="btn btn-outline-warning" id="p1RetryErrBtn">Reintentar solo errores</button>` : ""}
            <button type="button" class="btn btn-outline-secondary" id="p1ResetBtn">Reiniciar</button>
          </div>

          ${chkMap ? `
            <div class="alert ${correctCount === totalBlanks ? "alert-success" : "alert-warning"} mt-3 mb-2 fw-bold">
              Resultado: ${correctCount} / ${totalBlanks} correctas
            </div>
            <div class="d-grid gap-2">
              ${Object.keys(sim.answers).map((k) => {
                const ok = chkMap[k];
                return `
                  <div class="alert ${ok ? "alert-success" : "alert-danger"} py-2 px-3 mb-0 small">
                    <strong>(${k}) ${ok ? "✓" : "✗"}</strong> Tu respuesta: <em>${escapeHtml(ansMap[k] || "vacío")}</em> ·
                    Correcta: <strong>${escapeHtml(sim.answers[k])}</strong> — ${escapeHtml(sim.explanations[k])}
                  </div>
                `;
              }).join("")}
            </div>
          ` : ""}
        </div>
      </div>
    `;

    document.getElementById("p1SimSelect").addEventListener("change", (e) => {
      state.p1Idx = Number(e.target.value);
      state.p1ActiveBlank = "1";
      renderPart1();
    });

    el.querySelectorAll("[data-p1blank]").forEach((b) => {
      b.addEventListener("click", () => {
        const num = b.dataset.p1blank;
        if (!state.p1Answers[sim.id]) state.p1Answers[sim.id] = {};
        if (state.p1ActiveBlank === num && state.p1Answers[sim.id][num]) {
          delete state.p1Answers[sim.id][num];
          delete state.p1Checked[sim.id];
        } else {
          state.p1ActiveBlank = num;
        }
        renderPart1();
      });
    });

    el.querySelectorAll("[data-p1opt]").forEach((b) => {
      b.addEventListener("click", () => {
        const word = b.dataset.p1opt;
        if (!state.p1Answers[sim.id]) state.p1Answers[sim.id] = {};
        Object.keys(state.p1Answers[sim.id]).forEach((k) => {
          if (state.p1Answers[sim.id][k] === word) delete state.p1Answers[sim.id][k];
        });
        state.p1Answers[sim.id][state.p1ActiveBlank] = word;
        delete state.p1Checked[sim.id];
        const nextEmpty = Object.keys(sim.answers).find((k) => !state.p1Answers[sim.id][k]);
        if (nextEmpty) state.p1ActiveBlank = nextEmpty;
        renderPart1();
      });
    });

    document.getElementById("p1FlagBtn").addEventListener("click", () => {
      if (!state.p1Flags[sim.id]) state.p1Flags[sim.id] = {};
      state.p1Flags[sim.id][state.p1ActiveBlank] = !state.p1Flags[sim.id][state.p1ActiveBlank];
      renderPart1();
    });

    document.getElementById("p1CheckBtn").addEventListener("click", () => {
      const res = {};
      let ok = 0;
      Object.keys(sim.answers).forEach((k) => {
        const isOk = (ansMap[k] || "") === sim.answers[k];
        res[k] = isOk;
        if (isOk) ok += 1;
      });
      state.p1Checked[sim.id] = res;
      state.progress.scores[sim.id] = `${ok}/${totalBlanks}`;
      saveProgress();
      renderPart1();
    });

    const retryBtn = document.getElementById("p1RetryErrBtn");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        const prevChk = state.p1Checked[sim.id] || {};
        Object.keys(prevChk).forEach((k) => { if (!prevChk[k]) delete state.p1Answers[sim.id][k]; });
        state.p1ActiveBlank = Object.keys(sim.answers).find((k) => !state.p1Answers[sim.id][k]) || "1";
        delete state.p1Checked[sim.id];
        renderPart1();
      });
    }

    document.getElementById("p1ResetBtn").addEventListener("click", () => {
      state.p1Answers[sim.id] = {};
      state.p1Flags[sim.id] = {};
      delete state.p1Checked[sim.id];
      state.p1ActiveBlank = "1";
      renderPart1();
    });
  }

  // === VIEW 6: PART 2 (PHRASAL VERBS — 1 BY 1 BY DEFAULT) ===
  function renderPart2ItemCard(set, it, idx, ansMap, chkMap, flagMap, hintMap) {
    const val = ansMap[it.id] || "";
    const ok = chkMap ? chkMap[it.id] : undefined;
    const flagged = !!flagMap[it.id];
    const showHint = !!hintMap[it.id];

    return `
      <div class="card border ${flagged ? "border-warning" : ""} ${ok === true ? "border-success" : ok === false ? "border-danger" : ""}">
        <div class="card-body p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div class="d-flex align-items-center flex-wrap gap-2">
              <span class="badge text-bg-primary">Oración ${idx + 1} de ${set.items.length}</span>
              ${state.p2MemoMode ? `<span class="badge text-bg-light border text-dark">${escapeHtml(it.tense)}</span>` : ""}
              ${state.p2MemoMode ? `<span class="badge text-bg-light border text-pm">Base: ${escapeHtml(it.base)}</span>` : ""}
            </div>
            <div class="d-flex gap-2">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-p2hint="${it.id}">💡 Significado</button>
              <button type="button" class="btn btn-outline-warning btn-sm" data-p2flag="${it.id}">⚑ ${flagged ? "Marcada" : "Duda"}</button>
            </div>
          </div>

          <div class="fs-5 lh-lg mb-3">
            ${renderDuoText(it.before)}
            <input type="text" class="inline-input ${ok === true ? "correct" : ok === false ? "wrong" : ""}" data-p2inp="${it.id}" value="${escapeHtml(val)}" placeholder="phrasal verb..." />
            ${renderDuoText(it.after)}
          </div>

          ${showHint ? `<div class="alert alert-secondary py-2 px-3 small mb-3">Significado: <strong>${escapeHtml(it.meaningEs)}</strong> (${escapeHtml(it.tense)})</div>` : ""}

          ${state.p2MemoMode ? `
            <div class="bg-light border rounded-3 p-2 d-flex flex-wrap gap-2">
              ${it.options.map((opt) => `
                <button type="button" class="bank-chip ${val === opt ? "used" : ""}" data-p2opt="${it.id}" data-val="${escapeHtml(opt)}">${escapeHtml(opt)}</button>
              `).join("")}
            </div>
          ` : ""}

          ${ok !== undefined ? `
            <div class="alert ${ok ? "alert-success" : "alert-danger"} py-2 px-3 small mt-3 mb-0">
              ${ok ? "✓ ¡Correcto! " : `✗ Respuesta esperada: <strong>${escapeHtml(it.answer)}</strong> — `}
              ${escapeHtml(it.explanation)}
            </div>
          ` : ""}
        </div>
      </div>
    `;
  }

  function renderPart2() {
    const el = document.getElementById("view-part2");
    const set = window.EXAM_PART2[state.p2Idx];
    const ansMap = state.p2Answers[set.id] || {};
    const chkMap = state.p2Checked[set.id];
    const flagMap = state.p2Flags[set.id] || {};
    const hintMap = state.p2Hints[set.id] || {};

    let correctCount = 0;
    if (chkMap) {
      set.items.forEach((it) => { if (chkMap[it.id]) correctCount += 1; });
    }

    const curIdx = Math.min(state.p2CurrentItem, set.items.length - 1);
    const stepDots = set.items.map((it, idx) => {
      const val = ansMap[it.id];
      const ok = chkMap ? chkMap[it.id] : undefined;
      let cls = "step-dot";
      if (val) cls += " filled";
      if (flagMap[it.id]) cls += " flagged";
      if (ok === true) cls += " correct";
      if (ok === false) cls += " wrong";
      if (state.p2FocusMode && idx === curIdx) cls += " active";
      return `<button type="button" class="${cls}" data-p2dot="${idx}">${idx + 1}</button>`;
    }).join("");

    const bodyCards = state.p2FocusMode
      ? renderPart2ItemCard(set, set.items[curIdx], curIdx, ansMap, chkMap, flagMap, hintMap)
      : `<div class="d-grid gap-3">${set.items.map((it, idx) => renderPart2ItemCard(set, it, idx, ansMap, chkMap, flagMap, hintMap)).join("")}</div>`;

    el.innerHTML = `
      <div class="card border-0 shadow-sm">
        <div class="card-body p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div>
              <span class="badge text-bg-light border text-pm mb-1">Formato Examen 2 · Phrasal Verbs</span>
              <h2 class="h5 fw-bold text-pm mb-0">${escapeHtml(set.title)}</h2>
            </div>

            <div class="d-flex align-items-center flex-wrap gap-2">
              <select id="p2SetSelect" class="form-select form-select-sm" style="width: auto; min-width: 115px;">
                ${window.EXAM_PART2.map((s, idx) => `<option value="${idx}" ${idx === state.p2Idx ? "selected" : ""}>Set ${idx + 1}</option>`).join("")}
              </select>

              <div class="form-check form-switch m-0 d-flex align-items-center gap-2 border rounded-pill px-2 py-1 bg-light">
                <input class="form-check-input m-0" type="checkbox" role="switch" id="p2ModeToggle" ${state.p2MemoMode ? "checked" : ""} />
                <label class="form-check-label small fw-semibold text-nowrap" for="p2ModeToggle">
                  ${state.p2MemoMode ? "Con opciones" : "Examen real"}
                </label>
              </div>

              <button type="button" class="btn btn-outline-secondary btn-sm" id="p2LayoutToggle">
                ${state.p2FocusMode ? "Ver todas" : "1 a la vez"}
              </button>
            </div>
          </div>

          <div class="d-flex align-items-center flex-wrap gap-1 mb-3">${stepDots}</div>

          ${bodyCards}

          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-3">
            ${state.p2FocusMode ? `
              <div class="d-flex gap-2">
                <button type="button" class="btn btn-outline-secondary btn-sm" id="p2PrevBtn" ${curIdx === 0 ? "disabled" : ""}>← Anterior</button>
                <button type="button" class="btn btn-outline-secondary btn-sm" id="p2NextBtn" ${curIdx === set.items.length - 1 ? "disabled" : ""}>Siguiente →</button>
              </div>
            ` : `<div></div>`}

            <div class="d-flex flex-wrap gap-2">
              <button type="button" class="btn btn-pm" id="p2CheckBtn">Corregir Set</button>
              ${chkMap ? `<button type="button" class="btn btn-outline-warning" id="p2RetryErrBtn">Reintentar solo errores</button>` : ""}
              <button type="button" class="btn btn-outline-secondary" id="p2ResetBtn">Reiniciar</button>
            </div>
          </div>

          ${chkMap ? `
            <div class="alert ${correctCount === set.items.length ? "alert-success" : "alert-warning"} mt-3 mb-0 fw-bold">
              Resultado: ${correctCount} / ${set.items.length} correctas
            </div>
          ` : ""}
        </div>
      </div>
    `;

    document.getElementById("p2SetSelect").addEventListener("change", (e) => {
      state.p2Idx = Number(e.target.value);
      state.p2CurrentItem = 0;
      renderPart2();
    });

    document.getElementById("p2ModeToggle").addEventListener("change", (e) => {
      state.p2MemoMode = e.target.checked;
      renderPart2();
    });

    document.getElementById("p2LayoutToggle").addEventListener("click", () => {
      state.p2FocusMode = !state.p2FocusMode;
      renderPart2();
    });

    el.querySelectorAll("[data-p2dot]").forEach((b) => {
      b.addEventListener("click", () => {
        state.p2CurrentItem = Number(b.dataset.p2dot);
        if (!state.p2FocusMode) state.p2FocusMode = true;
        renderPart2();
      });
    });

    const prevBtn = document.getElementById("p2PrevBtn");
    const nextBtn = document.getElementById("p2NextBtn");
    if (prevBtn) prevBtn.addEventListener("click", () => { state.p2CurrentItem = Math.max(0, curIdx - 1); renderPart2(); });
    if (nextBtn) nextBtn.addEventListener("click", () => { state.p2CurrentItem = Math.min(set.items.length - 1, curIdx + 1); renderPart2(); });

    el.querySelectorAll("[data-p2inp]").forEach((inp) => {
      inp.addEventListener("input", () => {
        if (!state.p2Answers[set.id]) state.p2Answers[set.id] = {};
        state.p2Answers[set.id][inp.dataset.p2inp] = inp.value;
      });
    });

    el.querySelectorAll("[data-p2opt]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!state.p2Answers[set.id]) state.p2Answers[set.id] = {};
        state.p2Answers[set.id][b.dataset.p2opt] = b.dataset.val;
        delete state.p2Checked[set.id];
        renderPart2();
      });
    });

    el.querySelectorAll("[data-p2hint]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!state.p2Hints[set.id]) state.p2Hints[set.id] = {};
        state.p2Hints[set.id][b.dataset.p2hint] = !state.p2Hints[set.id][b.dataset.p2hint];
        renderPart2();
      });
    });

    el.querySelectorAll("[data-p2flag]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!state.p2Flags[set.id]) state.p2Flags[set.id] = {};
        state.p2Flags[set.id][b.dataset.p2flag] = !state.p2Flags[set.id][b.dataset.p2flag];
        renderPart2();
      });
    });

    document.getElementById("p2CheckBtn").addEventListener("click", () => {
      const res = {};
      let ok = 0;
      set.items.forEach((it) => {
        const user = normalizeText(ansMap[it.id]);
        const isOk = it.accept.some((a) => normalizeText(a) === user);
        res[it.id] = isOk;
        if (isOk) ok += 1;
      });
      state.p2Checked[set.id] = res;
      state.progress.scores[set.id] = `${ok}/${set.items.length}`;
      saveProgress();
      renderPart2();
    });

    const retry = document.getElementById("p2RetryErrBtn");
    if (retry) {
      retry.addEventListener("click", () => {
        const prev = state.p2Checked[set.id] || {};
        Object.keys(prev).forEach((k) => { if (!prev[k]) delete state.p2Answers[set.id][k]; });
        const firstWrongIdx = set.items.findIndex((it) => !prev[it.id]);
        if (firstWrongIdx >= 0) state.p2CurrentItem = firstWrongIdx;
        delete state.p2Checked[set.id];
        renderPart2();
      });
    }

    document.getElementById("p2ResetBtn").addEventListener("click", () => {
      state.p2Answers[set.id] = {};
      state.p2Flags[set.id] = {};
      delete state.p2Checked[set.id];
      state.p2CurrentItem = 0;
      renderPart2();
    });
  }

  // === VIEW 7: PART 3 (LONG PARAGRAPH + FOCUSED SINGLE-QUESTION CARD) ===
  function renderPart3() {
    const el = document.getElementById("view-part3");
    const textObj = window.EXAM_PART3[state.p3Idx];
    const ansMap = state.p3Answers[textObj.id] || {};
    const chkMap = state.p3Checked[textObj.id];
    const flagMap = state.p3Flags[textObj.id] || {};

    const totalQ = textObj.questions.length;
    const activeNum = Math.min(Math.max(1, state.p3ActiveBlank), totalQ);
    const activeQ = textObj.questions.find((q) => q.num === activeNum) || textObj.questions[0];

    let correctCount = 0;
    if (chkMap) {
      textObj.questions.forEach((q) => { if (chkMap[q.num]) correctCount += 1; });
    }

    const readingHtml = textObj.paragraphs.map((p) => `
      <p>${renderParagraphWithBlanks(p, (numStr) => {
        const n = Number(numStr);
        const val = ansMap[n];
        const ok = chkMap ? chkMap[n] : undefined;
        let cls = "blank-slot";
        if (n === activeNum) cls += " active";
        if (val) cls += " filled";
        if (flagMap[n]) cls += " flagged";
        if (ok === true) cls += " correct";
        if (ok === false) cls += " wrong";
        return `<button type="button" class="${cls}" data-p3blank="${n}">${flagMap[n] ? "⚑ " : ""}(${n}) ${val ? escapeHtml(val) : "______"}</button>`;
      })}</p>
    `).join("");

    const dotsHtml = textObj.questions.map((q) => {
      const val = ansMap[q.num];
      const ok = chkMap ? chkMap[q.num] : undefined;
      let cls = "step-dot";
      if (val) cls += " filled";
      if (flagMap[q.num]) cls += " flagged";
      if (ok === true) cls += " correct";
      if (ok === false) cls += " wrong";
      if (q.num === activeNum) cls += " active";
      return `<button type="button" class="${cls}" data-p3blank="${q.num}">${q.num}</button>`;
    }).join("");

    const letters = ["A", "B", "C", "D"];
    const sel = ansMap[activeQ.num];
    const okActive = chkMap ? chkMap[activeQ.num] : undefined;

    el.innerHTML = `
      <div class="card border-0 shadow-sm">
        <div class="card-body p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div>
              <span class="badge text-bg-light border text-pm mb-1">${escapeHtml(textObj.unit)} · 4 opciones por espacio</span>
              <h2 class="h5 fw-bold text-pm mb-0">${escapeHtml(textObj.title)}</h2>
            </div>
            <select id="p3TextSelect" class="form-select form-select-sm" style="width: auto; min-width: 115px;">
              ${window.EXAM_PART3.map((t, idx) => `<option value="${idx}" ${idx === state.p3Idx ? "selected" : ""}>Texto ${idx + 1}</option>`).join("")}
            </select>
          </div>

          <div class="row g-3 align-items-start">
            <div class="col-lg-7">
              <div class="reading-box">${readingHtml}</div>
            </div>

            <div class="col-lg-5">
              <div class="card border shadow-none bg-light">
                <div class="card-body p-3">
                  <div class="d-flex flex-wrap gap-1 mb-3">${dotsHtml}</div>

                  <div class="d-flex justify-content-between align-items-center mb-2">
                    <strong class="text-pm">Espacio (${activeQ.num}) de ${totalQ}</strong>
                    <button type="button" class="btn btn-outline-warning btn-sm" data-p3flag="${activeQ.num}">
                      ⚑ ${flagMap[activeQ.num] ? "Marcada" : "Duda"}
                    </button>
                  </div>

                  <div class="d-grid gap-2">
                    ${activeQ.options.map((opt, idx) => {
                      let btnCls = "btn text-start fw-semibold ";
                      if (okActive !== undefined && opt === activeQ.answer) {
                        btnCls += "btn-success";
                      } else if (okActive === false && sel === opt) {
                        btnCls += "btn-danger";
                      } else if (sel === opt) {
                        btnCls += "btn-pm";
                      } else {
                        btnCls += "btn-outline-secondary bg-white text-dark";
                      }
                      return `<button type="button" class="${btnCls}" data-p3opt="${activeQ.num}" data-val="${escapeHtml(opt)}"><strong>${letters[idx]})</strong> ${escapeHtml(opt)}</button>`;
                    }).join("")}
                  </div>

                  ${okActive !== undefined ? `
                    <div class="alert ${okActive ? "alert-success" : "alert-danger"} py-2 px-3 small mt-3 mb-0">
                      ${okActive ? "✓ ¡Correcto! " : `✗ Correcta: <strong>${escapeHtml(activeQ.answer)}</strong> — `}
                      ${escapeHtml(activeQ.explanation)}
                    </div>
                  ` : ""}

                  <div class="d-flex justify-content-between mt-3">
                    <button type="button" class="btn btn-outline-secondary btn-sm" id="p3PrevBtn" ${activeNum === 1 ? "disabled" : ""}>← Anterior</button>
                    <button type="button" class="btn btn-outline-secondary btn-sm" id="p3NextBtn" ${activeNum === totalQ ? "disabled" : ""}>Siguiente →</button>
                  </div>
                </div>
              </div>

              <div class="d-flex flex-wrap gap-2 mt-3">
                <button type="button" class="btn btn-pm" id="p3CheckBtn">Corregir Texto</button>
                ${chkMap ? `<button type="button" class="btn btn-outline-warning" id="p3RetryErrBtn">Reintentar errores</button>` : ""}
                <button type="button" class="btn btn-outline-secondary" id="p3ResetBtn">Reiniciar</button>
              </div>
            </div>
          </div>

          ${chkMap ? `
            <div class="alert ${correctCount === totalQ ? "alert-success" : "alert-warning"} mt-3 mb-2 fw-bold">
              Resultado: ${correctCount} / ${totalQ} correctas
            </div>
            <div class="d-grid gap-2">
              ${textObj.questions.map((q) => {
                const ok = chkMap[q.num];
                return `
                  <div class="alert ${ok ? "alert-success" : "alert-danger"} py-2 px-3 mb-0 small">
                    <strong>(${q.num}) ${ok ? "✓" : "✗"}</strong> Elegiste: <em>${escapeHtml(ansMap[q.num] || "vacío")}</em> ·
                    Correcta: <strong>${escapeHtml(q.answer)}</strong> — ${escapeHtml(q.explanation)}
                  </div>
                `;
              }).join("")}
            </div>
          ` : ""}
        </div>
      </div>
    `;

    document.getElementById("p3TextSelect").addEventListener("change", (e) => {
      state.p3Idx = Number(e.target.value);
      state.p3ActiveBlank = 1;
      renderPart3();
    });

    el.querySelectorAll("[data-p3blank]").forEach((b) => {
      b.addEventListener("click", () => {
        state.p3ActiveBlank = Number(b.dataset.p3blank);
        renderPart3();
      });
    });

    el.querySelectorAll("[data-p3opt]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!state.p3Answers[textObj.id]) state.p3Answers[textObj.id] = {};
        state.p3Answers[textObj.id][b.dataset.p3opt] = b.dataset.val;
        delete state.p3Checked[textObj.id];
        renderPart3();
      });
    });

    el.querySelectorAll("[data-p3flag]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!state.p3Flags[textObj.id]) state.p3Flags[textObj.id] = {};
        state.p3Flags[textObj.id][b.dataset.p3flag] = !state.p3Flags[textObj.id][b.dataset.p3flag];
        renderPart3();
      });
    });

    document.getElementById("p3PrevBtn").addEventListener("click", () => {
      state.p3ActiveBlank = Math.max(1, activeNum - 1);
      renderPart3();
    });

    document.getElementById("p3NextBtn").addEventListener("click", () => {
      state.p3ActiveBlank = Math.min(totalQ, activeNum + 1);
      renderPart3();
    });

    document.getElementById("p3CheckBtn").addEventListener("click", () => {
      const res = {};
      let ok = 0;
      textObj.questions.forEach((q) => {
        const isOk = ansMap[q.num] === q.answer;
        res[q.num] = isOk;
        if (isOk) ok += 1;
      });
      state.p3Checked[textObj.id] = res;
      state.progress.scores[textObj.id] = `${ok}/${totalQ}`;
      saveProgress();
      renderPart3();
    });

    const retry = document.getElementById("p3RetryErrBtn");
    if (retry) {
      retry.addEventListener("click", () => {
        const prev = state.p3Checked[textObj.id] || {};
        Object.keys(prev).forEach((k) => { if (!prev[k]) delete state.p3Answers[textObj.id][k]; });
        const firstWrong = textObj.questions.find((q) => !prev[q.num]);
        if (firstWrong) state.p3ActiveBlank = firstWrong.num;
        delete state.p3Checked[textObj.id];
        renderPart3();
      });
    }

    document.getElementById("p3ResetBtn").addEventListener("click", () => {
      state.p3Answers[textObj.id] = {};
      state.p3Flags[textObj.id] = {};
      delete state.p3Checked[textObj.id];
      state.p3ActiveBlank = 1;
      renderPart3();
    });
  }

  // === VIEW 8: PART 4 (OPEN CLOZE: SMALL WORDS & CONNECTORS) ===
  function renderPart4() {
    const el = document.getElementById("view-part4");
    const cloze = window.EXAM_PART4[state.p4Idx];
    const ansMap = state.p4Answers[cloze.id] || {};
    const chkMap = state.p4Checked[cloze.id];
    const hintMap = state.p4Hints[cloze.id] || {};
    const flagMap = state.p4Flags[cloze.id] || {};

    const keys = Object.keys(cloze.answers);
    let correctCount = 0;
    if (chkMap) {
      keys.forEach((k) => { if (chkMap[k]) correctCount += 1; });
    }

    const readingHtml = cloze.paragraphs.map((p) => `
      <p>${renderParagraphWithBlanks(p, (num) => {
        const val = ansMap[num] || "";
        const ok = chkMap ? chkMap[num] : undefined;
        let cls = "inline-input short";
        if (ok === true) cls += " correct";
        if (ok === false) cls += " wrong";
        return `<span style="white-space:nowrap;"><strong>(${num})</strong> <input type="text" class="${cls}" data-p4inp="${num}" value="${escapeHtml(val)}" placeholder="..." /></span>`;
      })}</p>
    `).join("");

    el.innerHTML = `
      <div class="card border-0 shadow-sm">
        <div class="card-body p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div>
              <span class="badge text-bg-light border text-pm mb-1">${escapeHtml(cloze.unit)} · Palabras Pequeñas y Conectores</span>
              <h2 class="h5 fw-bold text-pm mb-0">${escapeHtml(cloze.title)}</h2>
            </div>

            <div class="d-flex align-items-center flex-wrap gap-2">
              <select id="p4ClozeSelect" class="form-select form-select-sm" style="width: auto; min-width: 115px;">
                ${window.EXAM_PART4.map((c, idx) => `<option value="${idx}" ${idx === state.p4Idx ? "selected" : ""}>Texto ${idx + 1}</option>`).join("")}
              </select>

              <div class="form-check form-switch m-0 d-flex align-items-center gap-2 border rounded-pill px-2 py-1 bg-light">
                <input class="form-check-input m-0" type="checkbox" role="switch" id="p4ModeToggle" ${state.p4PracticeMode ? "checked" : ""} />
                <label class="form-check-label small fw-semibold text-nowrap" for="p4ModeToggle">
                  ${state.p4PracticeMode ? "Con opciones y pistas" : "Examen real"}
                </label>
              </div>
            </div>
          </div>

          <div class="reading-box mb-3">${readingHtml}</div>

          ${state.p4PracticeMode ? `
            <div class="card bg-light border mb-3">
              <div class="card-body p-3">
                <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                  <span class="small text-muted">Espacio activo: <strong class="text-pm" id="p4ActiveLabel">(${escapeHtml(state.p4ActiveBlank)})</strong></span>
                  <div class="d-flex gap-2">
                    <button type="button" class="btn btn-outline-secondary btn-sm" id="p4HintActiveBtn">💡 Pista (<span id="p4HintNum">${escapeHtml(state.p4ActiveBlank)}</span>)</button>
                    <button type="button" class="btn btn-outline-warning btn-sm" id="p4FlagActiveBtn">⚑ ${flagMap[state.p4ActiveBlank] ? "Quitar duda" : `Duda (${escapeHtml(state.p4ActiveBlank)})`}</button>
                  </div>
                </div>
                ${hintMap[state.p4ActiveBlank] ? `<div class="alert alert-secondary py-2 px-3 small mb-2">Pista (${escapeHtml(state.p4ActiveBlank)}): ${escapeHtml(cloze.hints[state.p4ActiveBlank])}</div>` : ""}
                <div class="d-flex flex-wrap gap-2">
                  ${cloze.wordBank.map((w) => `<button type="button" class="bank-chip" data-p4chip="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join("")}
                </div>
              </div>
            </div>
          ` : ""}

          <div class="d-flex flex-wrap gap-2">
            <button type="button" class="btn btn-pm" id="p4CheckBtn">Corregir Open Cloze</button>
            ${chkMap ? `<button type="button" class="btn btn-outline-warning" id="p4RetryErrBtn">Reintentar solo errores</button>` : ""}
            <button type="button" class="btn btn-outline-secondary" id="p4ResetBtn">Reiniciar</button>
          </div>

          ${chkMap ? `
            <div class="alert ${correctCount === keys.length ? "alert-success" : "alert-warning"} mt-3 mb-2 fw-bold">
              Resultado: ${correctCount} / ${keys.length} correctas
            </div>
            <div class="d-grid gap-2">
              ${keys.map((k) => {
                const ok = chkMap[k];
                return `
                  <div class="alert ${ok ? "alert-success" : "alert-danger"} py-2 px-3 mb-0 small">
                    <strong>(${k}) ${ok ? "✓" : "✗"}</strong> Tu respuesta: <em>${escapeHtml(ansMap[k] || "vacío")}</em> ·
                    Correcta: <strong>${escapeHtml(cloze.answers[k])}</strong> — ${escapeHtml(cloze.explanations[k])}
                  </div>
                `;
              }).join("")}
            </div>
          ` : ""}
        </div>
      </div>
    `;

    document.getElementById("p4ClozeSelect").addEventListener("change", (e) => {
      state.p4Idx = Number(e.target.value);
      state.p4ActiveBlank = "1";
      renderPart4();
    });

    document.getElementById("p4ModeToggle").addEventListener("change", (e) => {
      state.p4PracticeMode = e.target.checked;
      renderPart4();
    });

    el.querySelectorAll("[data-p4inp]").forEach((inp) => {
      inp.addEventListener("focus", () => {
        state.p4ActiveBlank = inp.dataset.p4inp;
        const lbl = document.getElementById("p4ActiveLabel");
        const hnum = document.getElementById("p4HintNum");
        if (lbl) lbl.textContent = `(${state.p4ActiveBlank})`;
        if (hnum) hnum.textContent = state.p4ActiveBlank;
      });
      inp.addEventListener("input", () => {
        if (!state.p4Answers[cloze.id]) state.p4Answers[cloze.id] = {};
        state.p4Answers[cloze.id][inp.dataset.p4inp] = inp.value;
      });
    });

    el.querySelectorAll("[data-p4chip]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!state.p4Answers[cloze.id]) state.p4Answers[cloze.id] = {};
        state.p4Answers[cloze.id][state.p4ActiveBlank] = b.dataset.p4chip;
        delete state.p4Checked[cloze.id];
        const nextEmpty = keys.find((k) => !state.p4Answers[cloze.id][k]);
        if (nextEmpty) state.p4ActiveBlank = nextEmpty;
        renderPart4();
      });
    });

    const hintBtn = document.getElementById("p4HintActiveBtn");
    if (hintBtn) {
      hintBtn.addEventListener("click", () => {
        if (!state.p4Hints[cloze.id]) state.p4Hints[cloze.id] = {};
        state.p4Hints[cloze.id][state.p4ActiveBlank] = !state.p4Hints[cloze.id][state.p4ActiveBlank];
        renderPart4();
      });
    }

    const flagBtn = document.getElementById("p4FlagActiveBtn");
    if (flagBtn) {
      flagBtn.addEventListener("click", () => {
        if (!state.p4Flags[cloze.id]) state.p4Flags[cloze.id] = {};
        state.p4Flags[cloze.id][state.p4ActiveBlank] = !state.p4Flags[cloze.id][state.p4ActiveBlank];
        renderPart4();
      });
    }

    document.getElementById("p4CheckBtn").addEventListener("click", () => {
      const res = {};
      let ok = 0;
      keys.forEach((k) => {
        const user = normalizeText(ansMap[k]);
        const validList = cloze.accept[k] || [cloze.answers[k]];
        const isOk = validList.some((a) => normalizeText(a) === user);
        res[k] = isOk;
        if (isOk) ok += 1;
      });
      state.p4Checked[cloze.id] = res;
      state.progress.scores[cloze.id] = `${ok}/${keys.length}`;
      saveProgress();
      renderPart4();
    });

    const retry = document.getElementById("p4RetryErrBtn");
    if (retry) {
      retry.addEventListener("click", () => {
        const prev = state.p4Checked[cloze.id] || {};
        Object.keys(prev).forEach((k) => { if (!prev[k]) delete state.p4Answers[cloze.id][k]; });
        delete state.p4Checked[cloze.id];
        state.p4ActiveBlank = keys.find((k) => !state.p4Answers[cloze.id][k]) || "1";
        renderPart4();
      });
    }

    document.getElementById("p4ResetBtn").addEventListener("click", () => {
      state.p4Answers[cloze.id] = {};
      state.p4Flags[cloze.id] = {};
      delete state.p4Checked[cloze.id];
      state.p4ActiveBlank = "1";
      renderPart4();
    });
  }

  // === INIT ===
  async function init() {
    syncDuoClass();
    initDictionarySearch();
    await loadProgress();
    renderCurrentView();
  }

  init();
})();
