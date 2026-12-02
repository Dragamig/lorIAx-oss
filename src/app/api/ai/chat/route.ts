import { NextRequest } from "next/server";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { handleCinderRequest } from "@/lib/ai/cinder/engine";

export async function POST(request: NextRequest) {
  try {
    return await handleCinderRequest(request);
  } catch (err) {
    return safeErrorResponse(err, { context: "ai-chat" });
  }
}
