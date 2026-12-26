// A separate entry point for the performance branch preview only.
// No Firebase initialization, session cookies, imports or account API calls.
import { createPaperLoader, enablePaperLinks, loadHome, mountPaper } from './paper.mjs';

const prefix = 'speed-preview:';
const storage = {
  getItem: key => localStorage.getItem(prefix + key),
  setItem: (key, value) => localStorage.setItem(prefix + key, value),
  removeItem: key => localStorage.removeItem(prefix + key)
};
const attemptKey = id => `practice-quiz:${id}:attempt`;
const read = id => JSON.parse(storage.getItem(attemptKey(id)) || 'null');
const sync = {
  browserOnly: true, storage,
  preparePaper() {}, beginEdit() {}, endEdit() {},
  entries: () => [],
  getCachedAttempt: read,
  getAttempt: read,
  submitAttempt(id, attempt) {
    storage.setItem(attemptKey(id), JSON.stringify(attempt));
    return attempt;
  },
  resetAttempts() {
    for (const card of document.querySelectorAll('#home-papers > [data-quiz-id]')) {
      storage.removeItem(attemptKey(card.dataset.quizId));
      storage.removeItem(attemptKey(card.dataset.quizId + ':practice'));
    }
  }
};

const banner = document.getElementById('cloud-account');
banner.className = 'cloud-account-bar';
const label = document.createElement('strong');
label.textContent = 'Speed preview · Test progress stays in this browser';
const metric = document.createElement('output');
metric.className = 'cloud-sync-status';
banner.append(label, metric);
async function timeQuestion(start) {
  const pictures = [...document.querySelectorAll('#questions .question-card:not([hidden]) img.question-image')];
  try {
    await Promise.all(pictures.map(image => image.decode()));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      metric.textContent = `Question ready in ${Math.round(performance.now() - start)} ms`;
    }));
  } catch { metric.textContent = 'Question image unavailable'; }
}

async function start() {
  window.QuizCloudSync = sync;
  const load = createPaperLoader();
  window.dispatchEvent(new CustomEvent('quiz-cloud-record', { detail: { key: 'practice-quiz:theme', value: storage.getItem('practice-quiz:theme') } }));
  if (document.body.dataset.cloudPage === 'quiz') {
    mountPaper(sync, await load(document.body.dataset));
  } else {
    await loadHome();
    enablePaperLinks({ sync, load, isCurrent: () => true, onOpen: timeQuestion });
  }
}
start().catch(error => { metric.textContent = error.message; });
