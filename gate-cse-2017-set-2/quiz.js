(() => {
  "use strict";
  const accountSync = window.QuizCloudSync && !window.QuizCloudSync.browserOnly;
  const stateStorage = () => window.QuizCloudSync?.storage || localStorage;

  const byId = (id) => document.getElementById(id);
  const data = window.QUIZ_DATA;
  const practiceMode = window.location && new URL(window.location.href).searchParams.get("mode") === "practice";
  const sessionId = practiceMode ? `${data?.id}:practice` : data?.id;
  const sessionTitle = practiceMode ? `${data?.title} — Timed practice` : data?.title;
  const attemptFile = practiceMode ? "practice-attempt.json" : "attempt.json";
  const cacheMessage = practiceMode ? "Your answers and checks are saved in this browser until you finish practice." : "Progress is cached in this browser until Submit.";
  const checkedQuestions = new Set();
  const outcomeLabels = { correct: "Correct", incorrect: "Incorrect", unanswered: "Unanswered", awarded: "Marks to all", blocked: "Not evaluated", excluded: "Out of syllabus" };
  const answers = Object.create(null);
  const reviewFlags = new Set();
  const reportReviewFlags = new Set();
  const outOfSyllabus = new Set();
  const reportOutOfSyllabus = new Set();
  let results = [], submittedAt = "", updatedAt = "", signature = "", storageKey = "";
  let storageAvailable = false;
  let serverBusy = false, reviewState = null, hasSavedAttempt = false, reviewCheck = 0;
  const timerPresets = [180, 150, 120, 90, 60, 30];
  let timerMinutes = 180, timerRemainingMs = 180 * 60000, timerEndsAt = null, timerInterval = null;
  let currentQuestionIndex = 0, currentQuestionFrame = false, currentQuestionInteraction = null;
  let roughNotebook = null;
  let questionAnnotations = null;
  let numericKeypadOpen = false;

  function setupRoughWork() {
    const toggle = byId("rough-work-toggle"), panel = byId("rough-work-panel");
    const shell = document.querySelector(".quiz-shell");
    roughNotebook = window.RoughWorkNotebook?.create({ quizId: sessionId, questions: data.questions }) || null;
    function setOpen(open) {
      panel.hidden = !open;
      shell.classList.toggle("rough-work-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      toggle.title = open ? "Close rough work" : "Open rough work";
      if (open) {
        const question = data.questions[currentQuestionIndex];
        roughNotebook?.show(question.id, questionLabel(question));
        if (window.matchMedia("(max-width: 900px)").matches) panel.scrollIntoView({ block: "start" });
        byId("rough-work-surface").focus({ preventScroll: true });
      } else { roughNotebook?.hide(); toggle.focus({ preventScroll: true }); }
    }
    toggle.hidden = false;
    toggle.addEventListener("click", () => setOpen(panel.hidden));
    byId("rough-work-close").addEventListener("click", () => setOpen(false));
    panel.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) { event.preventDefault(); setOpen(false); }
    });
  }

  function renderCarouselControls() {
    updateNumericKeypads();
    byId("question-carousel").hidden = Boolean(submittedAt) || !data.questions.length;
    const question = data.questions[currentQuestionIndex];
    if (!question) return;
    const last = currentQuestionIndex === data.questions.length - 1;
    byId("carousel-position").textContent = `${questionLabel(question)} · ${currentQuestionIndex + 1} of ${data.questions.length}`;
    byId("previous-question").disabled = serverBusy || currentQuestionIndex === 0;
    byId("next-question").disabled = serverBusy || last;
    const nextLabel = last ? "Last question" : Object.hasOwn(answers, question.id) ? "Next question" : "Skip question";
    byId("next-question").textContent = last ? "Last question" : Object.hasOwn(answers, question.id) ? "Next →" : "Skip →";
    byId("next-question").setAttribute("aria-label", nextLabel);
    byId("next-question").title = nextLabel;
  }
  function setCurrentQuestion(index, persist = false) {
    if (!Number.isInteger(index) || index < 0 || index >= data.questions.length) return;
    const changed = currentQuestionIndex !== index;
    currentQuestionIndex = index;
    data.questions.forEach((question, number) => {
      byId(`nav-question-${number}`)?.setAttribute("aria-current", number === index ? "location" : "false");
      const card = byId(`question-card-${number}`);
      if (card && !submittedAt) card.hidden = number !== index;
    });
    renderCarouselControls();
    if (!byId("rough-work-panel").hidden) roughNotebook?.show(data.questions[index].id, questionLabel(data.questions[index]));
    questionAnnotations?.setCurrent(data.questions[index].id, questionLabel(data.questions[index]));
    if (persist && changed && !submittedAt && !reviewState) save();
  }
  function questionTarget(index) {
    return byId(`${submittedAt ? "result" : "question"}-card-${index}`);
  }
  function noteCurrentQuestion(index) {
    setCurrentQuestion(index);
    currentQuestionInteraction = { index, scrollY: window.scrollY ?? 0 };
  }
  function jumpToQuestion(index) {
    if (!Number.isInteger(index) || index < 0 || index >= data.questions.length) return;
    setCurrentQuestion(index, true);
    const target = questionTarget(index);
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
    noteCurrentQuestion(index);
  }
  function moveQuestion(direction) {
    if (!serverBusy && !submittedAt && !reviewState) jumpToQuestion(currentQuestionIndex + direction);
  }
  function setupKeyboardShortcuts() {
    document.addEventListener("keydown", event => {
      const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      const optionKey = /^[a-d]$/i.test(event.key || "") ? event.key.toUpperCase() : null;
      const flagKey = /^[mo]$/i.test(event.key || "") ? event.key.toUpperCase() : null;
      if ((!direction && !optionKey && !flagKey) || event.defaultPrevented || event.isComposing ||
          event.ctrlKey || event.metaKey || event.altKey || (direction && event.shiftKey) ||
          serverBusy || submittedAt || reviewState || byId("quiz-form").hidden) return;
      const target = event.target, card = questionTarget(currentQuestionIndex);
      if (!card || card.hidden || target?.isContentEditable ||
          target?.closest?.('textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="slider"], [role="spinbutton"], #rough-work-panel, #shared-calculator-panel, #screen-annotation-toolbar, #cloud-account, .question-annotation-canvas, .numeric-keypad, .numeric-keypad-toggle') ||
          questionAnnotations?.isDrawing() ||
          window.getSelection?.()?.isCollapsed === false) return;
      const control = target?.closest?.("input");
      const numericFlag = flagKey && questionType(data.questions[currentQuestionIndex]) === "nat" && control?.matches?.(".numeric-answer");
      if (control && (direction || control.closest?.(".question-card") !== card ||
          (!["radio", "checkbox"].includes(control.type) && !numericFlag))) return;
      if (event.repeat) {
        if (numericFlag) event.preventDefault();
        return;
      }
      if (direction) {
        const image = target?.closest?.(".image-link");
        if (image && image.scrollWidth > image.clientWidth) return;
        const next = currentQuestionIndex + direction;
        if (next < 0 || next >= data.questions.length) return;
        event.preventDefault();
        moveQuestion(direction);
        return;
      }
      if (flagKey) {
        const button = byId(`${flagKey === "M" ? "mark-review" : "out-of-syllabus"}-${currentQuestionIndex}`);
        if (!button || button.disabled) return;
        event.preventDefault();
        button.click();
        return;
      }
      const question = data.questions[currentQuestionIndex];
      if (!["mcq", "msq"].includes(questionType(question))) return;
      const option = question.options.find(item => item.id.toUpperCase() === optionKey);
      const input = option && Array.from(card.querySelectorAll("input")).find(item => item.value === option.id);
      if (!input || input.disabled) return;
      event.preventDefault();
      input.click();
    });
  }
  function updateCurrentQuestionFromViewport() {
    if (!submittedAt) return;
    const height = window.innerHeight;
    if (!Number.isFinite(height) || height <= 0) return;
    const first = questionTarget(0);
    if (!first?.getBoundingClientRect) return;
    const timer = byId("quiz-timer"), timerRect = !timer.hidden && timer.getBoundingClientRect?.();
    const scrollMargin = parseFloat(window.getComputedStyle?.(first).scrollMarginTop) || 0;
    const line = Math.min(height - 1, Math.max(16, scrollMargin + 1, timerRect && timerRect.top < height && timerRect.bottom > 0 ? timerRect.bottom + 16 : 0));
    if (currentQuestionInteraction) {
      const target = questionTarget(currentQuestionInteraction.index), rect = target?.getBoundingClientRect?.();
      if (currentQuestionInteraction.scrollY === (window.scrollY ?? 0) && rect && rect.bottom > line && rect.top < height) {
        setCurrentQuestion(currentQuestionInteraction.index);
        return;
      }
      currentQuestionInteraction = null;
    }
    let index = -1, distance = Infinity;
    data.questions.forEach((question, number) => {
      const rect = questionTarget(number)?.getBoundingClientRect?.();
      if (!rect || rect.bottom <= line || rect.top >= height) return;
      const nextDistance = Math.max(0, rect.top - line);
      if (nextDistance < distance) { index = number; distance = nextDistance; }
    });
    if (index >= 0) setCurrentQuestion(index);
  }
  function scheduleCurrentQuestion() {
    if (!submittedAt) return;
    if (currentQuestionFrame) return;
    currentQuestionFrame = true;
    const update = () => { currentQuestionFrame = false; updateCurrentQuestionFromViewport(); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(update);
    else update();
  }
  function setupCurrentQuestion() {
    const trackInteraction = (event) => {
      const card = event.target.closest?.(".question-card, .result-card");
      const match = card?.id.match(/^(question|result)-card-(\d+)$/);
      if (match && match[1] === (submittedAt ? "result" : "question")) {
        const index = Number(match[2]);
        if (submittedAt || !card.hidden) noteCurrentQuestion(index);
      }
    };
    document.addEventListener("focusin", trackInteraction);
    document.addEventListener("pointerdown", trackInteraction);
    document.addEventListener("load", scheduleCurrentQuestion, true);
    window.addEventListener("scroll", scheduleCurrentQuestion, { passive: true });
    window.addEventListener("resize", scheduleCurrentQuestion);
    window.addEventListener("pageshow", scheduleCurrentQuestion);
  }

  function timerSnapshot() {
    return { durationMinutes: timerMinutes, remainingMs: timerEndsAt === null ? timerRemainingMs : Math.max(0, Math.min(timerMinutes * 60000, timerEndsAt - Date.now())), endsAt: timerEndsAt };
  }
  function restoreTimer(saved) {
    if (!saved || typeof saved !== "object" || Array.isArray(saved) || !timerPresets.includes(saved.durationMinutes) ||
        !Number.isSafeInteger(saved.remainingMs) || saved.remainingMs < 0 || saved.remainingMs > saved.durationMinutes * 60000 ||
        !(saved.endsAt === null || (Number.isSafeInteger(saved.endsAt) && saved.endsAt > 0 && saved.endsAt - Date.now() <= saved.durationMinutes * 60000))) return;
    timerMinutes = saved.durationMinutes;
    timerRemainingMs = saved.remainingMs;
    timerEndsAt = saved.endsAt;
  }
  function renderTimer() {
    const remaining = timerSnapshot().remainingMs;
    if (timerEndsAt !== null && remaining === 0) {
      timerRemainingMs = 0;
      timerEndsAt = null;
      if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
    }
    const seconds = Math.ceil(remaining / 1000);
    byId("timer-display").textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
    byId("timer-duration").value = String(timerMinutes);
    byId("timer-start").disabled = timerEndsAt !== null || remaining === 0;
    byId("timer-pause").disabled = timerEndsAt === null;
    const expired = practiceMode ? "Time is up. Finish practice when ready." : "Time is up. Submit when ready.";
    const message = remaining === 0 ? expired : timerEndsAt !== null ? "Running" : remaining === timerMinutes * 60000 ? "Ready" : "Paused";
    if (byId("timer-status").textContent !== message) byId("timer-status").textContent = message;
    byId("quiz-timer").classList.toggle("timer-expired", remaining === 0);
  }
  function startTimer() {
    if (submittedAt || timerEndsAt !== null || timerRemainingMs <= 0) return;
    timerEndsAt = Date.now() + timerRemainingMs;
    timerInterval = setInterval(renderTimer, 250);
    renderTimer();
    save();
  }
  function pauseTimer() {
    if (submittedAt || timerEndsAt === null) return;
    timerRemainingMs = timerSnapshot().remainingMs;
    timerEndsAt = null;
    if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
    renderTimer();
    save();
  }
  function resetTimer(persist = true) {
    if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
    timerEndsAt = null;
    timerRemainingMs = timerMinutes * 60000;
    renderTimer();
    if (persist) save();
  }
  function setupTimer() {
    byId("quiz-timer").hidden = false;
    byId("timer-duration").addEventListener("change", () => {
      const selected = Number(byId("timer-duration").value);
      if (submittedAt || !timerPresets.includes(selected)) { renderTimer(); return; }
      timerMinutes = selected;
      resetTimer();
    });
    byId("timer-start").addEventListener("click", startTimer);
    byId("timer-pause").addEventListener("click", pauseTimer);
    byId("timer-reset").addEventListener("click", () => { if (!submittedAt) resetTimer(); });
    renderTimer();
    if (timerEndsAt !== null) timerInterval = setInterval(renderTimer, 250);
  }

  function element(tag, className = "", text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function status(message, error = false) {
    byId("status-message").textContent = message;
    byId("status-message").classList.toggle("error", error);
    byId("status-message").hidden = !message;
    byId("progress-panel").hidden = !message && byId("test-progress").hidden;
  }
  const questionType = (question) => question.type || "mcq";
  const questionLabel = (question) => question.displayLabel || question.id;
  const number = (value) => Number(value.toFixed(4)).toLocaleString(undefined, { maximumFractionDigits: 4 });
  const marks = (question) => ({ correct: question.marks ?? data.scoring?.correct ?? 1, incorrect: question.incorrectMarks ?? data.scoring?.incorrect ?? 0 });
  const penaltyFractions = new Map([[1 / 4, "1/4"], [1 / 2, "1/2"], [1 / 3, "1/3"], [2 / 3, "2/3"]]);
  function negativeMarksText(question) {
    const penalty = question.marksToAll ? 0 : -marks(question).incorrect;
    return penalty === 0 ? "No negative marking" : `Negative marks: ${penaltyFractions.get(penalty) ?? number(penalty)}`;
  }
  const activeExclusions = () => submittedAt ? reportOutOfSyllabus : outOfSyllabus;
  const percentageText = (percentage) => percentage === null ? "Percentage unavailable" : `${number(percentage)}%`;
  const imagesOf = (item) => [...(item.image ? [{ src: item.image, alt: item.imageAlt, page: item.sourcePage }] : []), ...(item.images || [])];

  function numericValue(raw) {
    if (typeof raw !== "string" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim())) return null;
    return Number.isFinite(Number(raw.trim())) ? Number(raw.trim()) : null;
  }
  function correctAnswerText(question) {
    if (question.marksToAll) return "MTA — marks to all";
    if (questionType(question) === "nat") return question.correctRanges.map(({ min, max }) => min === max ? String(min) : `${min} to ${max} (inclusive)`).join(" OR ");
    if (questionType(question) === "msq") return (question.acceptedAnswerSets || [question.correctAnswers]).map(set => set.join(" + ")).join(" OR ");
    return (question.acceptedAnswers || [question.correctAnswer]).join(" OR ");
  }
  function validate() {
    if (!data || typeof data.id !== "string" || !data.id.trim() || typeof data.title !== "string" || !Array.isArray(data.questions)) throw new Error("The quiz data is incomplete.");
    const ids = new Set();
    for (const question of data.questions) {
      if (!question || typeof question.id !== "string" || !question.id.trim() || ids.has(question.id)) throw new Error("Question IDs must be unique.");
      ids.add(question.id);
      if (typeof question.text !== "string" || (!question.text.trim() && !imagesOf(question).length)) throw new Error(`${question.id} is missing its original content.`);
      if (imagesOf(question).some((image) => !image || typeof image.src !== "string" || !image.src.trim())) throw new Error(`${question.id} has an invalid image.`);
      const type = questionType(question);
      if (!["mcq", "msq", "nat"].includes(type)) throw new Error(`${question.id} has an unsupported question type.`);
      if (type === "nat") {
        if (!question.marksToAll && (!Array.isArray(question.correctRanges) || !question.correctRanges.length || question.correctRanges.some((range) => !range || !Number.isFinite(range.min) || !Number.isFinite(range.max) || range.min > range.max))) throw new Error(`${question.id} needs verified numerical ranges.`);
      } else {
        if (!Array.isArray(question.options) || question.options.length < 2) throw new Error(`${question.id} needs answer options.`);
        const optionIds = new Set();
        for (const option of question.options) {
          if (!option || typeof option.id !== "string" || !option.id.trim() || optionIds.has(option.id) || typeof option.text !== "string" || (!option.text.trim() && !imagesOf(option).length)) throw new Error(`${question.id} has an invalid option.`);
          optionIds.add(option.id);
        }
        const key = type === "msq" ? question.correctAnswers : (question.acceptedAnswers || [question.correctAnswer]);
        if (question.acceptedAnswerSets !== undefined && (type !== "msq" || !Array.isArray(question.acceptedAnswerSets) || !question.acceptedAnswerSets.length || question.acceptedAnswerSets.some(set => !Array.isArray(set) || !set.length || new Set(set).size !== set.length || set.some(id => !optionIds.has(id))))) throw new Error(`${question.id} has invalid alternative answer sets.`);
        if (!question.marksToAll && (!Array.isArray(key) || !key.length || new Set(key).size !== key.length || key.some((id) => !optionIds.has(id)))) throw new Error(`${question.id} needs a verified answer.`);
      }
      if (!Number.isFinite(marks(question).correct) || marks(question).correct <= 0 || !Number.isFinite(marks(question).incorrect) || marks(question).incorrect > 0) throw new Error(`${question.id} has invalid marking rules.`);
      if (question.requiresCorrect !== undefined) {
        const prerequisite = data.questions.find((item) => item.id === question.requiresCorrect);
        if (typeof question.requiresCorrect !== "string" || question.requiresCorrect === question.id || !ids.has(question.requiresCorrect) || type !== "mcq" || question.marksToAll || marks(question).incorrect !== 0 || !prerequisite || questionType(prerequisite) !== "mcq" || prerequisite.marksToAll || prerequisite.requiresCorrect !== undefined) throw new Error(`${question.id} has invalid linked-answer rules.`);
      }
    }
  }
  function validateAnswers(savedAnswers, submitted = false) {
    if (!savedAnswers || typeof savedAnswers !== "object" || Array.isArray(savedAnswers)) throw new Error("Invalid responses.");
    const restored = Object.create(null);
    for (const [id, answer] of Object.entries(savedAnswers)) {
      const question = data.questions.find((item) => item.id === id);
      if (!question) throw new Error("The cached draft contains an unknown question.");
      if (answer === null) continue;
      const type = questionType(question);
      if (type === "mcq" && !question.options.some((option) => option.id === answer)) throw new Error("Invalid cached option.");
      if (type === "msq" && (!Array.isArray(answer) || !answer.length ||
          new Set(answer).size !== answer.length || answer.some((value) => !question.options.some((option) => option.id === value)))) throw new Error("Invalid cached selection.");
      if (type === "nat" && (typeof answer !== "string" || !answer.trim() || (submitted && numericValue(answer) === null))) throw new Error("Invalid numerical response.");
      restored[id] = answer;
    }
    return restored;
  }
  function validateQuestionIds(flags = [], label) {
    if (!Array.isArray(flags) || new Set(flags).size !== flags.length || flags.some(id => typeof id !== "string" || !data.questions.some(question => question.id === id))) throw new Error(`Invalid ${label}.`);
    return flags;
  }
  function restoreDraft(saved) {
    if (!saved || saved.signature !== signature || saved.submittedAt) throw new Error("This cached draft is invalid or already submitted.");
    const restored = validateAnswers(saved.answers);
    const flags = validateQuestionIds(saved.reviewFlags, "review flags");
    const excluded = validateQuestionIds(saved.outOfSyllabus, "out-of-syllabus flags");
    const checked = practiceMode ? validateQuestionIds(saved.checkedQuestions, "checked questions") : [];
    for (const id of checked) {
      const question = data.questions.find(item => item.id === id);
      const answer = restored[id];
      if (answer === undefined && !question.marksToAll) throw new Error("Missing checked answer.");
      if (answer !== undefined && questionType(question) === "nat" && numericValue(answer) === null) throw new Error("Invalid checked number.");
    }
    const index = saved.currentQuestionId === undefined ? 0 : data.questions.findIndex(question => question.id === saved.currentQuestionId);
    if (index < 0) throw new Error("Invalid last viewed question.");
    if (saved.updatedAt && (typeof saved.updatedAt !== "string" || !Number.isFinite(Date.parse(saved.updatedAt)))) throw new Error("Invalid draft timestamp.");
    Object.keys(answers).forEach((id) => delete answers[id]);
    Object.assign(answers, restored);
    checkedQuestions.clear();
    checked.forEach(id => checkedQuestions.add(id));
    reviewFlags.clear();
    flags.forEach(id => reviewFlags.add(id));
    outOfSyllabus.clear();
    excluded.forEach(id => outOfSyllabus.add(id));
    currentQuestionIndex = index;
    updatedAt = saved.updatedAt || "";
    restoreTimer(saved.timer);
  }
  function save() {
    updatedAt = new Date(Math.max(Date.now(), (Date.parse(updatedAt) || 0) + 1)).toISOString();
    try {
      const draft = { signature, answers, reviewFlags: [...reviewFlags], outOfSyllabus: [...outOfSyllabus], currentQuestionId: data.questions[currentQuestionIndex]?.id, timer: timerSnapshot(), updatedAt };
      if (practiceMode) draft.checkedQuestions = [...checkedQuestions];
      stateStorage().setItem(storageKey, JSON.stringify(draft));
      if (!storageAvailable) status(accountSync ? "Account progress is ready. Changes sync automatically." : cacheMessage);
      storageAvailable = true;
      return true;
    } catch {
      storageAvailable = false;
      status(accountSync ? "Could not queue your progress for account sync. Keep this tab open to retain your answers." : "Could not cache your progress. Keep this tab open to retain your answers.", true);
      return false;
    }
  }
  function clearDraft() {
    try {
      stateStorage().removeItem(storageKey);
      status(window.QuizCloudSync?.browserOnly ? "Practice report saved in this browser." : accountSync ? "Submitted and saved to your account." : `Submitted and saved to ${attemptFile}. The browser draft cache has been cleared.`);
      return true;
    } catch {
      status(accountSync ? "Your report is saved to your account, but clearing the practice draft could not be queued. Keep this tab open and check the sync status." : "Your result was saved, but the browser draft cache could not be cleared.", true);
      return false;
    }
  }
  function setupStorage() {
    storageKey = `practice-quiz:${sessionId}`;
    signature = JSON.stringify({ questions: data.questions, scoring: data.scoring ?? null });
    try {
      const text = stateStorage().getItem(storageKey);
      if (text) {
        try { restoreDraft(JSON.parse(text)); }
        catch { stateStorage().removeItem(storageKey); }
      }
      stateStorage().setItem(`${storageKey}:probe`, "1");
      stateStorage().removeItem(`${storageKey}:probe`);
      storageAvailable = true;
      status(accountSync ? "Account progress is ready. Changes sync automatically." : cacheMessage);
    } catch {
      status(accountSync ? "Account progress storage is unavailable. Keep this tab open to retain your answers." : "Browser cache is unavailable. Keep this tab open to retain your answers.", true);
    }
  }
  function grade() {
    const outcomes = new Map();
    const excluded = activeExclusions();
    return data.questions.map((question) => {
      const selected = answers[question.id], type = questionType(question);
      let outcome = "unanswered", reason = "";
      if (excluded.has(question.id)) {
        outcome = "excluded";
        reason = "Marked out of syllabus. Excluded from earned and total marks.";
      }
      else if (question.marksToAll) outcome = "awarded";
      else if (selected !== undefined) {
        const correct = type === "nat" ? numericValue(selected) !== null && question.correctRanges.some(({ min, max }) => numericValue(selected) >= min && numericValue(selected) <= max)
          : type === "msq" ? (question.acceptedAnswerSets || [question.correctAnswers]).some(set => selected.length === set.length && selected.every((id) => set.includes(id)))
          : (question.acceptedAnswers || [question.correctAnswer]).includes(selected);
        outcome = correct ? "correct" : "incorrect";
        if (question.requiresCorrect && !excluded.has(question.requiresCorrect) && outcomes.get(question.requiresCorrect) !== "correct") {
          outcome = "blocked";
          const prerequisite = data.questions.find((item) => item.id === question.requiresCorrect);
          reason = `Not evaluated because question ${questionLabel(prerequisite)} was incorrect or unanswered.`;
        }
      }
      outcomes.set(question.id, outcome);
      return { question, selected, outcome, earned: ["unanswered", "blocked", "excluded"].includes(outcome) ? 0 : outcome === "awarded" ? marks(question).correct : marks(question)[outcome], ...(reason ? { reason } : {}) };
    });
  }
  function summarize(currentResults) {
    const counts = { correct: 0, incorrect: 0, unanswered: 0, awarded: 0 };
    let score = 0, maximum = 0, awardedMarks = 0;
    currentResults.forEach((result) => {
      counts[result.outcome] = (counts[result.outcome] || 0) + 1;
      score += result.earned;
      if (result.outcome !== "excluded") maximum += marks(result.question).correct;
      if (result.outcome === "awarded") awardedMarks += result.earned;
    });
    return { counts, score, maximum, percentage: maximum > 0 ? score / maximum * 100 : null, awardedMarks };
  }
  function setControls() {
    byId("quiz-session").disabled = serverBusy;
    byId("quiz-form").querySelectorAll("input, button").forEach((control) => { control.disabled = serverBusy; });
    const review = byId("review-attempt"), hint = hasSavedAttempt ? "" : "This paper has not been attempted before.";
    review.disabled = serverBusy || !hasSavedAttempt;
    review.title = hint;
    byId("review-attempt-wrap").title = hint;
    byId("retry-quiz").disabled = serverBusy || !submittedAt;
    byId("retry-quiz").textContent = reviewState ? (practiceMode ? "Back to practice" : "Back to quiz") : "Attempt again";
    renderCarouselControls();
  }

  function attemptUrl() {
    const url = new URL(window.location.href);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error("Start the quiz server and open the quiz at http://127.0.0.1:8765.");
    return new URL(attemptFile, url).href;
  }
  async function readAttemptResponse() {
    if (!window.QuizCloudSync) return fetch(attemptUrl(), { cache: "no-store" });
    const record = await window.QuizCloudSync.getAttempt(sessionId);
    return { ok: Boolean(record), status: record ? 200 : 404, json: async () => record };
  }
  function setSavedAttempt(saved) {
    reviewCheck++;
    const responses = saved?.answers;
    hasSavedAttempt = Boolean(saved && typeof saved === "object" && !Array.isArray(saved) && responses && typeof responses === "object" && !Array.isArray(responses) && Object.values(responses).some(answer => answer !== null));
    setControls();
  }
  async function checkLastAttempt() {
    const check = ++reviewCheck;
    let saved = null;
    try {
      const cached = window.QuizCloudSync?.getCachedAttempt?.(sessionId);
      if (cached !== undefined) saved = cached;
      else {
        const response = await readAttemptResponse();
        if (response.ok) saved = await response.json();
      }
    } catch { /* Missing or unreadable attempts leave review disabled. */ }
    if (check === reviewCheck) setSavedAttempt(saved);
  }
  function attemptSnapshot() {
    const scored = grade(), { counts, score, maximum, percentage, awardedMarks } = summarize(scored);
    return {
      version: 1, quizId: data.id, quizTitle: data.title, quizSignature: signature,
      updatedAt, submittedAt,
      answers: Object.fromEntries(data.questions.map((q) => [q.id, answers[q.id] ?? null])),
      reviewFlags: [...reportReviewFlags],
      outOfSyllabus: [...reportOutOfSyllabus],
      summary: { percentage, score, maximum, ...counts, awardedMarks },
      results: scored.map((result) => ({ questionId: result.question.id, answer: result.selected ?? null,
        correctAnswer: correctAnswerText(result.question), outcome: result.outcome,
        marksEarned: result.earned, maxMarks: result.outcome === "excluded" ? 0 : marks(result.question).correct, ...(result.reason ? { reason: result.reason } : {}) }))
    };
  }
  function validateSubmission(saved) {
    if (!saved?.submittedAt) throw new Error("No submitted attempt has been saved yet.");
    if (saved.version !== 1 || saved.quizId !== data.id || saved.quizSignature !== signature) throw new Error("The saved attempt belongs to a different paper or answer key.");
    const restored = validateAnswers(saved.answers, true);
    const flags = validateQuestionIds(saved.reviewFlags, "review flags");
    const excluded = validateQuestionIds(saved.outOfSyllabus, "out-of-syllabus flags");
    for (const key of ["submittedAt", "updatedAt"]) {
      if (typeof saved[key] !== "string" || !Number.isFinite(Date.parse(saved[key]))) throw new Error("Invalid saved timestamp.");
    }
    return { answers: restored, reviewFlags: flags, outOfSyllabus: excluded, submittedAt: saved.submittedAt, updatedAt: saved.updatedAt };
  }
  function restoreState(state) {
    Object.keys(answers).forEach((id) => delete answers[id]);
    Object.assign(answers, state.answers);
    reviewFlags.clear();
    (state.reviewFlags || []).forEach(id => reviewFlags.add(id));
    reportReviewFlags.clear();
    (state.reportReviewFlags || state.reviewFlags || []).forEach(id => reportReviewFlags.add(id));
    outOfSyllabus.clear();
    (state.outOfSyllabus || []).forEach(id => outOfSyllabus.add(id));
    reportOutOfSyllabus.clear();
    (state.reportOutOfSyllabus || state.outOfSyllabus || []).forEach(id => reportOutOfSyllabus.add(id));
    submittedAt = state.submittedAt;
    updatedAt = state.updatedAt;
  }
  async function reviewLastAttempt() {
    if (serverBusy) return;
    serverBusy = true;
    setControls();
    try {
      const response = await readAttemptResponse();
      if (!response.ok) {
        setSavedAttempt(null);
        throw new Error(response.status === 404 ? "No submitted attempt has been saved yet." : "The saved attempt could not be read.");
      }
      let record;
      try { record = await response.json(); }
      catch { setSavedAttempt(null); throw new Error("The saved attempt could not be read."); }
      setSavedAttempt(record);
      if (!hasSavedAttempt) throw new Error("This paper has not been attempted before.");
      const saved = validateSubmission(record);
      if (!reviewState) reviewState = { answers: JSON.parse(JSON.stringify(answers)), reviewFlags: [...reviewFlags], reportReviewFlags: [...reportReviewFlags], outOfSyllabus: [...outOfSyllabus], reportOutOfSyllabus: [...reportOutOfSyllabus], submittedAt, updatedAt, currentQuestionIndex };
      restoreState(saved);
      renderReport();
      status("Reviewing your last submitted attempt. Your current draft is unchanged.");
    } catch (error) { status(error.message, true); }
    finally { serverBusy = false; setControls(); }
  }
  async function submitAttempt(event) {
    event.preventDefault();
    if (serverBusy || reviewState) return;
    const timerChanged = timerEndsAt !== null || timerRemainingMs !== timerMinutes * 60000;
    resetTimer(false);
    const invalid = byId("questions").querySelector('.numeric-answer[aria-invalid="true"]');
    if (invalid) {
      if (timerChanged) save();
      const index = data.questions.findIndex((question, number) => byId(`answer-${number}`) === invalid);
      if (index >= 0) jumpToQuestion(index);
      status("Check the highlighted number, or clear it to skip the question.", true);
      invalid.focus(); invalid.scrollIntoView({ block: "center" });
      return;
    }
    submittedAt = new Date().toISOString();
    save();
    reportReviewFlags.clear();
    reviewFlags.forEach(id => reportReviewFlags.add(id));
    reportOutOfSyllabus.clear();
    outOfSyllabus.forEach(id => reportOutOfSyllabus.add(id));
    renderReport();
    serverBusy = true;
    setControls();
    try {
      const attempt = attemptSnapshot();
      if (window.QuizCloudSync) {
        const saved = await window.QuizCloudSync.submitAttempt(sessionId, attempt);
        setSavedAttempt(saved);
      } else {
        const response = await fetch(attemptUrl(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(attempt) });
        if (!response.ok) throw new Error("The server could not save the result.");
        setSavedAttempt(attempt);
      }
      reviewFlags.clear();
      outOfSyllabus.clear();
      updateProgress();
      clearDraft();
    } catch (error) {
      status(window.QuizCloudSync?.browserOnly ? "Could not save this report in the browser. Your draft is kept." : accountSync ? `Your report is ready, but the account save is not confirmed. ${error.message} Your draft is kept; reconnect and retry.` : `Your report is ready, but ${attemptFile} was not saved. ${error.message} Your draft is kept; restart the server and reload to submit again.`, true);
    } finally { serverBusy = false; setControls(); }
  }

  function addImages(parent, item, alt, annotate = false) {
    imagesOf(item).forEach((part, index) => {
      const figure = element("figure", "source-figure"), link = element("a", "image-link"), image = element("img", "question-image");
      const src = window.QuizCloudSync?.images?.[part.src] || part.src;
      link.href = src;
      link.target = "_blank";
      link.rel = "noopener";
      link.setAttribute("aria-label", `Open original image for ${alt}`);
      image.src = src;
      image.alt = part.alt || alt;
      image.loading = "lazy";
      if (annotate) {
        const surface = element("div", "annotation-surface annotation-image");
        surface.dataset.annotationPart = `image-${index}`;
        surface.append(image);
        link.append(surface);
      } else link.append(image);
      figure.append(link, element("figcaption", "source-caption", `Click image to open at full resolution${part.page ? ` · Source page ${part.page}` : ""}`));
      parent.append(figure);
    });
  }
  function updateProgress() {
    const reporting = Boolean(submittedAt);
    const excluded = activeExclusions();
    const validQuestions = data.questions.filter(question => !excluded.has(question.id));
    const answeredValid = validQuestions.filter(question => Object.hasOwn(answers, question.id)).length;
    byId("progress").textContent = `${answeredValid} of ${validQuestions.length} answered`;
    const completion = validQuestions.length ? answeredValid / validQuestions.length * 100 : 0;
    const completionText = validQuestions.length ? `${number(Math.round(completion * 10) / 10)}%` : "—";
    const completionDetail = `${answeredValid} of ${validQuestions.length} in-syllabus questions answered`;
    byId("test-progress-bar").max = 100;
    byId("test-progress-bar").value = completion;
    byId("test-progress-fill").setAttribute("style", `width: ${completion}%;`);
    byId("test-progress-bar").setAttribute("aria-valuetext", validQuestions.length ? `${completionText}, ${completionDetail}` : "Progress unavailable: no in-syllabus questions remain.");
    byId("test-progress-value").textContent = completionText;
    byId("test-progress-detail").textContent = validQuestions.length ? completionDetail : "No in-syllabus questions";
    byId("test-progress").hidden = reporting || !data.questions.length;
    byId("progress-panel").hidden = byId("test-progress").hidden && byId("status-message").hidden;
    let visibleResults = reporting ? results : [];
    if (!reporting && checkedQuestions.size) {
      visibleResults = grade().map(result => checkedQuestions.has(result.question.id) ? result : null);
    }
    const outcomeIcons = { correct: "✓", incorrect: "×", unanswered: "·", awarded: "+", blocked: "–", excluded: "∅" };
    let attempted = 0, invalidCount = 0;
    data.questions.forEach((question, index) => {
      const button = byId(`nav-question-${index}`);
      if (!button) return;
      const answered = Object.hasOwn(answers, question.id), invalid = answered && questionType(question) === "nat" && numericValue(answers[question.id]) === null;
      const selectedOptions = questionType(question) === "nat" ? [] : question.options
        .filter(option => Array.isArray(answers[question.id]) ? answers[question.id].includes(option.id) : answers[question.id] === option.id)
        .map(option => option.id);
      const selectedAnswer = questionType(question) === "nat" ? String(answers[question.id] ?? "").trim() : selectedOptions.join("");
      const selection = button.querySelector(".nav-selection");
      selection.textContent = questionType(question) === "nat" && selectedAnswer.length > 7
        ? `${selectedAnswer.match(/^[+-]?(?:\d\.?\d|\.\d{2})/)?.[0] || selectedAnswer.slice(0, 2)}...` : selectedAnswer;
      selection.classList.toggle("long-answer", selection.textContent.length > 5);
      selection.hidden = !selectedAnswer;
      const flagged = reviewFlags.has(question.id), marked = (reporting ? reportReviewFlags : reviewFlags).has(question.id), markButton = byId(`mark-review-${index}`);
      const isExcluded = excluded.has(question.id), exclusionButton = byId(`out-of-syllabus-${index}`);
      if (exclusionButton) {
        exclusionButton.textContent = outOfSyllabus.has(question.id) ? "Out of syllabus ✓" : "Out of syllabus";
        exclusionButton.classList.toggle("syllabus-excluded", outOfSyllabus.has(question.id));
        exclusionButton.setAttribute("aria-pressed", String(outOfSyllabus.has(question.id)));
        exclusionButton.setAttribute("aria-label", `${outOfSyllabus.has(question.id) ? "Include in syllabus" : "Mark out of syllabus"} for ${questionLabel(question)}`);
        exclusionButton.title = "Excluded questions contribute neither earned nor total marks. Toggle again to include.";
      }
      const result = visibleResults[index];
      const outcome = result?.outcome;
      if (practiceMode && !reporting) showQuestionFeedback(index, result);
      if (markButton) {
        markButton.textContent = flagged ? "Unmark review" : "Mark for review";
        markButton.classList.toggle("marked-review", flagged);
        markButton.setAttribute("aria-pressed", String(flagged));
        markButton.setAttribute("aria-label", `${markButton.textContent} for ${questionLabel(question)}`);
      }
      attempted += Number(answered);
      invalidCount += Number(invalid);
      button.classList.toggle("answered", answered);
      button.classList.toggle("unanswered", !answered);
      button.classList.toggle("needs-check", !reporting && invalid);
      button.classList.toggle("marked-review", marked);
      button.classList.toggle("syllabus-excluded", isExcluded);
      button.classList.toggle("report-question", Boolean(result));
      Object.keys(outcomeLabels).forEach(value => button.classList.toggle(`result-${value}`, outcome === value));
      button.querySelector(".nav-state-icon").textContent = invalid ? "!" : marked ? "★" : result ? outcomeIcons[outcome] : isExcluded ? "∅" : answered ? "✓" : "·";
      button.title = `${questionLabel(question)}: ${result ? outcomeLabels[outcome] : answered ? "Attempted" : "Not attempted"}${!result && isExcluded ? ", Out of syllabus" : ""}${!reporting && invalid ? " — check number" : ""}${marked ? ", Marked for review" : ""}${selectedAnswer ? `, Selected: ${selectedOptions.length ? selectedOptions.join(", ") : selectedAnswer}` : ""}`;
      button.setAttribute("aria-label", button.title);
    });
    byId("nav-progress").textContent = `${attempted} attempted · ${data.questions.length - attempted} not attempted${excluded.size ? ` · ${excluded.size} out of syllabus` : ""}`;
    const maximum = data.questions.reduce((sum, question) => sum + (excluded.has(question.id) ? 0 : marks(question).correct), 0);
    const metaText = `Maximum marks: ${number(maximum)} · Valid questions: ${data.questions.length - excluded.size} of ${data.questions.length}`;
    if (byId("quiz-meta").querySelector(".meta-item")?.textContent !== metaText) byId("quiz-meta").replaceChildren(element("span", "meta-item", metaText));
    byId("nav-check-legend").hidden = reporting || invalidCount === 0;
    byId("nav-review-legend").hidden = false;
    const reviewDot = byId("nav-review-legend").querySelector(".nav-dot");
    if (reviewDot) {
      reviewDot.classList.toggle("report-review", reporting);
      reviewDot.textContent = reporting ? "★" : "";
    }
    for (const id of ["nav-attempted-legend", "nav-unattempted-legend"]) byId(id).hidden = reporting;
    Object.keys(outcomeLabels).forEach(outcome => {
      const alwaysShow = reporting && ["correct", "incorrect", "unanswered"].includes(outcome);
      byId(`nav-${outcome}-legend`).hidden = outcome === "excluded" ? !excluded.size : !alwaysShow && !visibleResults.some(result => result?.outcome === outcome);
    });
    renderCarouselControls();
  }
  function renderNavigator() {
    const groups = new Map();
    data.questions.forEach((question, index) => {
      const section = question.section || "Questions";
      if (!groups.has(section)) {
        const group = element("section", "nav-section"), grid = element("div", "nav-grid");
        group.append(element("h3", "nav-section-title", section), grid);
        groups.set(section, { group, grid });
      }
      const button = element("button", "nav-question"), icon = element("span", "nav-state-icon"), selection = element("span", "nav-selection");
      button.type = "button";
      button.id = `nav-question-${index}`;
      icon.setAttribute("aria-hidden", "true");
      selection.setAttribute("aria-hidden", "true");
      selection.hidden = true;
      button.append(element("span", "nav-number", String(question.number ?? questionLabel(question))), icon, selection);
      button.addEventListener("click", () => jumpToQuestion(index));
      groups.get(section).grid.append(button);
    });
    byId("nav-groups").replaceChildren(...Array.from(groups.values(), ({ group }) => group));
    byId("question-nav").hidden = !data.questions.length;
    document.querySelector(".quiz-shell").classList.toggle("has-navigator", data.questions.length > 0);
    if (!byId("nav-current-legend")) {
      const legend = element("span"), dot = element("span", "nav-dot current-question");
      legend.id = "nav-current-legend";
      dot.setAttribute("aria-hidden", "true");
      legend.append(dot, element("span", "", "Current question"));
      document.querySelector(".nav-legend")?.append(legend);
    }
    setCurrentQuestion(currentQuestionIndex);
  }
  function numericError(input, error, raw) {
    const invalid = Boolean(raw.trim()) && numericValue(raw) === null;
    input.setAttribute("aria-invalid", String(invalid));
    error.hidden = !invalid;
  }
  function updateNumericKeypads() {
    data.questions.forEach((question, index) => {
      const panel = byId(`numeric-keypad-${index}`), toggle = byId(`numeric-keypad-toggle-${index}`);
      if (!panel || !toggle) return;
      const open = numericKeypadOpen && index === currentQuestionIndex && !submittedAt && !reviewState && !serverBusy;
      panel.hidden = !open;
      byId(`answer-${index}`).inputMode = open ? "none" : "decimal";
      toggle.setAttribute("aria-expanded", String(open));
      toggle.title = open ? "Hide number pad" : "Open number pad";
      if (open) {
        const rect = byId(`answer-${index}`)?.getBoundingClientRect?.();
        const height = panel.getBoundingClientRect?.().height || 210;
        panel.classList.toggle("numeric-keypad-below", Boolean(rect && rect.top < height + 12 && (window.innerHeight || 0) - rect.bottom > rect.top));
      }
    });
  }
  function editNumericAnswer(input, key) {
    const previous = input.value;
    let value = previous;
    let start = Math.max(0, Math.min(value.length, Number.isInteger(input.selectionStart) ? input.selectionStart : value.length));
    const end = Math.max(start, Math.min(value.length, Number.isInteger(input.selectionEnd) ? input.selectionEnd : start));
    if (key === "clear") { value = ""; start = 0; }
    else if (key === "sign") {
      const prefix = value.match(/^(\s*)([+-]?)/), offset = prefix[1].length;
      if (prefix[2] === "-") { value = value.slice(0, offset) + value.slice(offset + 1); if (start > offset) start -= 1; }
      else if (prefix[2] === "+") value = `${value.slice(0, offset)}-${value.slice(offset + 1)}`;
      else { value = `${value.slice(0, offset)}-${value.slice(offset)}`; if (start >= offset) start += 1; }
    } else if (key === "backspace") {
      if (start === end && start === 0) return false;
      const left = start === end ? start - 1 : start;
      value = value.slice(0, left) + value.slice(end); start = left;
    } else {
      const character = key === "decimal" ? "." : key;
      if (!/^[0-9.]$/.test(character)) return false;
      if (character === "." && (value.slice(0, start) + value.slice(end)).includes(".")) return false;
      value = value.slice(0, start) + character + value.slice(end); start += 1;
    }
    input.value = value;
    input.focus({ preventScroll: true });
    input.setSelectionRange?.(start, start);
    return value !== previous;
  }
  function createNumericKeypad(input, index, onInput) {
    const entry = element("div", "numeric-entry"), toggle = element("button", "numeric-keypad-toggle", "123"), panel = element("div", "numeric-keypad");
    const usable = () => !serverBusy && !submittedAt && !reviewState && !byId("quiz-form").hidden && index === currentQuestionIndex && byId(input.id) === input;
    toggle.type = "button";
    toggle.id = `numeric-keypad-toggle-${index}`;
    toggle.setAttribute("aria-label", `Number pad for ${questionLabel(data.questions[index])}`);
    toggle.setAttribute("aria-controls", `numeric-keypad-${index}`);
    toggle.setAttribute("aria-expanded", "false");
    toggle.title = "Open number pad";
    panel.id = `numeric-keypad-${index}`;
    panel.hidden = true;
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", `Number pad for ${questionLabel(data.questions[index])}`);
    const keys = [["7", "7"], ["8", "8"], ["9", "9"], ["backspace", "⌫", "Backspace"], ["4", "4"], ["5", "5"], ["6", "6"], ["sign", "±", "Toggle minus sign"], ["1", "1"], ["2", "2"], ["3", "3"], ["clear", "C", "Clear numerical answer"], ["0", "0"], ["decimal", ".", "Decimal point"], ["done", "Done", "Close number pad"]];
    for (const [key, label, name] of keys) {
      const button = element("button", `numeric-keypad-key${key === "0" ? " numeric-keypad-zero" : ""}`, label);
      button.type = "button";
      button.dataset.keypadKey = key;
      button.setAttribute("aria-label", name || label);
      button.title = name || label;
      button.addEventListener("pointerdown", event => { if (event.button === 0) event.preventDefault(); });
      button.addEventListener("click", () => {
        if (!usable() || panel.hidden) return;
        if (key === "done") { numericKeypadOpen = false; updateNumericKeypads(); toggle.focus({ preventScroll: true }); }
        else if (editNumericAnswer(input, key)) onInput();
      });
      panel.append(button);
    }
    toggle.addEventListener("click", () => {
      if (!usable()) return;
      numericKeypadOpen = panel.hidden;
      updateNumericKeypads();
      if (numericKeypadOpen) input.focus({ preventScroll: true });
    });
    entry.addEventListener("keydown", event => {
      if (event.key !== "Escape" || panel.hidden) return;
      event.preventDefault();
      numericKeypadOpen = false;
      updateNumericKeypads();
      toggle.focus({ preventScroll: true });
    });
    entry.append(input, toggle, panel);
    return entry;
  }
  function invalidateCheck(id) {
    if (!practiceMode) return;
    checkedQuestions.delete(id);
    for (const question of data.questions) {
      if (question.requiresCorrect === id) checkedQuestions.delete(question.id);
    }
  }
  function showQuestionFeedback(index, result) {
    const feedback = byId(`question-feedback-${index}`);
    let message = "";
    if (result) {
      const { outcome, reason, earned } = result;
      const maximum = marks(result.question).correct;
      const detail = `${number(earned)} / ${number(maximum)} ${maximum === 1 ? "mark" : "marks"}`;
      message = reason || `${outcomeLabels[outcome]} · ${detail}`;
    }
    if (feedback.textContent !== message) feedback.textContent = message;
    feedback.className = `question-feedback ${result?.outcome || ""}`;
  }
  function submitQuestion(index) {
    if (!practiceMode || submittedAt || reviewState || serverBusy || currentQuestionIndex !== index) return;
    const question = data.questions[index];
    const input = questionTarget(index).querySelector("input");
    if (input.getAttribute("aria-invalid") === "true") {
      input.focus();
      return;
    }
    const feedback = byId(`question-feedback-${index}`);
    if (!Object.hasOwn(answers, question.id) && !question.marksToAll) {
      feedback.textContent = questionType(question) === "nat" ? "Enter a number first." : "Select an answer first.";
      input.focus();
      feedback.scrollIntoView({ block: "nearest" });
      return;
    }
    checkedQuestions.add(question.id);
    updateProgress();
    save();
    byId("question-carousel").scrollIntoView({ block: "nearest" });
  }
  function renderQuestions() {
    questionAnnotations?.flush();
    const fragment = document.createDocumentFragment();
    data.questions.forEach((question, index) => {
      const card = element("fieldset", "question-card"), content = element("div", "question-content"), stem = element("div", "question-stem"), response = element("div", "response-controls");
      card.id = `question-card-${index}`;
      card.tabIndex = -1;
      card.append(element("legend", "question-heading", `Question ${questionLabel(question)}`));
      const type = questionType(question), kind = type === "nat" ? "Numerical answer" : type === "msq" ? "Select all correct options (exact set; no partial credit)" : "Choose one option";
      content.append(element("p", "question-meta", `${kind} · ${marks(question).correct} ${marks(question).correct === 1 ? "mark" : "marks"} · ${negativeMarksText(question)}`));
      if (question.requiresCorrect) {
        const prerequisite = data.questions.find((item) => item.id === question.requiresCorrect);
        stem.append(element("p", "response-help", `Evaluated only if question ${questionLabel(prerequisite)} is correct, unless that question is marked out of syllabus. No negative marking for this question.`));
      }
      stem.dataset.annotationQuestion = question.id;
      if (question.text.trim()) {
        const text = element("p", "question-text annotation-surface", question.text);
        text.dataset.annotationPart = "text";
        stem.append(text);
      }
      if (imagesOf(question).length) {
        const images = element("div", "question-images");
        addImages(images, question, `Question ${questionLabel(question)} and its original options`, true);
        stem.append(images);
      }
      content.append(stem);
      if (type === "nat") {
        const input = element("input", "numeric-answer"), label = element("label", "numeric-label", "Your numerical answer");
        input.type = "text";
        input.inputMode = "decimal";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.id = `answer-${index}`;
        input.name = question.id;
        input.value = answers[question.id] ?? "";
        label.htmlFor = input.id;
        const help = element("p", "response-help", "Use a decimal point if needed, for example 12 or -0.25. Leave blank to skip.");
        const error = element("p", "numeric-error", "Enter a decimal number without commas, fractions, letters or scientific notation.");
        error.id = `error-${index}`;
        error.setAttribute("role", "alert");
        input.setAttribute("aria-describedby", error.id);
        numericError(input, error, input.value);
        const syncNumericResponse = () => {
          if (serverBusy) return;
          if (input.value.trim()) answers[question.id] = input.value;
          else delete answers[question.id];
          invalidateCheck(question.id);
          numericError(input, error, input.value);
          updateProgress();
          save();
        };
        input.addEventListener("input", syncNumericResponse);
        response.append(label, createNumericKeypad(input, index, syncNumericResponse), help, error);
      } else {
        const options = element("div", "options");
        question.options.forEach((option, optionIndex) => {
          const label = element("label", "option"), input = element("input"), text = element("span", "option-text", option.text);
          input.type = type === "msq" ? "checkbox" : "radio";
          input.name = `question-${index}`;
          input.id = `answer-${index}-${optionIndex}`;
          input.value = option.id;
          if (/^[a-d]$/i.test(option.id)) input.setAttribute("aria-keyshortcuts", option.id.toUpperCase());
          input.checked = type === "msq" ? (answers[question.id] || []).includes(option.id) : answers[question.id] === option.id;
          label.classList.toggle("selected", input.checked);
          addImages(text, option, `Option ${option.id} for ${questionLabel(question)}`);
          label.append(input, element("span", "option-letter", `${option.id}.`), text);
          input.addEventListener("change", () => {
            if (serverBusy) return;
            const selected = type === "msq" ? Array.from(options.querySelectorAll("input")).filter((item) => item.checked).map((item) => item.value) : option.id;
            if (selected.length) answers[question.id] = selected;
            else delete answers[question.id];
            invalidateCheck(question.id);
            options.querySelectorAll("label").forEach((item) => item.classList.toggle("selected", item.querySelector("input").checked));
            updateProgress();
            save();
            if (!practiceMode && type === "mcq" && index === currentQuestionIndex && index < data.questions.length - 1) moveQuestion(1);
          });
          options.append(label);
        });
        response.append(options);
      }
      const clear = element("button", "button button-secondary clear-response", "Clear response");
      clear.type = "button";
      clear.setAttribute("aria-label", `Clear response for ${questionLabel(question)}`);
      clear.addEventListener("click", () => {
        if (serverBusy) return;
        delete answers[question.id];
        invalidateCheck(question.id);
        save();
        renderQuestions();
        jumpToQuestion(index);
      });
      const actions = element("div", "question-actions"), mark = element("button", "button button-secondary mark-review");
      mark.type = "button";
      mark.id = `mark-review-${index}`;
      mark.setAttribute("aria-keyshortcuts", "M");
      mark.addEventListener("click", () => {
        if (serverBusy || submittedAt || reviewState) return;
        if (reviewFlags.has(question.id)) reviewFlags.delete(question.id);
        else reviewFlags.add(question.id);
        updateProgress();
        save();
      });
      const exclude = element("button", "button button-secondary out-of-syllabus-toggle", "Out of syllabus");
      exclude.type = "button";
      exclude.id = `out-of-syllabus-${index}`;
      exclude.setAttribute("aria-keyshortcuts", "O");
      exclude.addEventListener("click", () => {
        if (serverBusy || submittedAt || reviewState) return;
        if (outOfSyllabus.has(question.id)) outOfSyllabus.delete(question.id);
        else outOfSyllabus.add(question.id);
        invalidateCheck(question.id);
        updateProgress();
        save();
      });
      response.append(actions);
      content.append(response);
      if (practiceMode) {
        const submit = element("button", "button submit-answer", "Submit answer");
        submit.type = "button";
        submit.setAttribute("aria-label", `Submit answer for ${questionLabel(question)}`);
        submit.addEventListener("click", () => submitQuestion(index));
        actions.append(submit);
        const feedback = element("p", "question-feedback");
        feedback.id = `question-feedback-${index}`;
        feedback.setAttribute("role", "status");
        content.append(feedback);
      }
      actions.append(clear, mark, exclude);
      card.append(content);
      fragment.append(card);
    });
    byId("questions").replaceChildren(fragment);
    questionAnnotations?.refresh();
    renderNavigator();
    updateProgress();
    setControls();
  }
  function plainAnswer(question, answer, official = false) {
    if (official && (question.marksToAll || questionType(question) !== "mcq" || question.acceptedAnswers)) return correctAnswerText(question);
    if (answer === undefined || answer === null) return "Not answered";
    if (questionType(question) === "nat") return answer;
    if (questionType(question) === "msq") return answer.join(" + ");
    const option = question.options.find((item) => item.id === answer);
    return `${option.id}. ${option.text}`;
  }
  function answerLine(label, question, answer, official = false) {
    const line = element("div", "answer-line");
    line.append(element("strong", "", `${label}: `), element("span", "", plainAnswer(question, answer, official)));
    if (questionType(question) === "mcq" && answer && !question.marksToAll && !(official && question.acceptedAnswers)) addImages(line, question.options.find((option) => option.id === answer), `Option ${answer}`);
    return line;
  }
  function renderReport(moveFocus = true) {
    questionAnnotations?.flush();
    currentQuestionInteraction = null;
    if (moveFocus) setCurrentQuestion(0);
    results = grade();
    const { counts, score, maximum, percentage, awardedMarks } = summarize(results);
    byId("report-title").textContent = `${sessionTitle} — result`;
    byId("report-source").textContent = data.source || "";
    byId("report-source").hidden = !data.source;
    byId("score-value").textContent = percentageText(percentage);
    byId("score-detail").textContent = `Marks: ${number(score)} / ${number(maximum)} · ${counts.correct} of ${results.length - counts.awarded - (counts.excluded || 0)} scorable questions correct${counts.awarded ? ` · ${number(awardedMarks)} marks awarded to all` : ""}${counts.excluded ? ` · ${counts.excluded} out of syllabus` : ""} · Submitted ${new Date(submittedAt).toLocaleString()}`;
    const summary = [["Correct", counts.correct], ["Incorrect", counts.incorrect], ["Unanswered", counts.unanswered]];
    if (counts.awarded) summary.push(["Marks to all", counts.awarded]);
    if (counts.blocked) summary.push(["Not evaluated", counts.blocked]);
    if (counts.excluded) summary.push(["Out of syllabus", counts.excluded]);
    byId("report-summary").replaceChildren(...summary.map(([label, count]) => element("div", "summary-item", `${label}: ${count}`)));
    const fragment = document.createDocumentFragment();
    results.forEach(({ question, selected, outcome, earned, reason }, index) => {
      const card = element("article", `result-card ${outcome === "blocked" ? "unanswered" : outcome}`), heading = element("div", "result-heading");
      card.id = `result-card-${index}`;
      card.tabIndex = -1;
      const label = outcomeLabels[outcome];
      heading.append(element("h3", "", `Question ${questionLabel(question)}`), element("span", "result-status", outcome === "excluded" ? `${label} · Excluded from scoring` : `${label} · ${number(earned)} / ${number(marks(question).correct)} marks`));
      card.append(heading);
      const stem = element("div", "question-stem");
      stem.dataset.annotationQuestion = question.id;
      if (question.text.trim()) {
        const text = element("p", "question-text annotation-surface", question.text);
        text.dataset.annotationPart = "text";
        stem.append(text);
      }
      addImages(stem, question, `Question ${questionLabel(question)} and its original options`, true);
      card.append(stem);
      card.append(answerLine("Your answer", question, selected), answerLine("Correct answer", question, question.correctAnswer, true));
      if (reason) card.append(element("p", "explanation", reason));
      if (question.explanation) card.append(element("p", "explanation", question.explanation));
      fragment.append(card);
    });
    byId("report-list").replaceChildren(fragment);
    byId("quiz-form").hidden = true;
    byId("report").hidden = false;
    byId("quiz-timer").hidden = true;
    questionAnnotations?.refresh();
    updateProgress();
    setControls();
    if (moveFocus) { byId("report-title").focus(); byId("report").scrollIntoView({ block: "start" }); }
    scheduleCurrentQuestion();
  }
  function showAttempt() {
    renderQuestions();
    byId("report").hidden = true;
    byId("quiz-form").hidden = false;
    byId("quiz-timer").hidden = false;
    questionAnnotations?.refresh();
    renderTimer();
    if (submittedAt) renderReport(false);
    else scheduleCurrentQuestion();
  }
  function clearAttempt(moveFocus = true) {
    if (serverBusy) return false;
    Object.keys(answers).forEach((id) => delete answers[id]);
    checkedQuestions.clear();
    reviewFlags.clear();
    reportReviewFlags.clear();
    outOfSyllabus.clear();
    reportOutOfSyllabus.clear();
    submittedAt = "";
    currentQuestionIndex = 0;
    currentQuestionInteraction = null;
    results = [];
    save();
    showAttempt();
    if (moveFocus) { byId("questions").querySelector("input")?.focus(); byId("quiz-form").scrollIntoView({ block: "start" }); }
    return true;
  }
  function restartAttempt() {
    if (serverBusy || !submittedAt) return false;
    if (reviewState) {
      const current = reviewState;
      reviewState = null;
      restoreState(current);
      currentQuestionIndex = current.currentQuestionIndex ?? 0;
      showAttempt();
      jumpToQuestion(currentQuestionIndex);
      status(practiceMode ? "Returned to timed practice." : "Returned to your current quiz.");
      return true;
    }
    clearAttempt();
    if (storageAvailable) status(accountSync ? "New attempt started. Progress syncs to your account." : practiceMode ? cacheMessage : "New attempt started. Progress is cached until Submit.");
    return true;
  }
  function downloadText(contents, filename, type) {
    const url = URL.createObjectURL(new Blob([contents], { type: `${type};charset=utf-8` })), link = element("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function downloadReport() {
    const { counts, score, maximum, percentage, awardedMarks } = summarize(results);
    const lines = [sessionTitle, data.source || "", `Submitted: ${new Date(submittedAt).toLocaleString()}`, `Percentage: ${percentageText(percentage)}`, `Score: ${number(score)} / ${number(maximum)} marks`, `Correct: ${counts.correct} | Incorrect: ${counts.incorrect} | Unanswered: ${counts.unanswered} | Marks to all: ${counts.awarded} (${number(awardedMarks)} marks)${counts.blocked ? ` | Not evaluated: ${counts.blocked}` : ""}${counts.excluded ? ` | Out of syllabus: ${counts.excluded}` : ""}`, ""];
    results.forEach(({ question, outcome, selected, earned, reason }) => {
      lines.push(`Question ${questionLabel(question)}: ${outcome === "excluded" ? "OUT OF SYLLABUS (excluded from scoring)" : `${outcome.toUpperCase()} (${number(earned)} / ${number(marks(question).correct)} marks)`}`, question.text);
      imagesOf(question).forEach((part) => lines.push(`Original question image: ${part.src}${part.page ? ` (PDF page ${part.page})` : ""}`));
      lines.push(`Your answer: ${plainAnswer(question, selected)}`, `Correct answer: ${plainAnswer(question, question.correctAnswer, true)}`);
      if (reason) lines.push(reason);
      question.options?.forEach((option) => imagesOf(option).forEach((part) => lines.push(`Option ${option.id} image: ${part.src}`)));
      if (question.explanation) lines.push(`Explanation: ${question.explanation}`);
      lines.push("");
    });
    downloadText(lines.join("\r\n"), `${sessionId.replace(/[^a-z0-9_-]/gi, "-")}-report.txt`, "text/plain");
  }

  try {
    validate();
    document.title = sessionTitle;
    byId("quiz-title").textContent = sessionTitle;
    for (const [id, value] of [["quiz-source", data.source], ["quiz-instructions", data.instructions]]) { byId(id).textContent = value || ""; byId(id).hidden = !value; }
    if (!data.questions.length) { byId("empty-state").hidden = false; byId("review-attempt").hidden = true; byId("review-attempt-wrap").hidden = true; return; }
    byId("quiz-meta").hidden = false;
    byId("paper-details").hidden = false;
    if (practiceMode) byId("quiz-form").querySelector('button[type="submit"]').textContent = "Finish practice";
    setupStorage();
    setupTimer();
    setupCurrentQuestion();
    setupKeyboardShortcuts();
    setupRoughWork();
    questionAnnotations = window.QuestionAnnotation?.create({ quizId: sessionId, questions: data.questions }) || null;
    byId("quiz-form").addEventListener("submit", submitAttempt);
    byId("questions").addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !event.target.matches?.("input")) return;
      event.preventDefault();
      if (event.target.getAttribute("aria-invalid") === "true") {
        status("Check the highlighted number, or clear it to skip the question.", true);
        return;
      }
      moveQuestion(1);
    });
    byId("previous-question").addEventListener("click", () => moveQuestion(-1));
    byId("next-question").addEventListener("click", () => moveQuestion(1));
    byId("review-attempt").addEventListener("click", () => {
      if (hasSavedAttempt) return reviewLastAttempt();
    });
    byId("clear-answers").addEventListener("click", () => clearAttempt());
    byId("retry-quiz").addEventListener("click", restartAttempt);
    byId("download-report").addEventListener("click", downloadReport);
    byId("print-report").addEventListener("click", () => window.print());
    window.addEventListener("beforeunload", (event) => { if (serverBusy) { event.preventDefault(); event.returnValue = ""; } });
    window.addEventListener("pageshow", (event) => { if (event.persisted) { renderTimer(); checkLastAttempt(); } });
    window.addEventListener("quiz-cloud-record", event => {
      const record = event.detail;
      if (record?.key === `${storageKey}:attempt`) { checkLastAttempt(); return; }
      if (record?.key !== storageKey || serverBusy || submittedAt || reviewState) return;
      const focus = document.activeElement, focusId = focus?.id, start = focus?.selectionStart, end = focus?.selectionEnd;
      try {
        if (record.value === null) {
          Object.keys(answers).forEach(id => delete answers[id]);
          checkedQuestions.clear(); reviewFlags.clear(); outOfSyllabus.clear(); currentQuestionIndex = 0; updatedAt = "";
          resetTimer(false);
        } else {
          restoreDraft(JSON.parse(record.value));
          if (timerInterval !== null) clearInterval(timerInterval);
          timerInterval = timerEndsAt === null ? null : setInterval(renderTimer, 250);
          renderTimer();
        }
        showAttempt();
        const restored = focusId && byId(focusId);
        restored?.focus({ preventScroll: true });
        if (Number.isInteger(start) && Number.isInteger(end)) restored?.setSelectionRange?.(start, end);
        status("Progress updated from your account.");
      } catch { status("Cloud progress could not be loaded. Your current responses are kept.", true); }
    });
    showAttempt();
    const pageUrl = new URL(window.location.href);
    if (window.QuizCloudSync && pageUrl.searchParams.get("view") === "review") {
      pageUrl.searchParams.delete("view");
      window.history?.replaceState(window.history.state, "", pageUrl.href);
      reviewLastAttempt();
    } else {
      checkLastAttempt();
    }
    if (pageUrl.protocol === "file:") status("Start the quiz server and open http://127.0.0.1:8765 for persistent drafts and automatic result saving.", true);
  } catch (error) {
    byId("quiz-form").hidden = true;
    byId("report").hidden = true;
    byId("question-nav").hidden = true;
    byId("quiz-timer").hidden = true;
    byId("rough-work-toggle").hidden = true;
    byId("rough-work-panel").hidden = true;
    if (byId("screen-annotation-toggle")) byId("screen-annotation-toggle").hidden = true;
    if (byId("screen-annotation-toolbar")) byId("screen-annotation-toolbar").hidden = true;
    document.querySelector(".quiz-shell").classList.remove("rough-work-open");
    document.querySelector(".quiz-shell").classList.remove("has-navigator");
    status(`Unable to open this quiz. ${error.message}`, true);
  }
})();
