// One shared paper shell. Only public question data and images are prefetched.
export function createPaperLoader(fetchFile = fetch) {
  let last;
  return function load({ paperSrc, quizId }) {
    if (last?.src === paperSrc && last?.quizId === quizId) return last.promise;
    const promise = fetchFile(paperSrc).then(async response => {
      if (!response.ok) throw new Error('Could not load this paper. Refresh and try again.');
      const paper = await response.json();
      if (paper.data?.id !== quizId || !Array.isArray(paper.data.questions)) throw new Error('This paper has changed. Refresh to load the new version.');
      return paper;
    });
    last = { src: paperSrc, quizId, promise };
    promise.catch(() => { if (last?.promise === promise) last = null; });
    return promise;
  };
}

export function mountPaper(sync, paper) {
  window.QUIZ_DATA = paper.data;
  sync.images = paper.images;
  window.startQuizPaper();
}

export function loadHome() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = document.body.dataset.homeSrc;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Home could not load. Refresh to retry.'));
    document.body.append(script);
  });
}

// Home already has a verified user and an active sync loop. Keep both on a
// normal click. Modified clicks, bookmarks and reloads use the standalone page.
export function enablePaperLinks({ sync, isCurrent, load, onOpen }) {
  const home = document.querySelector('.home-page');
  const template = document.getElementById('paper-shell');
  if (!home || !template || !window.startQuizPaper) return;
  let opening = false, timer, previous;
  const warm = event => {
    const card = event.target.closest?.('[data-paper-src]');
    if (!card || opening || navigator.connection?.saveData || (previous === card && event.type === 'pointerover')) return;
    clearTimeout(timer);
    previous = card;
    timer = setTimeout(() => {
      if (opening || !home.isConnected) return;
      load(card.dataset).catch(() => {});
      if (card.dataset.firstImage) {
        const first = new Image();
        first.fetchPriority = 'low';
        first.src = card.dataset.firstImage;
      }
    }, event.type === 'pointerover' ? 120 : 0);
  };
  for (const type of ['pointerover', 'focusin', 'pointerdown']) home.addEventListener(type, warm);

  home.addEventListener('click', async event => {
    const link = event.target.closest?.('a.paper-open[href]');
    const card = link?.closest('[data-paper-src]');
    if (!card || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
    const url = new URL(link.href);
    const { quizId, quizFolder, paperSrc } = card.dataset;
    if (url.origin !== location.origin || url.pathname !== `/${quizFolder}/`) return;
    if (opening) { event.preventDefault(); return; }
    if (document.getElementById('reset-attempts').disabled || !isCurrent()) return;
    event.preventDefault();
    const start = performance.now();
    opening = true;
    clearTimeout(timer);
    home.inert = true;
    link.setAttribute('aria-busy', 'true');
    const status = document.getElementById('home-status');
    status.textContent = 'Opening paper…';
    status.hidden = false;
    const scope = quizId + (url.searchParams.get('mode') === 'practice' ? ':practice' : '');
    try {
      const [paper] = await Promise.all([load(card.dataset), sync.preparePaper(scope)]);
      if (!isCurrent() || !home.isConnected) return;
      const shell = template.content.cloneNode(true);
      history.pushState(null, '', url.href);
      shell.querySelector('#theme-toggle').replaceWith(document.getElementById('theme-toggle'));
      // The standalone quiz registers document-wide shortcuts, drawing layers
      // and listeners. Restore a fresh Home document on browser Back.
      window.addEventListener('popstate', () => {
        if (location.pathname !== url.pathname) location.reload();
      });
      Object.assign(document.body.dataset, { cloudPage: 'quiz', quizId, quizFolder, paperSrc });
      home.replaceWith(shell);
      template.remove();
      window.scrollTo(0, 0);
      mountPaper(sync, paper);
      const title = document.getElementById('quiz-title');
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      onOpen?.(start);
    } catch (error) {
      if (!isCurrent()) return;
      if (!home.isConnected) { location.reload(); return; }
      home.inert = false;
      opening = false;
      link.removeAttribute('aria-busy');
      status.textContent = error.message || 'Could not open this paper. Try again.';
      link.focus({ preventScroll: true });
    }
  });
}
