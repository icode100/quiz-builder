# GATE CSE Practice

The hosted application at [gate-cse-practice-nine.vercel.app](https://gate-cse-practice-nine.vercel.app/) uses Firebase accounts and Firestore storage, deployed on Vercel. Sign in with Google or email to resume your responses, current question, timer, rough work and question annotations across devices. Submitted reports belong to your account. Pending changes are kept on your device when offline; the account bar shows when they reach the server. If two devices edit the same progress, choose which version to keep.

Each Home card offers **Open quiz**, **Timed practice** and **Review last attempt**. In Timed practice, start the countdown and choose **Submit answer** to check just the current response. Editing the answer clears its feedback. **Finish practice** grades all current responses and saves the practice report. Quiz and practice have separate drafts, timers, notes and reports. The Home review shortcut and Unsolved only filter follow quiz submissions. To review a practice report, open Timed practice and select **Review last attempt**. Reset saved attempts removes both types of reports and preserves your drafts and notes.

To bring existing work across, sign in and use **Import local practice**. Select your quiz browser backup or submitted `attempt.json` files. The import checks every record and refuses to overwrite different account progress. For all locally submitted reports, run `node cloud/export-local-attempts.cjs` and import the resulting `tmp/cloud-migration/submitted-attempts.json`; existing files stay unchanged.

For cloud development, install Node22 and run `npm ci`, then `npm run build`. Set the public Firebase web config and server identity using `.env.example`; never commit `.env.local` or a service-account private key. Start `npm run dev:cloud` for the built preview on8766. Firebase project: **gate-cse-practice**. Vercel builds from Git branch `main` with `vercel.json`; `.cloud-dist` contains only public allowlisted quiz files and referenced images. Firestore client access stays denied; authenticated server APIs handle all saves and regrade submissions.

Vercel deploys the app and server functions together from `main`. Firebase provides authentication and Firestore. The CLI default in `.firebaserc` selects the same project. Ordinary app deployments leave the database, indexes and rules in place.

Production uses Vercel OIDC and Google Workload Identity Federation to access the dedicated `quiz-vercel` service account without a private key. Its identity pool/provider are `vercel` in project719475848673. The provider trusts issuer `https://oidc.vercel.com/icode100s-projects`, accepts audience `https://vercel.com/icode100s-projects`, and restricts tokens to project `prj_QbgQYjjRgaTySrDFyk9VAEiAoTfF` and environment `production`. The service account has Cloud Datastore User and the custom Quiz Login Sessions role (`firebaseauth.users.get`, `firebaseauth.users.createSession`); only the matching pool principal receives Workload Identity User. IAM Service Account Credentials and Security Token Service APIs must be enabled. Production environment identifiers are listed in `.env.example`; previews do not inherit production access.

The API runs in Mumbai beside the Firestore region. Startup reads small revision metadata and the current paper's progress; imported notebooks load per question and pending drawing uploads continue in the background. Browser-storage stalls and incomplete network responses have deadlines, with saved offline work preserved on failure. A large backup must not delay opening the first question.

Recently used tests and drawings use an account-specific browser LRU cache in IndexedDB. Cached progress appears first while cloud updates are checked in the background. Clean cached records are limited to256 entries or approximately32MiB; the active test, unsynced edits and active drawings are protected. Eviction removes only a local copy, so an older page downloads again when needed. Browser caches stay separate on each device; Firebase remains responsible for cross-device sync. Existing offline work migrates without being cleared.

For Safari-compatible Google sign-in, set `FIREBASE_AUTH_DOMAIN` to the production hostname. The Vercel auth-helper proxy keeps redirects on that hostname. Add the hostname to Firebase Authentication's authorized domains and add `https://HOST/__/auth/handler` to the existing Google OAuth web client's redirect URIs, preserving its Firebase defaults. Set `APP_ORIGIN` to the matching HTTPS origin in Production; preview deployments need their own matching origin.

Vercel Production also requires `NODE_OPTIONS=--experimental-require-module` for Firebase Admin Auth's CommonJS/ESM dependencies. This is Vercel's [documented interoperability setting](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration#experimental-nodejs-require-of-es-module). Keep the literal SDK imports in the server loader so Vercel includes their runtime files.

Run `npm run test:cloud` for account, storage, grading, conflict, offline, import and deployment-boundary checks. `node cloud/emulator-preview.cjs` runs a local demo-only Firebase preview for testing; it does not access the real project. The local practice launcher instructions below remain available for existing browser work.

# quiz-builder

Local GATE CSE practice quizzes with black and light themes, blue accents, and original PDF question images.

Use **Review last attempt** on Home to open a saved quiz report without changing your draft. Choose **Timed practice** on any [Home](http://127.0.0.1:8765/) card. Choose a timer preset and press **Start**. **Submit answer** gives feedback under the current question and on the map while the timer runs. Change your answer to try again, or use **Next** to move on. **Finish practice** grades the entire paper using your latest responses and saves the report for **Review last attempt**. [Try 2025 Set 1](http://127.0.0.1:8765/gate-cse-2025-set-1/?mode=practice)

Quiz and timed practice have separate browser drafts, timers, rough work, annotations and saved reports. The browser remembers which answers you checked. The local server saves finished practice reports in `practice-attempt.json` and quiz reports in `attempt.json`. Home shows both scores. The badge and **Unsolved only** track full quizzes. **Reset saved attempts** covers both modes.

[GATE CSE 2017 Set 2, session 2](http://127.0.0.1:8765/gate-cse-2017-set-2/) contains 65 questions (45 MCQ, 20 NAT), 100 marks, and 65 original 240 DPI crops. The supplied paper and key stay unchanged in Downloads. Run `node tests/quiz-2017-set-2.test.cjs` for its independent key, scoring, asset and persistence checks.

[GATE CSE 2024 Set 2, session 6](http://127.0.0.1:8765/gate-cse-2024-set-2/) contains 65 questions (32 MCQ, 18 MSQ, 15 NAT), 100 marks, and original 240 DPI question crops. Supplied originals remain outside the quiz folder. Run `node tests/quiz-2024-set-2.test.cjs` for its key, crop, grading and persistence checks.

Double-click [start-quiz.cmd](start-quiz.cmd) to start/reuse the small local server and open the quiz list in your default browser. Node.js must be available; no npm packages or internet connection are needed.

The home page and quizzes share remembered light/dark mode, rounded white or dark blue-black cards, and soft shadows. Royal-blue primary actions, teal cache/progress feedback, and an amber dashed **Out of syllabus** state make actions and status easier to distinguish. **Clear response** uses soft pastel rose styling with readable text and a gentle hover; **Clear answers** stays quiet. **Mark for review** uses a blue outline and a solid selected state. A distinct timer readout, separated map counts/legends, visible **Previous**/**Next**/**Skip question** labels, and clearer home/filter cards improve scanning. The pitch-black dark page, pale light background, keyboard-accessible sun/moon theme pill showing **Light** or **Dark**, and percentage/bar/marks order remain.

Question images follow the theme, including reports: original white paper with dark text in light mode, and CSS-inverted black paper with white text in dark mode. Original PNGs, diagrams, and equations stay intact. Click an image to open its original colors at full resolution; printed reports use those original white-paper colors. New quizzes inherit the same styling from `_template`.

Each practice question shows its wrong-answer deduction beside its marks, for example **2 marks · Negative marks: 2/3**. Questions without a deduction show **No negative marking**; older papers retain their own penalties.

On screens up to 760px wide, question images keep a readable minimum width of 720px. Scroll sideways within the image to see the remaining content; the surrounding page and controls stay within the screen. Desktop and printed layouts retain their normal sizing.

Click the calculator icon at the bottom right of the quiz or home page to open the shared scientific calculator; its accessible name remains **Calculator** and its tooltip **Open calculator**. It supports editable expressions, parentheses, powers, roots, logarithms, trigonometry with **DEG/RAD**, factorials, combinations/permutations, **Ans**, and memory controls. Move it by dragging its heading (or focus the heading and use arrow keys), close it with **×** or **Escape**, or use **↗** to open it in a separate tab. Closing and reopening the panel preserves its current calculation; reloading starts fresh. Calculations use JavaScript floating-point arithmetic.

The calculator is available whenever the quiz server runs, also at [http://127.0.0.1:8765/_calculator/](http://127.0.0.1:8765/_calculator/). Its files live once in `_calculator/`; the server adds the launcher to quiz pages, including future quizzes, without copying or changing their files. The calculator itself loads on first opening, uses no extra process or package, follows the page theme, and stays out of printed reports. It never changes quiz responses, timer state, browser drafts, or saved submissions.

Click the **Rough work** pen icon in any quiz to open a drawing notebook beside the test. Choose **Pen**, **Highlighter**, or **Eraser**, a color and stroke width, then draw with a mouse, trackpad, touch, or stylus. The dot pointer shows the selected stroke width at the current page size. Fine uses the same pointer size as Medium while drawing its original fine line. The paper fills the rough-work area and expands when more space becomes available; existing handwriting keeps its proportions. Longer pages scroll when the area gets shorter. Choose **Blank**, **Dotted**, **Ruled**, or **Grid** paper; new pages start Dotted, and each question remembers its paper choice. **Undo**, **Redo**, and **Clear page** apply to the current question's ink; Clear page can be undone and keeps the paper style. Ctrl/Cmd+Z undoes, and Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z redoes while the notebook is focused.

Each question has its own rough-work page. Completed strokes save automatically in this browser and restore after reopening. Pages remain through Submit, Clear answers, Attempt again, and saved Review; use Clear page to remove the current page's ink. Notes are separate from quiz responses and scoring, and browser-data removal can erase them. If saving fails, keep the tab open; the notebook shows its own warning without replacing quiz warnings.

**Question map** in the notebook header, the pen button, or **Escape** while the panel is focused returns to the map. Previous/Next stay available; on small screens the workspace sits below the test. The notebook and paper follow the current theme: light paper with dark ink in light mode, dark paper with white neutral ink in dark mode. Other ink colors adjust for readability, including existing drawings. It is also available in reports and saved Review, closes on refresh, and stays out of printed quiz reports. External screen annotation tools remain usable, but their own marks are not captured.

The home page lists papers by year, newest first, and automatically places new quizzes in order. Sets within a year stay in natural order (Set 1, Set 2, Set 10). Cards show green **Attempted before** when the latest `attempt.json` has at least one non-null answer, otherwise red **Not attempted**. Attempted cards show the last verified percentage first, its percentage bar immediately below, then earned/eligible marks beneath the bar. Scores are recomputed from saved responses, syllabus exclusions, and the answer key; stale or invalid submissions show **Last score unavailable**. Negative percentages and marks remain visible, with an empty bar. If every question is excluded, the percentage is unavailable and marks are 0/0.

Turn on the **Unsolved only** switch to hide attempted papers. **Reset saved attempts** asks for confirmation and removes all saved submissions, marking papers unsolved and hiding their scores; unfinished browser drafts remain intact.

On macOS, with Node.js available, run this from the project folder (or double-click `start-quiz.command`) to start/reuse the server without opening a browser:

```bash
bash start-quiz.command
```

Add `--with-browser` to open the quiz list automatically: `bash start-quiz.command --with-browser`. With the existing Mac shell alias, use `quiz-start` for no browser or `quiz-start --with-browser` to open it. The existing `--no-browser` flag is also accepted. Open the list manually at [http://127.0.0.1:8765/](http://127.0.0.1:8765/).

Use `bash stop-quiz.command` (or the Mac `quiz-stop` alias) to stop the recorded server. Copy your existing `attempt.json` and `practice-attempt.json` files into matching folders on the Mac to retain reports and attempted markers, since Git excludes them. Unfinished browser drafts do not transfer automatically between computers.

For PowerShell terminal commands, create your profile if missing and open it:

```powershell
if (!(Test-Path $PROFILE)) { New-Item -ItemType File -Path $PROFILE -Force | Out-Null }
notepad $PROFILE
```

Add these functions, save, and reload with `. $PROFILE`:

```powershell
function quiz-start { powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\Users\ipsdas\Documents\ChatGPT\Quiz\start-quiz.ps1' -NoBrowser }
function quiz-stop  { powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\Users\ipsdas\Documents\ChatGPT\Quiz\stop-quiz.ps1' }
```

`quiz-start` runs without opening a browser; `quiz-stop` stops only this workspace's server owned by your user. The draft cache and submitted files remain intact.

Unfinished answers, review flags, syllabus exclusions, timer state, and the last viewed practice question cache automatically in your browser and restore after reopening. Always use the same browser/profile and `http://127.0.0.1:8765`; opening HTML files directly uses a different, unreliable storage origin. Clearing browser data or ending a private session can erase drafts.

Both modes show one question at a time using the paper's original numbers. In regular quiz mode, choosing an MCQ option saves it and advances automatically. In either mode, use **Next** or Enter from an answer input for multiple-select and numerical answers. Enter keeps invalid numerical input on its question and never submits. **Previous**, **Next**, and **Skip question** keep your existing responses, review marks, and syllabus exclusions. Use **←/→** to move between practice questions and **A–D** to select an MCQ option or toggle an MSQ option. **M** toggles Mark for review and **O** toggles Out of syllabus on any question type. Text fields, selectors, notebook and calculator keep their own keys; numerical questions keep normal input validation, with M/O available to toggle flags while typing a numerical response. Keyboard navigation stops at the first/last question and never submits. The first and last questions do not wrap, and reaching the end never submits automatically. You can also select any question from the existing map. **Clear response**, **Mark for review**, and **Out of syllabus** remain beside each question; Submit remains available.

Numerical questions have a small **123** button beside the answer box. It opens a pen-friendly number pad with digits, decimal point, ±, backspace and C (clear); Done closes it. Wide screens place it in the map sidebar so the question stays visible. Small screens, Rough work and Screen annotation use a compact popover beside the answer, without reducing the question width. The custom pad suppresses the native phone keyboard while open. You can still type normally when it is closed. Pad edits use the same answer validation and autosave, including unfinished minus signs; they never advance or submit. The open/closed choice follows numerical questions for this page visit only.

Use **Screen annotation** to draw directly on a question, including in browser fullscreen. Choose Pen, Highlight or Eraser, an ink color and width. **Undo**, **Redo** and **Clear annotations** affect only that question's marks. Drag the palette heading, or focus it and use arrow keys, to move the tools. **Done** returns to normal clicking while keeping your marks visible. Annotations follow each question and save separately in this browser; they do not change answers, scores or rough-work notes.

Use **Home** at the top to return to the paper list with your browser draft preserved. Refreshing or reopening starts at your last viewed practice question, even if you had not answered it. Older drafts without a saved question start at the first question. Report navigation leaves the cached practice question unchanged. **Back to quiz** after saved Review restores your prior question; **Clear answers** and a fresh **Attempt again** start at the first question. Reports remain a scrolling question-by-question list.

The compact line below the paper title shows **Maximum marks X · Valid questions Y of total**, even with paper details collapsed. It updates immediately when you toggle Out of syllabus and reflects the current practice or report's exclusions, including saved Review. Restoring a draft or using Clear answers, Attempt again, or Back to quiz keeps the line in step with that view. Without exclusions, maximum marks are 150 for 2007 and 100 for the other papers.

The compact green test-progress panel shows the percentage of included questions you have answered, to one decimal place, plus **N of M in-syllabus questions answered**, with a thin, inset 6px progress rail with rounded track and fill caps beneath the labels. It uses the same included-question count as **Valid questions** above. Answers, clearing, syllabus exclusions, draft restoration, and Retry update it; viewing questions, review flags, time, correctness, and marks do not add progress. If every question is excluded, the rail is empty and the percentage shows **—**. Compact cache and error messages remain below the progress in the same panel and remain visible in reports; the progress portion hides in reports and print.

The **N of M answered** counter also counts only in-syllabus questions: excluded responses do not count toward N, and excluded questions do not count toward M. Including a question again restores its saved response to the count.

Laptop practice uses a compact layout with readable question-width images, evenly aligned horizontal options, and numerical input near Clear/Review/Out of syllabus. Long questions and ordered image parts scroll naturally instead of shrinking to fit the screen. Option labels stay on one line; action controls can move to the next row when needed. Open **Paper details and marking instructions** for the source and exam directions. Full-resolution image links remain available for optional detail. Smaller windows and expanded details allow normal scrolling; reports and print retain their normal sizing.

Each quiz has a countdown with six presets: **180, 150, 120, 90, 60, or 30 minutes** (default 180). Choose a duration, then use **Start**, **Pause**, or **Reset**. Choosing another preset or Reset leaves the timer paused at that duration. It restores with your browser draft, counting elapsed time while closed if it was running. At zero it stops and displays a message; you can keep answering.

Clicking **Submit and check answers** or **Finish practice** resets the timer, including when numerical input is invalid or saving fails. Clear answers preserves it. Reviewing a saved report hides the timer while a running timer keeps counting; Back to quiz shows the remaining time. Timer state never enters saved submissions, and the timer is hidden in reports and print.

**Mark for review** beside **Clear response** toggles a solid blue marker in the practice map. Flags restore with your browser draft and do not affect scoring. Clear response keeps its flag; Clear answers and fresh Attempt again clear flags. Submit keeps a flag snapshot in the report and saves it in `attempt.json`. A successful save clears the draft and practice flags; invalid input or a failed save keeps them. Saved Review uses the submitted flags, and Back to quiz restores your prior draft/view and flags. Older submissions without saved flags remain readable but cannot show past review marks.

Use **Out of syllabus** beside those controls to exclude a question from scoring. This is a manual choice: mark the questions you want to leave out for your syllabus. Excluded questions retain their responses and review flags, and contribute neither earned marks nor maximum marks, including marks-to-all awards. Toggle again to include the question. An included linked question can be scored independently when its prerequisite is excluded; its original penalty is preserved. Clear response keeps the exclusion; Clear answers and fresh Attempt again clear all exclusions. Exclusions restore with your draft and are saved with Submit. Successful saving clears practice exclusions while keeping the report snapshot; invalid input or a failed save preserves them. Saved Review uses its saved exclusions, and Back to quiz restores the practice view. Older submissions without exclusions include every question.

Reports, Save report, Print report, and home cards prioritize percentage: earned marks divided by the maximum marks of included questions, multiplied by 100. The paper's original question weights and negative marking still apply. Earned/eligible marks remain visible. Negative percentages remain visible; visual bars stay within 0–100. Excluding every question makes the percentage unavailable and leaves 0/0 marks. Historical paper totals and score examples below assume no questions are excluded.

After Submit and in **Review last attempt**, the map shows green **Correct**, red **Incorrect**, neutral **Unanswered**, and **Out of syllabus** questions. Linked answers that cannot be evaluated appear amber; marks-to-all awards appear blue. Marked questions show **★** instead of the usual status symbol while keeping their outcome color.

The question map highlights the active practice question with an extra blue ring when you navigate, select an MCQ option, or choose a map number. Scrolling does not change the practice question. In reports, the ring follows scrolling, focus, and map jumps. It stays separate from attempted, marked-for-review, and invalid-answer indicators and is announced with `aria-current` for assistive technology.

If caching fails, keep the tab open. Attempt again remains usable and keeps the failure warning visible.

Submit displays your percentage, earned/eligible marks, and question-by-question report and saves the latest submission to that quiz's `attempt.json`. The draft clears only after saving succeeds. **Review last attempt** is enabled only if that file has at least one non-null answer; otherwise its disabled button shows **This paper has not been attempted before.** on hover. Review opens the saved report without changing current practice; **Back to quiz** returns to your prior view. **Attempt again** starts fresh practice while preserving the saved submission. Save report and Print report remain available.

Available quizzes, after starting the server:

The [2025 Set 2 quiz](http://127.0.0.1:8765/gate-cse-2025-set-2/) matches CS2/session 2: 65 questions, 100 marks, 32 MCQs, 18 MSQs and 15 numerical questions. Its 65 original 240 DPI crops preserve diagrams, equations, code and watermarks. The supplied PDFs remain unchanged in Downloads. Single-correct-option MSQs and inclusive numerical ranges follow the key exactly. Independent checks: `node tests/quiz-2025-set-2.test.cjs`.

- [GATE CSE 2025, Set 1, session 1](http://127.0.0.1:8765/gate-cse-2025-set-1/)
- [GATE CSE 2025, Set 2, session 2](http://127.0.0.1:8765/gate-cse-2025-set-2/)
- [GATE CSE 2021, Set 1, session 5](http://127.0.0.1:8765/gate-cse-2021-set-1/index.html)
- [GATE CSE 2021, Set 2, session 6](http://127.0.0.1:8765/gate-cse-2021-set-2/index.html)
- [GATE CSE 2020, session 6](http://127.0.0.1:8765/gate-cse-2020/index.html)
- [GATE CSE 2019](http://127.0.0.1:8765/gate-cse-2019/index.html)
- [GATE CSE 2018](http://127.0.0.1:8765/gate-cse-2018/)
- [GATE CSE 2017, Set 1, session 1](http://127.0.0.1:8765/gate-cse-2017-set-1/)
- [GATE CSE 2016, Set 1](http://127.0.0.1:8765/gate-cse-2016-set-1/)
- [GATE CSE 2016, Set 2](http://127.0.0.1:8765/gate-cse-2016-set-2/)
- [GATE CSE 2015, Set 1, 7 February forenoon](http://127.0.0.1:8765/gate-cse-2015-set-1/)
- [GATE CSE 2015, Set 2, 7 February afternoon](http://127.0.0.1:8765/gate-cse-2015-set-2/)
- [GATE CSE 2015, Set 3, 8 February forenoon](http://127.0.0.1:8765/gate-cse-2015-set-3/)
- [GATE CSE 2014, Set 1, session 7](http://127.0.0.1:8765/gate-cse-2014-set-1/)
- [GATE CSE 2014, Set 2, session 8](http://127.0.0.1:8765/gate-cse-2014-set-2/)
- [GATE CSE 2014, Set 3, session 9](http://127.0.0.1:8765/gate-cse-2014-set-3/)
- [GATE CSE 2013, Booklet A](http://127.0.0.1:8765/gate-cse-2013/)
- [GATE CSE 2012, Booklet Code A](http://127.0.0.1:8765/gate-cse-2012/)
- [GATE CSE 2010](http://127.0.0.1:8765/gate-cse-2010/)
- [GATE CSE 2011, Code A](http://127.0.0.1:8765/gate-cse-2011/)
- [GATE CSE 2009](http://127.0.0.1:8765/gate-cse-2009/)
- [GATE CSE 2007](http://127.0.0.1:8765/gate-cse-2007/)

The 2007 paper has 85 MCQs totaling 150 marks. The 2009 paper has 60 MCQs totaling 100 marks; the later papers each have 65 questions totaling 100 marks. Original question crops preserve diagrams and equations. New quizzes record source filenames and hashes without duplicating supplied PDFs. Builder guidance: `AGENTS.md`.

The 2025 Set 1 quiz matches CS1/session 1 and preserves printed GA 1–10 / CS 11–65 numbering. Its 30 MCQs, 13 MSQs and 22 numerical questions total 100 marks. All 66 original 240 DPI crops retain the source content, including the split CS 11 question. Numerical ranges and single-answer MSQs follow the supplied key exactly; scoring follows the [official GATE 2025 rules](https://gate2025.iitr.ac.in/question-paper-pattern.html). Both supplied PDFs remain unchanged outside the quiz folder. Independent key, crop, grading, draft/review and disposable-server checks run with `node tests/quiz-2025-set-1.test.cjs`.

The 2007 quiz completes all 36 missing key entries, corrects four supplied answers, and explicitly clarifies Q15's defective loop-count wording. Its 97 original image crops include a restored grammar from the original exam scan. It uses the 2007 penalties (-0.25/-0.5) and five linked pairs, 76/77 through 84/85. The completed key and derivations are in `gate-cse-2007/KEY-NOTES.txt`; checks run with `node tests/quiz-2007.test.cjs`.

The 2009 quiz preserves the supplied paper and screenshot key, with 69 sharp image parts. Its practice key completes eight blanks, corrects Q11/Q13, preserves the supplied alternatives, and documents Q47's ambiguous wording in `gate-cse-2009/KEY-NOTES.txt`. Original-exam scan crops restore missing notation in affected questions. Linked-answer rules apply to 57/58 and 59/60: the second scores only when the first is correct and has no negative marking. Its checks run with `node tests\quiz-2009.test.cjs` and `node tests\quiz-linked.test.cjs`.

The 2011 quiz matches booklet Code A to that column of the supplied multi-code key. It preserves CS 1–55 then GA 56–65, with 65 MCQs and 100 marks. Shared passages, code and diagrams accompany both members of their pairs. Linked 52→53 and 54→55 follow the cover's dependency and zero-penalty rules; common-data questions remain independent. The 69 original crops form 73 displayed parts. Source PDFs stay unchanged outside the quiz folder. Independent checks run with `node tests/quiz-2011.test.cjs`.

The 2012 quiz uses Booklet Code A with 65 MCQs, 100 marks, and printed CS 1–55 then GA 56–65 order. Its six marks-to-all entries award 10 marks even unanswered; linked pairs 52/53 and 54/55 follow the supplied exam directions. All 69 sharp original crops preserve shared contexts as 73 displayed parts. The source PDFs remain unchanged in Downloads, with filenames and hashes recorded in quiz data. Independent checks run with `node tests/quiz-2012.test.cjs`.

The 2019 quiz has 41 MCQ and 24 NAT questions. Its verified key retains the C/D alternative for CS-12 and the two separate numerical ranges for CS-42. Source filenames and printed set labels are preserved; no session number is inferred. Its independent checks run with `node tests\quiz-2019.test.cjs`.

The 2018 quiz has 41 MCQ and 24 NAT questions, with 65 original 240 DPI question crops. It preserves the supplied inclusive ranges for CS-15, CS-16, CS-23, and CS-44. The original PDFs remain in their supplied location; the quiz works entirely from its local crops and verified data. Its independent checks run with `node tests/quiz-2018.test.cjs`.

The 2017 Set 1 quiz has 45 MCQ and 20 NAT questions, totaling 100 marks, from 11 February 2017, session 1. It preserves the source order and numbering: CS 1–55, then GA 56–65. Its 65 original 240 DPI crops retain the supplied images and notation; the two source PDFs remain unchanged in Downloads. CS-45 accepts 86.5–89.5 and CS-50 accepts 1.49–1.52, inclusive; CS-49 is exactly −16. MCQ penalties use the official full-precision one-third rule. Independent key, crop, grading, persistence, and disposable-server checks run with `node tests/quiz-2017-set-1.test.cjs`.

The 2016 Set 2 quiz contains 38 MCQ and 27 NAT questions, 100 marks, and 65 complete original 240 DPI crops. It preserves GA 1–10 then CS 1–55 (printed GA Set-6 / CS Set B). Supplied PDFs remain in Downloads. Run `node tests/quiz-2016-set-2.test.cjs` for independent key, image, scoring, draft/report/review and disposable-server checks.

The 2016 Set 1 quiz has 39 MCQ and 26 NAT questions, totaling 100 marks, with 65 original 240 DPI crops. It retains GA 1–10 followed by CS 1–55 and records the printed GA Set-5 / CS Set A labels without inferring a session. CS-8 accepts 3–4, CS-27 accepts 197.9–198.1, CS-29 accepts 0.33–0.34, and CS-32 accepts 33–34, all inclusive. Other NAT keys are exact. Its source PDFs remain unchanged in Downloads. Independent checks run with `node tests/quiz-2016-set-1.test.cjs`.

The 2015 Set 1 quiz uses the supplied combined question/key, preserving GA 1–10 and CS 11–65. The separately supplied paper arranges the same questions differently; its order is not used for answer mapping. There are 45 MCQ, 20 NAT and 65 original crops, without answer annotations or coloured key lists. CS-39 accepts 0.40–0.46 inclusive; other numerical keys are exact. Originals stay unchanged outside the quiz folder. Independent checks run with `node tests/quiz-2015-set-1.test.cjs`.

The [2015 Set 2 quiz](http://127.0.0.1:8765/gate-cse-2015-set-2/) contains 65 questions (43 MCQ, 22 NAT), 100 marks and 65 original crops. It follows the combined key's GA 1–10 / CS 11–65 numbering; all questions were matched by content to the differently ordered clean paper. CS-42 accepts 6.1–6.2 inclusive. Originals remain unchanged outside the quiz folder. Independent checks: `node tests/quiz-2015-set-2.test.cjs`.

The [2015 Set 3 quiz](http://127.0.0.1:8765/gate-cse-2015-set-3/) contains 65 questions (45 MCQ, 20 NAT), 100 marks and 65 original crops. It follows the combined key's GA 1–10 / CS 11–65 numbering, matched by content to the clean paper. CS-17 accepts 612–613 and CS-36 accepts 308–310 inclusive. Originals remain unchanged outside the quiz folder. Independent checks: `node tests/quiz-2015-set-3.test.cjs`.

The 2014 Set 1 quiz is available at [http://127.0.0.1:8765/gate-cse-2014-set-1/](http://127.0.0.1:8765/gate-cse-2014-set-1/). It contains 65 questions, 100 marks, 40 MCQs and 25 NATs in printed GA 1–10 / CS 1–55 order. The key identifies Session 7; printed headers say GA Set-7 and CS Set-1. The separate GATE 2014 watermark objects were removed before making the 65 sharp question crops; question content and supplied originals are unchanged. Marking follows page 4 of the supplied paper. Independent checks run with `node tests/quiz-2014-set-1.test.cjs`.

The [2010 quiz](http://127.0.0.1:8765/gate-cse-2010/) has 65 MCQs, 100 marks and two linked pairs, 52/53 and 54/55. Its supplied screenshot key needed seven corrections, two completed blanks and a resolved duplicate Q60; `gate-cse-2010/KEY-NOTES.txt` records the full reconciled practice key and derivations. Six original-exam crops restore defective reproduced questions, including Q65's missing third digit 3. All source files remain unchanged outside the quiz folder. Independent checks: `node tests/quiz-2010.test.cjs`.

The 2013 Booklet A quiz has 65 MCQs and 100 marks, retaining CS 1–55 then GA 56–65 and using only ORS key column A. CS-42/47 receive marks to all; linked pairs 52/53 and 54/55 follow the cover's dependent grading and zero dependent penalty. Its 69 original PNG crops repeat shared context on every relevant slide. Blank scores 4/100; perfect scores 100/100. Supplied PDFs remain unchanged outside the folder, with hashes and crop provenance in data. Independent checks run with `node tests/quiz-2013.test.cjs`.

The [2014 Set 2 quiz](http://127.0.0.1:8765/gate-cse-2014-set-2/) matches the supplied Session 8 key: 65 questions, 100 marks, 42 MCQs and 23 numerical questions in GA 1–10 / CS 1–55 order. Its 65 original 240 DPI crops retain all question content and watermarks. The source PDFs remain unchanged in Downloads. Inclusive ranges and exact one-third MCQ penalties follow the supplied key and paper instructions. Independent checks: `node tests/quiz-2014-set-2.test.cjs`.

The [2014 Set 3 quiz](http://127.0.0.1:8765/gate-cse-2014-set-3/) matches the supplied Session 9 key: 65 questions, 100 marks, 47 MCQs and 18 numerical questions in GA 1–10 / CS 1–55 order. Its 65 original 240 DPI crops preserve all content and watermarks; the supplied PDFs remain unchanged in Downloads. CS-43 accepts 1.50–1.60 inclusive; other numerical answers are exact. Original one-third MCQ penalties apply. Independent checks: `node tests/quiz-2014-set-3.test.cjs`.

Git excludes personal `attempt.json` and `practice-attempt.json` files and temporary renders in `tmp/`; they remain available locally.

Timer and shared-interface checks: `node tests/quiz-timer.test.cjs` and `node tests/quiz-runtime.test.cjs`; tests use simulated storage or temporary folders.

Syllabus exclusions, percentage scoring, and last-question restoration: `node tests/quiz-syllabus.test.cjs` and `node tests/quiz-server.test.cjs`.

Report-map and saved-review-flag checks: `node tests/quiz-report-map.test.cjs`. Current-question map checks: `node tests/quiz-current-question.test.cjs`.

Rough-work checks: `node tests/rough-work-engine.test.cjs`, `node tests/rough-work-notebook.test.cjs`, and `node tests/quiz-rough-work.test.cjs`; tests use simulated drawing/storage and disposable quiz state.

Calculator checks: `node tests/calculator-engine.test.cjs`, `node tests/calculator-ui.test.cjs`, `node tests/calculator-launcher.test.cjs`, and `node tests/quiz-calculator.test.cjs`; the HTTP tests use disposable quiz folders.

GATE CSE 2024 Set 1 (CS1, session 5) is available at http://127.0.0.1:8765/gate-cse-2024-set-1/. It contains 65 questions (29 MCQ, 20 MSQ, 16 NAT), 100 marks, and 65 original 240-DPI PNG crops. Supplied PDFs remain unchanged in Downloads; hashes and crop provenance are recorded in quiz-data.js. Run `node tests/quiz-2024-set-1.test.cjs` for key, assets, choice/subset/range grading and score checks. No personal attempt is created by these tests.

GATE CSE 2023 (session 1): [Open quiz](http://127.0.0.1:8765/gate-cse-2023/) — 65 questions, 100 marks; original crops and supplied-key exceptions preserved.

GATE CSE 2022 (Session 1) is available at [Open quiz](http://127.0.0.1:8765/gate-cse-2022/): 65 questions, 100 marks, verified supplied key and original question crops.
