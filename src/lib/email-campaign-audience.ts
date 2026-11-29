import "server-only";

import { supabaseServer } from "@/lib/supabase-server";
import { isEmailSuppressed, normalizeEmail } from "@/lib/email-suppression";

export type EmailAudienceType =
  | "all"
  | "free"
  | "individual"
  | "family"
  | "school";

export type EmailAudienceRecipient = {
  userId: string;
  email: string;
  name: string;
  audiences: EmailAudienceType[];
};

export type EmailAudiencePreview = {
  audience: EmailAudienceType;
  total: number;
  recipients: EmailAudienceRecipient[];
  breakdown: {
    all: number;
    free: number;
    individual: number;
    family: number;
    school: number;
  };
  excluded: {
    missingEmail: number;
    missingProfile: number;
    suppressed: number;
    duplicateEmails: number;
  };
};

type AuthUser = {
  id: string;
  email?: string;
  created_at: string;
  user_metadata?: Record<string, unknown>;
};

type Profile = {
  id: string;
  username: string | null;
  display_name: string | null;
  account_type: string | null;
};

type Subscription = {
  user_id: string;
  plan_id: string;
};

type SubscriptionPlan = {
  id: string;
  plan_type: string;
};

type SchoolAdmin = {
  school_id: string;
  user_id: string;
  role: string;
  status: string;
};

type School = {
  id: string;
  school_name: string;
  status: string;
};

const PAGE_SIZE = 1000;
const MAX_AUTH_PAGES = 100;
const QUERY_CHUNK_SIZE = 500;

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];

  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }

  return result;
}

function getUserName(
  user: AuthUser,
  profile?: Profile
): string {
  const metadataName = user.user_metadata?.full_name;

  return (
    profile?.display_name?.trim() ||
    profile?.username?.trim() ||
    (typeof metadataName === "string" ? metadataName.trim() : "")
  );
}

/**
 * Fetches every Auth user.
 * Pagination is capped to prevent an accidental endless request.
 */
async function getAllAuthUsers(): Promise<AuthUser[]> {
  const users: AuthUser[] = [];

  for (let page = 1; page <= MAX_AUTH_PAGES; page++) {
    const { data, error } =
      await supabaseServer.auth.admin.listUsers({
        page,
        perPage: PAGE_SIZE,
      });

    if (error) {
      throw new Error(`Unable to load Auth users: ${error.message}`);
    }

    const pageUsers = (data?.users ?? []) as AuthUser[];
    users.push(...pageUsers);

    if (pageUsers.length < PAGE_SIZE) {
      return users;
    }
  }

  throw new Error("Auth user pagination safety limit reached.");
}

/**
 * Loads user profiles in chunks to avoid oversized queries.
 */
async function loadProfiles(
  userIds: string[]
): Promise<Profile[]> {
  const profiles: Profile[] = [];

  for (const batch of chunks(userIds, QUERY_CHUNK_SIZE)) {
    const { data, error } = await supabaseServer
      .from("profiles")
      .select("id, username, display_name, account_type")
      .in("id", batch);

    if (error) {
      throw new Error(`Unable to load profiles: ${error.message}`);
    }

    profiles.push(...((data ?? []) as Profile[]));
  }

  return profiles;
}

/**
 * Loads active subscriptions and maps them to their plan types.
 */
async function loadActiveSubscriptions(
  userIds: string[]
): Promise<Map<string, Set<string>>> {
  const subscriptions: Subscription[] = [];

  for (const batch of chunks(userIds, QUERY_CHUNK_SIZE)) {
    const { data, error } = await supabaseServer
      .from("subscriptions")
      .select("user_id, plan_id")
      .eq("status", "active")
      .in("user_id", batch);

    if (error) {
      throw new Error(
        `Unable to load active subscriptions: ${error.message}`
      );
    }

    subscriptions.push(...((data ?? []) as Subscription[]));
  }

  const planIds = [
    ...new Set(
      subscriptions.map((subscription) => subscription.plan_id)
    ),
  ];

  const plans: SubscriptionPlan[] = [];

  for (const batch of chunks(planIds, QUERY_CHUNK_SIZE)) {
    const { data, error } = await supabaseServer
      .from("subscription_plans")
      .select("id, plan_type")
      .in("id", batch);

    if (error) {
      throw new Error(`Unable to load subscription plans: ${error.message}`);
    }

    plans.push(...((data ?? []) as SubscriptionPlan[]));
  }

  const planTypeById = new Map(
    plans.map((plan) => [
      plan.id,
      plan.plan_type.toLowerCase(),
    ])
  );

  const result = new Map<string, Set<string>>();

  for (const subscription of subscriptions) {
    const planType = planTypeById.get(subscription.plan_id);

    if (!planType) continue;

    const existing =
      result.get(subscription.user_id) ?? new Set<string>();

    existing.add(planType);
    result.set(subscription.user_id, existing);
  }

  return result;
}

/**
 * Eligible School/Madrasa audience:
 * - active owner/admin record
 * - school status active or pending
 *
 * Students are not queried here.
 */
async function loadSchoolOwners(
  userIds: string[]
): Promise<Set<string>> {
  const schoolAdmins: SchoolAdmin[] = [];

  for (const batch of chunks(userIds, QUERY_CHUNK_SIZE)) {
    const { data, error } = await supabaseServer
      .from("school_admins")
      .select("school_id, user_id, role, status")
      .in("user_id", batch)
      .eq("role", "owner")
      .eq("status", "active");

    if (error) {
      throw new Error(`Unable to load school admins: ${error.message}`);
    }

    schoolAdmins.push(...((data ?? []) as SchoolAdmin[]));
  }

  const schoolIds = [
    ...new Set(schoolAdmins.map((admin) => admin.school_id)),
  ];

  const schools: School[] = [];

  for (const batch of chunks(schoolIds, QUERY_CHUNK_SIZE)) {
    const { data, error } = await supabaseServer
      .from("schools")
      .select("id, school_name, status")
      .in("id", batch)
      .in("status", ["active", "pending"]);

    if (error) {
      throw new Error(`Unable to load schools: ${error.message}`);
    }

    schools.push(...((data ?? []) as School[]));
  }

  const eligibleSchoolIds = new Set(
    schools.map((school) => school.id)
  );

  return new Set(
    schoolAdmins
      .filter((admin) =>
        eligibleSchoolIds.has(admin.school_id)
      )
      .map((admin) => admin.user_id)
  );
}

/**
 * Prioritizes representative account selection when duplicate emails exist.
 * The email remains the unique sending identity.
 */
function recipientPriority(
  audiences: EmailAudienceType[]
): number {
  if (audiences.includes("school") || audiences.includes("family")) {
    return 3;
  }

  if (audiences.includes("individual")) {
    return 2;
  }

  if (audiences.includes("free")) {
    return 1;
  }

  return 0;
}

/**
 * Resolve, classify, deduplicate, and suppress campaign recipients.
 * This function DOES NOT send emails.
 */
export async function resolveEmailCampaignAudience(
  audience: EmailAudienceType
): Promise<EmailAudiencePreview> {
  const authUsers = await getAllAuthUsers();

  const userIds = authUsers.map((user) => user.id);

  const [
    profiles,
    subscriptionsByUser,
    schoolOwnerIds,
  ] = await Promise.all([
    loadProfiles(userIds),
    loadActiveSubscriptions(userIds),
    loadSchoolOwners(userIds),
  ]);

  const profileById = new Map(
    profiles.map((profile) => [profile.id, profile])
  );

  const missingEmail = authUsers.filter(
    (user) => !user.email?.trim()
  ).length;

  const recipientsByEmail = new Map<
    string,
    EmailAudienceRecipient
  >();

  let duplicateEmails = 0;

  for (const user of authUsers) {
    if (!user.email?.trim()) continue;

    const email = normalizeEmail(user.email);
    const profile = profileById.get(user.id);

    const activePlanTypes =
      subscriptionsByUser.get(user.id) ?? new Set<string>();

    const hasActivePlus = activePlanTypes.has("plus");
    const hasActiveFamily = activePlanTypes.has("family");
    const hasActiveSchoolSubscription =
      activePlanTypes.has("school");

    const isSchoolOwner = schoolOwnerIds.has(user.id);

    const userAudiences = new Set<EmailAudienceType>();

    // FREE:
    // Must have a free profile, no active subscriptions,
    // and must not be an eligible school owner.
    if (
      profile?.account_type === "free" &&
      activePlanTypes.size === 0 &&
      !isSchoolOwner
    ) {
      userAudiences.add("free");
    }

    // INDIVIDUAL PLUS:
    // Requires an active Plus subscription.
    if (hasActivePlus) {
      userAudiences.add("individual");
    }

    // FAMILY:
    // Active Family subscription owner only.
    if (hasActiveFamily) {
      userAudiences.add("family");
    }

    // SCHOOL:
    // Must be an eligible owner of an active or pending school/madrasa.
    if (isSchoolOwner) {
      userAudiences.add("school");
    }

    // An active school subscription alone is not enough.
    // The actual eligible school owner relationship is required.
    if (hasActiveSchoolSubscription && isSchoolOwner) {
      userAudiences.add("school");
    }

    /**
     * ALL:
     * Only include identifiable account holders.
     *
     * Eligible users must have:
     * - a recognized account profile, OR
     * - an active Plus/Family subscription, OR
     * - an eligible School/Madrasa owner relationship.
     *
     * Unclassified Auth-only accounts are not automatically included.
     */
    const hasRecognizedProfile =
      profile?.account_type === "free" ||
      profile?.account_type === "individual";

    const isEligibleAccountHolder =
      hasRecognizedProfile ||
      hasActivePlus ||
      hasActiveFamily ||
      isSchoolOwner;

    if (isEligibleAccountHolder) {
      userAudiences.add("all");
    }

    // No recognized audience means this user is not eligible.
    if (userAudiences.size === 0) {
      continue;
    }

    const name = getUserName(user, profile);

    const existingRecipient = recipientsByEmail.get(email);

    if (existingRecipient) {
      duplicateEmails++;

      // Merge audience categories without duplicates.
      const mergedAudiences = new Set([
        ...existingRecipient.audiences,
        ...userAudiences,
      ]);

      const existingPriority = recipientPriority(
        existingRecipient.audiences
      );

      const newPriority = recipientPriority(
        [...userAudiences]
      );

      // Prefer the more relevant account as representative.
      if (newPriority > existingPriority) {
        existingRecipient.userId = user.id;

        if (name) {
          existingRecipient.name = name;
        }
      } else if (!existingRecipient.name && name) {
        existingRecipient.name = name;
      }

      existingRecipient.audiences = [...mergedAudiences];

      continue;
    }

    recipientsByEmail.set(email, {
      userId: user.id,
      email,
      name,
      audiences: [...userAudiences],
    });
  }

  const uniqueRecipients = [
    ...recipientsByEmail.values(),
  ];

  // Suppression check for every unique normalized email.
  // If verification fails, isEmailSuppressed throws and the
  // resolver fails closed instead of returning unsafe recipients.
  const eligibleRecipients: EmailAudienceRecipient[] = [];

  let suppressedCount = 0;

  for (const recipient of uniqueRecipients) {
    const suppressed = await isEmailSuppressed(
      recipient.email
    );

    if (suppressed) {
      suppressedCount++;
      continue;
    }

    eligibleRecipients.push(recipient);
  }

  const categoryCounts = {
    all: eligibleRecipients.filter(
      (recipient) => recipient.audiences.includes("all")
    ).length,

    free: eligibleRecipients.filter(
      (recipient) => recipient.audiences.includes("free")
    ).length,

    individual: eligibleRecipients.filter(
      (recipient) => recipient.audiences.includes("individual")
    ).length,

    family: eligibleRecipients.filter(
      (recipient) => recipient.audiences.includes("family")
    ).length,

    school: eligibleRecipients.filter(
      (recipient) => recipient.audiences.includes("school")
    ).length,
  };

  const filteredRecipients = eligibleRecipients.filter(
    (recipient) => recipient.audiences.includes(audience)
  );

  return {
    audience,
    total: filteredRecipients.length,
    recipients: filteredRecipients,
    breakdown: categoryCounts,
    excluded: {
      missingEmail,
      missingProfile: authUsers.filter(
        (user) => !profileById.has(user.id)
      ).length,
      suppressed: suppressedCount,
      duplicateEmails,
    },
  };
}