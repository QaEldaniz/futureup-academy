# Age rating — App Store questionnaire, IARC (Google Play), target audience

What the app contains (build 1.0): the school's course content (IT, programming, design, data, marketing,
cybersecurity), quizzes, assignments, grades, notifications, streak. No chat or messaging between users
(`features.messages: false`), no AI tutor (`features.aiTutor: false`), no ads, no purchases, no location,
no public feed. Student work is visible only to the student's teachers and the school.

## 1. Apple — App Store Connect → App Information → Age Rating

The questionnaire was reworked in 2025 (ratings 4+, 9+, 13+, 16+, 18+) and extended in 2026 (social media,
shared location). Answer every row; the wording in the console may differ slightly.

### In-app controls
| Question | Answer |
|---|---|
| Parental controls | **No** |
| Age assurance (Declared Age Range API, age estimation, ID check) | **No** |

### Capabilities
| Question | Answer | Why |
|---|---|---|
| Unrestricted web access | **No** | There is no browser or address bar. Lesson presentations are shown from fixed Google Slides links; other links in lesson/assignment text open in the system in-app browser view or Safari. (If the reviewer disagrees, open external links in Safari via `Linking.openURL` instead of the in-app browser view.) |
| User-generated content | **No** | Students' work is sent privately to teachers; nothing is distributed to other users. |
| Social media | **No** | No feed, likes, comments or sharing. |
| Messaging and chat | **No** (1.0) | Messaging with teachers is planned for phase 2 → then answer **Yes** and re-check the rating. |
| Shared location | **No** | The app does not access location. |
| Advertising | **No** | |

### Mature themes
| Question | Answer |
|---|---|
| Profanity or crude humor | None |
| Horror / fear themes | None |
| Alcohol, tobacco or drug use or references | None |
| Dating and relationships (incl. AI companions) | **No** |

### Medical or wellness
| Question | Answer |
|---|---|
| Medical or treatment information | None |
| Health or wellness topics | None (the daily goal is about study minutes, not health) |

### Sexuality or nudity
| Question | Answer |
|---|---|
| Mature or suggestive themes | None |
| Sexual content or nudity | None |
| Graphic sexual content and nudity | None |

### Violence
| Question | Answer |
|---|---|
| Cartoon or fantasy violence | None |
| Realistic violence | None |
| Prolonged graphic or sadistic realistic violence | None |
| Guns or other weapons | None |

(Cybersecurity lessons are technical training, not violent content.)

### Chance-based activities
| Question | Answer |
|---|---|
| Simulated gambling | None |
| Gambling (real money) | **No** |
| Contests | **No** (XP and badges are not contests with prizes; if a phase-3 "rewards shop" or competitions with prizes appear, revisit) |
| Loot boxes | **No** |

### Expected result
**4+**. Apple lets you choose a higher rating after answering. Recommendation: keep the calculated
rating unless the school's own rule sets a minimum age (see the question below), e.g. choose **13+** or
**16+** if the app is only for students of that age.

Also in App Store Connect: **"Made for Kids" / Kids category → No.** The app is not designed primarily
for children (Kids category forbids third-party analytics like Sentry without strict limits).

## 2. Google Play — Content rating (IARC questionnaire)

| Question | Answer |
|---|---|
| Email for IARC certificate | `info@futureup.az` (or the developer account email) |
| Category | **Reference, News, or Educational** |
| Violence (any kind) | No |
| Fear / horror | No |
| Sexuality, nudity | No |
| Language (profanity, crude humor) | No |
| Controlled substances (drugs, alcohol, tobacco) | No |
| Gambling, simulated gambling, real-money betting | No |
| Does the app allow users to interact or exchange content with other users? | **Yes** — conservative answer: teachers write comments on submitted work and students upload files to teachers. This adds the "Users Interact" notice, it does not raise the age rating. (Answer No only if you are sure the reviewer will not treat teacher feedback as user interaction.) |
| Does the app share the user's current physical location with other users? | No |
| Does the app allow users to purchase digital goods? | No |
| Does the app contain or allow unrestricted internet access (web browser)? | No |
| Does the app contain swastikas or other hate symbols / extremism? | No |
| Miscellaneous (anything else the questionnaire lists) | No |

Expected result: **PEGI 3 / ESRB Everyone / USK 0 / IARC 3+** with "Users Interact".

## 3. Google Play — Target audience and content (owner decision needed)

Play asks which age groups the app **targets**: 5 and under, 6–8, 9–12, 13–15, 16–17, 18+.
If any group under 13 is selected, the app falls under the **Families policy** (teacher-approved
program, stricter rules for SDKs and identifiers; Sentry user ids and push tokens of children would
need review). The site has courses for kids (`/courses/kids`), so the answer depends on who will get
the app:

> **Question for the owner — which applies?**
> - **A. Students are 16+** (adult and teen courses only; kids keep using the website or a parent account).
>   Select **16–17 and 18+**. Answer "Could your app unintentionally appeal to children?" → **No**.
>   App Store: keep 4+ or set **16+**.
> - **B. Students are 13+.** Select **13–15, 16–17, 18+**. Same as A otherwise. App Store: 4+ or **13+**.
> - **C. Children under 13 also use the app** (kids courses). Select the matching groups → Families policy
>   applies: the app must comply with it (privacy policy section for children, no identifiers sent from
>   children's devices to SDKs that are not Families-certified — review Sentry and the user id in crash
>   reports), and parental consent is formalised in the contract. Expect a longer review.
>
> Recommendation: **A or B**, with the store listing and the app saying it is for enrolled students.
> Kids courses can stay on the website (parents' account) until a Families-compliant review is done.

Whatever is chosen must match the privacy policy section "Minors" (students under 18 study with the
consent of a parent or legal guardian, formalised in the contract).
