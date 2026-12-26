// Supabase Edge Function: onboard-customer
// DERIVE I1-B1.1 Transactional Intake Finalization, Auth Gate & Canonical Post-Commit Routing

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.39.8";
import { MembershipEntitlementError, requireActiveMembership } from "../_shared/entitlement.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function errorResponse(code: string, message: string, status = 400) {
  return new Response(JSON.stringify({ code, error: message }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function mapSkinProfileRow(row: Record<string, unknown>, userId: string) {
  return {
    id: row.id,
    userId,
    primaryGoal: row.primary_goal,
    secondaryGoals: row.secondary_goals || [],
    routineComplexity: row.routine_complexity,
    costPreference: row.cost_preference,
    middayFeel: row.midday_feel,
    postCleanseTightness: row.post_cleanse_tightness ?? false,
    knownSensitivities: row.known_sensitivities || [],
    sensitivitiesStatus: row.sensitivities_status || "unanswered",
    activePrescriptions: row.active_prescriptions || [],
    isPregnantOrNursing: row.is_pregnant_or_nursing ?? false,
    pregnancyStatus: row.pregnancy_status || "unanswered",
    additionalNotes: row.additional_notes || null,
    onboardingCompleted: true,
    createdAt: row.created_at,
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOwnedSkinPhotoPath(
  path: unknown,
  userId: string,
  angle: "front" | "left" | "right" | "shelf",
): path is string {
  if (typeof path !== "string" || path.includes("\\")) return false;
  const parts = path.split("/");
  if (parts.length !== 3) return false;
  const [owner, folder, filename] = parts;
  return owner === userId
    && folder === angle
    && filename.length > 0
    && filename !== "."
    && filename !== ".."
    && !filename.includes("..");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return errorResponse("METHOD_NOT_ALLOWED", "Method not allowed", 405);
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse("UNAUTHORIZED", "Missing authorization header", 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return errorResponse("UNAUTHORIZED", "Invalid or expired session token", 401);
    }

    const userId = user.id;
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey);
    try {
      await requireActiveMembership(adminClient, userId);
    } catch (error) {
      if (error instanceof MembershipEntitlementError) {
        return errorResponse(error.code, error.message, error.status);
      }
      throw error;
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return errorResponse("INVALID_PAYLOAD", "Request body must be valid JSON");
    }
    if (!isPlainObject(rawBody)) {
      return errorResponse("INVALID_PAYLOAD", "Request body must be a JSON object");
    }
    if (
      rawBody.submissionId !== undefined
      && rawBody.submissionId !== null
      && (typeof rawBody.submissionId !== "string" || rawBody.submissionId.trim().length === 0)
    ) {
      return errorResponse("INVALID_PAYLOAD", "submissionId must be a non-empty string");
    }
    const requestedSubmissionId = typeof rawBody.submissionId === "string"
      ? rawBody.submissionId.trim()
      : undefined;
    const rawPayload = rawBody.payload === undefined ? rawBody : rawBody.payload;
    if (!isPlainObject(rawPayload)) {
      return errorResponse("INVALID_PAYLOAD", "payload must be a JSON object");
    }
    const payload = rawPayload as Record<string, any>;

    const replayCommittedResponse = async (logLabel: string): Promise<Response | null> => {
      const { data: skinProfileRow, error: fetchErr } = await adminClient
        .from("skin_profiles")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (fetchErr) {
        console.error(`onboard-customer ${logLabel} profile lookup failed:`, fetchErr.code, fetchErr.message);
        return errorResponse("INTERNAL_ERROR", "Failed to load committed skin profile", 500);
      }
      if (skinProfileRow && skinProfileRow.onboarding_completed) {
        return new Response(
          JSON.stringify({
            userId,
            skinProfile: mapSkinProfileRow(skinProfileRow, userId),
            proposedRoutine: null,
            userProducts: [],
            initialRoutineState: "pending_generation",
          }),
          {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
      return null;
    };

    let committedQuery = adminClient
      .from("onboarding_submissions")
      .select("id, status")
      .eq("user_id", userId)
      .eq("status", "committed");

    if (requestedSubmissionId) {
      committedQuery = committedQuery.eq("id", requestedSubmissionId);
    }

    const { data: alreadyCommitted, error: committedErr } = await committedQuery.maybeSingle();
    if (committedErr) {
      if (committedErr.code === "22P02") {
        return errorResponse("INVALID_PAYLOAD", "Invalid submissionId format");
      }
      console.error("onboard-customer committed lookup failed:", committedErr.code, committedErr.message);
      return errorResponse("INTERNAL_ERROR", "Failed to verify submission status", 500);
    }

    if (alreadyCommitted) {
      const replay = await replayCommittedResponse("replay");
      if (replay) return replay;
    }

    if (typeof payload.primaryGoal !== "string" || !payload.primaryGoal.trim()) {
      return errorResponse("INVALID_PAYLOAD", "Missing required field: primaryGoal");
    }
    if (typeof payload.routineComplexity !== "string" || !payload.routineComplexity.trim()) {
      return errorResponse("INVALID_PAYLOAD", "Missing required field: routineComplexity");
    }
    if (typeof payload.costPreference !== "string" || !payload.costPreference.trim()) {
      return errorResponse("INVALID_PAYLOAD", "Missing required field: costPreference");
    }
    if (typeof payload.middayFeel !== "string" || !payload.middayFeel.trim()) {
      return errorResponse("INVALID_PAYLOAD", "Missing required field: middayFeel");
    }
    if (payload.secondaryGoals !== undefined && !Array.isArray(payload.secondaryGoals)) {
      return errorResponse("INVALID_PAYLOAD", "secondaryGoals must be an array");
    }
    if (payload.safetyContext !== undefined && payload.safetyContext !== null && !isPlainObject(payload.safetyContext)) {
      return errorResponse("INVALID_PAYLOAD", "safetyContext must be an object");
    }

    // Safety consistency validation
    const safetyContext = isPlainObject(payload.safetyContext) ? payload.safetyContext : {};
    const pregnancyStatus = safetyContext.pregnancyStatus ?? "unanswered";
    const isPregnantOrNursing = safetyContext.isPregnantOrNursing ?? false;

    if (pregnancyStatus === "yes" && !isPregnantOrNursing) {
      return errorResponse("INVALID_PAYLOAD", "Safety contradiction: isPregnantOrNursing must be true when pregnancyStatus is yes");
    }
    if (pregnancyStatus !== "yes" && isPregnantOrNursing) {
      return errorResponse("INVALID_PAYLOAD", "Safety contradiction: isPregnantOrNursing cannot be true when pregnancyStatus is not yes");
    }

    const sensitivitiesStatus = safetyContext.sensitivitiesStatus ?? "unanswered";
    if (safetyContext.knownSensitivities !== undefined && !Array.isArray(safetyContext.knownSensitivities)) {
      return errorResponse("INVALID_PAYLOAD", "knownSensitivities must be an array");
    }
    if (safetyContext.activePrescriptions !== undefined && !Array.isArray(safetyContext.activePrescriptions)) {
      return errorResponse("INVALID_PAYLOAD", "activePrescriptions must be an array");
    }
    const knownSensitivities = (safetyContext.knownSensitivities ?? []) as unknown[];

    if (sensitivitiesStatus === "reported" && knownSensitivities.length === 0) {
      return errorResponse("INVALID_PAYLOAD", "Safety contradiction: reported sensitivities requires non-empty knownSensitivities");
    }
    if (sensitivitiesStatus === "none_known" && knownSensitivities.length > 0) {
      return errorResponse("INVALID_PAYLOAD", "Safety contradiction: none_known sensitivities contradicts provided sensitivities");
    }

    let draftQuery = adminClient
      .from("onboarding_submissions")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "draft");

    if (requestedSubmissionId) {
      draftQuery = draftQuery.eq("id", requestedSubmissionId);
    }

    const { data: draft, error: draftErr } = await draftQuery.maybeSingle();
    if (draftErr) {
      if (draftErr.code === "22P02") {
        return errorResponse("INVALID_PAYLOAD", "Invalid submissionId format");
      }
      console.error("onboard-customer draft lookup failed:", draftErr.code, draftErr.message);
      return errorResponse("INTERNAL_ERROR", "Failed to load active draft submission", 500);
    }
    if (!draft) {
      // Check if another concurrent request just committed it
      let racedQuery = adminClient
        .from("onboarding_submissions")
        .select("id, status")
        .eq("user_id", userId)
        .eq("status", "committed");
      if (requestedSubmissionId) {
        racedQuery = racedQuery.eq("id", requestedSubmissionId);
      }
      const { data: racedCommit, error: racedErr } = await racedQuery.maybeSingle();
      if (racedErr) {
        console.error("onboard-customer raced commit lookup failed:", racedErr.code, racedErr.message);
        return errorResponse("INTERNAL_ERROR", "Failed to verify submission status", 500);
      }

      if (racedCommit) {
        const replay = await replayCommittedResponse("raced");
        if (replay) return replay;
      }

      return errorResponse("NO_ACTIVE_DRAFT", "No active draft onboarding submission found for user", 404);
    }

    if (!isOwnedSkinPhotoPath(draft.front_storage_path, userId, "front")) {
      return errorResponse("INVALID_INTAKE", "Front photo path unauthorized or invalid", 400);
    }
    if (!isOwnedSkinPhotoPath(draft.left_storage_path, userId, "left")) {
      return errorResponse("INVALID_INTAKE", "Left photo path unauthorized or invalid", 400);
    }
    if (!isOwnedSkinPhotoPath(draft.right_storage_path, userId, "right")) {
      return errorResponse("INVALID_INTAKE", "Right photo path unauthorized or invalid", 400);
    }
    if (draft.shelf_storage_path !== null && draft.shelf_storage_path !== undefined && !isOwnedSkinPhotoPath(draft.shelf_storage_path, userId, "shelf")) {
      return errorResponse("INVALID_INTAKE", "Shelf photo path unauthorized or invalid", 400);
    }

    const verifyObjectExists = async (path: string | null | undefined): Promise<"exists" | "missing" | "error"> => {
      if (!path) return "missing";
      try {
        const parts = path.split("/");
        if (parts.length !== 3) return "missing";
        const folder = `${parts[0]}/${parts[1]}`;
        const filename = parts[2];
        const { data, error } = await adminClient.storage
          .from("customer-skin-photos")
          .list(folder, { search: filename });
        if (error || !data) {
          console.error("onboard-customer storage verification error:", error?.message || "missing response");
          return "error";
        }
        return data.some((item) => item.name === filename) ? "exists" : "missing";
      } catch (err: unknown) {
        console.error("onboard-customer storage verification exception:", err instanceof Error ? err.message : "unknown");
        return "error";
      }
    };

    const [frontStatus, leftStatus, rightStatus, shelfStatus] = await Promise.all([
      verifyObjectExists(draft.front_storage_path),
      verifyObjectExists(draft.left_storage_path),
      verifyObjectExists(draft.right_storage_path),
      draft.shelf_storage_path ? verifyObjectExists(draft.shelf_storage_path) : Promise.resolve<"missing">("missing"),
    ]);

    if (frontStatus === "error" || leftStatus === "error" || rightStatus === "error" || shelfStatus === "error") {
      return errorResponse("STORAGE_UNAVAILABLE", "Unable to verify uploaded photos right now", 503);
    }
    if (frontStatus !== "exists") return errorResponse("PHOTO_VERIFICATION_FAILED", "Missing required front photo in storage");
    if (leftStatus !== "exists") return errorResponse("PHOTO_VERIFICATION_FAILED", "Missing required left photo in storage");
    if (rightStatus !== "exists") return errorResponse("PHOTO_VERIFICATION_FAILED", "Missing required right photo in storage");

    const hasShelfPhoto = shelfStatus === "exists";

    // 8. Sanitize snapshot (strictly strip local file/ph/content URIs)
    const sanitizedSnapshot = {
      primaryGoal: payload.primaryGoal,
      secondaryGoals: payload.secondaryGoals || [],
      routineComplexity: payload.routineComplexity,
      costPreference: payload.costPreference,
      middayFeel: payload.middayFeel,
      postCleanseTightness: payload.postCleanseTightness ?? false,
      confirmedProducts: payload.confirmedProducts || [],
      productReactions: payload.productReactions || [],
      formulaSnapshots: payload.formulaSnapshots || [],
      adaptiveFollowUps: payload.adaptiveFollowUps || [],
      pihTendencyAnswer: payload.pihTendencyAnswer ?? null,
      hasBadReactions: payload.hasBadReactions ?? null,
      safetyContext: {
        knownSensitivities,
        sensitivitiesStatus,
        activePrescriptions: payload.safetyContext?.activePrescriptions || [],
        isPregnantOrNursing,
        pregnancyStatus,
        additionalNotes: payload.safetyContext?.additionalNotes || null,
      },
      skinPhotos: {
        frontStoragePath: draft.front_storage_path,
        leftStoragePath: draft.left_storage_path,
        rightStoragePath: draft.right_storage_path,
        shelfStoragePath: hasShelfPhoto ? draft.shelf_storage_path : null,
        contextNote: payload.skinPhotos?.contextNote || null,
      },
    };

    // 9. Prepare atomic relational parameters
    const photosToInsert = [
      { photo_type: "front", storage_path: draft.front_storage_path },
      { photo_type: "left", storage_path: draft.left_storage_path },
      { photo_type: "right", storage_path: draft.right_storage_path },
    ];
    if (hasShelfPhoto && draft.shelf_storage_path) {
      photosToInsert.push({
        photo_type: "shelf",
        storage_path: draft.shelf_storage_path,
      });
    }

    const skinProfileInput = {
      primary_goal: payload.primaryGoal,
      secondary_goals: payload.secondaryGoals || [],
      routine_complexity: payload.routineComplexity,
      cost_preference: payload.costPreference,
      midday_feel: payload.middayFeel,
      post_cleanse_tightness: payload.postCleanseTightness ?? false,
      known_sensitivities: knownSensitivities,
      sensitivities_status: sensitivitiesStatus,
      active_prescriptions: payload.safetyContext?.activePrescriptions || [],
      is_pregnant_or_nursing: isPregnantOrNursing,
      pregnancy_status: pregnancyStatus,
      additional_notes: payload.safetyContext?.additionalNotes || null,
    };

    // 10. Execute atomic transactional finalization RPC in PostgreSQL
    const { data: finalizedSkinProfile, error: rpcErr } = await adminClient.rpc(
      "commit_onboarding_intake",
      {
        p_submission_id: draft.id,
        p_user_id: userId,
        p_payload_snapshot: sanitizedSnapshot,
        p_skin_profile: skinProfileInput,
        p_photos: photosToInsert,
        p_task_notes: "Intake committed. Initial routine pending review.",
      }
    );

    if (rpcErr || !finalizedSkinProfile) {
      console.error("onboard-customer RPC execution failed:", rpcErr?.code, rpcErr?.message);
      return errorResponse("ONBOARDING_COMMIT_FAILED", "Failed to finalize onboarding intake", 500);
    }

    // 11. Return canonical OnboardingResult
    const result = {
      userId,
      skinProfile: mapSkinProfileRow(finalizedSkinProfile, userId),
      proposedRoutine: null,
      userProducts: [],
      initialRoutineState: "pending_generation",
    };

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("onboard-customer unhandled error:", err?.message || "unknown");
    return errorResponse("INTERNAL_ERROR", "Internal server error", 500);
  }
});
