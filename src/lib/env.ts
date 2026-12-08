import { z } from "zod";
import { getEnvHooks } from "@/lib/modules/hooks.env";

/**
 * Validation des variables d'environnement au démarrage.
 * Crash-fast si une variable obligatoire est manquante.
 */
const baseEnvSchema = z.object({
  // Base de données [REQUIRED]
  DATABASE_URL: z.string().min(1, "DATABASE_URL est obligatoire"),

  // Authentification [REQUIRED]
  NEXTAUTH_URL: z.string().url("NEXTAUTH_URL doit être une URL valide"),
  NEXTAUTH_SECRET: z
    .string()
    .min(16, "NEXTAUTH_SECRET doit faire au moins 16 caractères"),

  // Chiffrement [REQUIRED]
  ENCRYPTION_KEY: z.string().min(1, "ENCRYPTION_KEY est obligatoire"),

  // Stockage objet S3-compatible (Garage, MinIO, AWS S3...) [REQUIRED]
  S3_ENDPOINT: z.string().min(1, "S3_ENDPOINT est obligatoire"),
  S3_PORT: z
    .string()
    .default("3900")
    .transform(Number)
    .pipe(z.number().int().positive()),
  S3_ACCESS_KEY: z.string().min(1, "S3_ACCESS_KEY est obligatoire"),
  S3_SECRET_KEY: z.string().min(1, "S3_SECRET_KEY est obligatoire"),
  S3_BUCKET: z.string().default("loriax-files"),
  S3_REGION: z.string().default("garage"),
  S3_USE_SSL: z
    .string()
    .default("false")
    .transform((v) => v === "true"),

  // CSP / Production [OPTIONAL]
  S3_PUBLIC_URL: z.string().optional(),
  WS_URL: z.string().optional(),

  // Stockage documents [OPTIONAL]
  WORKSPACES_PATH: z.string().default("./workspaces"),

  // IA [OPTIONAL]
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OLLAMA_BASE_URL: z.string().default("http://localhost:11434"),
  DEFAULT_AI_PROVIDER: z.string().default("ollama"),
  DEFAULT_AI_MODEL: z.string().default("gemma4:e4b"),

  // Session : délai d'inactivité en millisecondes (défaut 8 h, 0 = désactivé) [OPTIONAL]
  AUTH_SESSION_IDLE_TIMEOUT_MS: z.string().optional(),
  LOG_SHIP_URL: z.string().optional(),
  LOG_SHIP_TOKEN: z.string().optional(),
  LOG_SHIP_FLUSH_MS: z.string().optional(),
  AUDIT_LOG_RETENTION_DAYS: z.string().optional(),
  LOG_FINGERPRINT_KEY: z.string().optional(),
  LOG_DENIED_RESPONSES: z.string().optional(),

  // CalDAV [OPTIONAL]
  CALDAV_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  CALDAV_BASE_URL: z.string().optional(),

  // LiveKit — Visioconférence [OPTIONAL]
  LIVEKIT_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  LIVEKIT_URL: z.string().default("ws://localhost:7880"),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),

  // Faster-Whisper / Speaches [OPTIONAL — requiert LIVEKIT_ENABLED]
  // Modèles HF Hub : Systran/faster-whisper-{tiny,base,small,medium,large-v3}
  WHISPER_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  WHISPER_API_URL: z.string().default("http://localhost:9000"),
  WHISPER_MODEL: z.string().default("Systran/faster-whisper-medium"),
  WHISPER_LANGUAGE: z.string().default("fr"),
  WHISPER_DIARIZE: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  WHISPER_MIN_SPEAKERS: z.string().optional(),
  WHISPER_MAX_SPEAKERS: z.string().optional(),

  // Voxtral — Transcription alternative (Mistral STT) [démarre avec LiveKit]
  VOXTRAL_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
  VOXTRAL_API_URL: z.string().default("http://localhost:9001"),
  VOXTRAL_MODEL: z.string().default("mistralai/Voxtral-Mini-Latest"),
  VOXTRAL_LANGUAGE: z.string().default("fr"),

  // Moteur de transcription : whisper (défaut) ou voxtral [OPTIONAL]
  TRANSCRIPTION_ENGINE: z.string().default("whisper"),
  // Vocabulaire métier partagé (noms propres, acronymes) [OPTIONAL]
  TRANSCRIPTION_VOCABULARY: z.string().optional(),

  // File de transcription : simultanéité par processus et attente maximale [OPTIONAL]
  TRANSCRIPTION_CONCURRENCY: z.string().optional(),
  TRANSCRIPTION_MAX_QUEUE: z.string().optional(),

  // TLS vers PostgreSQL : disable, require, verify-full (lu par lib/db/connection.ts) [OPTIONAL]
  DATABASE_SSLMODE: z.string().optional(),
  DATABASE_SSL_ROOT_CERT: z.string().optional(),

  // SMTP : impose STARTTLS (lu par le module e-mail) [OPTIONAL]
  SMTP_REQUIRE_TLS: z.string().optional(),

  // Antivirus clamd : analyse des fichiers téléversés si CLAMD_HOST est défini [OPTIONAL]
  CLAMD_HOST: z.string().optional(),
  CLAMD_PORT: z.string().optional(),
  CLAMD_TIMEOUT_MS: z.string().optional(),
  CLAMD_MAX_BYTES: z.string().optional(),

  // Jeton facultatif donnant accès au détail de /api/health [OPTIONAL]
  HEALTH_DETAIL_TOKEN: z.string().optional(),

  // Enregistrement audio / Egress [OPTIONAL]
  LIVEKIT_EGRESS_PATH: z.string().default("/recordings"),

  // Embeddings [OPTIONAL]
  EMBEDDING_PROVIDER: z.string().optional(),
  EMBEDDING_MODEL: z.string().optional(),
  EMBEDDING_DIMENSIONS: z
    .string()
    .optional()
    .transform((v) => (v ? Number(v) : undefined)),

  // Redis — Rate limiting partagé multi-instance [OPTIONAL]
  // Si défini, le rate limiting utilise Redis (production multi-instance, Docker, serverless).
  // Sinon, fallback sur le backend in-memory (développement, instance unique).
  REDIS_URL: z.string().url().optional(),

  // Webhooks sortants — cibles privées [OPTIONAL]
  // Par défaut, une URL de webhook pointant une adresse privée, un nom en
  // .local/.internal ou localhost est refusée à l'écriture ET à l'émission
  // (protection anti-SSRF, constat INJ-07). Sur une instance auto-hébergée,
  // un webhook vers un service interne (ex: http://n8n:5678) est un usage
  // légitime : cette variable lève l'exception pour les webhooks uniquement.
  // Absente, le comportement ne change pas. Le protocole reste toujours
  // limité à http et https, avec ou sans cette variable.
  WEBHOOK_ALLOW_PRIVATE_TARGETS: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
});

/**
 * Variables ajoutées par le module commercial (lib/commercial/env.ts), absentes
 * du schéma quand le module est exclu. Typées ici pour les lecteurs du noyau.
 */
export interface ModuleEnv {
  LICENSE_PUBLIC_KEY?: string;
}

export type Env = z.infer<typeof baseEnvSchema> & ModuleEnv;

/** Identifiants S3 d'exemple (compose de développement, .env.example), refusés en production. */
const EXAMPLE_S3_VALUES: Record<"S3_ACCESS_KEY" | "S3_SECRET_KEY", string[]> = {
  S3_ACCESS_KEY: ["loriax_s3", "GK6c6f72696178000000000000"],
  S3_SECRET_KEY: [
    "loriax_s3_secret",
    "6c6f726961787365637265740000000000000000000000000000000000000000",
  ],
};

function exampleCredentialErrors(env: NodeJS.ProcessEnv): string[] {
  if (env.NODE_ENV !== "production") return [];
  const errors: string[] = [];
  for (const [name, examples] of Object.entries(EXAMPLE_S3_VALUES)) {
    const value = env[name];
    if (value && examples.includes(value)) {
      errors.push(
        `  - ${name}: valeur d'exemple interdite en production, générer un secret (openssl rand -hex 32)`
      );
    }
  }
  return errors;
}

let _env: Env | undefined;

export function validateEnv(): Env {
  if (_env) return _env;

  // Schéma de base étendu par les variables des modules inclus. La forme est lue
  // depuis la feuille env (jamais via getHooks ni le baril serveur : cycle).
  const envSchema = baseEnvSchema.extend(getEnvHooks().shape);
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const errors = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(
      `\n❌ Variables d'environnement invalides :\n${errors}\n\nConsultez .env.example pour la configuration.\n`
    );
  }

  const exampleErrors = exampleCredentialErrors(process.env);
  if (exampleErrors.length > 0) {
    throw new Error(
      `\n❌ Identifiants d'exemple détectés :\n${exampleErrors.join("\n")}\n\nConsultez .env.example pour la configuration.\n`
    );
  }

  _env = result.data as unknown as Env;
  return _env;
}
