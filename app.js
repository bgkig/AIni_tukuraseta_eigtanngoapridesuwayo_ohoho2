import { createApiClient } from "./local-api.js";

const PROGRESS_KEY = "eitango-adventure-progress-v1";

const app = document.querySelector("#app");
const apiClient = createApiClient();

const state = {
  loading: true,
  error: "",
  meta: null,
  stageIndex: 0,
  pendingStageIndex: 0,
  stageData: null,
  screen: "adventure",
  activeTab: "adventure",
  modalQuestId: null,
  questDetail: null,
  quiz: null,
  hideEnglish: false,
  hideJapanese: false,
  progress: loadProgress()
};

function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) {
      return {
        completedQuestIds: [],
        learnedUnitIds: [],
        answeredQuestions: 0,
        correctAnswers: 0,
        recentLearned: []
      };
    }
    const parsed = JSON.parse(raw);
    return {
      completedQuestIds: Array.isArray(parsed.completedQuestIds) ? parsed.completedQuestIds : [],
      learnedUnitIds: Array.isArray(parsed.learnedUnitIds) ? parsed.learnedUnitIds : [],
      answeredQuestions: Number.isFinite(parsed.answeredQuestions) ? parsed.answeredQuestions : 0,
      correctAnswers: Number.isFinite(parsed.correctAnswers) ? parsed.correctAnswers : 0,
      recentLearned: Array.isArray(parsed.recentLearned) ? parsed.recentLearned : []
    };
  } catch (_error) {
    return {
      completedQuestIds: [],
      learnedUnitIds: [],
      answeredQuestions: 0,
      correctAnswers: 0,
      recentLearned: []
    };
  }
}

function saveProgress() {
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(state.progress));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function api(path) {
  return apiClient(path);
}

function normalizeInput(value) {
  return String(value ?? "")
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function withBlankChip(sentence) {
  const safe = escapeHtml(sentence || "_____");
  return safe.replace("_____", '<span class="blank-chip">_____</span>');
}

function isQuestCompleted(questId) {
  return state.progress.completedQuestIds.includes(questId);
}

function countQuestLearnedUnits(quest) {
  const learned = new Set(state.progress.learnedUnitIds);
  return quest.units.reduce((count, unit) => (learned.has(unit.id) ? count + 1 : count), 0);
}

function stageLearnedCount() {
  if (!state.stageData) {
    return { learned: 0, total: 0 };
  }
  const total = state.stageData.quests.reduce((sum, quest) => sum + quest.totalUnits, 0);
  const learned = state.stageData.quests.reduce((sum, quest) => sum + countQuestLearnedUnits(quest), 0);
  return { learned, total };
}

function firstIncompleteQuestId(quests) {
  const pending = quests.find((quest) => !isQuestCompleted(quest.questId));
  if (pending) {
    return pending.questId;
  }
  return quests[quests.length - 1]?.questId ?? null;
}

function stageLabelFromIndex(index) {
  const value = 78 + index * 0.2;
  return `高校偏差値 ${value.toFixed(1)}`;
}

function formatInstruction(text) {
  return escapeHtml(text ?? "");
}

function renderStatusRow() {
  const answered = state.progress.answeredQuestions;
  const heartsBase = 5;
  const hearts = Math.max(1, heartsBase - Math.floor(answered / 600));
  const leaf = Math.floor(state.progress.learnedUnitIds.length / 100);
  const jewel = Math.floor(state.progress.correctAnswers / 40);

  return `
    <div class="status-row">
      <div class="resource-pill">
        <span class="resource-label"><i>🍃</i> ${leaf}</span>
      </div>
      <div class="resource-pill">
        <span class="resource-label"><i>🚀</i> ${state.progress.completedQuestIds.length}</span>
        <button class="plus-btn" type="button" data-action="noop">+</button>
      </div>
      <div class="resource-pill">
        <span class="resource-label"><i>❤️</i> ${hearts}</span>
        <button class="plus-btn" type="button" data-action="noop">+</button>
      </div>
    </div>
  `;
}

function renderAdventure() {
  const stage = state.stageData;
  if (!stage) {
    return '<div class="loading">ステージを読み込み中...</div>';
  }

  const { learned, total } = stageLearnedCount();
  const currentQuestId = firstIncompleteQuestId(stage.quests);
  const sliderValue = Math.max(
    0,
    Math.min(state.meta.stageCount - 1, state.pendingStageIndex ?? state.stageIndex)
  );
  const sliderLabel = stageLabelFromIndex(sliderValue);

  const questNodes = stage.quests
    .map((quest, index) => {
      const posClass = index === 0 ? "q1" : index === 1 ? "q2" : "q3";
      const completed = isQuestCompleted(quest.questId);
      const current = !completed && quest.questId === currentQuestId;
      const label = `クエスト${quest.indexInStage}`;
      return `
        <button
          type="button"
          class="quest-node ${posClass} ${completed ? "completed" : ""} ${current ? "current" : ""}"
          data-action="open-quest"
          data-quest-id="${quest.questId}"
        >
          <div class="quest-node-core">${completed ? "✓" : quest.indexInStage}</div>
          <span class="quest-node-label">${label}</span>
        </button>
      `;
    })
    .join("");

  const modalQuest = state.modalQuestId != null
    ? stage.quests.find((quest) => quest.questId === state.modalQuestId) ?? null
    : null;

  const modalHtml = modalQuest
    ? `
      <div class="quest-overlay" data-action="close-quest-modal">
        <div class="quest-popup" data-stop-propagation="true">
          <h3>${escapeHtml(modalQuest.title)}</h3>
          <p>覚えた単語数: ${countQuestLearnedUnits(modalQuest)}/${modalQuest.totalUnits}語</p>
          <button type="button" data-action="open-prep" data-quest-id="${modalQuest.questId}">プレイ</button>
        </div>
      </div>
    `
    : "";

  return `
    <div class="screen adventure-screen">
      <div class="top-safe"></div>
      ${renderStatusRow()}
      <main class="adventure-main">
        <section class="stage-controls">
          <div class="stage-select">
            <div class="stage-select-head">
              <span class="stage-label" data-stage-label>${escapeHtml(sliderLabel)}</span>
              <span class="stage-index" data-stage-index>ステージ ${sliderValue + 1}/${state.meta.stageCount}</span>
            </div>
            <div class="stage-slider-wrap">
              <button
                type="button"
                class="stage-step-btn"
                data-action="stage-step"
                data-delta="-1"
                aria-label="偏差値を一段階下げる"
                ${sliderValue <= 0 ? "disabled" : ""}
              >
                ◀
              </button>
              <input
                type="range"
                min="0"
                max="${state.meta.stageCount - 1}"
                step="1"
                value="${sliderValue}"
                class="stage-slider"
                data-action="stage-slider"
                aria-label="高校偏差値ステージ"
              />
              <button
                type="button"
                class="stage-step-btn"
                data-action="stage-step"
                data-delta="1"
                aria-label="偏差値を一段階上げる"
                ${sliderValue >= state.meta.stageCount - 1 ? "disabled" : ""}
              >
                ▶
              </button>
            </div>
            <div class="stage-slider-meta">
              <span>先頭</span>
              <span>末尾</span>
            </div>
          </div>
          <div class="stage-progress">
            <span class="resource-label">☑</span>
            <strong class="stage-progress-value">${learned}/${total}</strong>
          </div>
        </section>

        <section class="map-area">
          <div class="path-line"></div>
          <div class="path-dotline top"></div>
          <div class="path-dotline mid"></div>

          <div class="adventure-mascot" aria-hidden="true"></div>

          ${questNodes}

          <button type="button" class="quest-node book-node filler1" data-action="open-quest" data-quest-id="${currentQuestId ?? 0}">
            <div class="quest-node-core">📘</div>
          </button>
          <button type="button" class="quest-node filler2" data-action="open-quest" data-quest-id="${currentQuestId ?? 0}">
            <div class="quest-node-core">✓</div>
          </button>

          <div class="challenge-bear">
            <div class="bear-bubble">復習クエストに挑戦！</div>
            <div class="bear"></div>
            <div class="bear-trunk"></div>
          </div>

          <button type="button" class="settings-float" data-action="noop" aria-label="Settings">⚙</button>
          ${modalHtml}
        </section>
      </main>
      ${renderTabBar()}
    </div>
  `;
}

function renderPrepScreen() {
  const quest = state.questDetail;
  if (!quest) {
    return '<div class="loading">クエストを読み込み中...</div>';
  }

  const rows = quest.units
    .map((unit) => {
      const en = state.hideEnglish ? "•••••••" : escapeHtml(unit.en);
      const ja = state.hideJapanese ? "＊＊＊＊＊＊" : escapeHtml(unit.ja);
      const status = state.progress.learnedUnitIds.includes(unit.id) ? "学習済み" : "未学習";
      return `
        <li class="word-row">
          <button type="button" class="audio-btn" data-action="play-audio" data-audio-url="${escapeHtml(unit.wordAudioUrl)}" data-fallback-text="${escapeHtml(unit.en)}">🔊</button>
          <div class="word-info">
            <strong>${en}</strong>
            <span>${ja}</span>
          </div>
          <span class="word-status">${status}</span>
        </li>
      `;
    })
    .join("");

  return `
    <div class="screen prep-screen">
      <div class="top-safe"></div>
      <div class="prep-head-dark">
        ${renderStatusRow()}
      </div>
      <section class="prep-main-card">
        <header class="prep-main-head">
          ${escapeHtml(quest.stageLabel)} (${escapeHtml(quest.title)})
        </header>
        <div class="prep-options">
          <label class="radio-like">
            <input type="checkbox" data-action="toggle-hide-en" ${state.hideEnglish ? "checked" : ""}/>
            英語を隠す
          </label>
          <label class="radio-like">
            <input type="checkbox" data-action="toggle-hide-ja" ${state.hideJapanese ? "checked" : ""}/>
            和訳を隠す
          </label>
          <button type="button" class="audio-all-btn" data-action="play-all-words">▶ 再生</button>
        </div>
        <ul class="word-list">${rows}</ul>
      </section>

      <footer class="prep-controls">
        <button type="button" class="back-btn" data-action="back-to-adventure">↩</button>
        <button type="button" class="start-btn" data-action="start-quiz" data-quest-id="${quest.questId}">スタート</button>
      </footer>
    </div>
  `;
}

function renderChoiceButtons(question) {
  const quiz = state.quiz;
  const answered = quiz.showResult;
  return `
    <div class="quiz-options">
      ${question.options
        .map((option) => {
          const selected = quiz.selectedAnswer === option;
          const isCorrect = option === question.answer;
          const cls = [
            "option-btn",
            selected ? "selected" : "",
            answered && isCorrect ? "correct" : "",
            answered && selected && !isCorrect ? "wrong" : ""
          ]
            .filter(Boolean)
            .join(" ");
          return `<button type="button" class="${cls}" data-action="answer-choice" data-value="${escapeHtml(option)}">${escapeHtml(option)}</button>`;
        })
        .join("")}
    </div>
  `;
}

function renderImageOptions(question) {
  const quiz = state.quiz;
  return `
    <div class="image-grid">
      ${question.options
        .map((option) => {
          const selected = quiz.selectedAnswer === option.id;
          const isCorrect = option.id === question.answer;
          const cls = [
            "image-card",
            selected ? "selected" : "",
            quiz.showResult && isCorrect ? "correct" : "",
            quiz.showResult && selected && !isCorrect ? "wrong" : ""
          ]
            .filter(Boolean)
            .join(" ");

          const image = option.imageUrl
            ? `<img loading="lazy" src="${escapeHtml(option.imageUrl)}" alt="${escapeHtml(option.label)}" />`
            : '<div class="image-placeholder"></div>';

          return `
            <button type="button" class="${cls}" data-action="answer-image" data-value="${escapeHtml(option.id)}">
              ${image}
              <span>${escapeHtml(option.label)}</span>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderTypingPanel(question) {
  const quiz = state.quiz;
  const typed = quiz.typingValue ?? "";
  const canSubmit = normalizeInput(typed).length > 0;

  return `
    <div class="typing-panel">
      <button type="button" class="speaker-main" data-action="play-audio" data-audio-url="${escapeHtml(question.promptAudioUrl)}" data-fallback-text="${escapeHtml(question.answer)}">🔊</button>
      <div class="sentence-box">
        <p class="cloze-sentence">${withBlankChip(question.clozeSentence)}</p>
        <p class="jp-translation">和訳: ${escapeHtml(question.translation || "（和訳なし）")}</p>
      </div>
      <button type="button" class="submit-large ${canSubmit ? "active" : ""}" data-action="submit-typing">送信</button>
      <div class="typing-row">
        <input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="${escapeHtml(typed)}" data-action="typing-input" />
        <button type="button" class="typing-check" data-action="submit-typing">✓</button>
        <button type="button" class="typing-clear" data-action="clear-typing">✕</button>
      </div>
    </div>
  `;
}

function renderResultPanel(question) {
  if (!state.quiz?.showResult) {
    return "";
  }

  const correct = state.quiz.lastCorrect;
  const answerLine = correct ? "" : `<div class="jp-translation">正解: ${escapeHtml(question.answer)}</div>`;
  return `
    <div class="result-panel">
      <div class="result-status">${correct ? "☑ 正解！" : "✕ 不正解"}</div>
      ${answerLine}
      <button type="button" class="next-btn" data-action="next-question">つぎへ</button>
    </div>
  `;
}

function renderQuizScreen() {
  const quiz = state.quiz;
  if (!quiz) {
    return '<div class="loading">クイズを準備中...</div>';
  }

  const question = quiz.questions[quiz.currentIndex];
  if (!question) {
    return '<div class="loading">問題を読み込み中...</div>';
  }

  const progress = Math.round((quiz.currentIndex / quiz.questions.length) * 100);
  const lives = Math.max(0, quiz.lives);

  let bodyHtml = "";
  if (question.type === "en_ja" || question.type === "ja_en") {
    bodyHtml = `
      <div class="prompt-wrap">
        <div class="prompt-with-audio">
          <button type="button" class="audio-btn" data-action="play-audio" data-audio-url="${escapeHtml(question.promptAudioUrl)}" data-fallback-text="${escapeHtml(question.unitEn)}">🔊</button>
          <h2 class="word-prompt">${escapeHtml(question.promptText)}</h2>
          ${question.type === "en_ja" ? '<span class="translation-pill">和訳</span>' : ""}
        </div>
      </div>
      ${renderChoiceButtons(question)}
    `;
  } else if (question.type === "image") {
    bodyHtml = `
      <div class="prompt-wrap">
        <div class="prompt-with-audio">
          <button type="button" class="audio-btn" data-action="play-audio" data-audio-url="${escapeHtml(question.promptAudioUrl)}" data-fallback-text="${escapeHtml(question.unitEn)}">🔊</button>
          <h2 class="word-prompt">${escapeHtml(question.promptText)}</h2>
        </div>
      </div>
      ${renderImageOptions(question)}
    `;
  } else if (question.type === "typing") {
    bodyHtml = renderTypingPanel(question);
  } else if (question.type === "cloze_choice") {
    bodyHtml = `
      <div class="prompt-wrap">
        <div class="sentence-box">
          <p class="cloze-sentence">${withBlankChip(question.clozeSentence)}</p>
          <p class="jp-translation">和訳: ${escapeHtml(question.translation || "（和訳なし）")}</p>
        </div>
      </div>
      ${renderChoiceButtons(question)}
    `;
  }

  return `
    <div class="screen quiz-screen">
      <div class="quiz-top">
        <button type="button" class="icon-btn" data-action="quit-quiz">✕</button>
        <div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div>
        <div class="life-count">❤️ ${lives}</div>
      </div>

      <div class="speech-row">
        <div class="mini-mascot"></div>
        <div class="speech-bubble">${formatInstruction(question.instruction)}</div>
        <button type="button" class="settings-round" data-action="noop">⚙</button>
      </div>

      ${bodyHtml}
      ${renderResultPanel(question)}
      <div class="quiz-foot-spacer"></div>
    </div>
  `;
}

function renderMyPage() {
  const learnedCount = state.progress.learnedUnitIds.length;
  const questCount = state.progress.completedQuestIds.length;
  const accuracy = state.progress.answeredQuestions
    ? Math.round((state.progress.correctAnswers / state.progress.answeredQuestions) * 100)
    : 0;
  const allProgress = state.meta ? Math.round((learnedCount / state.meta.unitCount) * 1000) / 10 : 0;

  const recent = state.progress.recentLearned.slice(0, 15);

  return `
    <div class="screen summary-screen">
      <h2 class="summary-title">マイページ</h2>
      <div class="stat-grid">
        <article class="stat-card">
          <h4>学習済み語義</h4>
          <p>${learnedCount.toLocaleString()}</p>
        </article>
        <article class="stat-card">
          <h4>完了クエスト</h4>
          <p>${questCount.toLocaleString()}</p>
        </article>
        <article class="stat-card">
          <h4>正答率</h4>
          <p>${accuracy}%</p>
        </article>
        <article class="stat-card">
          <h4>全体進捗</h4>
          <p>${allProgress}%</p>
        </article>
      </div>
      <article class="recent-card">
        <h4>最近覚えた単語</h4>
        <ul class="recent-list">
          ${
            recent.length
              ? recent
                  .map(
                    (item) => `
                  <li>
                    <strong>${escapeHtml(item.en)}</strong>
                    <span>${escapeHtml(item.ja)}</span>
                  </li>
                `
                  )
                  .join("")
              : "<li><span>まだ学習記録がありません。</span></li>"
          }
        </ul>
      </article>
      ${renderTabBar()}
    </div>
  `;
}

function renderTabBar() {
  return `
    <nav class="tab-bar">
      <button type="button" class="tab-item ${state.activeTab === "adventure" ? "active" : ""}" data-action="switch-tab" data-tab="adventure">
        <i>🗺</i>
        <span>冒険</span>
      </button>
      <button type="button" class="tab-item ${state.activeTab === "mypage" ? "active" : ""}" data-action="switch-tab" data-tab="mypage">
        <i>👤</i>
        <span>マイページ</span>
      </button>
    </nav>
  `;
}

function render() {
  if (state.loading) {
    app.innerHTML = '<div class="mobile-shell"><div class="loading">データを読み込み中です...</div></div>';
    return;
  }
  if (state.error) {
    app.innerHTML = `<div class="mobile-shell"><div class="error-box">${escapeHtml(state.error)}</div></div>`;
    return;
  }

  let content = "";
  if (state.activeTab === "mypage" && state.screen !== "quiz" && state.screen !== "prep") {
    content = renderMyPage();
  } else if (state.screen === "prep") {
    content = renderPrepScreen();
  } else if (state.screen === "quiz") {
    content = renderQuizScreen();
  } else {
    content = renderAdventure();
  }

  app.innerHTML = `<div class="mobile-shell">${content}</div>`;
}

async function loadStage(index) {
  const bounded = Math.max(0, Math.min(index, state.meta.stageCount - 1));
  state.stageIndex = bounded;
  state.pendingStageIndex = bounded;
  state.stageData = await api(`/api/stages/${bounded}`);
}

function previewStage(index) {
  if (!state.meta) {
    return;
  }

  const bounded = Math.max(0, Math.min(index, state.meta.stageCount - 1));
  state.pendingStageIndex = bounded;

  const sliderEl = app.querySelector('input[data-action="stage-slider"]');
  if (sliderEl instanceof HTMLInputElement) {
    sliderEl.value = String(bounded);
  }

  const labelEl = app.querySelector("[data-stage-label]");
  if (labelEl) {
    labelEl.textContent = stageLabelFromIndex(bounded);
  }
  const indexEl = app.querySelector("[data-stage-index]");
  if (indexEl) {
    indexEl.textContent = `ステージ ${bounded + 1}/${state.meta.stageCount}`;
  }
}

async function applyStageSelection(index) {
  if (!state.meta) {
    return;
  }

  const bounded = Math.max(0, Math.min(index, state.meta.stageCount - 1));
  if (bounded === state.stageIndex) {
    previewStage(bounded);
    return;
  }

  state.loading = true;
  render();
  await loadStage(bounded);
  state.loading = false;
  state.screen = "adventure";
  state.modalQuestId = null;
  state.activeTab = "adventure";
  render();
}

async function openQuestDetail(questId) {
  state.questDetail = await api(`/api/quests/${questId}`);
  state.screen = "prep";
  state.activeTab = "adventure";
  state.modalQuestId = null;
}

async function startQuiz(questId) {
  const payload = await api(`/api/quests/${questId}/quiz`);
  state.quiz = {
    quest: payload.quest,
    questions: payload.questions,
    currentIndex: 0,
    lives: 5,
    showResult: false,
    selectedAnswer: null,
    typingValue: "",
    lastCorrect: false
  };
  state.screen = "quiz";
}

function playAudio(url, fallbackText) {
  const audioUrl = String(url || "").trim();
  if (audioUrl) {
    const audio = new Audio(audioUrl);
    audio.play().catch(() => {
      if (fallbackText) {
        speakText(fallbackText);
      }
    });
    return;
  }
  if (fallbackText) {
    speakText(fallbackText);
  }
}

function speakText(text) {
  if (!("speechSynthesis" in window)) {
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

function updateQuizResult(correct, selectedAnswer) {
  const quiz = state.quiz;
  const question = quiz.questions[quiz.currentIndex];
  if (!quiz || !question || quiz.showResult) {
    return;
  }

  quiz.showResult = true;
  quiz.selectedAnswer = selectedAnswer;
  quiz.lastCorrect = correct;
  state.progress.answeredQuestions += 1;
  if (correct) {
    state.progress.correctAnswers += 1;
  } else {
    quiz.lives -= 1;
  }
  saveProgress();
}

function finishQuiz() {
  const quiz = state.quiz;
  const quest = quiz.quest;
  if (!state.progress.completedQuestIds.includes(quest.questId)) {
    state.progress.completedQuestIds.push(quest.questId);
  }

  const learnedSet = new Set(state.progress.learnedUnitIds);
  for (const unit of quest.units) {
    learnedSet.add(unit.id);
    state.progress.recentLearned.unshift({
      id: unit.id,
      en: unit.en,
      ja: unit.ja
    });
  }
  state.progress.learnedUnitIds = [...learnedSet];
  state.progress.recentLearned = state.progress.recentLearned
    .filter((item, index, arr) => arr.findIndex((e) => e.id === item.id) === index)
    .slice(0, 30);
  saveProgress();

  state.quiz = null;
  state.screen = "adventure";
  state.activeTab = "adventure";
  state.modalQuestId = null;
}

async function onClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) {
    return;
  }

  const action = target.dataset.action;

  if (action === "noop") {
    return;
  }

  if (action === "close-quest-modal") {
    if (event.target.closest('[data-stop-propagation="true"]')) {
      return;
    }
    state.modalQuestId = null;
    render();
    return;
  }

  if (target.dataset.stopPropagation === "true") {
    return;
  }

  if (action === "switch-tab") {
    state.activeTab = target.dataset.tab;
    if (state.activeTab === "mypage") {
      state.screen = "mypage";
      state.modalQuestId = null;
    } else {
      state.screen = "adventure";
    }
    render();
    return;
  }

  if (action === "stage-step") {
    if (!state.meta) {
      return;
    }
    const delta = Number.parseInt(target.dataset.delta ?? "0", 10);
    if (!Number.isFinite(delta) || delta === 0) {
      return;
    }

    const base = Number.isFinite(state.pendingStageIndex) ? state.pendingStageIndex : state.stageIndex;
    const next = Math.max(0, Math.min(base + delta, state.meta.stageCount - 1));
    try {
      await applyStageSelection(next);
    } catch (_error) {
      state.loading = false;
      state.error = "ステージ読み込みに失敗しました。";
      render();
    }
    return;
  }

  if (action === "open-quest") {
    const questId = Number.parseInt(target.dataset.questId, 10);
    if (Number.isFinite(questId)) {
      state.modalQuestId = questId;
      state.activeTab = "adventure";
      state.screen = "adventure";
      render();
    }
    return;
  }

  if (action === "open-prep") {
    const questId = Number.parseInt(target.dataset.questId, 10);
    if (!Number.isFinite(questId)) {
      return;
    }
    try {
      state.loading = true;
      render();
      await openQuestDetail(questId);
      state.loading = false;
      render();
    } catch (_error) {
      state.loading = false;
      state.error = "クエストの読み込みに失敗しました。";
      render();
    }
    return;
  }

  if (action === "toggle-hide-en") {
    state.hideEnglish = !state.hideEnglish;
    render();
    return;
  }

  if (action === "toggle-hide-ja") {
    state.hideJapanese = !state.hideJapanese;
    render();
    return;
  }

  if (action === "play-audio") {
    playAudio(target.dataset.audioUrl, target.dataset.fallbackText);
    return;
  }

  if (action === "play-all-words") {
    if (!state.questDetail) {
      return;
    }
    for (const unit of state.questDetail.units) {
      playAudio(unit.wordAudioUrl, unit.en);
      // Small delay by queued speech-like behavior.
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    return;
  }

  if (action === "back-to-adventure") {
    state.screen = "adventure";
    state.activeTab = "adventure";
    state.modalQuestId = null;
    render();
    return;
  }

  if (action === "start-quiz") {
    const questId = Number.parseInt(target.dataset.questId, 10);
    if (!Number.isFinite(questId)) {
      return;
    }
    try {
      state.loading = true;
      render();
      await startQuiz(questId);
      state.loading = false;
      render();
    } catch (_error) {
      state.loading = false;
      state.error = "クイズの生成に失敗しました。";
      render();
    }
    return;
  }

  if (action === "quit-quiz") {
    state.quiz = null;
    state.screen = "prep";
    render();
    return;
  }

  if (action === "answer-choice") {
    if (!state.quiz || state.quiz.showResult) {
      return;
    }
    const question = state.quiz.questions[state.quiz.currentIndex];
    const value = target.dataset.value ?? "";
    updateQuizResult(value === question.answer, value);
    render();
    return;
  }

  if (action === "answer-image") {
    if (!state.quiz || state.quiz.showResult) {
      return;
    }
    const question = state.quiz.questions[state.quiz.currentIndex];
    const value = target.dataset.value ?? "";
    updateQuizResult(value === question.answer, value);
    render();
    return;
  }

  if (action === "submit-typing") {
    if (!state.quiz || state.quiz.showResult) {
      return;
    }
    const question = state.quiz.questions[state.quiz.currentIndex];
    const typed = normalizeInput(state.quiz.typingValue);
    if (!typed) {
      return;
    }
    const answer = normalizeInput(question.answer);
    updateQuizResult(typed === answer, state.quiz.typingValue);
    render();
    return;
  }

  if (action === "clear-typing") {
    if (!state.quiz) {
      return;
    }
    state.quiz.typingValue = "";
    render();
    return;
  }

  if (action === "next-question") {
    if (!state.quiz) {
      return;
    }
    if (state.quiz.currentIndex >= state.quiz.questions.length - 1) {
      finishQuiz();
      await loadStage(state.stageIndex);
      render();
      return;
    }

    state.quiz.currentIndex += 1;
    state.quiz.showResult = false;
    state.quiz.selectedAnswer = null;
    state.quiz.typingValue = "";
    state.quiz.lastCorrect = false;
    render();
    return;
  }
}

function onInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }

  if (target.dataset.action === "typing-input" && state.quiz) {
    state.quiz.typingValue = target.value;
    return;
  }

  if (target.dataset.action === "stage-slider" && state.meta) {
    const next = Number.parseInt(target.value, 10);
    if (!Number.isFinite(next)) {
      return;
    }
    previewStage(next);
  }
}

async function onChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }
  if (target.dataset.action !== "stage-slider" || !state.meta) {
    return;
  }

  const next = Number.parseInt(target.value, 10);
  if (!Number.isFinite(next)) {
    return;
  }

  try {
    await applyStageSelection(next);
  } catch (_error) {
    state.loading = false;
    state.error = "ステージ読み込みに失敗しました。";
    render();
  }
}

async function bootstrap() {
  try {
    render();
    state.meta = await api("/api/meta");

    const suggestedStage = Math.min(
      Math.floor(state.progress.completedQuestIds.length / state.meta.stageQuestCount),
      state.meta.stageCount - 1
    );
    state.stageIndex = Math.max(0, suggestedStage);
    await loadStage(state.stageIndex);

    state.loading = false;
    render();
  } catch (_error) {
    state.loading = false;
    state.error = "初期化に失敗しました。`node server.mjs`でサーバーを起動してから再読み込みしてください。";
    render();
  }
}

app.addEventListener("click", (event) => {
  onClick(event).catch(() => {
    state.error = "操作中にエラーが発生しました。";
    state.loading = false;
    render();
  });
});
app.addEventListener("input", onInput);
app.addEventListener("change", (event) => {
  onChange(event).catch(() => {
    state.error = "ステージ変更に失敗しました。";
    state.loading = false;
    render();
  });
});

bootstrap();
