import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
// src/app/api/setup/users/ldap/route.ts
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { encrypt } from "@/lib/crypto";
import { settingSecretContext } from "@/lib/crypto-format";
import { guardSetupRoute } from "@/lib/setup/guards";
import logger from "@/lib/logger";

interface LdapConfig {
  ldapEnabled: boolean;
  ldapUrl: string;
  ldapBindDn: string;
  ldapBindPassword: string;
  ldapBaseDn: string;
  ldapSearchFilter: string;
  ldapNameAttribute: string;
  ldapEmailAttribute: string;
  ldapRejectUnauthorized: boolean;
}

const ldapSchema = z
  .object({
    ldapEnabled: z.boolean().optional(),
    ldapUrl: z.string().max(2048),
    ldapBindDn: z.string().max(1024).optional(),
    ldapBindPassword: z.string().max(1024).optional(),
    ldapBaseDn: z.string().max(1024),
    ldapSearchFilter: z.string().max(1024).optional(),
    ldapNameAttribute: z.string().max(128).optional(),
    ldapEmailAttribute: z.string().max(128).optional(),
    ldapRejectUnauthorized: z.boolean().optional(),
  })
  .strict();

export async function POST(request: NextRequest) {
  const blocked = await guardSetupRoute(request);
  if (blocked) return blocked;

  try {
    const parsedBody = await parseJson(request, ldapSchema);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    if (!body.ldapUrl?.trim()) {
      return NextResponse.json(
        { error: "L'URL du serveur LDAP est obligatoire" },
        { status: 400 }
      );
    }

    if (!body.ldapBaseDn?.trim()) {
      return NextResponse.json(
        { error: "Le Base DN est obligatoire" },
        { status: 400 }
      );
    }

    // Build LDAP settings with defaults
    const ldapSettings: LdapConfig = {
      ldapEnabled: body.ldapEnabled ?? true,
      ldapUrl: body.ldapUrl.trim(),
      ldapBindDn: body.ldapBindDn?.trim() || "",
      ldapBindPassword: "",
      ldapBaseDn: body.ldapBaseDn.trim(),
      ldapSearchFilter: body.ldapSearchFilter?.trim() || "(mail={{email}})",
      ldapNameAttribute: body.ldapNameAttribute?.trim() || "cn",
      ldapEmailAttribute: body.ldapEmailAttribute?.trim() || "mail",
      ldapRejectUnauthorized: body.ldapRejectUnauthorized ?? true,
    };

    // Encrypt password if provided
    if (body.ldapBindPassword && body.ldapBindPassword.length > 0) {
      ldapSettings.ldapBindPassword = encrypt(body.ldapBindPassword, settingSecretContext("ldap", "ldapBindPassword"));
    }

    const now = new Date();

    await db
      .insert(systemSettings)
      .values({ key: "ldap", value: ldapSettings, updatedAt: now })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value: ldapSettings, updatedAt: now },
      });

    logger.info("[setup/ldap] Configuration LDAP sauvegardée via le wizard");

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error({ err: error }, "[setup/ldap] Erreur sauvegarde config LDAP");
    return NextResponse.json(
      { error: "Erreur serveur lors de la sauvegarde de la configuration LDAP" },
      { status: 500 }
    );
  }
}
