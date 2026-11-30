/** Response shapes of the student endpoints, as the web LMS uses them. Only fields the app reads. */

export type Titled = { id: string; titleAz: string; titleRu: string; titleEn: string };
export type Named = { id: string; nameAz: string; nameRu: string; nameEn: string; photo?: string | null };

export type UserType = 'admin' | 'teacher' | 'student' | 'parent';

export interface StudentUser {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  photo?: string | null;
  mustChangePassword?: boolean;
  type?: UserType;
}

export interface LoginData {
  token: string;
  refreshToken?: string;
  expiresIn?: number;
  type: UserType;
  mustChangePassword?: boolean;
  user: StudentUser;
}

export interface CourseProgress {
  percentage: number;
  completed?: number;
  /** lessons opened for the student's group */
  open?: number;
  total?: number;
  lastAccessedAt: string | null;
}

export interface Enrollment {
  status: 'ACTIVE' | 'COMPLETED' | 'PAUSED' | 'CANCELLED' | string;
  startDate: string | null;
  courseId: string;
  course: Titled & {
    slug: string;
    image: string | null;
    level: string;
    shortDescAz?: string; shortDescRu?: string; shortDescEn?: string;
    _count?: { lessons: number };
    teachers?: { teacher: Named }[];
  };
  progress: CourseProgress;
  nextLesson: Titled | null;
  openLessons: number;
  /** Not in a group of the course yet: no lessons are open (API ≥ remove_default_group; absent = false) */
  noGroup?: boolean;
}

export interface LessonProgress {
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  completedAt: string | null;
  timeSpentSec: number;
}

export type CourseLesson =
  | (Titled & { number: string; locked: true })
  | (Titled & {
      number: string;
      locked: false;
      descAz?: string | null; descRu?: string | null; descEn?: string | null;
      order: number;
      openedAt?: string | null;
      _count?: { materials: number };
      progress: LessonProgress;
    });

export interface CourseDetail extends Titled {
  image: string | null;
  level: string;
  descAz?: string; descRu?: string; descEn?: string;
  shortDescAz?: string; shortDescRu?: string; shortDescEn?: string;
  teachers: { teacher: Named & { specialization?: string | null } }[];
  lessons: CourseLesson[];
  openLessons: number;
  /** Not in a group of the course yet: no lessons are open («Вас ещё не добавили в группу») */
  noGroup?: boolean;
  courseProgress: CourseProgress;
}

export interface Material {
  id: string;
  type: 'SLIDES' | 'DOCUMENT' | 'VIDEO' | 'SPREADSHEET' | 'LINK' | 'FILE' | string;
  title: string;
  url: string;
  order: number;
}

export interface LessonDetail extends Titled {
  descAz?: string | null; descRu?: string | null; descEn?: string | null;
  number: string;
  course: Titled;
  materials: Material[];
  assignments: {
    id: string; title: string; dueDate: string | null; maxScore: number;
    submissions: { status: string; grade: number | null }[];
  }[];
  quizzes: {
    id: string; title: string; timeLimit: number | null; passingScore: number | null; maxAttempts: number;
    _count: { questions: number };
    attempts: { score: number | null; status: string }[];
  }[];
  progress: LessonProgress;
  navigation: { prev: Titled | null; next: Titled | null; total: number; current: number };
}

/** Contract: data.celebration on the progress response when the lesson became COMPLETED. */
export interface Celebration {
  xpAwarded: number;
  totalXp: number;
  streak: number;
  goalMet: boolean;
  lessonNumber: string;
}

export interface ProgressResponse {
  progress: LessonProgress;
  coursePercentage: number;
  celebration?: Celebration;
}

export type QuestionType = 'MULTIPLE_CHOICE' | 'MULTIPLE_SELECT' | 'TRUE_FALSE' | 'OPEN_ENDED' | 'CODE';

export interface QuizQuestion {
  id: string;
  type: QuestionType;
  question: string;
  options: { id: string; text: string }[] | null;
  points: number;
  order: number;
}

export interface AttemptSummary {
  id: string;
  score: number | null;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'GRADED' | 'TIMED_OUT' | string;
  startedAt: string;
  completedAt: string | null;
  timeSpentSec?: number | null;
}

export interface StudentQuiz {
  id: string;
  title: string;
  description: string | null;
  timeLimit: number | null;
  maxAttempts: number;
  passingScore: number | null;
  showResults: boolean;
  kind?: 'LESSON' | 'PRACTICE' | 'EXAM';
  questionsPerAttempt?: number | null;
  lesson: (Titled & { order: number }) | null;
  _count: { questions: number };
  bestAttempt: AttemptSummary | null;
  lastAttempt: AttemptSummary | null;
  attemptsUsed: number;
  canRetake: boolean;
  unlimitedAttempts: boolean;
  hasInProgress: boolean;
  passed: boolean | null;
  locked?: boolean;
}

export interface StartQuizData {
  attempt: AttemptSummary & { answers?: { questionId: string; answer: string[] }[] };
  questions: QuizQuestion[];
  timeLimit: number | null;
}

export interface ReviewAnswer {
  id: string;
  questionId: string;
  answer: string[] | string;
  isCorrect: boolean | null;
  pointsEarned: number | null;
  question: QuizQuestion & { correctAnswer?: string[] | null; explanation?: string | null };
}

export interface QuizResult {
  score: number | null;
  totalPoints?: number;
  maxPoints?: number;
  timeSpentSec?: number;
  hasManualGrading?: boolean;
  passed: boolean | null;
  answers?: ReviewAnswer[];
  quiz?: { title: string; courseId: string; passingScore?: number | null };
  status?: string;
  /** GET results spreads the attempt, so its quizId is at the top level */
  quizId?: string;
  /** POST complete nests the attempt */
  attempt?: { id?: string; quizId?: string };
}

/** GET /api/quizzes/student/:quizId/attempts */
export interface QuizAttemptsData {
  quiz: { id: string; title: string; maxAttempts: number; passingScore: number | null };
  attempts: AttemptSummary[];
}

export interface Submission {
  id: string;
  status: 'NOT_SUBMITTED' | 'SUBMITTED' | 'LATE' | 'GRADED' | 'RETURNED' | string;
  grade: number | null;
  feedback: string | null;
  fileUrl?: string | null;
  linkUrl?: string | null;
  text?: string | null;
  submittedAt: string | null;
  gradedAt: string | null;
}

export interface StudentAssignment {
  id: string;
  title: string;
  description: string | null;
  dueDate: string | null;
  maxScore: number;
  courseId: string;
  lessonId: string | null;
  lessonNumber: string | null;
  lesson: (Titled & { order: number }) | null;
  course?: Titled;
  teacher: Named | null;
  submission: Submission | null;
  isOverdue: boolean;
  createdAt: string;
}

export interface GradeItem {
  id: string;
  value: number;
  maxValue: number;
  type: string;
  source?: 'GRADE' | 'QUIZ' | 'ASSIGNMENT';
  title?: string | null;
  comment?: string | null;
  createdAt: string;
  course?: Titled | null;
  lesson?: Titled | null;
  teacher?: Named | null;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AppConfig {
  minVersion: string;
  latestVersion: string;
  storeUrls: { ios?: string; android?: string };
  features: Record<string, boolean>;
}

export interface Habit {
  dailyGoal: { type: 'minutes' | 'lessons'; value: number };
  timezone: string;
  streak: number;
  bestStreak: number;
  freezes: number;
  vacationUntil: string | null;
  remindersEnabled: boolean;
  /** null = not set: the reminder comes at the student's usual study hour (reminderHour) */
  preferredHour: number | null;
  /** v1.1: the hour the reminder actually comes at (preferredHour, else the usual study hour, else 19) */
  reminderHour?: number | null;
  today: {
    date: string; minutes: number; lessonsCompleted: number; goalMet: boolean;
    /** v1.1 */
    quizzesCompleted?: number;
    /** v1.1 */
    assignmentsSubmitted?: number;
  };
  /** v1.1 frozen: a missed day covered by a streak freeze */
  last7: { date: string; goalMet: boolean; frozen?: boolean }[];
}

export interface GamificationSummary {
  xpTotal: number;
  rank: number;
  totalBadges: number;
  earnedBadges: number;
}

/** One chat message of the AI tutor (GET /api/ai-tutor/history/:courseId). */
export interface TutorMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
}

export interface TutorHistory {
  sessionId?: string;
  messages: TutorMessage[];
  feedback?: { messageIndex: number; rating: number }[];
  hiddenInViewAs?: boolean;
}
