(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const list = byId("home-papers");
  if (!list) return;
  const cards = Array.from(list.children), filter = byId("unsolved-only"), reset = byId("reset-attempts");
  const cardChecks = new WeakMap();
  function setReviewLink(card, attempted) {
    const review = card.querySelector(".paper-review");
    if (!review) return;
    if (attempted) {
      review.setAttribute("href", `${card.querySelector(".paper-open").getAttribute("href")}?view=review`);
      review.removeAttribute("aria-disabled");
      review.removeAttribute("title");
    } else {
      review.removeAttribute("href");
      review.setAttribute("aria-disabled", "true");
      review.setAttribute("title", "This paper has not been attempted before.");
    }
  }
  function updateFilter() {
    let visible = 0;
    cards.forEach(card => { card.hidden = filter.checked && card.dataset.attempted === "true"; visible += Number(!card.hidden); });
    byId("paper-count").textContent = `Showing ${visible} of ${cards.length} papers`;
    byId("no-papers").hidden = visible > 0;
  }
  function status(message, error = false) {
    const notice = byId("home-status");
    notice.textContent = message;
    notice.classList.toggle("error", error);
    notice.hidden = !message;
  }
  filter.addEventListener("change", updateFilter);
  window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
  reset.disabled = cards.length === 0;
  reset.addEventListener("click", async () => {
    if (reset.disabled || !window.confirm(window.QuizCloudSync ? "Reset saved quiz and practice submissions for every paper? Your unfinished progress and drawings will stay." : "Reset all saved attempts? This removes quiz and timed practice submissions for every paper. Your unfinished browser drafts will stay.")) return;
    reset.disabled = true;
    try {
      if (window.QuizCloudSync) await window.QuizCloudSync.resetAttempts();
      else {
        const response = await fetch("/reset-attempts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
        if (!response.ok) throw new Error("Could not reset all saved attempts. Refresh this page to see the current status and try again.");
      }
      cards.forEach(card => {
        for (const score of card.querySelectorAll(".paper-score")) {
          cardChecks.set(score, (cardChecks.get(score) || 0) + 1);
          score.hidden = true;
        }
        card.dataset.attempted = "false";
        setReviewLink(card, false);
        const badge = card.querySelector(".paper-status");
        badge.textContent = window.QuizCloudSync ? "Not attempted" : "Quiz · Not attempted";
        badge.classList.remove("attempted");
        badge.classList.toggle("unattempted", true);
      });
      updateFilter();
      status("Saved attempts reset. All papers are unsolved again.");
    } catch (error) { status(error.message, true); }
    finally { reset.disabled = cards.length === 0; }
  });
  if (window.QuizCloudSync) {
    const number = value => Number(value.toFixed(4)).toLocaleString("en-US", { maximumFractionDigits: 4 });
    async function refreshCard(card, practice, fetchUnknown = true) {
      const quizId = card.dataset.quizId + (practice ? ":practice" : "");
      const score = card.querySelector(practice ? ".practice-score" : ".paper-score");
      const label = practice ? "Practice" : "Last score";
      const check = (cardChecks.get(score) || 0) + 1;
      cardChecks.set(score, check);
      let saved;
      try {
        saved = window.QuizCloudSync.getCachedAttempt?.(quizId);
        if (saved === undefined) {
          if (!fetchUnknown) return;
          saved = await window.QuizCloudSync.getAttempt(quizId);
        }
      }
      catch { return; }
      if (list.isConnected === false || cardChecks.get(score) !== check) return;
      const attempted = Boolean(saved?.answers && typeof saved.answers === "object" && !Array.isArray(saved.answers) && Object.values(saved.answers).some(value => value !== null));
      if (!practice) {
        card.dataset.attempted = String(attempted);
        setReviewLink(card, attempted);
        const badge = card.querySelector(".paper-status");
        badge.textContent = attempted ? "Attempted before" : "Not attempted";
        badge.classList.toggle("attempted", attempted); badge.classList.toggle("unattempted", !attempted);
      }
      score.hidden = !attempted;
      if (attempted) {
        const summary = saved.summary;
        const valid = summary && Number.isFinite(summary.score) && Number.isFinite(summary.maximum) && (summary.percentage === null || Number.isFinite(summary.percentage));
        score.querySelector(".paper-score-value").textContent = !valid ? `${label} unavailable` : summary.percentage === null ? `${label} percentage unavailable` : `${label}: ${number(summary.percentage)}%`;
        const bar = score.querySelector(".paper-score-bar"); bar.hidden = !valid || summary.percentage === null;
        if (!bar.hidden) { bar.max = 100; bar.value = Math.max(0, Math.min(100, summary.percentage)); bar.setAttribute("aria-label", `${label}: ${number(summary.percentage)}%; ${number(summary.score)} out of ${number(summary.maximum)} marks`); }
        const marks = score.querySelector(".paper-score-marks"); marks.hidden = !valid;
        if (valid) marks.textContent = `${number(summary.score)} / ${number(summary.maximum)} marks`;
      }
      updateFilter();
    }
    const existing = new Set(window.QuizCloudSync.entries().map(([key]) => key));
    cards.forEach(card => {
      refreshCard(card, false, existing.has(`practice-quiz:${card.dataset.quizId}:attempt`));
      refreshCard(card, true, existing.has(`practice-quiz:${card.dataset.quizId}:practice:attempt`));
    });
    window.addEventListener("quiz-cloud-record", event => {
      if (list.isConnected === false) return;
      const key = event.detail?.key;
      if (!key?.endsWith(":attempt")) return;
      const practice = key.endsWith(":practice:attempt");
      const card = cards.find(item => key === `practice-quiz:${item.dataset.quizId}${practice ? ":practice" : ""}:attempt`);
      if (card) refreshCard(card, practice);
    });
  }
  updateFilter();
})();
