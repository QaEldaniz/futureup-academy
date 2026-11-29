# Maestro E2E flows

Acceptance path from docs/mobile/PLAN.md (M5-01): login → lesson → quiz → assignment → logout.

Requirements: a dev/preview build of the app installed on a simulator/emulator, the API it points to,
and a test student with at least one open lesson, one quiz and one assignment that is not graded yet.
Credentials are passed as env vars and are never committed:

```sh
maestro test .maestro/student-flow.yaml \
  -e STUDENT_EMAIL=student@example.test -e STUDENT_PASSWORD='***'
# or single flows
maestro test .maestro/flows/01-login.yaml -e STUDENT_EMAIL=... -e STUDENT_PASSWORD=...
```

`02-lesson.yaml` marks the next lesson completed and `04-assignment.yaml` submits a text answer, so run
the suite against a local / staging database only.
