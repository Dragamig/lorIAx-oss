import { describe, expect, it } from "vitest";
import { buildSmtpTransportOptions } from "./smtp-options";

const config = { smtpHost: "smtp.example.org", smtpPort: 587, smtpUser: "u", smtpPassword: "p" };

describe("buildSmtpTransportOptions", () => {
  it("keeps the previous behaviour when SMTP_REQUIRE_TLS is unset", () => {
    const options = buildSmtpTransportOptions(config, {});
    expect(options).toMatchObject({ host: "smtp.example.org", port: 587, secure: false });
    expect(options).not.toHaveProperty("requireTLS");
    expect(options).not.toHaveProperty("tls");
  });

  it("forces STARTTLS with TLS 1.2 minimum when required", () => {
    const options = buildSmtpTransportOptions(config, { SMTP_REQUIRE_TLS: "true" });
    expect(options).toMatchObject({
      secure: false,
      requireTLS: true,
      tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    });
  });

  it("does not ask for STARTTLS on an implicit TLS port, but keeps TLS 1.2 minimum", () => {
    const options = buildSmtpTransportOptions(
      { ...config, smtpPort: 465, smtpSecure: true },
      { SMTP_REQUIRE_TLS: "TRUE" },
    );
    expect(options).toMatchObject({ secure: true, requireTLS: false, tls: { minVersion: "TLSv1.2" } });
  });

  it("omits authentication without credentials", () => {
    expect(buildSmtpTransportOptions({ smtpHost: "relay" }, {}).auth).toBeUndefined();
  });
});
