import { WebSocket } from "ws";
import { db } from "@/lib/db";
import { chatChannelMembers, chatChannels, chatMessages } from "@/lib/db/schema-chat";
import { eq, and } from "drizzle-orm";
import { verifyWsToken } from "@/lib/collab/auth-ws";
import logger from "@/lib/logger";
import { notifyChannelMembers } from "./chat-notifications";
import { canAccessChannel, registerChatEvictor } from "./channel-access";
import {
  chatWsMessageSchema,
  createChatMessageLimiter,
  WS_RATE_LIMIT_CLOSE_CODE,
  WS_REVOKED_CLOSE_CODE,
} from "@/lib/realtime/ws-guard";
import { registerWsConnection } from "@/lib/realtime/ws-connections";
import { createPassCache, revalidateIdentity, revalidateIntervalMs } from "@/lib/realtime/ws-revalidate";
import { createReentrancyGuard, runBounded, WS_REVALIDATE_CONCURRENCY } from "@/lib/realtime/ws-pass";

interface AuthedWs extends WebSocket {
  _userId?: string;
  _userName?: string;
  _orgId?: string;
  _sid?: string;
  _connectedAt?: number;
  _authed?: boolean;
  _unregister?: () => void;
}

type WsMessage = { channelId?: string; content?: string };

export class ChatServer {
  private channels = new Map<string, Set<AuthedWs>>();
  private userSockets = new Map<string, AuthedWs>();
  private memberCache = new Map<string, { value: boolean; expiry: number }>();
  private limiter = createChatMessageLimiter();
  private nextConnectionId = 0;
  private allSockets = new Set<AuthedWs>();
  private revalidateTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    registerChatEvictor((userId, channelIds) => this.evictUser(userId, channelIds));
  }

  /** Lance la réévaluation périodique des connexions (item 46). Idempotent. */
  startRevalidation(): void {
    const interval = revalidateIntervalMs();
    if (interval <= 0 || this.revalidateTimer) return;
    const guarded = createReentrancyGuard(() =>
      logger.warn("[chat-server] Passe de réévaluation précédente encore en cours, passe sautée"),
    );
    this.revalidateTimer = setInterval(() => {
      void guarded(() => this.revalidateAll()).catch((err) => logger.error({ err }, "[chat-server] Erreur réévaluation"));
    }, interval);
    this.revalidateTimer.unref?.();
  }

  stopRevalidation(): void {
    if (this.revalidateTimer) clearInterval(this.revalidateTimer);
    this.revalidateTimer = null;
  }

  /**
   * Réévalue chaque connexion : identité (session, compte) puis appartenance à
   * chacun de ses canaux. Une socket refusée est fermée ; un canal perdu la
   * retire de la room sans couper le reste.
   */
  async revalidateAll(): Promise<void> {
    const identity = createPassCache();
    await runBounded([...this.allSockets], WS_REVALIDATE_CONCURRENCY, async (ws) => {
      if (!ws._userId || !ws._sid) return;
      const denial = await identity({ userId: ws._userId, sid: ws._sid, connectedAt: ws._connectedAt ?? 0 });
      if (denial) {
        logger.warn({ userId: ws._userId, reason: denial }, "[chat-server] Connexion refusée à la réévaluation");
        ws.close(WS_REVOKED_CLOSE_CODE, "Session révoquée");
      }
    });
    const verdicts = new Map<string, Promise<boolean>>();
    const tasks: Array<{ channelId: string; ws: AuthedWs }> = [];
    for (const [channelId, sockets] of this.channels) {
      for (const ws of sockets) tasks.push({ channelId, ws });
    }
    await runBounded(tasks, WS_REVALIDATE_CONCURRENCY, async ({ channelId, ws }) => {
      if (!ws._userId || !ws._orgId) return;
      const key = `${ws._orgId}:${channelId}:${ws._userId}`;
      let verdict = verdicts.get(key);
      if (!verdict) {
        verdict = canAccessChannel(ws._userId, channelId, ws._orgId).catch(() => true);
        verdicts.set(key, verdict);
      }
      const ok = await verdict;
      this.memberCache.set(key, { value: ok, expiry: Date.now() + 60_000 });
      if (!ok) {
        const sockets = this.channels.get(channelId);
        sockets?.delete(ws);
        if (sockets && sockets.size === 0) this.channels.delete(channelId);
      }
    });
  }

  /** Retire un utilisateur des rooms données (leave) et invalide son cache d'appartenance. */
  evictUser(userId: string, channelIds: string[]): void {
    for (const channelId of channelIds) {
      const sockets = this.channels.get(channelId);
      if (sockets) {
        sockets.forEach((s) => {
          if (s._userId === userId) sockets.delete(s);
        });
        if (sockets.size === 0) this.channels.delete(channelId);
      }
      this.memberCache.forEach((_v, key) => {
        if (key.endsWith(`:${channelId}:${userId}`)) this.memberCache.delete(key);
      });
    }
  }

  handleConnection(ws: AuthedWs): void {
    const authTimeout = setTimeout(() => {
      if (!ws._authed) {
        ws.close(4001, "Auth timeout");
      }
    }, 5000);

    const connectionKey = `c${++this.nextConnectionId}`;

    ws.on("message", async (raw: Buffer) => {
      try {
        let json: unknown;
        try {
          json = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const parsed = chatWsMessageSchema.safeParse(json);
        if (!parsed.success) return;
        const msg = parsed.data;
        if (!this.limiter.allow(connectionKey, msg.type)) {
          // typing et read en excès sont ignorés : seule la fermeture protège message et auth.
          if (msg.type === "typing" || msg.type === "read") return;
          logger.warn({ userId: ws._userId }, "[chat-server] Débit de messages dépassé, connexion fermée");
          ws.close(WS_RATE_LIMIT_CLOSE_CODE, "Trop de messages");
          return;
        }
        if (msg.type === "auth") {
          clearTimeout(authTimeout);
          await this.handleAuth(ws, msg.token);
        } else if (ws._authed) {
          if (msg.type === "message") await this.handleMessage(ws, msg);
          else if (msg.type === "typing") this.handleTyping(ws, msg);
          else if (msg.type === "read") await this.handleRead(ws, msg);
        }
      } catch (err) {
        logger.error({ err }, "[chat-server] Erreur traitement message WS");
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimeout);
      this.limiter.release(connectionKey);
      ws._unregister?.();
      this.allSockets.delete(ws);
      if (ws._userId) {
        this.userSockets.delete(ws._userId);
        this.channels.forEach((sockets, channelId) => {
          sockets.delete(ws);
          if (sockets.size === 0) this.channels.delete(channelId);
        });
      }
    });
  }

  private async handleAuth(ws: AuthedWs, token: string): Promise<void> {
    // Une connexion ne change jamais d'identité : une seconde authentification est ignorée.
    if (ws._authed) return;
    // Instant pris AVANT la vérification : une révocation survenue pendant les
    // lectures de base est ainsi postérieure à `connectedAt` (I1).
    const startedAt = Date.now();
    const user = await verifyWsToken(token, "chat");
    if (!user) {
      ws.close(4003, "Unauthorized");
      return;
    }
    // Jeton sans organisation (émis avant le cloisonnement) : refus fail-closed
    if (!user.orgId) {
      ws.close(4003, "Unauthorized");
      return;
    }
    ws._orgId = user.orgId;
    ws._sid = user.sid;
    ws._connectedAt = startedAt;
    ws._unregister?.();
    ws._unregister = registerWsConnection({
      userId: user.id,
      sid: user.sid,
      close: (reason) => ws.close(WS_REVOKED_CLOSE_CODE, reason.slice(0, 120)),
    });
    // Course à l'ouverture (I1) : une révocation entre la vérification et
    // l'enregistrement a manqué l'expulsion. On relit l'identité une fois la
    // socket enregistrée ; toute révocation postérieure la trouvera.
    const lateDenial = await revalidateIdentity({ userId: user.id, sid: user.sid, connectedAt: startedAt });
    if (lateDenial) {
      logger.warn({ userId: user.id, reason: lateDenial }, "[chat-server] Révocation pendant l'ouverture, connexion refusée");
      ws._unregister?.();
      ws.close(WS_REVOKED_CLOSE_CODE, "Session révoquée");
      return;
    }
    this.allSockets.add(ws);
    ws._userId = user.id;
    ws._userName = user.name ?? "";
    ws._authed = true;
    this.userSockets.set(user.id, ws);
    // Précharger les canaux de l'utilisateur au moment de l'auth
    // Seuls les canaux de l'organisation du jeton sont préchargés
    db.select({ channelId: chatChannelMembers.channelId })
      .from(chatChannelMembers)
      .innerJoin(chatChannels, eq(chatChannels.id, chatChannelMembers.channelId))
      .where(
        and(
          eq(chatChannelMembers.userId, user.id),
          eq(chatChannels.organizationId, user.orgId)
        )
      )
      .then(async (rows) => {
        for (const { channelId } of rows) {
          // Appartenance réelle (équipe, espace, organisation), pas la seule ligne de canal
          if (!(await canAccessChannel(user.id, channelId, user.orgId ?? undefined))) continue;
          if (!this.channels.has(channelId)) this.channels.set(channelId, new Set());
          this.channels.get(channelId)!.add(ws);
          this.memberCache.set(`${user.orgId}:${channelId}:${user.id}`, { value: true, expiry: Date.now() + 60_000 });
        }
      })
      .catch((err) => logger.error({ err }, "[chat-server] Erreur préchargement canaux"));
    ws.send(JSON.stringify({ type: "auth_ok", userId: user.id }));
    logger.info({ userId: user.id }, "[chat-server] Connexion authentifiée");
  }

  private async handleMessage(ws: AuthedWs, msg: WsMessage): Promise<void> {
    if (!msg.channelId || !msg.content?.trim() || !ws._userId) return;

    const isMember = await this.checkMembership(ws._userId, msg.channelId, ws._orgId);
    if (!isMember) {
      ws.send(JSON.stringify({ type: "error", code: 403, message: "Non membre du canal" }));
      return;
    }

    const [inserted] = await db
      .insert(chatMessages)
      .values({
        channelId: msg.channelId,
        authorId: ws._userId,
        content: msg.content.trim(),
      })
      .returning();

    const payload = JSON.stringify({
      type: "message",
      id: inserted.id,
      channelId: inserted.channelId,
      authorId: ws._userId,
      authorName: ws._userName,
      content: inserted.content,
      createdAt: inserted.createdAt,
    });

    this.broadcast(msg.channelId, payload);

    const connectedIds = this.getConnectedUserIds(msg.channelId);
    notifyChannelMembers({
      channelId: msg.channelId,
      authorId: ws._userId,
      messageId: inserted.id,
      content: inserted.content ?? "",
      connectedUserIds: connectedIds,
    }).catch((err) => logger.error({ err }, "[chat-server] Erreur notification"));
  }

  private handleTyping(ws: AuthedWs, msg: WsMessage): void {
    if (!msg.channelId || !ws._userId) return;
    // Le socket ne figure dans un canal qu'après contrôle d'appartenance
    if (!this.channels.get(msg.channelId)?.has(ws)) return;
    const payload = JSON.stringify({
      type: "typing",
      channelId: msg.channelId,
      userId: ws._userId,
      userName: ws._userName,
    });
    this.broadcastExcept(msg.channelId, ws, payload);
  }

  private async handleRead(ws: AuthedWs, msg: WsMessage): Promise<void> {
    if (!msg.channelId || !ws._userId) return;
    const isMember = await this.checkMembership(ws._userId, msg.channelId, ws._orgId);
    if (!isMember) return;
    await db
      .update(chatChannelMembers)
      .set({ lastReadAt: new Date() })
      .where(
        and(
          eq(chatChannelMembers.channelId, msg.channelId),
          eq(chatChannelMembers.userId, ws._userId)
        )
      );
  }

  private broadcast(channelId: string, payload: string): void {
    const sockets = this.channels.get(channelId);
    if (!sockets) return;
    sockets.forEach((client) => {
      if (client.readyState === 1) client.send(payload);
    });
  }

  private broadcastExcept(channelId: string, exclude: AuthedWs, payload: string): void {
    const sockets = this.channels.get(channelId);
    if (!sockets) return;
    sockets.forEach((client) => {
      if (client !== exclude && client.readyState === 1) client.send(payload);
    });
  }

  /**
   * Membre du canal ET canal appartenant à l'organisation du jeton. Un canal
   * d'une autre organisation donne la même réponse qu'un canal inexistant
   * (aucun oracle d'existence).
   */
  private async checkMembership(
    userId: string,
    channelId: string,
    orgId: string | undefined
  ): Promise<boolean> {
    if (!orgId) return false;
    const key = `${orgId}:${channelId}:${userId}`;
    const cached = this.memberCache.get(key);
    if (cached && cached.expiry > Date.now()) return cached.value;

    const value = await canAccessChannel(userId, channelId, orgId);
    this.memberCache.set(key, { value, expiry: Date.now() + 60_000 });

    if (value) {
      const socket = this.userSockets.get(userId);
      if (socket) {
        if (!this.channels.has(channelId)) this.channels.set(channelId, new Set());
        this.channels.get(channelId)!.add(socket);
      }
    }

    return value;
  }

  /** Expose l'ensemble des userIds connectés dans un canal (pour les notifications) */
  getConnectedUserIds(channelId: string): Set<string> {
    const result = new Set<string>();
    const sockets = this.channels.get(channelId);
    if (!sockets) return result;
    sockets.forEach((ws) => {
      if (ws._userId) result.add(ws._userId);
    });
    return result;
  }
}
