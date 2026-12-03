import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";

// Le noyau ne dépend pas du baril commercial : le baril env est remplacé.
const extra = vi.hoisted(() => ({ shape: {} as Record<string, unknown> }));
vi.mock("@/lib/modules/hooks.env.generated", () => ({
  collectIncludedEnvShape: () => extra.shape,
}));

const REQUIRED = {
  DATABASE_URL: "postgres://x",
  NEXTAUTH_URL: "http://localhost:3000",
  NEXTAUTH_SECRET: "a".repeat(16),
  ENCRYPTION_KEY: "k",
  S3_ENDPOINT: "localhost",
  S3_ACCESS_KEY: "a",
  S3_SECRET_KEY: "s",
};

const saved = { ...process.env };

async function load() {
  vi.resetModules();
  return import("./env");
}

describe("validateEnv (noyau)", () => {
  beforeEach(() => {
    extra.shape = {};
    process.env = { ...REQUIRED } as unknown as NodeJS.ProcessEnv;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = saved;
  });

  it("env_schema_ignores_commercial_variables_when_absent", async () => {
    process.env.LICENSE_MANAGER_URL = "pas une url";
    process.env.VARIABLE_INCONNUE = "x";
    const { validateEnv } = await load();
    expect(() => validateEnv()).not.toThrow();
  });

  it("env_schema_still_requires_base_variables", async () => {
    process.env.DATABASE_URL = "";
    const { validateEnv } = await load();
    expect(() => validateEnv()).toThrow("DATABASE_URL est obligatoire");
  });

  it("env_schema_merges_the_shape_exposed_by_the_env_leaf", async () => {
    extra.shape = { EXTRA_VAR: z.string().min(3, "EXTRA_VAR trop court") };
    process.env.EXTRA_VAR = "ab";
    const { validateEnv } = await load();
    expect(() => validateEnv()).toThrow("EXTRA_VAR trop court");
  });
  it("env_refuses_example_s3_credentials_in_production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.S3_ACCESS_KEY = "loriax_s3";
    process.env.S3_SECRET_KEY = "loriax_s3_secret";
    const { validateEnv } = await load();
    expect(() => validateEnv()).toThrow(/valeur d'exemple/);
  });

  it("env_refuses_example_env_file_s3_secret_in_production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.S3_SECRET_KEY =
      "6c6f726961787365637265740000000000000000000000000000000000000000";
    const { validateEnv } = await load();
    expect(() => validateEnv()).toThrow(/valeur d'exemple/);
  });

  it("env_accepts_example_s3_credentials_outside_production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    process.env.S3_SECRET_KEY = "loriax_s3_secret";
    const { validateEnv } = await load();
    expect(() => validateEnv()).not.toThrow();
  });

  it("env_accepts_real_s3_credentials_in_production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.S3_ACCESS_KEY = "GK" + "a1".repeat(12);
    process.env.S3_SECRET_KEY = "b2".repeat(32);
    const { validateEnv } = await load();
    expect(() => validateEnv()).not.toThrow();
  });
});
