import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { validateExternalUrl } from "@/lib/security/url-validator";
import { safeExternalFetch, OutboundRequestError } from "@/lib/security/outbound-fetch";
import { checkRateLimitAsync, RATE_LIMITS, getClientIpOrNull } from "@/lib/rate-limit";
import logger from "@/lib/logger";
import { BoundedTtlCache } from "@/lib/cache/bounded-ttl-cache";

// Borne de taille d'une page HTML récupérée : les métadonnées tiennent dans les premiers Mio.
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
/** Longueurs maximales des champs mis en cache. */
const MAX_TITLE = 300;
const MAX_DESCRIPTION = 1000;
const MAX_URL_FIELD = 2048;
/** Plafond de mémoire du cache : 8 Mio. */
const MAX_CACHE_BYTES = 8 * 1024 * 1024;

function clip(value: string | null | undefined, max: number): string | null {
  return value ? value.slice(0, max) : null;
}

/** Strip HTML tags and decode common entities to prevent stored XSS via metadata. */
function stripHtml(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

// Cache en mémoire avec TTL de 24h
const CACHE_TTL = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const previewCache = new BoundedTtlCache<Record<string, string | null>>(
  MAX_CACHE_ENTRIES,
  CACHE_TTL,
  { maxBytes: MAX_CACHE_BYTES },
);

// Nettoyage périodique (toutes les heures)
setInterval(() => previewCache.purgeExpired(), 60 * 60 * 1000).unref();

const linkPreviewSchema = z.object({ url: z.string().max(2048) }).strict();

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const parsedBody = await parseJson(request, linkPreviewSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const url = parsedBody.data.url;

  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "URL manquante" }, { status: 400 });
  }

  // Rate limiting. Sans en-tête exploitable, `getClientIpOrNull` rend `null` :
  // indexer la constante « adresse inconnue » mettrait tous les clients dans le
  // même seau (AZ-25). La route étant authentifiée, on retombe sur l'identité du
  // compte, qui est une dimension au moins aussi fine que l'adresse.
  const ip = getClientIpOrNull(request);
  const bucket = ip ? `ip:${ip}` : `user:${user.id}`;
  const rl = await checkRateLimitAsync(`link-preview:${bucket}`, RATE_LIMITS.linkPreview);
  if (!rl.success) {
    return NextResponse.json({ error: "Trop de requêtes" }, { status: 429 });
  }

  // Validate URL format + SSRF protection
  const urlError = validateExternalUrl(url);
  if (urlError) {
    return NextResponse.json({ error: urlError }, { status: 400 });
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return NextResponse.json({ error: "URL invalide" }, { status: 400 });
  }

  // Vérifier le cache
  const cached = previewCache.get(parsedUrl.href);
  if (cached) {
    return NextResponse.json(cached);
  }

  try {
    // Sécurité (constat INJ-08, audit du 2026-08-19) : la route rend au
    // client les métadonnées extraites de la page, donc un SSRF y est en
    // lecture quasi complète. Le fetch passe par `safeExternalFetch`
    // (résolution DNS anti-rebinding, revalidation de chaque redirection)
    // au lieu d'un `fetch` dont seule la cible initiale était validée.
    const response = await safeExternalFetch(parsedUrl.href, {
      timeoutMs: 5000,
      maxBytes: MAX_PREVIEW_BYTES,
      init: {
        headers: {
          "User-Agent": "LorIAx-Bot/1.0 (Link Preview)",
          Accept: "text/html, application/xhtml+xml",
        },
      },
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: `Impossible de récupérer la page (${response.status})` },
        { status: 422 }
      );
    }

    const html = await response.text();

    // Dynamic import for metascraper (ESM modules)
    const metascraper = (await import("metascraper")).default;
    const metascraperTitle = (await import("metascraper-title")).default;
    const metascraperDescription = (await import("metascraper-description")).default;
    const metascraperImage = (await import("metascraper-image")).default;
    const metascraperUrl = (await import("metascraper-url")).default;

    const scraper = metascraper([
      metascraperTitle(),
      metascraperDescription(),
      metascraperImage(),
      metascraperUrl(),
    ]);

    const metadata = await scraper({ html, url: parsedUrl.href });

    // SEC-09 — Valider le protocole de l'URL image (http/https uniquement)
    let safeImage: string | null = null;
    if (metadata.image) {
      try {
        const imageUrl = new URL(metadata.image);
        if (imageUrl.protocol === "http:" || imageUrl.protocol === "https:") {
          safeImage = metadata.image;
        }
      } catch {
        // URL invalide, on ignore l'image
      }
    }

    const result = {
      title: clip(stripHtml(metadata.title), MAX_TITLE),
      description: clip(stripHtml(metadata.description), MAX_DESCRIPTION),
      image: clip(safeImage, MAX_URL_FIELD),
      url: clip(metadata.url || parsedUrl.href, MAX_URL_FIELD) ?? parsedUrl.href.slice(0, MAX_URL_FIELD),
    };

    // Stocker en cache
    if (parsedUrl.href.length <= MAX_URL_FIELD) previewCache.set(parsedUrl.href, result);

    return NextResponse.json(result);
  } catch (err: unknown) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      return NextResponse.json(
        { error: "Délai d'attente dépassé (5s)" },
        { status: 408 }
      );
    }
    // Message générique : ne pas révéler au client la raison précise (adresse
    // privée, DNS rebinding…), ce qui cartographierait le réseau interne.
    if (err instanceof OutboundRequestError) {
      logger.warn({ reason: err.reason, url: parsedUrl.href }, "Cible refusée pour link preview");
      return NextResponse.json({ error: "URL non autorisée" }, { status: 422 });
    }
    logger.error({ err, url: parsedUrl.href }, "Erreur link preview");
    return NextResponse.json(
      { error: "Erreur lors de la récupération des métadonnées" },
      { status: 500 }
    );
  }
}
