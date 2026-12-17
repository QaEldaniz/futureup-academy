# Live lesson («Вести урок»)

Status of the parts (branch `feature/live-lesson`): slide sync, teacher lesson view, audio recording, screen
recording, A–J below — implemented and verified locally with Playwright (see each section). Nothing is deployed.
Prod checklist: `prisma migrate deploy` (migrations `20261130*`), the nginx `location /api/live/` block below,
`apt install ffmpeg`, a persistent `RECORDINGS_DIR` with enough disk (≈ 15 MB/h audio, ≤ 240 MB/h screen), a valid
`GROQ_API_KEY`.

Teacher-led slide sync for a lesson + group, lesson audio recordings with a slide timeline, and the
interactive extras built on the same realtime channel.

- API: `apps/api/src/routes/live.routes.ts` (prefix `/api/live`), utils `live-hub.ts` (SSE pub/sub),
  `live-access.ts` (who may see/control), `slides-deck.ts` (deck PDF cache), `live-recordings.ts` (audio files).
- Web: teacher lesson view `/lms/teacher/courses/:courseId/lessons/:lessonId`, live control
  `/lms/teacher/courses/:courseId/lessons/:lessonId/live?group=:groupId`, student panel + recordings on
  `/lms/student/courses/:courseId/lessons/:lessonId`. Components in `apps/web/src/components/lms/live/`.
- DB: `LiveSession`, `LessonRecording` (+ tables of the extras, see the migrations `2026113*_live_*`).

## Access

| Who | Can |
|---|---|
| Teacher of the course (`TeacherCourse`), ADMIN / SUPER_ADMIN | open any lesson of the course (lock state ignored), start/control/end a session for any group of the course, record, rename/delete recordings |
| EDITOR / CEO admins | read only (lesson view, recordings); every write is refused by `adminOrTeacherAuth` |
| Student | only when enrolled (not DROPPED), the lesson is published and opened for the student's group; sees only the session/recordings of that group |
| Others (parents, other groups, unenrolled) | 403 |

Starting a session opens the lesson for the group when it was closed (the students must be able to join);
the start response carries warnings (`LESSON_OPENED`, `LESSON_NOT_PUBLISHED`, `NO_DECK`).

## Slide sync: why the deck is rendered from its PDF export

Tested in Chromium (Playwright) against a real lesson deck:

- `…/embed?start=false&loop=false#slide=N`: the embed rewrites its own URL to `?slide=id.pN`, so changing
  the iframe `src` hash is **not** an in-page navigation — every slide change reloads the whole iframe
  (load event after **0.7–1.1 s**, plus rendering; a white flash), every student re-downloads the Slides
  viewer from Google, `id.pN` only works for decks whose slide object ids happen to be `p1..pN`, and the
  page cannot read which slide a student navigated to inside the cross-origin iframe.
- PDF export `https://docs.google.com/presentation/d/<id>/export/pdf` (200, ~250 KB for a 54-slide deck, 1.7 s):
  exact page numbers, page count known, page switches are local (no network).

Chosen: the API downloads the PDF export once (only for Google Slides links that are materials of the lesson —
no arbitrary URLs), caches it in `DECKS_DIR` for `DECK_CACHE_TTL_MIN` minutes (stale copy is served if Google
fails), serves it to authorized users only (`GET /api/live/lessons/:lessonId/deck`), and the web renders pages
with pdf.js (`pdfjs-dist` 4.10). The teacher has a «reload presentation from Google» button after editing the
deck. Requirement: the deck is shared "Anyone with the link can view" (same as for the embed); otherwise the
UI says so (`DECK_NOT_PUBLIC`). Animations / embedded videos of slides are not reproduced (static pages).

Measured locally: teacher key press → student's deck shows the new page in **12–37 ms** (Playwright, same
machine; real networks add one RTT for the teacher's POST + one for the SSE push).

## Realtime transport

One SSE stream per viewer: `GET /api/live/lessons/:lessonId/stream` (students: their group; staff:
`?groupId=`). First event `state` (full snapshot) on every (re)connect; then `started`, `slide`, `ended`,
`presence` (staff only) and the events of the extras. Headers: `Content-Type: text/event-stream`,
`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`; a comment line every 20 s (heartbeat);
`retry: 3000`. The web reads the stream with `fetch` through `authFetch` (cookies, view-as header, token
refresh on reconnect) and reconnects with backoff.

The API is a single pm2 process, so pub/sub is in memory; the durable state (current slide, started/ended,
everything the extras need) is in the database, so a restart/reload recovers: clients reconnect and get a
fresh snapshot.

### Rate limits

A whole classroom may share one public IP. `/api/live/*` is excluded from the global per-IP
`@fastify/rate-limit` (100/min, `allowList` in `app.ts`) and limited per authenticated user instead
(token bucket 20 req/s, burst 80, in `live.routes.ts`).

### Production nginx change (NOT applied — do it on the server)

Add **before** the generic `location /api/` block of the site (the generic one keeps its `limit_req` /
`limit_conn`), then `nginx -t && systemctl reload nginx`:

```nginx
# Live lessons: SSE + slide changes + audio chunk uploads. No per-IP limits here (a classroom shares one IP;
# the API limits per user), no buffering (SSE), long read timeout (a stream lives for the whole lesson).
location /api/live/ {
    proxy_pass http://127.0.0.1:4000;          # same upstream as location /api/
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_buffering off;                        # SSE must not be buffered
    proxy_cache off;
    proxy_read_timeout 3h;                      # heartbeat every 20 s keeps it alive anyway
    proxy_send_timeout 3h;
    client_max_body_size 1m;                    # audio chunks are < 1 MB (≈40 KB each)
    # no limit_req / limit_conn here
}
```

If nginx serves `/_next/static/` from disk itself (instead of proxying to Next), make sure `.mjs` is sent as
JavaScript — the pdf.js worker is `/_next/static/media/pdf.worker.min.<hash>.mjs` and module workers require a JS MIME
type: `types { application/javascript mjs; }` (Next's own server already does this).

Cloudflare: SSE works through the proxy (no buffering of `text/event-stream`, the 20 s heartbeat stays well
below the 100 s idle timeout). Nothing to change there.

## Audio recording

- Browser: `MediaRecorder`, mono, 32 kbps: `audio/webm;codecs=opus` (Chrome, Firefox, Edge); Safari →
  `audio/mp4` (AAC). Timeslice 10 s → each chunk ≈ 40 KB, uploaded immediately in order:
  `PUT /api/live/recordings/:id/chunks/:seq` (`application/octet-stream`, server limit 950 KB/request), retried
  with backoff; the server is idempotent per `seq` (a stored chunk answers `{duplicate:true}`, a gap answers
  409 `{expected}`), appends under a per-recording lock and truncates a half-written append before retrying.
  After each chunk `POST …/progress` stores the duration and the slide timeline.
- Pause/resume (excluded from the timeline clock), timer, level meter, `beforeunload` warning; on `pagehide`
  the recorder flushes the last seconds with `keepalive` requests.
- Stop → `POST …/finish`: ffmpeg remux (`-c copy`, adds duration + seek index; no re-encoding), real size,
  duration (client value, corrected by ffmpeg when they differ by > 5 s), status `READY`.
- Tab closed / crash: recordings in `RECORDING` without a chunk for `RECORDING_STALE_MIN` minutes are
  finalized automatically (sweep every 5 min and at API start) — at most the last ~10 s are lost.
- Size: 32 kbps ≈ **14–15 MB per hour** (measured: 82.6 KB for 20 s = 33 kbps).
- Playback: `GET /api/live/recordings/:id/audio` with HTTP Range (206), cookie auth, `Cache-Control:
  private, no-store`; no public URLs. The player shows the deck page from the timeline at the current audio
  position; the slide chips seek to where the slide was discussed. On an expired 15-min access token mid-playback
  the player refreshes the session and resumes at the same position.

### ffmpeg

Install on the server for seekable WebM files: `apt install ffmpeg` (or set `FFMPEG_PATH`). Without it the
recordings still play from the start, but seeking in Chrome may be imprecise (MediaRecorder WebM has no cues).

## Environment variables (apps/api)

| Variable | Default | Meaning |
|---|---|---|
| `RECORDINGS_DIR` | `./data/recordings` (relative to the API cwd, gitignored) | lesson audio files, `<courseId>/<recordingId>.<ext>` — must be on persistent disk, include in backups |
| `DECKS_DIR` | `./data/decks` | cached deck PDFs |
| `DECK_CACHE_TTL_MIN` | `10` | re-download the PDF export after N minutes |
| `RECORDING_STALE_MIN` | `15` | finalize abandoned recordings after N minutes without chunks |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg binary |
| `RECORDINGS_MIN_FREE_GB` | `5` | refuse new recordings (507 `LOW_DISK`) below this much free disk space |
| `LIVE_LATE_AFTER_MIN` | `10` | attendance draft: LATE when the first join is later than this after the start |
| `GROQ_API_KEY` | — | Groq Whisper transcription (AI conspect); without it the conspect is unavailable |
| `GROQ_WHISPER_MODEL` | `whisper-large-v3-turbo` | Groq model |
| `GROQ_MAX_MB` | `24` | split audio (ffmpeg) above this size before sending to Groq |
| `LESSON_AI_AUTO` | on | `false` = no automatic conspect after a recording is finished (teacher starts it) |
| `AI_OFFLOAD_HEAVY` | — | existing switch: conspect / catch-up quiz wait for the owner's local runner |
| `TRANSCRIBE_PROVIDER` | — | `mlx-whisper` = local testing only (ignored in production) |

## Migrations

`apps/api/prisma/migrations/20261130000000_live_lesson` — additive (two tables, one enum, FKs with cascade).
Prod: `npx prisma migrate deploy` as usual.

## Extras

### A. AI lesson summary from the recording

`apps/api/src/services/lesson-ai.ts`. Starts automatically when a recording is finished (`LESSON_AI_AUTO=false`
disables it); the teacher can (re)generate it (`POST /api/live/recordings/:id/ai {force}` — `force` also
re-transcribes). Status in `LessonRecording.aiStatus`: `TRANSCRIBING → SUMMARIZING → READY`, `FAILED` (error in
`aiError`), or `AWAITING_LOCAL`. Interrupted jobs (API restart) become `FAILED` after 30 min.

1. **Transcription — Groq Whisper** (`GROQ_API_KEY`, model `GROQ_WHISPER_MODEL`, default `whisper-large-v3-turbo`,
   `verbose_json` segments). Runs on the server (the audio is on its disk). Files over `GROQ_MAX_MB` (default 24)
   are split with ffmpeg into 20-minute parts (stream copy; real part offsets from the segment list); without
   ffmpeg such files fail with `TOO_LARGE_NO_FFMPEG` (at 32 kbps 24 MB ≈ 1 h 40 min, so a normal lesson is one
   request). Segments flagged as silence (`no_speech_prob > 0.8`) are dropped; each segment gets the slide that was
   on screen (recorded timeline).
2. **Conspect — Claude** (`utils/claude.ts`, `claude-opus-5`, one `messages.create`): overview, key points,
   per-slide notes with start times. Heavy job: with `AI_OFFLOAD_HEAVY=true` the server stops at `AWAITING_LOCAL`
   and the owner runs `npm run ai:analytics -w apps/api -- --only lessons` (subscription CLI, SSH tunnel to prod
   like the other heavy jobs).
3. The conspect + the transcript with `[слайд N · мм:сс]` markers are stored as an `AiTutorMaterial` of the lesson
   (tag `lesson_recording`, notes `recording:<id>`), so the tutor can point to "slide 12, minute 34". Deleting the
   recording deletes that material.
4. UI under the recording player: conspect with clickable timecodes (seek + slide), searchable transcript
   (click = seek), status, «Пересоздать» for staff.

Local testing only: `TRANSCRIBE_PROVIDER=mlx-whisper` uses the `mlx_whisper` CLI instead of Groq (ignored with
`NODE_ENV=production`); `AI_PROVIDER=claude-cli` uses the Claude Code CLI. Verified on a 72 s Russian TTS lecture:
15 segments mapped to 4 slides, conspect with 4 sections, 27 s end to end; the runner path (`AWAITING_LOCAL` →
`--only lessons`) verified as well. The `GROQ_API_KEY` in the local `.env` was expired (401) during testing — the
Groq path is implemented against the SDK's `audio.transcriptions.create` but was not exercised end to end.

Env: `GROQ_API_KEY`, `GROQ_WHISPER_MODEL`, `GROQ_MAX_MB`, `LESSON_AI_AUTO`, `AI_OFFLOAD_HEAVY`, `FFMPEG_PATH`.
Migration: `20261130010000_live_recording_ai` (nullable columns on `lesson_recordings`).

### B. «Не понял»

Student button under the deck toggles a `LiveConfusion` row (session + student + slide) for the slide the student
is looking at: `POST /api/live/sessions/:id/confused {slide, on}` (students of the group only). Staff get an SSE
`confused {slide, count}` event; the teacher's controls show the counter of the current slide and a per-slide
strip (click = go to the slide). Heatmap after the lesson: `GET /api/live/sessions/:id/confusion` (staff) — also
part of the post-lesson report. Snapshot on (re)connect: staff `confused {slide: count}`, student `myConfused [slides]`.
Migration `20261130020000_live_confusion`. Measured: student click → teacher counter ≈ 235 ms (Playwright).

### C. Live mini-poll

Teacher: «Мини-опрос» card on the live page — question, 2–10 options, single/multiple choice, optional correct
answer(s). `POST /api/live/sessions/:id/polls` (a new poll closes the previous one) → SSE `poll` to everyone.
Students answer from any device: `POST /api/live/polls/:pollId/answer {optionIds}` (students of the group only,
answers are final — a second answer is 409). Staff get `poll_results {counts, total, correctCount}` live;
`POST /api/live/polls/:pollId/close` → `poll_closed` with the correct answer and results; students see the bars and
«Верно / Неверно». XP: `utils/gamification.ts awardXP(student, xp=10, 'live_poll', pollId)` only for a correct
answer, awarded when the (unique) answer row is created → idempotent (verified: exactly one XPTransaction per
poll + student). `GET /api/live/sessions/:id/polls` (staff) lists all polls with results (report).
Migration `20261130030000_live_polls`. Measured: launch → student sees the poll ≈ 170 ms.

### D. Auto attendance draft

`apps/api/src/utils/live-attendance.ts`. A student becomes a `LiveParticipant` when their SSE stream of the lesson
is open while the session runs (joined later, or already on the page at the start; read-only "view as" streams
don't count); `lastSeenAt` is updated on disconnect. When the teacher ends the session (or
`POST /api/live/sessions/:id/attendance-draft`), participants are written to the existing `Attendance` model for the
session's date (server-local midnight, same convention as `POST /api/teacher/courses/:courseId/attendance`):
`PRESENT`, or `LATE` when the first join was more than `LIVE_LATE_AFTER_MIN` (default 10) minutes after the start,
note «Живой урок: вход в HH:MM (авто)». `createMany … skipDuplicates` on the (student, course, date) key → a row
the teacher already set is never overwritten. The teacher confirms/edits in the usual «Посещаемость» page (the
draft rows are pre-filled there; XP for presence and absence e-mails stay tied to the teacher's save).
Verified: teacher-set ABSENT kept; no row → PRESENT; joined 20 min late → LATE; listed by the teacher attendance API.
Migration `20261130040000_live_participants`. Env: `LIVE_LATE_AFTER_MIN`.

### E. Questions tied to a slide + bookmarks on recordings

Students type a question under the deck; it is tied to the slide they are looking at:
`POST /api/live/sessions/:id/questions {text, slide}` → SSE `question` to staff. The teacher's «Вопросы» queue
(unanswered first, red badge, click on the slide chip = go to that slide) marks a question answered with an optional
short answer: `POST /api/live/questions/:qid/answer {answer}` → `question_answered` to staff and to the author only.
Under the recording of that session (`GET /api/live/recordings/:id/questions`) the questions stay visible with their
answers; the slide chip seeks to where the slide was first discussed. Students see questions anonymously, staff see
names. Personal bookmarks on any recording: `GET/POST /api/live/recordings/:id/bookmarks {t, note}`,
`DELETE /api/live/bookmarks/:bid` (own only, max 200 per recording). Migration `20261130050000_live_questions_bookmarks`.

### Screen recording («Экран + голос»)

«Записать урок» asks what to record: **Весь экран**, **Другая вкладка или окно**, **Только этот урок** (video) or
**Только голос** (the lightweight audio + synced slides option above).

- Capture: `getDisplayMedia` (whole screen / window / tab; `displayOptions()`: `displaySurface`
  `monitor` / `browser` or `preferCurrentTab` opens the Chrome picker on the chosen kind; only a hint, the teacher can switch) + the microphone.
  Tab/system audio (when the user shares it) and the microphone are mixed with Web Audio into one track.
- Encoding: `MediaRecorder` `video/webm;codecs=vp9,opus` → vp8 → `video/webm` → Safari `video/mp4`; capture
  constraints 15 fps, 1280×720 max at `videoBitsPerSecond 500 000` for the lesson tab, 1920×1080 max at `1 100 000`
  for the whole screen / another tab or window (≤ ≈ 520 MB/hour); `audioBitsPerSecond 48 000`.
- Upload: the same ordered, idempotent chunk pipeline as audio (`PUT …/chunks/:seq`), timeslice 5 s; any blob
  larger than 512 KB is cut into ≤ 512 KB pieces before upload (keyframes / motion bursts), so every request is far
  below nginx's 1 MB. Same `RECORDINGS_DIR` (`<courseId>/<id>.webm|mp4`), same progress / finish / stale-finalize
  path; the slide timeline is recorded as well and becomes the **chapters** of the video.
- Edge cases: «Прекратить доступ» in the browser bar (video track `ended`) → the recording is finalized like a stop;
  the tab hidden — MediaRecorder keeps recording and uploads continue (only the level meter pauses); pause/resume;
  leave-page warning; unmount stops and hands over the rest.
- Disk-space guard: `POST /api/live/recordings` answers **507 `LOW_DISK`** when free space on the recordings disk
  is below `RECORDINGS_MIN_FREE_GB` (default 5); chunk uploads are refused below a fifth of that. The UI shows
  «На сервере мало места — запись недоступна».
- Storage: measured **92 MB/hour** for a 60 s headless Chromium capture (fake screen, little motion; 1.54 MB/60 s);
  the encoder cap (≈ 500 + 48 kbps) bounds a busy screen at **≈ 240 MB/hour**. Audio-only: ≈ 15 MB/hour.
- Playback: HTML5 `<video>` (Range streaming from `GET /api/live/recordings/:id/audio` — the same authorized
  endpoint for both kinds), speed 0.75–2×, chapters by slide (click = seek). Verified: 60 s recording, 20 upload
  requests, READY 60 s 1280×720, 6 chapters, chapter seek, 2×, 206 for a Range request, 403 for another group.
- AI conspect (A) for screen recordings: the audio track is extracted with ffmpeg (`-vn -c copy`) before
  transcription; without ffmpeg the webm/mp4 itself is sent to Groq (accepted container, but only short videos
  fit the size limit). Verified with a 72 s VP9 + Opus lecture video (15 segments, 4 conspect sections).
- Retention per course: `Course.recordingRetentionDays` (null = forever), set in the teacher lesson view
  («Хранить записи: всегда / 30 / 90 / 180 / 365 дн.») → `GET/PUT /api/live/courses/:courseId/recording-settings`;
  an hourly sweep deletes older recordings (file, row, AI-tutor material). Teachers can delete any recording.
  Migration `20261130060000_course_recording_retention`.
- ffmpeg on prod is strongly recommended (`apt install ffmpeg`): remux for seekable WebM (duration + cues),
  audio extraction for transcription, splitting long audio for Groq.

Env: `RECORDINGS_MIN_FREE_GB` (default 5). Back up `RECORDINGS_DIR` or accept that recordings are not backed up.

### G. Laser pointer

Teacher toggles «Лазерная указка» (button or `L`); moving the mouse over the deck sends the position relative to the
slide (0..1, so it matches every screen size) at most every 100 ms: `POST /api/live/sessions/:id/pointer
{x, y, slide}` / `{off: true}` on leave. Nothing is stored; the session authorization is cached for 30 s per teacher
so 10 requests/s cost no DB queries. Students get SSE `pointer` and see a red dot on the same slide while following
(hidden after 3 s without movement). Measured: 23 ms to the student, 10.5 requests/s under continuous movement.
These requests go to `/api/live/` → no nginx `limit_req` there (see the nginx block), per-user bucket 20/s burst 80.

### H. Shared timer

Teacher «Таймер» card: «Перерыв» or «Упражнение», N minutes (1–180), cancel. `POST /api/live/sessions/:id/timer
{minutes, kind}` / `{cancel: true}` stores `{kind, minutes, startedAt, endsAt}` in `LiveSession.timer` (survives
reloads/restarts; part of the snapshot) and broadcasts SSE `timer`. Everyone sees the same countdown — clients
correct for clock skew with the server time sent along (`serverNow`). Migration `20261130070000_live_timer`.

### I. Post-lesson report

`/lms/teacher/courses/:courseId/lessons/:lessonId/report/:sessionId` (the teacher lands there after «Завершить
урок»; past sessions are listed on the teacher lesson view). API `GET /api/live/sessions/:id/report` (course staff;
admins incl. EDITOR / CEO read it — writes stay refused). Contents: joined / group size, students who followed and
the average share of time spent following (`POST /api/live/sessions/:id/follow` on every toggle, accumulated in
`LiveParticipant.followMs`), time per slide (`LiveSession.slideLog`, appended with a jsonb `||` on every slide
change), «Не понял» per slide, every poll with results, questions with answers, participants (join time, late,
follow %, attendance status) with a link to confirm attendance, recordings of the session.
`GET /api/live/lessons/:lessonId/sessions` lists sessions. Migration `20261130080000_live_slide_log`.
Verified: report after a session with B/C/E — 1 of 4 joined, followed 90 %, 4 slides timed, poll and question
listed; CEO 200 (read) / 403 (start session); student 403.

### F. «Догнать урок»: auto quiz from the transcript

When the AI notes (A) are ready, `generateCatchUpQuiz` (services/lesson-ai.ts) asks Claude — with the existing
`buildQuizGenerationPrompt` — for 5 auto-gradable questions from the notes + transcript and stores them as a **draft
Quiz** of the lesson (existing Quiz/QuizQuestion models, `isPublished = false`, title «… — Догнать урок (date)»).
The teacher sees the status under the recording («черновик — студенты пока не видят»), reviews/edits and publishes
it on the usual quizzes page; «Пересоздать» (`POST /api/live/recordings/:id/quiz`) replaces an unpublished draft and
never touches a published quiz (a new draft is created instead). With `AI_OFFLOAD_HEAVY=true` the request is queued
(`AWAITING_LOCAL`) and the owner's runner (`--only lessons`) generates it.
Students: `GET /api/live/lessons/:lessonId/catch-up` returns the newest READY recording of a live session of the
student's group **that the student did not join** (no `LiveParticipant` row) → «Догнать урок» card on the lesson
page: «Запись + конспект» (opens the recording with notes/transcript) and the quiz once published.
Note: the published quiz is a normal lesson quiz, so every student who can open the lesson can take it; the card
targets only those who missed. Migration `20261130090000_recording_catch_up_quiz`. Verified end to end (draft with
5 scenario questions, hidden until published, card only for the student who missed).
