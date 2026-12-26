# Issues and fixes

Based on Git history, project notes and regression tests. Add one short bullet per fix.

## Loading and sync

- Rapid edits caused repeated uploads. Save locally first and debounce cloud writes by 400 ms.
- Imported notebooks delayed startup. Fetch drawing data only for the active question.
- Repeat visits waited on the network. Restore confirmed account data from IndexedDB and refresh in the background.
- Large caches kept growing. Evict old clean records while keeping pending edits, conflicts and active work.
- Stalled reads blocked startup. Bound storage and network waits and protect unread offline changes.
- Older responses could replace newer edits. Check revisions, keep conflicting versions and let the user choose.
- Opening a paper repeated sign-in and asset checks. Reuse the Home session, preload the selected paper and cache versioned public files.

## Quiz and reports

- Refresh lost the current position or timer. Restore the question ID and running deadline or paused duration.
- Incomplete numbers could disrupt grading. Keep raw input in drafts and block submission until corrected.
- Failed saves risked losing work. Keep the draft and report until the server confirms the submission.
- Review could show an empty attempt or disturb a draft. Require a saved response and restore the draft on Back.
- The 2007, 2009 and 2010 practice keys had gaps or conflicting entries. Reconcile them against the papers and record the corrections.
- Saved scores could be stale. Recompute from responses and the paper key, including linked and excluded questions.
- Practice feedback could become stale. Clear affected checks on edits and keep quiz and practice saves separate.

## Display and input

- Question images were inverted in light mode. Invert question images only in dark mode.
- Paper image issues affected 2022 GA-5 and 2024 Set 2. Replace the GA-5 crop and trim excess margins.
- Floating tools covered mobile navigation. Reserve space for the navigation controls.
- Resizing distorted handwriting. Grow notebook pages proportionally and keep annotation layers aligned.

## Accounts and deployment

- The hosted code and local quizzes were on separate branches. Merge them on `main`, point Vercel there and keep generated builds and local settings out of Git.
- Google sign-in had redirect issues. Use same-tab sign-in and proxy Firebase auth helpers on the app domain.
- Vercel functions missed Firebase dependencies. Use explicit SDK imports and enable Node module compatibility.
- A successful retry left an old connection error visible. Clear the resolved notice after reconnecting.
