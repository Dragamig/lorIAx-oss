import { describe, it, expect } from "vitest";
import { escapeXml } from "../xml";
import { sanitizeEmailHtml } from "../automations/actions/send-email";
import { xmlText } from "../calendar/caldav-server";

describe("escapeXml", () => {
  it("échappe <, &, > (donc ]]>) et les guillemets", () => {
    const out = escapeXml(`a<b>&"c"'d']]>`);
    expect(out).not.toMatch(/[<>"']/);
    expect(out).toBe("a&lt;b&gt;&amp;&quot;c&quot;&apos;d&apos;]]&gt;");
  });
});

describe("xmlText CalDAV", () => {
  it("échappe un nom de calendrier hostile", () => {
    const x = xmlText("DAV:", "displayname", `</D:displayname><x/>&]]>`);
    expect(x).toBe("<D:displayname>&lt;/D:displayname&gt;&lt;x/&gt;&amp;]]&gt;</D:displayname>");
  });
});

describe("sanitizeEmailHtml (automatismes)", () => {
  it("retire onerror, script et javascript:", () => {
    const out = sanitizeEmailHtml(
      `<img src=x onerror=alert(1)><script>alert(1)</script><a href="javascript:alert(1)">x</a><a href="JaVa&#x0A;script:alert(1)">y</a>`,
    );
    expect(out).not.toMatch(/onerror|<script|javascript|alert/i);
    // <img> fait partie du profil (images https uniquement) : seul le schéma est contrôlé.
    expect(sanitizeEmailHtml(`<img src="javascript:alert(1)">`)).not.toMatch(/javascript|alert/i);
  });
});
