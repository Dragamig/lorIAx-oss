import { jwtVerify, decodeJwt, decodeProtectedHeader } from "jose";
import { WS_TOKEN_TYP, wsTokenKey, type WsTokenAudience } from "./ws-token-keys";
import { db } from "@/lib/db";
import { users, documents, spaces } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { canViewByClassification, canViewDocument, canEditDocument } from "@/lib/auth/rbac";
import { getSpacePermission, getDocumentPermission } from "@/lib/auth/check-access";
import type { ClassificationLevel } from "@/lib/auth/classification";
import type { UserRole } from "@/types";
import logger from "@/lib/logger";
import { isAuthSessionActive } from "@/lib/auth/session-store";
import { checkAccountUsable } from "@/lib/auth/account-state";

interface WsUser {
  id: string;
  email: string;
  name: string;
  globalRole: string;
  avatarUrl: string | null;
  /** Session `auth_sessions` du jeton : sert à réévaluer et à expulser la connexion (R17, R18). */
  sid: string;
  /**
   * Organisation portée par le jeton, résolue côté serveur au moment de la
   * signature (là où l'en-tête `x-org-slug` existe encore). Jamais déclarée
   * par le client. `null` = jeton émis avant le cloisonnement WebSocket : la
   * connexion doit être refusée (fail-closed), le client demande un jeton neuf.
   */
  orgId: string | null;
}

/**
 * Verify a JWT token from WebSocket connection and return user info.
 */
// Acceptation transitoire (déploiement) : un jeton sans `typ` ni `aud` émis AVANT
// le démarrage de ce processus ne peut venir que de l'ancien code (≤ 1 h de vie).
// Il est accepté avec l'ancienne clé brute jusqu'à son expiration naturelle ; tout
// jeton émis après le démarrage doit être au nouveau format.
const PROCESS_STARTED_AT_MS = Date.now();
/** Au-delà de démarrage + 2 h, la voie transitoire est fermée (l'ancien jeton vit 1 h au plus). */
const LEGACY_WINDOW_MS = 2 * 60 * 60 * 1000;

export async function verifyWsToken(token: string, audience: WsTokenAudience): Promise<WsUser | null> {
  try {
    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret) {
      logger.error("NEXTAUTH_SECRET not set");
      return null;
    }

    let legacy = false;
    try {
      const header = decodeProtectedHeader(token);
      const claims = decodeJwt(token);
      legacy =
        Date.now() < PROCESS_STARTED_AT_MS + LEGACY_WINDOW_MS &&
        header.typ === undefined &&
        claims.aud === undefined &&
        typeof claims.iat === "number" &&
        claims.iat * 1000 < PROCESS_STARTED_AT_MS - 1000;
    } catch {
      return null;
    }
    const { payload } = legacy
      ? await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] })
      : await jwtVerify(token, wsTokenKey(secret, audience), {
          algorithms: ["HS256"],
          audience,
          typ: WS_TOKEN_TYP,
        });

    const userId = payload.id as string | undefined;
    if (!userId) return null;

    // R17 : le jeton est lié à la session d'authentification. Sans `sid`, la
    // connexion ne peut être ni réévaluée ni expulsée : refus (fail-closed).
    const sid = typeof payload.sid === "string" ? payload.sid : null;
    if (!sid) {
      logger.warn({ userId }, "WebSocket token without sid refused");
      return null;
    }
    // `background` : la lecture ne compte pas comme activité de l'utilisateur.
    if (!(await isAuthSessionActive(sid, true, true))) {
      logger.warn({ userId }, "WebSocket token bound to a revoked or expired session");
      return null;
    }

    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        globalRole: users.globalRole,
        avatarUrl: users.avatarUrl,
        tokenInvalidatedAt: users.tokenInvalidatedAt,
        emailVerifiedAt: users.emailVerifiedAt,
        mustResetPassword: users.mustResetPassword,
        suspendedAt: users.suspendedAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) return null;

    // État du compte (V6.3.4) : suspendu, non vérifié ou changement de mot de passe forcé.
    const unusable = checkAccountUsable(user, { via: "ws_token" });
    if (unusable) {
      logger.warn({ userId, reason: unusable }, "WebSocket token refused: account unusable");
      return null;
    }

    // Vérifier si le token a été émis avant une invalidation (changement mdp/rôle)
    if (user.tokenInvalidatedAt && payload.iat) {
      const tokenIssuedAt = payload.iat * 1000; // JWT iat en secondes → ms
      if (tokenIssuedAt < user.tokenInvalidatedAt.getTime()) {
        logger.warn({ userId }, "WebSocket token invalidated (issued before credential change)");
        return null;
      }
    }

    const orgId = typeof payload.orgId === "string" ? payload.orgId : null;

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      globalRole: user.globalRole,
      avatarUrl: user.avatarUrl,
      sid,
      orgId,
    };
  } catch (err) {
    logger.error({ err }, "JWT verification failed (WebSocket)");
    return null;
  }
}

/**
 * Contrôle d'accès en lecture **réservé au canal WebSocket de collaboration**
 * (Hocuspocus / Yjs).
 *
 * Applique le même cloisonnement multi-tenant que `checkDocumentViewAccess`
 * de `@/lib/auth/check-access` : l'espace du document doit appartenir à
 * l'organisation `orgId`, y compris pour les rôles `admin` / `super_admin`
 * (un admin de l'org A ne voit pas les documents de l'org B). Le bypass admin
 * ne joue plus que **à l'intérieur** de l'organisation du jeton.
 *
 * L'organisation n'est pas résolue ici : le contexte WebSocket n'a pas de
 * requête HTTP Next.js, donc pas d'en-tête `x-org-slug`, et `getRequestOrgId()`
 * n'y est pas appelable. Elle est résolue côté serveur au moment de la
 * signature du jeton de connexion et transportée dans sa charge utile signée
 * (cf. {@link verifyWsToken}).
 *
 * `orgId` absent (jeton émis avant ce cloisonnement) ⇒ refus : le client doit
 * redemander un jeton à `/api/auth/ws-token`.
 *
 * → Toute route HTTP doit utiliser `checkDocumentViewAccess`, jamais ce helper.
 */
export async function checkDocumentAccess(
  userId: string,
  documentId: string,
  globalRole: string,
  orgId: string | null
): Promise<boolean> {
  // Fail-closed : un jeton sans organisation n'ouvre aucun document
  if (!orgId) {
    logger.warn({ userId, documentId }, "[auth-ws] Jeton sans organisation — accès refusé");
    return false;
  }

  // Get the document + space info (including classification and org)
  const [doc] = await db
    .select({
      spaceId: documents.spaceId,
      createdBy: documents.createdBy,
      classification: documents.classification,
      organizationId: spaces.organizationId,
      ownerUserId: spaces.ownerUserId,
    })
    .from(documents)
    .innerJoin(spaces, eq(spaces.id, documents.spaceId))
    .where(eq(documents.id, documentId))
    .limit(1);

  if (!doc) {
    logger.warn({ userId, documentId }, "[auth-ws] Document not found");
    return false;
  }

  // Cloisonnement multi-tenant — vaut aussi pour les admins globaux
  if (doc.organizationId !== orgId) {
    logger.warn(
      { userId, documentId, orgId },
      "[auth-ws] Document hors de l'organisation du jeton — accès refusé"
    );
    return false;
  }

  // Admins have access to everything **within their organization**
  if (globalRole === "super_admin" || globalRole === "admin") {
    logger.info({ userId, globalRole, orgId }, "[auth-ws] Admin bypass (intra-org) — access granted");
    return true;
  }

  logger.info({ userId, documentId, spaceId: doc.spaceId, createdBy: doc.createdBy, classification: doc.classification }, "[auth-ws] Document found, checking permissions...");

  // Même calcul que `checkDocumentViewAccess` (REST) : propriétaire de l'espace,
  // puis permission document > permission espace via `getSpacePermission`
  // (équipes, espaces d'organisation, rôle global borné à l'organisation).
  if (doc.ownerUserId === userId) return true;

  const spacePerm = await getSpacePermission(userId, doc.spaceId);
  const docPerm = await getDocumentPermission(userId, documentId);
  if (!canViewDocument(globalRole as UserRole, spacePerm, docPerm)) return false;

  return canViewByClassification(doc.classification as ClassificationLevel, {
    isAuthenticated: true,
    isSpaceMember: !!spacePerm,
    isSpaceAdmin: spacePerm === "admin",
    isDocumentAuthor: doc.createdBy === userId,
    userGlobalRole: globalRole as UserRole,
  });
}

/**
 * Contrôle d'accès en écriture **réservé au canal WebSocket de collaboration**
 * (Hocuspocus / Yjs) et à la synchronisation Markdown qui en découle.
 *
 * Même verdict que `checkDocumentEditAccess` de `@/lib/auth/check-access` :
 * le calcul de permission d'espace est `getSpacePermission` (propriétaire,
 * équipes, espaces d'organisation), puis permission document > espace.
 *
 * Applique le **même cloisonnement multi-tenant** : l'espace du
 * document doit appartenir à l'organisation `orgId` portée par le jeton de
 * connexion, y compris pour les rôles `admin` / `super_admin` (un admin de
 * l'org A n'écrit pas dans les documents de l'org B). Le bypass admin ne joue
 * plus que **à l'intérieur** de cette organisation.
 *
 * L'organisation vient du jeton signé (cf. {@link verifyWsToken}) : le contexte
 * WebSocket n'a pas d'en-tête `x-org-slug`, donc `getRequestOrgId()` n'y est
 * pas appelable ; elle est résolue à l'émission du jeton, côté HTTP.
 * `orgId` absent (jeton antérieur au cloisonnement) ⇒ refus (fail-closed).
 *
 * → Toute route HTTP doit utiliser `checkDocumentEditAccess` de
 *   `@/lib/auth/check-access`, jamais cette variante.
 *
 * Relit `globalRole` en base pour détecter un changement de rôle depuis
 * l'ouverture de la connexion WS. Exige au moins le niveau "editor" sur
 * l'espace (pas simplement viewer/membre).
 */
export async function checkCollabDocumentEditAccess(
  userId: string,
  documentId: string,
  orgId: string | null
): Promise<boolean> {
  // Fail-closed : un jeton sans organisation n'écrit dans aucun document
  if (!orgId) {
    logger.warn({ userId, documentId }, "[auth-ws] Jeton sans organisation — écriture refusée");
    return false;
  }

  // Fetch current globalRole from DB (may have changed since WS connection)
  const [user] = await db
    .select({ globalRole: users.globalRole })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) return false;

  // Get the document info (+ organisation de l'espace)
  const [doc] = await db
    .select({
      spaceId: documents.spaceId,
      createdBy: documents.createdBy,
      organizationId: spaces.organizationId,
      ownerUserId: spaces.ownerUserId,
    })
    .from(documents)
    .innerJoin(spaces, eq(spaces.id, documents.spaceId))
    .where(eq(documents.id, documentId))
    .limit(1);

  if (!doc) return false;

  // Cloisonnement multi-tenant — vaut aussi pour les admins globaux
  if (doc.organizationId !== orgId) {
    logger.warn(
      { userId, documentId, orgId },
      "[auth-ws] Document hors de l'organisation du jeton — écriture refusée"
    );
    return false;
  }

  // Admins can always edit **within their organization**
  if (user.globalRole === "super_admin" || user.globalRole === "admin") {
    return true;
  }

  // Même calcul que `checkDocumentEditAccess` (REST) : propriétaire de l'espace,
  // puis permission document > permission espace via `getSpacePermission`.
  // Pas de raccourci « auteur » en écriture (décision du 2026-08-20).
  if (doc.ownerUserId === userId) return true;

  const spacePerm = await getSpacePermission(userId, doc.spaceId);
  const docPerm = await getDocumentPermission(userId, documentId);
  return canEditDocument(user.globalRole as UserRole, spacePerm, docPerm);
}

/**
 * Réévaluation du droit de lecture d'une connexion déjà ouverte (item 46) :
 * relit `globalRole` en base (il a pu changer depuis l'émission du jeton) puis
 * applique le contrôle d'ouverture, cloisonnement d'organisation compris.
 */
export async function checkCollabDocumentViewAccess(
  userId: string,
  documentId: string,
  orgId: string | null
): Promise<boolean> {
  const [user] = await db
    .select({ globalRole: users.globalRole })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return false;
  return checkDocumentAccess(userId, documentId, user.globalRole, orgId);
}
