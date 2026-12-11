"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabase";
import { AppNavbar } from "../../components/ui";
import MuslimAd from "../../components/MuslimAd";

type AccountType =
  | "free"
  | "individual"
  | "family";

type Question = {
  id: string;
  level: number;
  question: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  explanation: string | null;
  question_type: "multiple_choice" | "fill_blank";
};

type QuizOption = {
  value: string;
};

type QuizResult = {
  is_correct: boolean;
  timed_out: boolean;
  correct_answer: string;
  question_type: "multiple_choice" | "fill_blank";
  xp_earned: number;
  current_streak: number;
  best_streak: number;
  level_completed: boolean;
  level_passed: boolean;
  current_level: number;
  questions_answered_in_level: number;
  correct_answers_in_attempt: number;
  questions_required: number;
  correct_required_to_pass: number;
  response_time_ms: number;
};

type ResumeSession = {
  id: string;
  level: number;
  current_question_id: string | null;
  current_question_started_at: string | null;
};

export default function QuizPage() {
  const router = useRouter();

  const [accountType, setAccountType] =
    useState<AccountType | null>(null);

  const [lockedLevel, setLockedLevel] =
    useState<number | null>(null);

  const [question, setQuestion] = useState<Question | null>(null);
  const [message, setMessage] = useState(
    "Checking for an unfinished game..."
  );

  const [sessionId, setSessionId] = useState<string | null>(null);

  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [typedAnswer, setTypedAnswer] = useState("");

  const [timeLeft, setTimeLeft] = useState(30);
  const [timeUp, setTimeUp] = useState(false);

  const [questionStartedAt, setQuestionStartedAt] = useState<number | null>(
    null
  );

  const [options, setOptions] = useState<QuizOption[]>([]);

  const [attemptQuestions, setAttemptQuestions] = useState(0);
  const [attemptCorrect, setAttemptCorrect] = useState(0);

  const [quizResult, setQuizResult] = useState<QuizResult | null>(null);

  const [resumeSession, setResumeSession] =
    useState<ResumeSession | null>(null);

  const [showResumeScreen, setShowResumeScreen] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  const gameStarted = useRef(false);

  /*
   * ---------------------------------------------------------
   * INITIAL LOAD
   * ---------------------------------------------------------
   */

  useEffect(() => {
    if (gameStarted.current) {
      return;
    }

    gameStarted.current = true;
    checkForExistingGame();
  }, []);

  /*
   * ---------------------------------------------------------
   * QUESTION TIMER
   * ---------------------------------------------------------
   */

  useEffect(() => {
    if (!question || selectedAnswer || timeUp) {
      return;
    }

    if (timeLeft <= 0) {
      handleTimeout();
      return;
    }

    const timer = setTimeout(() => {
      setTimeLeft((previousTime) => previousTime - 1);
    }, 1000);

    return () => clearTimeout(timer);
  }, [question, selectedAnswer, timeLeft, timeUp]);

  /*
   * ---------------------------------------------------------
   * CHECK FOR EXISTING GAME
   * ---------------------------------------------------------
   */

  async function checkForExistingGame() {
    setCheckingSession(true);
    setMessage("Checking for an unfinished game...");

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setCheckingSession(false);
      setMessage("You must be logged in to play.");
      return;
    }

    /*
     * ---------------------------------------------------------
     * ACCOUNT TYPE
     * ---------------------------------------------------------
     *
     * profiles.account_type is the source of truth.
     */
    const {
      data: profile,
      error: profileError,
    } = await supabase
      .from("profiles")
      .select("account_type")
      .eq("id", user.id)
      .single();

    if (profileError) {
      setCheckingSession(false);
      setMessage(
        "We could not verify your account type."
      );
      return;
    }

    const userAccountType =
      profile.account_type as AccountType;

    if (userAccountType === "family") {
      router.replace("/family-quest");
      return;
    }

    if (
      userAccountType !== "free" &&
      userAccountType !== "individual" &&
      userAccountType !== "family"
    ) {
      setCheckingSession(false);
      setMessage(
        "Your account type could not be verified."
      );
      return;
    }

    setAccountType(userAccountType);

    const { data: existingSession, error: sessionError } = await supabase
      .from("game_sessions")
      .select(
        "id, level, current_question_id, current_question_started_at"
      )
      .eq("user_id", user.id)
      .eq("status", "in_progress")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (sessionError) {
      setCheckingSession(false);
      setMessage(sessionError.message);
      return;
    }

    /*
     * No unfinished game.
     * Start a fresh game.
     */
    if (!existingSession) {
      setCheckingSession(false);
      await startGame(userAccountType);
      return;
    }

    /*
     * Count questions already answered in this session.
     */
    const { count, error: countError } = await supabase
      .from("question_attempts")
      .select("id", {
        count: "exact",
        head: true,
      })
      .eq("user_id", user.id)
      .eq("session_id", existingSession.id);

    if (countError) {
      setCheckingSession(false);
      setMessage(countError.message);
      return;
    }

    /*
     * Safety check.
     * A 50-question session should already be completed.
     */
    if ((count ?? 0) >= 50) {
      await supabase
        .from("game_sessions")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          current_question_id: null,
          current_question_started_at: null,
        })
        .eq("id", existingSession.id)
        .eq("user_id", user.id);

      setCheckingSession(false);
      await startGame(userAccountType);
      return;
    }

    /*
     * Genuine unfinished game.
     *
     * Free accounts may only play Levels 1–4.
     */
    if (
      userAccountType === "free" &&
      existingSession.level > 4
    ) {
      setLockedLevel(existingSession.level);
      setCheckingSession(false);
      setMessage("");
      return;
    }

    setResumeSession(existingSession as ResumeSession);
    setShowResumeScreen(true);
    setCheckingSession(false);
    setMessage("");
  }

  /*
   * ---------------------------------------------------------
   * START NEW GAME
   * ---------------------------------------------------------
   */

  async function startGame(accountTypeOverride?: AccountType) {
    setMessage("Starting a new game...");

    setAttemptQuestions(0);
    setAttemptCorrect(0);
    setQuizResult(null);
    setQuestion(null);
    setOptions([]);
    setSelectedAnswer(null);
    setTypedAnswer("");
    setTimeUp(false);
    setQuestionStartedAt(null);
    setResumeSession(null);
    setShowResumeScreen(false);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setMessage("You must be logged in to play.");
      return;
    }

    /*
     * Get the player's current level.
     */
    const { data: progress, error: progressError } = await supabase
      .from("player_progress")
      .select("current_level")
      .eq("user_id", user.id)
      .single();

    if (progressError) {
      setMessage(progressError.message);
      return;
    }

    const currentLevel = progress.current_level;
    const effectiveAccountType =
      accountTypeOverride ?? accountType;

    /*
     * ---------------------------------------------------------
     * FREE ACCOUNT LEVEL LIMIT
     * ---------------------------------------------------------
     *
     * Free users may play Levels 1–4 only.
     */
    if (
      effectiveAccountType === "free" &&
      currentLevel > 4
    ) {
      setLockedLevel(currentLevel);
      setMessage("");
      return;
    }

    /*
     * Create a new game session.
     */
    const { data: session, error: sessionError } = await supabase
      .from("game_sessions")
      .insert({
        user_id: user.id,
        level: currentLevel,
        status: "in_progress",
      })
      .select("id, level")
      .single();

    if (sessionError) {
      setMessage(sessionError.message);
      return;
    }

    setSessionId(session.id);

    await loadQuestion(user.id, session.id);
  }

  /*
   * ---------------------------------------------------------
   * RESUME GAME
   * ---------------------------------------------------------
   */

  async function resumeGame() {
    if (!resumeSession) {
      return;
    }

    setShowResumeScreen(false);
    setMessage("Resuming your game...");
    setSessionId(resumeSession.id);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setMessage("You must be logged in to play.");
      return;
    }

    /*
     * Get all attempts belonging to this session.
     */
    const { data: attempts, error: attemptsError } = await supabase
      .from("question_attempts")
      .select("question_id, is_correct")
      .eq("user_id", user.id)
      .eq("session_id", resumeSession.id);

    if (attemptsError) {
      setMessage(attemptsError.message);
      return;
    }

    const sessionQuestions = attempts?.length ?? 0;

    const sessionCorrect =
      attempts?.filter((attempt) => attempt.is_correct).length ?? 0;

    setAttemptQuestions(sessionQuestions);
    setAttemptCorrect(sessionCorrect);

    /*
     * No saved question means we simply load the next
     * unanswered question.
     */
    if (!resumeSession.current_question_id) {
      await loadQuestion(user.id, resumeSession.id);
      return;
    }

    /*
     * Load the exact question that was on screen.
     */
    const { data: savedQuestion, error: questionError } = await supabase
      .from("questions")
      .select(
        "id, level, question, option_a, option_b, option_c, option_d, explanation, question_type"
      )
      .eq("id", resumeSession.current_question_id)
      .eq("is_published", true)
      .single();

    if (questionError || !savedQuestion) {
      await loadQuestion(user.id, resumeSession.id);
      return;
    }

    /*
     * Make sure this question has not already been answered.
     */
    const alreadyAnswered = attempts?.some(
      (attempt) => attempt.question_id === savedQuestion.id
    );

    if (alreadyAnswered) {
      await loadQuestion(user.id, resumeSession.id);
      return;
    }

    /*
     * Create and shuffle the answer options.
     */
    const optionValues = [
      savedQuestion.option_a,
      savedQuestion.option_b,
      savedQuestion.option_c,
      savedQuestion.option_d,
    ].filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0
    );

    const shuffledOptions: QuizOption[] = optionValues.map((value) => ({
      value,
    }));

    shuffleOptions(shuffledOptions);

    /*
     * Restore the question.
     */
    setQuestion(savedQuestion as Question);
    setOptions(shuffledOptions);
    setSelectedAnswer(null);
    setQuizResult(null);
    setTimeUp(false);

    /*
     * Restore the original start time.
     */
    const originalStartedAt = resumeSession.current_question_started_at
      ? new Date(resumeSession.current_question_started_at).getTime()
      : Date.now();

    setQuestionStartedAt(originalStartedAt);

    /*
     * Calculate remaining time.
     */
    const elapsedSeconds = Math.floor(
      (Date.now() - originalStartedAt) / 1000
    );

    const remainingSeconds = Math.max(0, 30 - elapsedSeconds);

    setTimeLeft(remainingSeconds);
    setMessage("");

    /*
     * If the 30 seconds already expired while the user
     * was away, let the timer immediately submit the timeout.
     */
  }

  /*
   * ---------------------------------------------------------
   * ABANDON CURRENT GAME AND START NEW GAME
   * ---------------------------------------------------------
   */

  async function abandonAndStartNewGame() {
    if (!resumeSession) {
      await startGame();
      return;
    }

    setMessage("Ending unfinished game...");

    const { data, error } = await supabase.rpc(
      "abandon_quiz_session",
      {
        p_session_id: resumeSession.id,
      }
    );

    if (error) {
      setMessage(error.message);
      return;
    }

    console.log("Abandoned session:", data);

    /*
     * The unfinished session has now been abandoned and
     * its XP forfeited.
     *
     * Now create a completely fresh game.
     */
    await startGame();
  }

  /*
   * ---------------------------------------------------------
   * LOAD NEXT QUESTION
   * ---------------------------------------------------------
   */

  async function loadQuestion(
    userId?: string,
    activeSessionId?: string
  ) {
    setMessage("Loading question...");
    setQuestion(null);
    setOptions([]);
    setSelectedAnswer(null);
    setQuizResult(null);
    setTimeUp(false);
    setQuestionStartedAt(null);

    let currentUserId = userId;

    /*
     * Get logged-in user if one wasn't supplied.
     */
    if (!currentUserId) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setMessage("You must be logged in to play.");
        return;
      }

      currentUserId = user.id;
    }

    /*
     * Use the supplied session ID or the current session.
     */
    const currentSessionId = activeSessionId ?? sessionId;

    if (!currentSessionId) {
      setMessage("No active game session found.");
      return;
    }

    /*
     * IMPORTANT:
     *
     * get_next_quiz_question now requires BOTH:
     * p_user_id
     * p_session_id
     *
     * This means questions are tracked separately
     * for every game session.
     */
    const { data, error } = await supabase.rpc(
      "get_next_quiz_question",
      {
        p_user_id: currentUserId,
        p_session_id: currentSessionId,
      }
    );

    if (error) {
      setMessage(error.message);
      return;
    }

    if (!data || data.length === 0) {
      setMessage(
        "You have answered all available questions for this game."
      );
      return;
    }

    const nextQuestion = data[0] as Question;

    /*
     * Build options only for multiple-choice questions.
     * Fill-in-the-blank questions intentionally have NULL option fields.
     */
    const optionValues = [
      nextQuestion.option_a,
      nextQuestion.option_b,
      nextQuestion.option_c,
      nextQuestion.option_d,
    ].filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0
    );

    const shuffledOptions: QuizOption[] = optionValues.map((value) => ({
      value,
    }));

    shuffleOptions(shuffledOptions);

    /*
     * Save the question to the session before displaying it.
     */
    const startedAt = new Date();

    const { error: updateError } = await supabase
      .from("game_sessions")
      .update({
        current_question_id: nextQuestion.id,
        current_question_started_at: startedAt.toISOString(),
      })
      .eq("id", currentSessionId)
      .eq("user_id", currentUserId)
      .eq("status", "in_progress");

    if (updateError) {
      setMessage(updateError.message);
      return;
    }

    setQuestion(nextQuestion);
    setOptions(shuffledOptions);
    setSelectedAnswer(null);
    setTypedAnswer("");
    setTimeLeft(30);
    setTimeUp(false);
    setQuestionStartedAt(startedAt.getTime());
    setMessage("");
  }

  /*
   * ---------------------------------------------------------
   * SHUFFLE ANSWERS
   * ---------------------------------------------------------
   */

  function shuffleOptions(items: QuizOption[]) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));

      [items[i], items[j]] = [items[j], items[i]];
    }
  }

  /*
   * ---------------------------------------------------------
   * SUBMIT ANSWER
   * ---------------------------------------------------------
   */

  async function handleAnswer(answer: string) {
    const normalizedAnswer = answer.trim().replace(/\s+/g, " " );

    if (!normalizedAnswer || selectedAnswer || timeUp || !question || !sessionId) {
      return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setMessage("You must be logged in to answer.");
      return;
    }

    const responseTime = questionStartedAt
      ? Date.now() - questionStartedAt
      : 30000;

    setMessage("Checking answer...");

    const { data, error } = await supabase.rpc(
      "submit_quiz_answer",
      {
        p_session_id: sessionId,
        p_question_id: question.id,
        p_selected_answer: normalizedAnswer,
        p_response_time_ms: Math.min(Math.max(responseTime, 0), 30000),
      }
    );

    if (error) {
      setMessage(error.message);
      return;
    }

    setSelectedAnswer(normalizedAnswer);

    const rawResult = Array.isArray(data) ? data[0] : data;

    if (!rawResult) {
      setMessage("The quiz server returned no submission result.");
      return;
    }

    const result = rawResult as QuizResult;

    setTimeUp(result.timed_out === true);
    setAttemptQuestions(result.questions_answered_in_level);
    setAttemptCorrect(result.correct_answers_in_attempt);

    setQuizResult(result);
    setMessage("");
  }

  /*
   * ---------------------------------------------------------
   * TIMEOUT
   * ---------------------------------------------------------
   */

  async function handleTimeout() {
    if (selectedAnswer || timeUp || !question || !sessionId) {
      return;
    }

    setMessage("Time's up!");

    const responseTime = questionStartedAt
      ? Date.now() - questionStartedAt
      : 30000;

    const { data, error } = await supabase.rpc(
      "submit_quiz_answer",
      {
        p_session_id: sessionId,
        p_question_id: question.id,
        p_selected_answer: null,
        p_response_time_ms: Math.min(Math.max(responseTime, 0), 30000),
      }
    );

    if (error) {
      setMessage(error.message);
      return;
    }

    const rawResult = Array.isArray(data) ? data[0] : data;

    if (!rawResult) {
      setMessage("The quiz server returned no timeout result.");
      return;
    }

    const result = rawResult as QuizResult;

    setTimeUp(result.timed_out === true);
    setAttemptQuestions(result.questions_answered_in_level);
    setAttemptCorrect(result.correct_answers_in_attempt);

    setQuizResult(result);
    setMessage("");
  }

  /*
   * ---------------------------------------------------------
   * FREE ACCOUNT LEVEL LOCK
   * ---------------------------------------------------------
   */

  if (
    lockedLevel !== null &&
    accountType === "free"
  ) {
    return (
      <main
        className="sq-page"
        style={{
          minHeight: "100vh",
          background:
            "radial-gradient(circle at top left, rgba(204, 251, 241, 0.8), transparent 35%), var(--background)",
        }}
      >
        <div className="sq-container">
          <div style={{ marginBottom: "28px" }}>
            <AppNavbar />
          </div>

          <div
            className="sq-card"
            style={{
              maxWidth: "700px",
              margin: "80px auto",
              padding: "48px 32px",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "80px",
                height: "80px",
                margin: "0 auto 24px",
                borderRadius: "24px",
                background: "#fef3c7",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "38px",
              }}
            >
              🔒
            </div>

            <div
              style={{
                color: "#92400e",
                fontSize: "13px",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "1px",
                marginBottom: "10px",
              }}
            >
              Free Account Limit
            </div>

            <h1
              className="sq-title"
              style={{ marginBottom: "14px" }}
            >
              Level {lockedLevel} is locked
            </h1>

            <p
              className="sq-subtitle"
              style={{
                maxWidth: "540px",
                margin: "0 auto",
                lineHeight: 1.7,
              }}
            >
              Your Free Account gives you access
              to Levels 1–4 of Sahaba Quest.
              Upgrade to an Individual or Family
              Account to continue your journey
              beyond Level 4.
            </p>

            <div
              style={{
                display: "grid",
                gridTemplateColumns:
                  "repeat(2, minmax(0, 1fr))",
                gap: "14px",
                maxWidth: "520px",
                margin: "30px auto 0",
              }}
            >
              <div
                style={{
                  padding: "20px",
                  borderRadius: "18px",
                  background:
                    "var(--primary-light)",
                  textAlign: "left",
                }}
              >
                <div
                  style={{
                    fontSize: "12px",
                    fontWeight: 800,
                    color: "var(--muted)",
                  }}
                >
                  FREE
                </div>

                <div
                  style={{
                    marginTop: "6px",
                    fontSize: "20px",
                    fontWeight: 900,
                  }}
                >
                  Levels 1–4
                </div>

                <div
                  style={{
                    marginTop: "5px",
                    fontSize: "12px",
                    color: "var(--muted)",
                  }}
                >
                  Your current access
                </div>
              </div>

              <div
                style={{
                  padding: "20px",
                  borderRadius: "18px",
                  background: "#f0fdf4",
                  textAlign: "left",
                }}
              >
                <div
                  style={{
                    fontSize: "12px",
                    fontWeight: 800,
                    color: "#166534",
                  }}
                >
                  UPGRADE
                </div>

                <div
                  style={{
                    marginTop: "6px",
                    fontSize: "20px",
                    fontWeight: 900,
                  }}
                >
                  Continue Quest
                </div>

                <div
                  style={{
                    marginTop: "5px",
                    fontSize: "12px",
                    color: "var(--muted)",
                  }}
                >
                  Unlock higher levels
                </div>
              </div>
            </div>

            <a
              href="/pricing"
              className="sq-button-primary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                marginTop: "28px",
                minHeight: "50px",
                padding: "0 24px",
                textDecoration: "none",
              }}
            >
              Explore Individual & Family →
            </a>

            <a
              href="/dashboard"
              className="sq-button-secondary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                marginTop: "12px",
                minHeight: "50px",
                padding: "0 24px",
                textDecoration: "none",
              }}
            >
              Back to Dashboard
            </a>
          </div>
        </div>
      </main>
    );
  }

  /*
   * ---------------------------------------------------------
   * RESUME / CHECKING SCREEN
   * ---------------------------------------------------------
   */

  if (checkingSession || showResumeScreen) {
    return (
      <main
        className="sq-page"
        style={{
          minHeight: "100vh",
          background:
            "radial-gradient(circle at top left, rgba(204, 251, 241, 0.8), transparent 35%), var(--background)",
        }}
      >
        <div className="sq-container">
          <div style={{ marginBottom: "28px" }}>
            <AppNavbar />
          </div>

          <div
            className="sq-card sq-resume-card"
            style={{
              maxWidth: "700px",
              margin: "80px auto",
              padding: "48px",
              textAlign: "center",
            }}
          >
            <div
              className="sq-resume-logo"
              style={{
                width: "76px",
                height: "76px",
                margin: "0 auto 24px",
                borderRadius: "24px",
                background: "var(--primary-light)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
              }}
            >
              <img
                src="https://cdn.phototourl.com/member/2026-09-30-957223ee-05a5-4299-9fc6-c4ca9f12695a.png"
                alt="Sahaba Quest logo"
                width={76}
                height={76}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </div>

            {checkingSession ? (
              <>
                <h1
                  className="sq-title"
                  style={{ marginBottom: "12px" }}
                >
                  Checking your game...
                </h1>

                <p className="sq-subtitle">
                  We're checking whether you have an unfinished quiz.
                </p>
              </>
            ) : (
              <>
                <div
                  style={{
                    color: "var(--primary)",
                    fontSize: "13px",
                    fontWeight: 800,
                    textTransform: "uppercase",
                    letterSpacing: "1px",
                    marginBottom: "10px",
                  }}
                >
                  Unfinished Game
                </div>

                <h1
                  className="sq-title"
                  style={{ marginBottom: "12px" }}
                >
                  Continue your game?
                </h1>

                <p
                  className="sq-subtitle"
                  style={{
                    maxWidth: "520px",
                    margin: "0 auto",
                  }}
                >
                  You have an unfinished Level{" "}
                  {resumeSession?.level} game. You can continue where
                  you stopped or start a completely new game.
                </p>

                <div
                  style={{
                    marginTop: "28px",
                    padding: "22px",
                    borderRadius: "18px",
                    background: "var(--primary-light)",
                    textAlign: "left",
                  }}
                >
                  <div
                    style={{
                      fontSize: "12px",
                      fontWeight: 800,
                      textTransform: "uppercase",
                      letterSpacing: "0.8px",
                      color: "var(--muted)",
                      marginBottom: "8px",
                    }}
                  >
                    Your unfinished game
                  </div>

                  <div
                    style={{
                      fontSize: "24px",
                      fontWeight: 900,
                      color: "var(--primary-dark)",
                    }}
                  >
                    Level {resumeSession?.level}
                  </div>

                  <p
                    style={{
                      margin: "6px 0 0",
                      color: "var(--muted)",
                      fontSize: "14px",
                      lineHeight: 1.6,
                    }}
                  >
                    Your previous answers and earned XP are still
                    attached to this game.
                  </p>
                </div>

                <button
                  className="sq-button-primary"
                  onClick={resumeGame}
                  style={{
                    width: "100%",
                    marginTop: "28px",
                  }}
                >
                  Resume Game →
                </button>

                <button
                  className="sq-button-secondary"
                  onClick={abandonAndStartNewGame}
                  style={{
                    width: "100%",
                    marginTop: "12px",
                  }}
                >
                  Start New Game
                </button>

                <div
                  style={{
                    marginTop: "18px",
                    padding: "14px 16px",
                    borderRadius: "14px",
                    background: "var(--danger-light)",
                    color: "var(--danger)",
                    fontSize: "13px",
                    lineHeight: 1.6,
                  }}
                >
                  <strong>Important:</strong> Starting a new game
                  abandons this unfinished game, so the XP earned
                  during it will be removed.
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    );
  }

  /*
   * ---------------------------------------------------------
   * LEVEL RESULT SCREEN
   * ---------------------------------------------------------
   */

  if (quizResult?.level_completed) {
    const passed = quizResult.level_passed;

    const completedLevel =
      question?.level ?? quizResult.current_level;

    const isFinalLevel =
      passed &&
      completedLevel === 10 &&
      quizResult.current_level === 10;

    return (
      <main
        className="sq-page"
        style={{
          minHeight: "100vh",
          background:
            "radial-gradient(circle at top left, rgba(204, 251, 241, 0.8), transparent 35%), var(--background)",
        }}
      >
        <div className="sq-container">
          <div style={{ marginBottom: "28px" }}>
            <AppNavbar />
          </div>

          <div
            className="sq-card"
            style={{
              maxWidth: "700px",
              margin: "80px auto",
              padding: "48px",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "76px",
                height: "76px",
                margin: "0 auto 24px",
                borderRadius: "24px",
                background: passed
                  ? "var(--primary-light)"
                  : "var(--danger-light)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: passed
                  ? "var(--primary)"
                  : "var(--danger)",
                fontSize: "32px",
                fontWeight: 800,
              }}
            >
              {passed ? "✓" : "↻"}
            </div>

            <div
              style={{
                color: passed
                  ? "var(--primary)"
                  : "var(--danger)",
                fontSize: "13px",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "1px",
                marginBottom: "10px",
              }}
            >
              {isFinalLevel
                ? "Sahaba Quest Complete"
                : passed
                ? "Level Passed"
                : "Level Not Passed"}
            </div>

            <h1
              className="sq-title"
              style={{ marginBottom: "14px" }}
            >
              {isFinalLevel
                ? "You mastered Level 10!"
                : passed
                ? `Level ${completedLevel} complete!`
                : `Keep going with Level ${completedLevel}`}
            </h1>

            <p
              className="sq-subtitle"
              style={{
                maxWidth: "520px",
                margin: "0 auto",
              }}
            >
              {passed
                ? isFinalLevel
                  ? "You have successfully completed the highest level of Sahaba Quest."
                  : `You passed Level ${completedLevel} and unlocked Level ${quizResult.current_level}.`
                : `You scored ${quizResult.correct_answers_in_attempt} out of 50. You need at least 25 correct answers to pass.`}
            </p>

            <div
              style={{
                marginTop: "28px",
                padding: "24px",
                borderRadius: "18px",
                background: passed
                  ? "var(--primary-light)"
                  : "var(--danger-light)",
              }}
            >
              <div
                style={{
                  fontSize: "13px",
                  color: "var(--muted)",
                  marginBottom: "6px",
                }}
              >
                Final Score
              </div>

              <div
                style={{
                  fontSize: "42px",
                  fontWeight: 900,
                  color: passed
                    ? "var(--primary-dark)"
                    : "var(--danger)",
                }}
              >
                {quizResult.correct_answers_in_attempt} / 50
              </div>

              <div
                style={{
                  marginTop: "6px",
                  fontSize: "13px",
                  color: "var(--muted)",
                }}
              >
                {passed
                  ? "You reached the 25/50 passing mark."
                  : "25/50 is required to pass."}
              </div>
            </div>

            {!isFinalLevel && (
              <button
                className="sq-button-primary"
                onClick={() => {
                  setQuizResult(null);
                  startGame();
                }}
                style={{
                  width: "100%",
                  marginTop: "28px",
                }}
              >
                {passed
                  ? `Continue to Level ${quizResult.current_level} →`
                  : `Retry Level ${completedLevel} →`}
              </button>
            )}

            {isFinalLevel && (
              <button
                className="sq-button-primary"
                onClick={() => {
                  setQuizResult(null);
                  startGame();
                }}
                style={{
                  width: "100%",
                  marginTop: "28px",
                }}
              >
                Play Level 10 Again →
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }

  /*
   * ---------------------------------------------------------
   * LOADING SCREEN
   * ---------------------------------------------------------
   */

  if (!question) {
    return (
      <main className="sq-page">
        <div className="sq-container">
          <div
            className="sq-card"
            style={{
              maxWidth: "700px",
              margin: "80px auto",
              padding: "48px",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "64px",
                height: "64px",
                margin: "0 auto 20px",
                borderRadius: "20px",
                background: "var(--primary-light)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--primary)",
                fontSize: "28px",
                fontWeight: 800,
              }}
            >
              SQ
            </div>

            <h1 className="sq-title">
              Sahaba Quest
            </h1>

            <p
              className="sq-subtitle"
              style={{ marginTop: "12px" }}
            >
              {message}
            </p>
          </div>
        </div>
      </main>
    );
  }

  /*
   * ---------------------------------------------------------
   * QUIZ STATE
   * ---------------------------------------------------------
   */

  const answered =
    selectedAnswer !== null || timeUp;

  // The database function is the authoritative source of truth.
  // Do not independently recalculate correctness in the browser.
  const isCorrect = quizResult?.is_correct === true;
  const timedOut = quizResult?.timed_out === true || timeUp;

  const isFillInBlank =
    question.question_type === "fill_blank";

  const currentQuestionNumber =
    Math.min(attemptQuestions + 1, 50);

  /*
   * ---------------------------------------------------------
   * QUIZ UI
   * ---------------------------------------------------------
   */

  return (
    <main
      className="sq-page"
      style={{
        minHeight: "100vh",
        background:
          "radial-gradient(circle at top left, rgba(204, 251, 241, 0.8), transparent 35%), var(--background)",
      }}
    >
      <div className="sq-container">

        <div className="sq-quiz-navbar" style={{ marginBottom: "28px" }}>
          <AppNavbar />
        </div>

        {/* GAME HEADER */}
        <div
          className="sq-quiz-header"
          style={{
            maxWidth: "820px",
            margin: "0 auto",
            display: "grid",
            gridTemplateColumns: "1fr auto",
            gap: "20px",
            alignItems: "center",
          }}
        >
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginBottom: "8px",
              }}
            >
              <span
                style={{
                  color: "var(--primary)",
                  fontSize: "13px",
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: "1px",
                }}
              >
                Sahaba Quest
              </span>

              <span
                style={{
                  color: "var(--muted-light)",
                }}
              >
                •
              </span>

              <span
                style={{
                  color: "var(--muted)",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
              >
                Level {question.level}
              </span>
            </div>

            <h1 className="sq-title">
              Test your knowledge
            </h1>

            <p className="sq-subtitle">
              Choose the best answer before the timer runs out.
            </p>
          </div>

          {/* TIMER */}
          {!answered && (
            <div
              className="sq-timer"
              style={{
                width: "78px",
                height: "78px",
                background:
                  timeLeft <= 3
                    ? "var(--danger-light)"
                    : "var(--primary-light)",
                color:
                  timeLeft <= 3
                    ? "var(--danger)"
                    : "var(--primary-dark)",
                borderColor:
                  timeLeft <= 3
                    ? "var(--danger)"
                    : "var(--primary)",
              }}
            >
              {timeLeft}
            </div>
          )}
        </div>

        {/* QUESTION CARD */}
        <section
          className="sq-card sq-quiz-card"
          style={{
            maxWidth: "820px",
            margin: "28px auto 0",
            padding: "32px",
          }}
        >
          {/* PROGRESS */}
          <div className="sq-quiz-progress" style={{ marginBottom: "28px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
                marginBottom: "10px",
              }}
            >
              <span
                style={{
                  fontSize: "13px",
                  fontWeight: 800,
                  color: "var(--muted)",
                }}
              >
                Question {currentQuestionNumber} / 50
              </span>

              <span
                style={{
                  color: "var(--muted-light)",
                }}
              >
                •
              </span>

              <span
                style={{
                  fontSize: "13px",
                  fontWeight: 800,
                  color: "var(--primary)",
                }}
              >
                Score {attemptCorrect} / {attemptQuestions}
              </span>

              <span
                style={{
                  color: "var(--muted-light)",
                }}
              >
                •
              </span>

              <span
                style={{
                  fontSize: "13px",
                  fontWeight: 700,
                  color: "var(--muted)",
                }}
              >
                Level {question.level}
              </span>
            </div>

            {/* QUESTION PROGRESS */}
            <div
              style={{
                width: "100%",
                height: "7px",
                background: "var(--border)",
                borderRadius: "999px",
                overflow: "hidden",
                marginBottom: "8px",
              }}
            >
              <div
                style={{
                  width: `${(attemptQuestions / 50) * 100}%`,
                  height: "100%",
                  background: "var(--primary)",
                  borderRadius: "999px",
                  transition: "width 0.3s ease",
                }}
              />
            </div>

            {/* TIMER PROGRESS */}
            {!answered && (
              <div
                className="sq-progress"
                style={{ height: "4px" }}
              >
                <div
                  className="sq-progress-bar"
                  style={{
                    width: `${(timeLeft / 30) * 100}%`,
                    background:
                      timeLeft <= 3
                        ? "var(--danger)"
                        : "var(--primary)",
                    transition: "width 1s linear",
                  }}
                />
              </div>
            )}
          </div>

          {/* QUESTION */}
          <div className="sq-quiz-question" style={{ marginBottom: "30px" }}>
            <h2
              style={{
                margin: 0,
                fontSize: "clamp(22px, 4vw, 32px)",
                lineHeight: 1.35,
                letterSpacing: "-0.4px",
              }}
            >
              {question.question}
            </h2>
          </div>

          {/* ANSWERS */}
          {isFillInBlank ? (
            <div style={{ display: "grid", gap: "14px" }}>
              <input
                type="text"
                value={typedAnswer}
                onChange={(event) => setTypedAnswer(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && typedAnswer.trim()) {
                    void handleAnswer(typedAnswer);
                  }
                }}
                placeholder="Type your answer..."
                disabled={answered}
                autoComplete="off"
                style={{
                  width: "100%",
                  padding: "16px 18px",
                  borderRadius: "14px",
                  border: "1px solid var(--border)",
                  background: "var(--background)",
                  color: "var(--foreground)",
                  fontSize: "16px",
                  outline: "none",
                }}
              />

              <button
                type="button"
                className="sq-primary-button"
                onClick={() => void handleAnswer(typedAnswer)}
                disabled={answered || !typedAnswer.trim()}
              >
                Submit Answer
              </button>
            </div>
          ) : (
            <div className="sq-quiz-answers"
              style={{
                display: "grid",
                gap: "14px",
              }}
            >
              {options.map((option, index) => {
                const isSelected =
                  selectedAnswer === option.value;

                const correctAnswer =
                  quizResult?.correct_answer?.trim() ?? "";

                const isCorrectOption =
                  answered &&
                  !timedOut &&
                  correctAnswer !== "" &&
                  option.value.trim().toLowerCase() ===
                    correctAnswer.toLowerCase();

                const isSelectedWrong =
                  answered &&
                  !timedOut &&
                  isSelected &&
                  !isCorrectOption;

                let answerClass = "sq-answer";

                if (isCorrectOption) {
                  answerClass += " sq-correct";
                }

                if (isSelectedWrong) {
                  answerClass += " sq-wrong";
                }

                return (
                  <button
                    key={`${question.id}-${option.value}`}
                    className={`${answerClass} sq-quiz-answer`}
                    onClick={() =>
                      void handleAnswer(option.value)
                    }
                    disabled={answered}
                  >
                    <span className="sq-answer-letter">
                      {String.fromCharCode(65 + index)}
                    </span>

                    <span
                      style={{
                        flex: 1,
                        fontSize: "16px",
                        lineHeight: 1.5,
                        fontWeight: 600,
                      }}
                    >
                      {option.value}
                    </span>

                    {isCorrectOption && (
                      <span
                        style={{
                          fontSize: "20px",
                          color: "var(--success)",
                        }}
                      >
                        ✓
                      </span>
                    )}

                    {isSelectedWrong && (
                        <span
                          style={{
                            fontSize: "20px",
                            color: "var(--danger)",
                          }}
                        >
                          ×
                        </span>
                      )}
                  </button>
                );
              })}
            </div>
          )}

          {/* FEEDBACK */}
          {answered && (
            <div
              style={{
                marginTop: "28px",
                padding: "24px",
                borderRadius: "20px",
                background: isCorrect
                  ? "var(--success-light)"
                  : timedOut
                  ? "var(--secondary-light)"
                  : "var(--danger-light)",
                border: `1px solid ${
                  isCorrect
                    ? "rgba(22, 163, 74, 0.2)"
                    : timedOut
                    ? "rgba(212, 167, 44, 0.25)"
                    : "rgba(220, 38, 38, 0.2)"
                }`,
              }}
            >
              {/* FEEDBACK HEADER */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "12px",
                  marginBottom: "12px",
                }}
              >
                <div
                  style={{
                    width: "42px",
                    height: "42px",
                    borderRadius: "13px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "var(--white)",
                    fontSize: "20px",
                  }}
                >
                  {isCorrect
                    ? "✓"
                    : timedOut
                    ? "⏱"
                    : "!"}
                </div>

                <div>
                  <h3
                    style={{
                      margin: 0,
                      fontSize: "20px",
                      fontWeight: 800,
                    }}
                  >
                    {isCorrect
                      ? "Excellent!"
                      : timedOut
                      ? "Time's Up!"
                      : "Not quite!"}
                  </h3>

                  <p
                    style={{
                      margin: "4px 0 0",
                      color: "var(--muted)",
                      fontSize: "14px",
                    }}
                  >
                    {isCorrect
                      ? "You got this question right."
                      : "Here's what you should know."}
                  </p>
                </div>
              </div>

              {/* CURRENT SCORE */}
              <div
                style={{
                  padding: "16px",
                  borderRadius: "14px",
                  background: "rgba(255, 255, 255, 0.7)",
                  marginBottom: "16px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: "12px",
                      textTransform: "uppercase",
                      letterSpacing: "0.8px",
                      fontWeight: 800,
                      color: "var(--muted)",
                      marginBottom: "6px",
                    }}
                  >
                    Current Score
                  </div>

                  <div
                    style={{
                      fontSize: "24px",
                      fontWeight: 900,
                    }}
                  >
                    {attemptCorrect} / {attemptQuestions}
                  </div>
                </div>

                <div style={{ textAlign: "right" }}>
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--muted)",
                    }}
                  >
                    Need to pass
                  </div>

                  <div
                    style={{
                      fontSize: "18px",
                      fontWeight: 800,
                      color: "var(--primary)",
                    }}
                  >
                    25 / 50
                  </div>
                </div>
              </div>

              {/* CORRECT ANSWER */}
              <div
                style={{
                  padding: "16px",
                  borderRadius: "14px",
                  background: "rgba(255, 255, 255, 0.7)",
                  marginBottom: "16px",
                }}
              >
                <div
                  style={{
                    fontSize: "12px",
                    textTransform: "uppercase",
                    letterSpacing: "0.8px",
                    fontWeight: 800,
                    color: "var(--muted)",
                    marginBottom: "6px",
                  }}
                >
                  Correct answer
                </div>

                <div
                  style={{
                    fontSize: "16px",
                    fontWeight: 800,
                  }}
                >
                  {quizResult?.correct_answer || "Not available"}
                </div>
              </div>

              {/* EXPLANATION */}
              <div>
                <div
                  style={{
                    fontSize: "12px",
                    textTransform: "uppercase",
                    letterSpacing: "0.8px",
                    fontWeight: 800,
                    color: "var(--muted)",
                    marginBottom: "6px",
                  }}
                >
                  Why?
                </div>

                <p
                  style={{
                    margin: 0,
                    lineHeight: 1.7,
                    color: "var(--foreground)",
                  }}
                >
                  {question.explanation}
                </p>
              </div>

              {/* NEXT QUESTION */}
              {!quizResult?.level_completed && (
                <button
                  className="sq-button-primary"
                  onClick={() => loadQuestion()}
                  style={{
                    width: "100%",
                    marginTop: "22px",
                  }}
                >
                  Next Question →
                </button>
              )}
            </div>
          )}
        </section>

        {/* BOTTOM GAME INFO */}
        <div
          style={{
            maxWidth: "820px",
            margin: "18px auto 0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "16px",
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              color: "var(--muted)",
              fontSize: "13px",
            }}
          >
            <span>🔥</span>
            <span>Keep your streak alive</span>
          </div>

          <div
            style={{
              color: "var(--muted-light)",
              fontSize: "11px",
              maxWidth: "500px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            Session: {sessionId}
          </div>
        </div>

        {/* Muslim Ad Network - Quiz Page */}
        <MuslimAd size="xxLargeBanner" />
      </div>
      <style jsx global>{`
        /* Mobile-first refinements for the timed individual quiz.
           Desktop styling remains unchanged. */
        @media (max-width: 640px) {
          /* Keep the unfinished-game screen compact without changing its actions. */
          .sq-page:has(.sq-resume-card) {
            min-height: 100svh !important;
            padding-top: 8px !important;
            padding-bottom: max(10px, env(safe-area-inset-bottom)) !important;
          }

          .sq-page:has(.sq-resume-card) .sq-container {
            padding-left: 12px !important;
            padding-right: 12px !important;
          }

          .sq-page:has(.sq-resume-card) .sq-resume-card {
            margin: 12px auto 18px !important;
            padding: 22px 18px !important;
            border-radius: 22px !important;
          }

          .sq-resume-logo {
            width: 56px !important;
            height: 56px !important;
            margin-bottom: 12px !important;
            border-radius: 16px !important;
          }

          .sq-page:has(.sq-resume-card) .sq-resume-card .sq-title {
            font-size: clamp(23px, 6vw, 30px) !important;
            line-height: 1.15 !important;
          }

          .sq-page:has(.sq-resume-card) .sq-resume-card .sq-subtitle {
            font-size: 15px !important;
            line-height: 1.45 !important;
          }

          .sq-page:has(.sq-resume-card) .sq-resume-card > div[style*="marginTop: 28px"] {
            margin-top: 16px !important;
            padding: 16px !important;
          }

          .sq-page:has(.sq-resume-card) .sq-resume-card button {
            min-height: 48px !important;
            margin-top: 10px !important;
          }

          .sq-page:has(.sq-resume-card) .sq-resume-card > div[style*="marginTop: 18px"] {
            margin-top: 12px !important;
            padding: 11px 12px !important;
            font-size: 12px !important;
            line-height: 1.45 !important;
          }

          .sq-page:has(.sq-quiz-card) {
            min-height: 100svh !important;
            padding-bottom: max(8px, env(safe-area-inset-bottom));
          }

          .sq-container:has(.sq-quiz-card) {
            padding-left: 12px !important;
            padding-right: 12px !important;
          }

          .sq-quiz-navbar {
            margin-bottom: 12px !important;
          }

          .sq-quiz-header {
            grid-template-columns: minmax(0, 1fr) auto !important;
            gap: 8px !important;
            align-items: center !important;
          }

          .sq-quiz-header h1.sq-title {
            font-size: clamp(20px, 5.5vw, 26px) !important;
            line-height: 1.12 !important;
            margin: 0 !important;
          }

          .sq-quiz-header .sq-subtitle {
            display: none !important;
          }

          .sq-quiz-header .sq-timer {
            width: 52px !important;
            height: 52px !important;
            min-width: 52px !important;
            font-size: 20px !important;
          }

          .sq-quiz-card {
            margin-top: 12px !important;
            padding: 18px !important;
            border-radius: 20px !important;
          }

          .sq-quiz-progress {
            margin-bottom: 20px !important;
          }

          .sq-quiz-progress > div:first-child {
            gap: 6px !important;
            margin-bottom: 7px !important;
          }

          .sq-quiz-progress > div:first-child span {
            font-size: 11px !important;
          }

          .sq-quiz-question {
            margin-bottom: 24px !important;
          }

          .sq-quiz-question h2 {
            font-size: clamp(19px, 5vw, 24px) !important;
            line-height: 1.38 !important;
            letter-spacing: -0.25px !important;
            overflow-wrap: anywhere;
          }

          .sq-quiz-answers {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 12px !important;
          }

          .sq-quiz-answer {
            min-width: 0 !important;
            min-height: 76px !important;
            padding: 13px 11px !important;
            gap: 9px !important;
            border-radius: 13px !important;
            align-items: flex-start !important;
          }

          .sq-quiz-answer .sq-answer-letter {
            flex: 0 0 28px !important;
            width: 28px !important;
            height: 28px !important;
            min-width: 28px !important;
            font-size: 13px !important;
            border-radius: 9px !important;
          }

          .sq-quiz-answer > span:not(.sq-answer-letter) {
            min-width: 0 !important;
            font-size: 14px !important;
            line-height: 1.4 !important;
            overflow-wrap: anywhere;
          }

          .sq-quiz-card input[type="text"] {
            padding: 12px !important;
          }

          .sq-quiz-card .sq-primary-button,
          .sq-quiz-card .sq-button-primary {
            min-height: 46px !important;
            padding: 10px 14px !important;
          }

          .sq-quiz-card [style*="marginTop: 28px"],
          .sq-quiz-card [style*="marginTop: 22px"] {
            margin-top: 14px !important;
          }

          .sq-quiz-card [style*="padding: 24px"] {
            padding: 14px !important;
          }
        }

        @media (max-width: 360px) {
          .sq-quiz-card {
            padding: 13px !important;
          }

          .sq-quiz-answers {
            gap: 8px !important;
          }

          .sq-quiz-answer {
            padding: 10px 8px !important;
            gap: 6px !important;
          }

          .sq-quiz-answer .sq-answer-letter {
            flex-basis: 24px !important;
            width: 24px !important;
            height: 24px !important;
            min-width: 24px !important;
          }
        }
      `}</style>
    </main>
  );
}