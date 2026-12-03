import { NextResponse, type NextRequest } from "next/server";
import { accessErrorResponse, sessionScope } from "@/lib/ai/proposals/route-utils";
import { listConversations } from "@/lib/ai/cinder/history/store";
import { checkRateLimitAsync, RATE_LIMITS } from "@/lib/rate-limit";

const Q_MAX = 100;

/** GET /api/ai/conversations?q= : conversations de l'utilisateur dans son organisation, les plus récentes d'abord. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const { user, orgId } = await sessionScope(req);
    const rl = await checkRateLimitAsync(`ai-conversations:${user.id}`, RATE_LIMITS.search);
    if (!rl.success) {
      return NextResponse.json({ error: "Trop de requêtes" }, { status: 429 });
    }
    const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, Q_MAX);
    const rows = await listConversations({ orgId, userId: user.id, q });
    return NextResponse.json({
      conversations: rows.map((r) => ({
        id: r.id,
        title: r.title,
        lastMessageAt: r.lastMessageAt.toISOString(),
      })),
    });
  } catch (e) {
    return accessErrorResponse(e);
  }
}
