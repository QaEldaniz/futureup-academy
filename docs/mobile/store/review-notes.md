# App Review notes (App Store) / App access (Google Play)

Paste the English text below into **App Store Connect → version → App Review Information → Notes**, and the
credentials into **Sign-in required → User name / Password**. For Google Play use the same credentials in
**App content → App access → "All or some functionality is restricted"**.

## Demo account — to be created and filled in by the owner

> **Do not commit real passwords to the repository.** Fill these fields only in App Store Connect / Play
> Console. The account must be created by the school in the admin panel (Students → New), **not** by this repo.

| Field | Value |
|---|---|
| Username (email) | `<demo student email — owner fills in, e.g. appreview@futureup.az>` |
| Password | `<set in the console only>` |
| Requirements for the account | type **student**, **active**, `mustChangePassword = false` (reviewers must not land on "change temporary password"); consider marking it `isTest` (SUPER_ADMIN only) so it stays out of school statistics; enrolled in a **demo course** whose group has at least 3 lessons **opened**, 1 lesson with a presentation, 1 published **quiz** (no time limit or ≥ 30 min, ≥ 3 attempts), 1 **assignment** that accepts link/text/file and is **not yet submitted**, 1 graded assignment (so grades and the teacher comment are visible). |
| Keep it working | Do not deactivate it, do not change the password during review, re-open the assignment / reset quiz attempts after each review round. Make sure "Delete account" on this account is not used by us between reviews; if a reviewer deletes it, reactivate it in the admin panel (Students → the account → Active). |

## Notes for the reviewer (English)

```text
FutureUp Academy is the student app of FutureUp Academy, an IT school in Baku, Azerbaijan (https://futureup.az). It is the mobile client of the school's existing learning platform (LMS); the same courses, progress and grades are available on the website.

ACCOUNTS
Accounts are created by the school when a student enrols in a course. There is no sign-up in the app and no purchases: all content is the student's own coursework, so the app requires sign-in. Please use the demo student account provided in the Sign-In Information. It has no two-factor authentication.

HOW TO REVIEW THE MAIN FEATURES
1. Sign in with the demo account. The Home tab shows the active course, overall progress and "Continue learning".
2. Lessons: Courses tab → "Demo course" → open an unlocked lesson. Presentations can be swiped inside the lesson. Tap "Mark as completed" to update progress (a short celebration screen is shown the first time).
3. Quiz: inside the course, open "Quizzes" (or the quiz linked at the end of a lesson) → Start → answer the questions → Finish. The result and the review with explanations are shown; attempts are limited by the server.
4. Assignment: Home → "Next assignment", or Courses → course → "Assignments" → open the assignment. You can hand in a link, text, or a file: "Camera", "Photo library" or "File".
5. Grades tab: average grade and grades by course. Notifications tab: notifications from the school.
6. Profile tab: language (Azerbaijani, Russian, English), theme, Face ID unlock, study reminders, Change password, Sign out and "Delete account".

PERMISSIONS
- Camera and Photos: requested only when the student taps "Camera" or "Photo library" in an assignment, to attach a photo of handwritten work or a screenshot. Only the selected image is uploaded.
- Notifications: requested after the first completed lesson, with an explanation, for new lessons, deadlines and graded work.
- Face ID: optional, turned on by the student in Profile to unlock the saved session. Only the system's success/failure result is used.

ACCOUNT DELETION
Profile → Delete account → Delete. The account is deactivated immediately and the school deletes or anonymises the data within 30 days. Web page: https://futureup.az/en/account-deletion
(If you test deletion, please tell us; we will reactivate the demo account.)

The app contains no ads, no tracking and no in-app purchases. Contact: info@futureup.az, +994 55 333 85 75.
```

Check before each submission that every step above matches the build (tab names, button labels in the
English UI). Adjust the text if a label differs.

## Possible review questions and answers

| Reviewer says | Answer |
|---|---|
| 2.1 — demo account does not work | Check the account is active and `mustChangePassword` is false; reply with the same credentials after fixing. |
| 5.1.1 — app requires sign-in for features that are not account-based | Every screen shows the student's own coursework, progress and grades; there is no public content in the app. The public course catalogue is on the website. |
| 4.2 — minimum functionality / web wrapper | All screens are native (React Native); only lesson presentations use an embedded Google Slides viewer, with offline-safe quizzes, file uploads, push notifications, Face ID and a home-screen widget. |
| 3.2 — app for a limited audience / should be a Custom App | The app is for the students of a school with open public enrolment (anyone can apply at futureup.az); students use their own phones. If Apple insists, the fallback is Custom App distribution via Apple Business Manager (each student would need a redemption code) — not preferred. |
| 5.1.1(v) — account deletion | Available in-app (Profile → Delete account) and on the web page above. |

## Google Play — App access instructions (short)

```text
Sign in with the demo student account below (accounts are issued by the school; there is no sign-up). No 2-step verification. Main features: Courses → Demo course → lesson, quiz and assignment; Profile → Delete account.
```
