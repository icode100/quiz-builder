const assert = require('node:assert/strict');
const { load, editResponse, draftKey, attemptUrl } = require('./helpers/quiz-harness.cjs');

// Only simulated storage and HTTP. Exercise both modes against the same paper.
const options = ['A', 'B', 'C', 'D'].map(id => ({ id, text: 'Option ' + id }));
const data = {
  id: 'practice-fixture', title: 'Test paper',
  questions: [
    { id: 'a', text: 'Choice', options, acceptedAnswers: ['A', 'B'], incorrectMarks: -1 / 3 },
    { id: 'b', text: 'Linked', options, correctAnswer: 'D', requiresCorrect: 'a' },
    { id: 'c', text: 'Set', type: 'msq', options, correctAnswers: ['A', 'D'], acceptedAnswerSets: [['A', 'D'], ['A', 'C']] },
    { id: 'd', text: 'Number', type: 'nat', correctRanges: [{ min: -2, max: -1 }] },
    { id: 'e', text: 'Award', options, marksToAll: true }
  ]
};
const url = 'http://127.0.0.1:8765/fixture/';
const storage = new Map(), server = new Map();
const openPractice = (overrides = {}) => load('_template', { data, storage, server, url: url + '?mode=practice', ...overrides });
const card = (h, i) => h.document.getElementById('question-card-' + i);
const feedback = (h, i) => card(h, i).querySelector('.question-feedback').textContent;
const check = (h, i) => card(h, i).querySelector('.submit-answer').click();
const go = (h, i) => h.document.getElementById('nav-question-' + i).click();

async function run() {
  const blank = await load('_template', { url: url + '?mode=practice' });
  assert.ok(blank.ids['quiz-form'].hidden && blank.ids['quiz-timer'].hidden);
  const quiz = await load('_template', { data, storage, server, url });
  assert.equal(quiz.ids.questions.querySelector('.submit-answer'), null);
  await editResponse(quiz, 'a', 'C');
  assert.equal(card(quiz, 1).hidden, false);
  await quiz.ids['quiz-form'].fire('submit');
  const quizReport = server.get(attemptUrl(quiz));
  await quiz.ids['retry-quiz'].click();
  await editResponse(quiz, 'd', '-');
  const quizDraft = storage.get(draftKey(quiz));
  const direct = await load('_template', { data, storage, server, url: url + '?view=review' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(direct.ids.report.hidden, false);
  assert.equal(direct.ids['retry-quiz'].textContent, 'Back to quiz');
  await direct.ids['retry-quiz'].click();
  assert.equal(storage.get(draftKey(quiz)), quizDraft);
  const key = draftKey(quiz) + ':practice';
  const readDraft = () => JSON.parse(storage.get(key));
  const h = await openPractice();
  assert.equal(h.ids['review-attempt'].disabled, true);
  assert.equal(h.submit.textContent, 'Finish practice');
  assert.equal(h.ids.questions.querySelectorAll('.submit-answer').length, data.questions.length);
  assert.equal(card(h, 0).querySelector('.submit-answer').type, 'button');
  assert.equal(feedback(h, 0), '');
  await check(h, 0);
  assert.match(feedback(h, 0), /Select an answer/);
  assert.equal(storage.has(key), false);

  h.ctx.setInterval = () => 1;
  h.ctx.clearInterval = () => {};
  h.ids['timer-duration'].value = '30';
  await h.ids['timer-duration'].fire('change');
  await h.ids['timer-start'].click();
  const deadline = readDraft().timer.endsAt;
  assert.ok(deadline);
  await editResponse(h, 'a', 'C');
  assert.equal(card(h, 0).hidden, false);
  assert.equal(feedback(h, 0), '');
  await check(h, 0);
  assert.match(feedback(h, 0), /^Incorrect/);
  assert.match(h.document.getElementById('nav-question-0').title, /Incorrect/);
  await editResponse(h, 'b', 'D');
  await check(h, 1);
  assert.match(feedback(h, 1), /^Not evaluated/);
  await editResponse(h, 'a', 'B');
  assert.equal(feedback(h, 0), '');
  assert.equal(feedback(h, 1), '', 'A changed prerequisite clears stale feedback');
  await check(h, 0);
  assert.match(feedback(h, 0), /^Correct/);
  await go(h, 1);
  await check(h, 1);
  assert.match(feedback(h, 1), /^Correct/);
  await editResponse(h, 'c', ['A']);
  await check(h, 2);
  assert.match(feedback(h, 2), /^Incorrect/);
  await editResponse(h, 'c', ['C', 'A']);
  assert.equal(feedback(h, 2), '');
  await check(h, 2);
  assert.match(feedback(h, 2), /^Correct/);
  await editResponse(h, 'd', '-');
  await check(h, 3);
  assert.ok(card(h, 3).querySelector('input').focused);
  assert.equal(readDraft().answers.d, '-');
  assert.equal(feedback(h, 3), '');
  await go(h, 4);
  await check(h, 4);
  assert.match(feedback(h, 4), /^Marks to all/);
  await editResponse(h, 'd', ' -2 ');
  await check(h, 3);
  assert.match(feedback(h, 3), /^Correct/);
  assert.equal(readDraft().timer.endsAt, deadline);
  assert.equal(h.ids['timer-status'].textContent, 'Running');
  assert.equal(h.ids.report.hidden, true);
  assert.equal(h.requests.filter(r => r.method === 'POST').length, 0);
  await h.ids['timer-pause'].click();
  await card(h, 3).querySelector('.mark-review').click();

  const restored = await openPractice();
  assert.equal(card(restored, 3).hidden, false);
  assert.match(feedback(restored, 3), /^Correct/);
  assert.deepEqual(readDraft().reviewFlags, ['d']);
  assert.equal(restored.ids['timer-duration'].value, '30');
  await card(restored, 3).querySelector('.clear-response').click();
  assert.equal(feedback(restored, 3), '');
  assert.match(feedback(restored, 2), /^Correct/);
  await editResponse(restored, 'd', '0');
  await check(restored, 3);
  assert.match(feedback(restored, 3), /^Incorrect/);
  await card(restored, 3).querySelector('.out-of-syllabus-toggle').click();
  assert.equal(feedback(restored, 3), '');
  await check(restored, 3);
  assert.match(feedback(restored, 3), /out of syllabus/i);
  await restored.ids['quiz-form'].fire('submit');
  const practiceUrl = url + 'practice-attempt.json';
  const report = server.get(practiceUrl);
  assert.equal(report.summary.percentage, 100);
  assert.equal(report.summary.maximum, 4);
  assert.deepEqual(report.reviewFlags, ['d']);
  assert.deepEqual(report.outOfSyllabus, ['d']);
  assert.equal(report.quizSignature, quizReport.quizSignature);
  for (const field of ['timer', 'currentQuestionId', 'checkedQuestions']) assert.ok(!(field in report));
  assert.equal(storage.has(key), false);
  await restored.ids['retry-quiz'].click();
  assert.deepEqual(readDraft().checkedQuestions, []);
  await editResponse(restored, 'c', ['B']);
  await check(restored, 2);
  const before = storage.get(key);
  await restored.ids['review-attempt'].click();
  assert.equal(restored.ids['score-value'].textContent, '100%');
  assert.equal(restored.ids['retry-quiz'].textContent, 'Back to practice');
  await restored.ids['retry-quiz'].click();
  assert.equal(storage.get(key), before);
  assert.match(feedback(restored, 2), /^Incorrect/);
  const failure = await openPractice({ fetch: (req, perform, response) => req.method === 'POST' ? response(500) : perform() });
  await failure.ids['quiz-form'].fire('submit');
  assert.match(failure.ids['status-message'].textContent, /practice-attempt.json was not saved/);
  assert.deepEqual(readDraft().checkedQuestions, ['c']);
  assert.equal(server.get(practiceUrl), report);
  await restored.ids['clear-answers'].click();
  assert.deepEqual(readDraft().checkedQuestions, []);
  assert.equal(storage.get(draftKey(quiz)), quizDraft);
  assert.equal(server.get(attemptUrl(quiz)), quizReport);
  const offline = await openPractice({ storageUnavailable: true });
  await editResponse(offline, 'a', 'A');
  await check(offline, 0);
  assert.match(feedback(offline, 0), /^Correct/);
  assert.match(offline.ids['status-message'].textContent, /Could not cache/);
  const account = new Map([[draftKey(quiz), quizDraft]]);
  const scope = data.id + ':practice';
  const cloud = { storage: {
    getItem: name => account.get(name) ?? null,
    setItem: (name, value) => account.set(name, value),
    removeItem: name => account.delete(name)
  }, async getAttempt(id) { assert.equal(id, scope); return account.get(key + ':attempt') || null; },
  async submitAttempt(id, attempt) {
    assert.equal(id, scope);
    assert.equal(attempt.quizId, data.id);
    account.set(key + ':attempt', attempt);
    return attempt;
  } };
  const hosted = () => openPractice({ window: { QuizCloudSync: cloud }, storageUnavailable: true });
  const first = await hosted();
  await editResponse(first, 'a', 'A');
  await check(first, 0);
  assert.deepEqual(JSON.parse(account.get(key)).checkedQuestions, ['a']);
  const resumed = await hosted();
  assert.match(feedback(resumed, 0), /^Correct/);
  await resumed.ids['quiz-form'].fire('submit');
  assert.equal(account.has(key), false);
  assert.equal(account.get(key + ':attempt').answers.a, 'A');
  assert.equal(account.get(draftKey(quiz)), quizDraft);
  assert.equal((await hosted()).ids['review-attempt'].disabled, false);
  console.log('Timed practice passed for individual checks, retries, navigation, timer, drafts, reports and mode isolation.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
