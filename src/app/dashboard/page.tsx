"use client";

import { useEffect, useState } from "react";

import { useRouter } from "next/navigation";

import { supabase } from "../../lib/supabase";

import { AppNavbar } from "../../components/ui";

import MuslimAd from "../../components/MuslimAd";

type AccountType = "free" | "individual" | "family";

type Profile = {

  username: string | null;

  display_name: string | null;

  account_type: AccountType;

};

type Progress = {

  current_level: number;

  total_xp: number;

  questions_answered: number;

  correct_answers: number;

  current_streak: number;

  best_streak: number;

};

type DailyQuestStatus = {

  quest_id: string;

  quest_date: string;

  title: string;

  description: string;

  question_count: number;

  time_per_question: number;

  status: "not_started" | "in_progress" | "completed";

  attempt_id: string | null;

  questions_answered: number;

  correct_answers: number;

  score: number;

  daily_streak: number;

  best_daily_streak: number;

};

type SubscriptionPlan = {

  plan_type: "plus" | "family" | "school";

  display_name: string;

};

type Subscription = {

  status: string;

  current_period_end: string;

  plan: SubscriptionPlan | null;

};

type SubscriptionQueryResult = {

  status: string;

  current_period_end: string;

  subscription_plans:

    | SubscriptionPlan

    | SubscriptionPlan[]

    | null;

};

export default function DashboardPage() {

  const router = useRouter();

  // Wait until the viewport is known before mounting an ad.
  // This prevents a mobile visitor from briefly loading the desktop half-page tag.
  const [isCompactAdViewport, setIsCompactAdViewport] = useState<boolean | null>(
    null
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 800px)");
    const updateAdViewport = () => setIsCompactAdViewport(mediaQuery.matches);

    updateAdViewport();
    mediaQuery.addEventListener("change", updateAdViewport);

    return () => mediaQuery.removeEventListener("change", updateAdViewport);
  }, []);

  const [profile, setProfile] =

    useState<Profile | null>(null);

  const [progress, setProgress] =

    useState<Progress | null>(null);

  const [subscription, setSubscription] =

    useState<Subscription | null>(null);

  const [dailyQuest, setDailyQuest] =

    useState<DailyQuestStatus | null>(null);

  // The quest prompt stays hidden if its status cannot be verified.

  async function refreshDailyQuest() {

    const { data, error } = await supabase.rpc("get_daily_quest_status");

    if (error) {

      console.error("Daily Quest status error:", error);

      setDailyQuest(null);

      return;

    }

    setDailyQuest(data as DailyQuestStatus);

  }

  // Refresh when the player returns and when the Lagos calendar day changes.

  useEffect(() => {

    let lastLagosDate = new Intl.DateTimeFormat("en-CA", {

      timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",

    }).format(new Date());

    const checkDate = () => {

      const currentLagosDate = new Intl.DateTimeFormat("en-CA", {

        timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",

      }).format(new Date());

      if (currentLagosDate !== lastLagosDate) {

        lastLagosDate = currentLagosDate;

        if (profile) void refreshDailyQuest();

      }

    };

    const onFocus = () => { if (profile) void refreshDailyQuest(); };

    const onVisible = () => {

      if (document.visibilityState === "visible") onFocus();

    };

    window.addEventListener("focus", onFocus);

    document.addEventListener("visibilitychange", onVisible);

    const interval = window.setInterval(checkDate, 60_000);

    return () => {

      window.removeEventListener("focus", onFocus);

      document.removeEventListener("visibilitychange", onVisible);

      window.clearInterval(interval);

    };

  }, [profile]);

  const [message, setMessage] = useState(

    "Loading your dashboard..."

  );

  useEffect(() => {

    loadDashboard();

  }, []);

  async function loadDashboard() {

    try {

      const {

        data: { user },

        error: userError,

      } = await supabase.auth.getUser();

      if (userError) {

        console.error(

          "User lookup error:",

          userError

        );

        setMessage(

          "We could not load your account."

        );

        return;

      }

      if (!user) {

        setMessage("You are not logged in.");

        return;

      }

      /*

       * SCHOOL ADMIN ROUTING

       *

       * School Admins use a completely separate account space.

       * Their identity is determined by the school_admins table,

       * not profiles.account_type. This check happens before

       * the Individual/Family profile logic below.

       */

      const {

        data: schoolAdmin,

        error: schoolAdminError,

      } = await supabase

        .from("school_admins")

        .select("school_id, role, status")

        .eq("user_id", user.id)

        .eq("status", "active")

        .maybeSingle();

      if (schoolAdminError) {

        console.error(

          "School Admin lookup error:",

          schoolAdminError

        );

        setMessage(

          "We could not verify your school administrator account."

        );

        return;

      }

      if (schoolAdmin) {

        router.replace("/schools/dashboard");

        return;

      }

      /*

       * PROFILE

       *

       * account_type is now the source of truth

       * for the user's account experience.

       */

      const {

        data: profileData,

        error: profileError,

      } = await supabase

        .from("profiles")

        .select(

          "username, display_name, account_type"

        )

        .eq("id", user.id)

        .single();

      if (profileError) {

        console.error(

          "Profile lookup error:",

          profileError

        );

        setMessage(

          "We could not load your profile."

        );

        return;

      }

      const accountType =

        profileData.account_type;

      /*

       * Only the three active account types

       * are allowed in V1.

       */

      if (

        accountType !== "free" &&

        accountType !== "individual" &&

        accountType !== "family"

      ) {

        console.error(

          "Invalid account type:",

          accountType

        );

        setMessage(

          "Your account type could not be verified."

        );

        return;

      }

      /*

       * FAMILY ROUTING

       *

       * Family users have their own dashboard and should

       * never remain on the Individual/standard dashboard.

       *

       * /family-dashboard already protects itself and only

       * accepts Family accounts, so this does not create

       * a redirect loop.

       */

      if (accountType === "family") {

        router.replace("/family-dashboard");

        return;

      }

      /*

       * PLAYER PROGRESS

       */

      const {

        data: progressData,

        error: progressError,

      } = await supabase

        .from("player_progress")

        .select(

          `

            current_level,

            total_xp,

            questions_answered,

            correct_answers,

            current_streak,

            best_streak

          `

        )

        .eq("user_id", user.id)

        .single();

      if (progressError) {

        console.error(

          "Progress lookup error:",

          progressError

        );

        setMessage(

          "We could not load your game progress."

        );

        return;

      }

      /*

       * ACTIVE SUBSCRIPTION

       *

       * We only retrieve active subscriptions.

       * The newest ending subscription is selected.

       */

      const {

        data: subscriptionData,

        error: subscriptionError,

      } = await supabase

        .from("subscriptions")

        .select(

          `

            status,

            current_period_end,

            subscription_plans (

              plan_type,

              display_name

            )

          `

        )

        .eq("user_id", user.id)

        .eq("status", "active")

        .order("current_period_end", {

          ascending: false,

        })

        .limit(1)

        .maybeSingle();

      if (subscriptionError) {

        console.error(

          "Subscription lookup error:",

          subscriptionError

        );

        setSubscription(null);

      } else if (subscriptionData) {

        const subscriptionResult =

          subscriptionData as unknown as SubscriptionQueryResult;

        let plan: SubscriptionPlan | null =

          null;

        if (

          Array.isArray(

            subscriptionResult.subscription_plans

          )

        ) {

          plan =

            subscriptionResult.subscription_plans[0] ||

            null;

        } else {

          plan =

            subscriptionResult.subscription_plans ||

            null;

        }

        setSubscription({

          status:

            subscriptionResult.status,

          current_period_end:

            subscriptionResult.current_period_end,

          plan,

        });

      } else {

        setSubscription(null);

      }

      setProfile({

        username: profileData.username,

        display_name: profileData.display_name,

        account_type: accountType,

      });

      setProgress(progressData);

      await refreshDailyQuest();

      setMessage("");

    } catch (error) {

      console.error(

        "Dashboard loading error:",

        error

      );

      setMessage(

        "Something went wrong while loading your dashboard."

      );

    }

  }

  /*

   * LOADING / ERROR STATE

   */

  if (!profile || !progress) {

    return (

      <main className="sq-page">

        <div className="sq-container">

          <div

            className="sq-card"

            style={{

              maxWidth: "620px",

              margin: "80px auto",

              padding: "48px 32px",

              textAlign: "center",

            }}

          >

            <div

              className="dashboard-loading-logo"

              style={{

                width: "64px",

                height: "64px",

                margin: "0 auto 20px",

                borderRadius: "20px",

                background: "white",

                display: "flex",

                alignItems: "center",

                justifyContent: "center",

                overflow: "hidden",

                border: "1px solid var(--border)",

              }}

            >

              <img

                src="https://cdn.phototourl.com/member/2026-09-30-957223ee-05a5-4299-9fc6-c4ca9f12695a.png"

                alt="Sahaba Quest"

                style={{

                  width: "100%",

                  height: "100%",

                  objectFit: "contain",

                  display: "block",

                }}

              />

            </div>

            <h1 className="sq-title">

              Sahaba Quest

            </h1>

            <p

              className="sq-subtitle"

              style={{

                marginTop: "12px",

              }}

            >

              {message}

            </p>

          </div>

        </div>

      </main>

    );

  }

  /*

   * PLAYER NAME

   */

  const playerName =

    profile.display_name ||

    profile.username ||

    "Player";

  /*

   * ACCOUNT DISPLAY

   */

  const accountLabels: Record<

    AccountType,

    string

  > = {

    free: "Free Account",

    individual: "Individual Account",

    family: "Family Account",

  };

  const accountDescriptions: Record<

    AccountType,

    string

  > = {

    free:

      "You're currently using the free Sahaba Quest experience.",

    individual:

      "You're using the Individual Sahaba Quest experience.",

    family:

      "You're using the Family Sahaba Quest experience.",

  };

  const accountLabel =

    accountLabels[profile.account_type];

  const accountDescription =

    accountDescriptions[profile.account_type];

  /*

   * ACCURACY

   */

  const accuracy =

    progress.questions_answered > 0

      ? Math.round(

          (progress.correct_answers /

            progress.questions_answered) *

            100

        )

      : 0;

  /*

   * CURRENT LEVEL QUESTION PROGRESS

   */

  const questionsInCurrentLevel =

    progress.questions_answered % 50;

  const correctInCurrentLevel =

    progress.correct_answers % 50;

  /*

   * If the player has completed exactly 50 questions,

   * show 100% rather than 0%.

   */

  const levelQuestionProgress =

    questionsInCurrentLevel === 0 &&

    progress.questions_answered > 0

      ? 100

      : Math.min(

          (questionsInCurrentLevel / 50) * 100,

          100

        );

  /*

   * REQUIRED CORRECT ANSWERS TO PASS

   */

  const levelCorrectProgress = Math.min(

    (correctInCurrentLevel / 25) * 100,

    100

  );

  /*

   * DISPLAY DATE

   */

  const subscriptionEndDate =

    subscription?.current_period_end

      ? new Date(

          subscription.current_period_end

        ).toLocaleDateString("en-US", {

          day: "numeric",

          month: "short",

          year: "numeric",

        })

      : "";

  // Format the player's actual XP with thousands separators.
  const formattedTotalXp = new Intl.NumberFormat("en-US").format(
    progress.total_xp
  );

  return (

    <main

      className="sq-page"

      style={{

        minHeight: "100vh",

        background:

          "radial-gradient(circle at top left, rgba(204, 251, 241, 0.8), transparent 32%), var(--background)",

      }}

    >

      <div className="sq-container">

        {/* NAVIGATION */}

        <div

          className="dashboard-navbar-wrapper"

          style={{

            marginBottom: "28px",

          }}

        >

          <AppNavbar />

        </div>

        {/* WELCOME HERO */}

        <section

          className="sq-card"

          style={{

            padding: "36px",

            background:

              "linear-gradient(135deg, #ffffff 0%, #f0fdfa 100%)",

            overflow: "hidden",

            position: "relative",

          }}

        >

          <div

            style={{

              position: "absolute",

              right: "-60px",

              top: "-80px",

              width: "220px",

              height: "220px",

              borderRadius: "50%",

              background:

                "var(--primary-light)",

              opacity: 0.6,

            }}

          />

          <div

            style={{

              position: "relative",

              zIndex: 1,

              maxWidth: "720px",

            }}

          >

            <div

              style={{

                display: "flex",

                gap: "8px",

                flexWrap: "wrap",

              }}

            >

              <span className="sq-badge">

                Level {progress.current_level}

              </span>

              <span

                className="sq-badge"

                style={{

                  background:

                    profile.account_type ===

                    "family"

                      ? "#fef3c7"

                      : profile.account_type ===

                        "individual"

                      ? "#dbeafe"

                      : "var(--primary-light)",

                  color:

                    profile.account_type ===

                    "family"

                      ? "#92400e"

                      : profile.account_type ===

                        "individual"

                      ? "#1d4ed8"

                      : "var(--primary-dark)",

                }}

              >

                {accountLabel}

              </span>

            </div>

            <h1

              style={{

                margin: "18px 0 8px",

                fontSize:

                  "clamp(30px, 5vw, 48px)",

                lineHeight: 1.1,

                letterSpacing: "-1.2px",

                fontWeight: 900,

              }}

            >

              Assalamu alaikum,{" "}

              <span

                style={{

                  color: "var(--primary)",

                }}

              >

                {playerName}

              </span>{" "}

              👋

            </h1>

            <p

              style={{

                margin: 0,

                maxWidth: "620px",

                color: "var(--muted)",

                fontSize: "17px",

                lineHeight: 1.7,

              }}

            >

              Ready to continue your Sahaba

              journey? Test your knowledge,

              build your streak, and learn

              something valuable today.

            </p>

            <div

              style={{

                display: "flex",

                gap: "12px",

                flexWrap: "wrap",

                marginTop: "26px",

              }}

            >

              <a

                href="/quiz"

                className="sq-button-primary"

              >

                🎮 Continue Quest

              </a>

              <a

                href="/progress"

                className="sq-button-secondary"

              >

                View Progress

              </a>

            </div>

          </div>

        </section>

        {/* DAILY QUEST: show only when today's quest is unfinished */}

        {dailyQuest && dailyQuest.status !== "completed" && (

          <section

            className="sq-card"

            style={{

              marginTop: "20px",

              padding: "28px",

              background: "linear-gradient(135deg, #ecfdf5 0%, #ffffff 100%)",

              border: "1px solid rgba(15, 118, 110, 0.12)",

              overflow: "hidden",

              position: "relative",

            }}

          >

            <div

              style={{

                position: "absolute", right: "-50px", top: "-60px",

                width: "180px", height: "180px", borderRadius: "50%",

                background: "var(--primary-light)", opacity: 0.55,

                pointerEvents: "none",

              }}

            />

            <div

              style={{

                position: "relative", zIndex: 1, display: "flex",

                justifyContent: "space-between", alignItems: "center",

                gap: "24px", flexWrap: "wrap",

              }}

            >

              <div style={{ display: "flex", alignItems: "flex-start", gap: "16px", flex: 1, minWidth: "260px" }}>

                <div

                  style={{

                    width: "52px", height: "52px", flexShrink: 0,

                    borderRadius: "16px", background: "var(--primary)",

                    color: "white", display: "flex", alignItems: "center",

                    justifyContent: "center", fontSize: "24px",

                  }}

                >

                  📖

                </div>

                <div>

                  <div className="sq-badge">Daily Quest</div>

                  <h2 style={{ margin: "10px 0 6px", fontSize: "24px", fontWeight: 900 }}>

                    {dailyQuest.status === "in_progress"

                      ? "Continue Your Daily Quest"

                      : "Your Daily Quest Awaits"}

                  </h2>

                  <p style={{ margin: 0, color: "var(--muted)", fontSize: "14px", lineHeight: 1.6, maxWidth: "650px" }}>

                    {dailyQuest.status === "in_progress"

                      ? `You've answered ${dailyQuest.questions_answered} of ${dailyQuest.question_count} questions. Continue where you stopped.`

                      : dailyQuest.description}

                  </p>

                  <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "12px" }}>

                    <span className="sq-badge">{dailyQuest.question_count} Questions</span>

                    <span className="sq-badge">⏱ {dailyQuest.time_per_question}s each</span>

                    {dailyQuest.daily_streak > 0 && (

                      <span className="sq-badge">🔥 {dailyQuest.daily_streak} day streak</span>

                    )}

                  </div>

                </div>

              </div>

              <a

                href="/daily-quest"

                className="sq-button-primary"

                style={{

                  minHeight: "48px", padding: "0 22px", display: "inline-flex",

                  alignItems: "center", justifyContent: "center",

                  textDecoration: "none", whiteSpace: "nowrap",

                }}

              >

                {dailyQuest.status === "in_progress" ? "Continue Quest →" : "Start Today's Quest →"}

              </a>

            </div>

          </section>

        )}

        {/* QUEST ARENA: available to Free and Individual accounts only */}
        {(profile.account_type === "free" ||
          profile.account_type === "individual") && (
          <section
            className="sq-card"
            style={{
              marginTop: "20px",
              padding: "28px",
              background:
                "linear-gradient(135deg, #ffffff 0%, #f0fdfa 100%)",
              border: "1px solid rgba(15, 118, 110, 0.14)",
              overflow: "hidden",
              position: "relative",
            }}
          >
            <div
              style={{
                position: "absolute",
                right: "-50px",
                top: "-60px",
                width: "180px",
                height: "180px",
                borderRadius: "50%",
                background: "var(--primary-light)",
                opacity: 0.55,
                pointerEvents: "none",
              }}
            />

            <div
              style={{
                position: "relative",
                zIndex: 1,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "24px",
                flexWrap: "wrap",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "16px",
                  flex: 1,
                  minWidth: "260px",
                }}
              >
                <div
                  style={{
                    width: "52px",
                    height: "52px",
                    flexShrink: 0,
                    borderRadius: "16px",
                    background: "var(--primary)",
                    color: "white",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "25px",
                  }}
                >
                  ⚔️
                </div>

                <div>
                  <div className="sq-badge">Team Competition</div>

                  <h2
                    style={{
                      margin: "10px 0 6px",
                      fontSize: "24px",
                      fontWeight: 900,
                    }}
                  >
                    Welcome to Quest Arena
                  </h2>

                  <p
                    style={{
                      margin: 0,
                      color: "var(--muted)",
                      fontSize: "14px",
                      lineHeight: 1.6,
                      maxWidth: "650px",
                    }}
                  >
                    Create a competition, invite other Sahaba Quest
                    players, choose your teams and compete through
                    questions about the lives and contributions of
                    the Sahaba. Every correct answer earns Arena XP
                    for your team.
                  </p>

                  <div
                    style={{
                      display: "flex",
                      gap: "10px",
                      flexWrap: "wrap",
                      marginTop: "12px",
                    }}
                  >
                    <span className="sq-badge">10 Questions</span>
                    <span className="sq-badge">30 Seconds Each</span>
                    <span className="sq-badge">Up to 1,000 Arena XP</span>
                  </div>
                </div>
              </div>

              <a
                href="/quest-arena"
                className="sq-button-primary"
                style={{
                  minHeight: "48px",
                  padding: "0 22px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  textDecoration: "none",
                  whiteSpace: "nowrap",
                }}
              >
                Enter Quest Arena →
              </a>
            </div>
          </section>
        )}

        {/* ACCOUNT TYPE */}

        <section

          className="sq-card"

          style={{

            marginTop: "20px",

            padding: "22px 26px",

            background:

              "linear-gradient(135deg, #ffffff 0%, #f8faf9 100%)",

          }}

        >

          <div

            style={{

              display: "flex",

              justifyContent: "space-between",

              alignItems: "center",

              gap: "18px",

              flexWrap: "wrap",

            }}

          >

            <div>

              <div className="sq-badge">

                Account Type

              </div>

              <h2

                style={{

                  margin: "9px 0 4px",

                  fontSize: "20px",

                  fontWeight: 900,

                }}

              >

                {accountLabel}

              </h2>

              <p

                style={{

                  margin: 0,

                  color: "var(--muted)",

                  fontSize: "13px",

                  lineHeight: 1.6,

                }}

              >

                {accountDescription}

              </p>

            </div>

            {profile.account_type ===

              "free" && (

              <a

                href="/pricing"

                className="sq-button-primary"

                style={{

                  minHeight: "44px",

                  padding: "0 18px",

                  display: "inline-flex",

                  alignItems: "center",

                  justifyContent: "center",

                  textDecoration: "none",

                  whiteSpace: "nowrap",

                }}

              >

                Explore Plans →

              </a>

            )}

          </div>

        </section>

        {/* STATS */}

        <section

          style={{

            display: "grid",

            gridTemplateColumns:

              "repeat(auto-fit, minmax(180px, 1fr))",

            gap: "16px",

            marginTop: "20px",

          }}

        >

          <div className="sq-stat">

            <div className="sq-stat-label">

              Current Level

            </div>

            <div className="sq-stat-value">

              {progress.current_level}

            </div>

            <div

              style={{

                marginTop: "6px",

                color: "var(--primary)",

                fontSize: "13px",

                fontWeight: 700,

              }}

            >

              Keep progressing

            </div>

          </div>

          <div className="sq-stat">

            <div className="sq-stat-label">

              Total XP

            </div>

            <div className="sq-stat-value">

              {formattedTotalXp}

            </div>

            <div

              style={{

                marginTop: "6px",

                color: "var(--muted)",

                fontSize: "13px",

              }}

            >

              Experience earned

            </div>

          </div>

          <div className="sq-stat">

            <div className="sq-stat-label">

              Current Streak

            </div>

            <div

              className="sq-stat-value"

              style={{

                display: "flex",

                alignItems: "center",

                gap: "8px",

              }}

            >

              🔥 {progress.current_streak}

            </div>

            <div

              style={{

                marginTop: "6px",

                color: "var(--muted)",

                fontSize: "13px",

              }}

            >

              Best: {progress.best_streak}

            </div>

          </div>

          <div className="sq-stat">

            <div className="sq-stat-label">

              Accuracy

            </div>

            <div className="sq-stat-value">

              {accuracy}%

            </div>

            <div

              style={{

                marginTop: "6px",

                color: "var(--muted)",

                fontSize: "13px",

              }}

            >

              {progress.correct_answers} correct

            </div>

          </div>

        </section>

        {/* MUSLIM AD NETWORK: RESPONSIVE DASHBOARD AD */}
        <section
          aria-label="Advertisement"
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            width: "100%",
            maxWidth: "100%",
            marginTop: "20px",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: "300px",
              maxWidth: "100%",
              minWidth: 0,
              display: "flex",
              justifyContent: "center",
              overflow: "hidden",
            }}
          >
            {isCompactAdViewport === null ? null : isCompactAdViewport ? (
              <MuslimAd size="medium" />
            ) : (
              <MuslimAd size="halfPage" />
            )}
          </div>
        </section>

        {/* SUBSCRIPTION */}

        <section

          className="sq-card"

          style={{

            marginTop: "20px",

            padding: "26px 28px",

            background: subscription

              ? "linear-gradient(135deg, #ffffff 0%, #f0fdfa 100%)"

              : "linear-gradient(135deg, #ffffff 0%, #f8faf9 100%)",

          }}

        >

          <div

            style={{

              display: "flex",

              justifyContent: "space-between",

              alignItems: "center",

              gap: "20px",

              flexWrap: "wrap",

            }}

          >

            <div

              style={{

                display: "flex",

                alignItems: "flex-start",

                gap: "16px",

              }}

            >

              <div

                style={{

                  width: "48px",

                  height: "48px",

                  flexShrink: 0,

                  borderRadius: "14px",

                  background:

                    "var(--primary-light)",

                  color: "var(--primary)",

                  display: "flex",

                  alignItems: "center",

                  justifyContent: "center",

                  fontSize: "21px",

                  fontWeight: 900,

                }}

              >

                {subscription ? "✓" : "✦"}

              </div>

              <div>

                <div className="sq-badge">

                  Your Subscription

                </div>

                <h2

                  style={{

                    margin: "10px 0 5px",

                    fontSize: "22px",

                    fontWeight: 900,

                  }}

                >

                  {subscription?.plan

                    ?.display_name ||

                    "Sahaba Quest Free"}

                </h2>

                <p

                  style={{

                    margin: 0,

                    color: "var(--muted)",

                    fontSize: "13px",

                    lineHeight: 1.6,

                  }}

                >

                  {subscription

                    ? "Your subscription is active and your premium access is available."

                    : "You are currently on the free plan. Continue your journey or unlock more levels."}

                </p>

                {subscription &&

                  subscriptionEndDate && (

                    <div

                      style={{

                        marginTop: "8px",

                        color: "var(--success)",

                        fontSize: "12px",

                        fontWeight: 800,

                      }}

                    >

                      Active until{" "}

                      {subscriptionEndDate}

                    </div>

                  )}

              </div>

            </div>

            {!subscription && (

              <a

                href="/pricing"

                className="sq-button-primary"

                style={{

                  minHeight: "46px",

                  padding: "0 20px",

                  display: "inline-flex",

                  alignItems: "center",

                  justifyContent: "center",

                  textDecoration: "none",

                  whiteSpace: "nowrap",

                }}

              >

                View Plans →

              </a>

            )}

          </div>

        </section>

        {/* MAIN CONTENT GRID */}

        <section

          className="dashboard-main-grid"

          style={{

            display: "grid",

            gridTemplateColumns:

              "minmax(0, 1.5fr) minmax(280px, 1fr)",

            gap: "20px",

            marginTop: "20px",

          }}

        >

          {/* PROGRESS CARD */}

          <div

            className="sq-card"

            style={{

              padding: "28px",

            }}

          >

            <div

              style={{

                display: "flex",

                justifyContent: "space-between",

                alignItems: "flex-start",

                gap: "20px",

              }}

            >

              <div>

                <div className="sq-badge">

                  Your Journey

                </div>

                <h2

                  style={{

                    margin: "16px 0 6px",

                    fontSize: "24px",

                    fontWeight: 800,

                  }}

                >

                  Level{" "}

                  {progress.current_level}

                </h2>

                <p

                  style={{

                    margin: 0,

                    color: "var(--muted)",

                    lineHeight: 1.6,

                  }}

                >

                  Keep answering

                  questions to

                  strengthen your

                  knowledge.

                </p>

              </div>

              <div

                style={{

                  fontSize: "34px",

                  fontWeight: 900,

                  color: "var(--primary)",

                }}

              >

                {formattedTotalXp}

              </div>

            </div>

            {/* QUESTIONS PROGRESS */}

            <div

              style={{

                marginTop: "28px",

              }}

            >

              <div

                style={{

                  display: "flex",

                  justifyContent: "space-between",

                  marginBottom: "9px",

                }}

              >

                <span

                  style={{

                    fontSize: "13px",

                    fontWeight: 700,

                    color: "var(--muted)",

                  }}

                >

                  Level questions

                </span>

                <span

                  style={{

                    fontSize: "13px",

                    fontWeight: 800,

                    color: "var(--primary)",

                  }}

                >

                  {questionsInCurrentLevel}

                  /50

                </span>

              </div>

              <div className="sq-progress">

                <div

                  className="sq-progress-bar"

                  style={{

                    width: `${levelQuestionProgress}%`,

                  }}

                />

              </div>

            </div>

            {/* PASS PROGRESS */}

            <div

              style={{

                marginTop: "20px",

              }}

            >

              <div

                style={{

                  display: "flex",

                  justifyContent: "space-between",

                  marginBottom: "9px",

                }}

              >

                <span

                  style={{

                    fontSize: "13px",

                    fontWeight: 700,

                    color: "var(--muted)",

                  }}

                >

                  Correct answers needed

                </span>

                <span

                  style={{

                    fontSize: "13px",

                    fontWeight: 800,

                    color: "var(--primary)",

                  }}

                >

                  {correctInCurrentLevel}

                  /25

                </span>

              </div>

              <div className="sq-progress">

                <div

                  className="sq-progress-bar"

                  style={{

                    width: `${levelCorrectProgress}%`,

                  }}

                />

              </div>

            </div>

            {/* SMALL PROGRESS STATS */}

            <div

              style={{

                display: "grid",

                gridTemplateColumns:

                  "repeat(2, 1fr)",

                gap: "12px",

                marginTop: "24px",

              }}

            >

              <div

                style={{

                  padding: "16px",

                  borderRadius: "16px",

                  background: "#f8faf9",

                  border:

                    "1px solid var(--border)",

                }}

              >

                <div

                  style={{

                    color: "var(--muted)",

                    fontSize: "12px",

                    fontWeight: 700,

                  }}

                >

                  Questions Answered

                </div>

                <div

                  style={{

                    marginTop: "5px",

                    fontSize: "22px",

                    fontWeight: 800,

                  }}

                >

                  {progress.questions_answered}

                </div>

              </div>

              <div

                style={{

                  padding: "16px",

                  borderRadius: "16px",

                  background: "#f8faf9",

                  border:

                    "1px solid var(--border)",

                }}

              >

                <div

                  style={{

                    color: "var(--muted)",

                    fontSize: "12px",

                    fontWeight: 700,

                  }}

                >

                  Correct Answers

                </div>

                <div

                  style={{

                    marginTop: "5px",

                    fontSize: "22px",

                    fontWeight: 800,

                  }}

                >

                  {progress.correct_answers}

                </div>

              </div>

            </div>

          </div>

          {/* QUICK ACTIONS */}

          <div

            className="sq-card"

            style={{

              padding: "28px",

            }}

          >

            <div className="sq-badge">

              Quick Actions

            </div>

            <h2

              style={{

                margin: "16px 0 18px",

                fontSize: "24px",

                fontWeight: 800,

              }}

            >

              What do you want to

              do?

            </h2>

            <div

              style={{

                display: "grid",

                gap: "12px",

              }}

            >

              <a

                href="/quiz"

                style={{

                  padding: "17px",

                  borderRadius: "16px",

                  background:

                    "var(--primary)",

                  color: "white",

                  fontWeight: 800,

                  display: "flex",

                  alignItems: "center",

                  justifyContent: "space-between",

                  textDecoration: "none",

                }}

              >

                <span>

                  🎮 Play Quiz

                </span>

                <span>→</span>

              </a>

              <a

                href="/leaderboard"

                style={{

                  padding: "17px",

                  borderRadius: "16px",

                  background:

                    "var(--secondary-light)",

                  color: "#7c5d00",

                  fontWeight: 800,

                  display: "flex",

                  alignItems: "center",

                  justifyContent: "space-between",

                  textDecoration: "none",

                }}

              >

                <span>

                  🏆 Leaderboard

                </span>

                <span>→</span>

              </a>

              <a

                href="/challenges"

                style={{

                  padding: "17px",

                  borderRadius: "16px",

                  background: "#f1f5f3",

                  color: "var(--foreground)",

                  fontWeight: 800,

                  display: "flex",

                  alignItems: "center",

                  justifyContent: "space-between",

                  textDecoration: "none",

                }}

              >

                <span>

                  🎯 Challenges

                </span>

                <span>→</span>

              </a>

              <a

                href="/profile"

                style={{

                  padding: "17px",

                  borderRadius: "16px",

                  background: "#f1f5f3",

                  color: "var(--foreground)",

                  fontWeight: 800,

                  display: "flex",

                  alignItems: "center",

                  justifyContent: "space-between",

                  textDecoration: "none",

                }}

              >

                <span>

                  👤 My Profile

                </span>

                <span>→</span>

              </a>

            </div>

          </div>

        </section>

        {/* LEARNING MOTIVATION */}

        <section

          className="sq-card"

          style={{

            marginTop: "20px",

            padding: "28px",

            background:

              "linear-gradient(135deg, #115e59, #0f766e)",

            color: "white",

            border: "none",

          }}

        >

          <div

            style={{

              display: "flex",

              justifyContent: "space-between",

              alignItems: "center",

              gap: "24px",

              flexWrap: "wrap",

            }}

          >

            <div

              style={{

                maxWidth: "700px",

              }}

            >

              <div

                style={{

                  fontSize: "13px",

                  fontWeight: 800,

                  letterSpacing: "1px",

                  textTransform: "uppercase",

                  opacity: 0.8,

                }}

              >

                Daily reminder

              </div>

              <h2

                style={{

                  margin: "10px 0 8px",

                  fontSize: "26px",

                  fontWeight: 900,

                }}

              >

                Learn about those

                who walked with the

                Prophet ﷺ.

              </h2>

              <p

                style={{

                  margin: 0,

                  lineHeight: 1.7,

                  opacity: 0.85,

                }}

              >

                Read our articles to increase

                your knowledge and

                strengthen your

                connection with the

                lives of the Sahaba.

              </p>

            </div>

            <a

              href="/sahaba"

              style={{

                minHeight: "50px",

                padding: "0 22px",

                borderRadius: "14px",

                background: "white",

                color: "var(--primary-dark)",

                display: "inline-flex",

                alignItems: "center",

                justifyContent: "center",

                fontWeight: 800,

                textDecoration: "none",

              }}

            >

              Start Learning →

            </a>

          </div>

        </section>

        {/* FOOTER */}

        <footer

          style={{

            padding: "28px 0 8px",

            textAlign: "center",

            color: "var(--muted-light)",

            fontSize: "12px",

          }}

        >

          Sahaba Quest • Learn.

          Remember. Compete.

        </footer>

      </div>

      {/* RESPONSIVE DASHBOARD FIX */}

      <style jsx>{`

        

        @media (max-width: 800px) {

          .dashboard-main-grid {

            grid-template-columns: 1fr !important;

            gap: 16px !important;

            width: 100% !important;

          }

          .dashboard-main-grid > * {

            width: 100% !important;

            min-width: 0 !important;

          }

        }

        @media (max-width: 600px) {

          /*

           * Keep the mobile navbar close to the top of the screen.

           * The desktop spacing remains unchanged.

           */

          .dashboard-navbar-wrapper {

            margin-top: -10px !important;

            margin-bottom: 14px !important;

          }

          .dashboard-main-grid {

            gap: 16px !important;

          }

          .dashboard-main-grid .sq-card {

            padding: 22px !important;

          }

          .dashboard-main-grid

            .sq-card

            > div:first-child {

            min-width: 0;

          }

          .dashboard-main-grid

            .sq-card

            h2 {

            line-height: 1.25 !important;

          }

          .dashboard-main-grid

            .sq-card

            p {

            max-width: 100% !important;

          }

        }

      `}</style>

    </main>

  );

}