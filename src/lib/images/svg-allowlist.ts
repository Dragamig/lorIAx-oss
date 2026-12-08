import sanitizeHtml from "sanitize-html";

/**
 * Liste blanche d'éléments et d'attributs SVG (ASVS 5.0 L2, item 39).
 *
 * Remplace le filet par expressions régulières de `validateSvg` : tout élément
 * ou attribut hors de cette liste fait refuser le fichier. L'analyse passe par
 * `sanitize-html` (dépendance déjà installée, analyseur htmlparser2, sans DOM),
 * mais on n'utilise pas son HTML nettoyé : on s'en sert pour parcourir chaque
 * balise et lever un refus plutôt que de réécrire silencieusement le fichier.
 */

const ALLOWED_ELEMENTS = new Set([
  "svg", "g", "defs", "symbol", "use", "title", "desc", "metadata",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "textpath", "image", "clippath", "mask", "pattern", "marker",
  "lineargradient", "radialgradient", "stop", "style",
  "filter", "fegaussianblur", "feoffset", "feblend", "fecolormatrix", "femerge",
  "femergenode", "fecomposite", "feflood", "fedropshadow",
]);

/** Attributs de présentation et de géométrie. Noms en minuscules (l'analyseur les abaisse). */
const ALLOWED_ATTRIBUTES = new Set([
  "id", "class", "style", "xmlns", "xmlns:xlink", "version", "viewbox", "preserveaspectratio",
  "width", "height", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry",
  "d", "points", "transform", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
  "stroke-dashoffset", "stroke-opacity", "opacity", "clip-path", "clip-rule", "mask",
  "filter", "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform",
  "fx", "fy", "spreadmethod", "patternunits", "patterncontentunits", "patterntransform",
  "markerwidth", "markerheight", "markerunits", "orient", "refx", "refy", "clippathunits",
  "maskunits", "maskcontentunits", "font-family", "font-size", "font-weight", "font-style",
  "text-anchor", "dominant-baseline", "letter-spacing", "dx", "dy", "rotate", "textlength",
  "lengthadjust", "visibility", "display", "overflow", "color", "vector-effect",
  "xml:space", "xml:lang", "role", "focusable", "aria-label", "aria-hidden", "aria-labelledby",
  "href", "xlink:href", "type", "media",
  "stddeviation", "in", "in2", "result", "mode", "values", "operator", "flood-color",
  "flood-opacity", "k1", "k2", "k3", "k4",
]);

const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]*$/i;

/** Une valeur de `href` n'est admise que si elle reste dans le document, ou est une image raster intégrée sur `<image>`. */
function isSafeHref(tag: string, value: string): boolean {
  const v = value.trim();
  if (v.startsWith("#")) return true;
  return tag === "image" && SAFE_DATA_IMAGE.test(v);
}

/** `url(...)`, `@import`, `expression(` et schémas actifs dans une valeur de style ou de feuille CSS. */
const DANGEROUS_CSS = /@import|expression\s*\(|javascript\s*:|url\(\s*(?!['"]?\s*#)/i;

function hasActiveScheme(value: string): boolean {
  return /^\s*(?:javascript|vbscript|data)\s*:/i.test(value.replace(/[\u0000- ]/g, ""));
}

export type SvgAllowlistVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Parcourt le SVG et refuse au premier élément, attribut ou valeur hors liste
 * blanche. Les gestionnaires `on*`, `<script>`, `<foreignObject>`, `<a>`,
 * `<animate>`/`<set>` (qui peuvent réécrire un `href`), `<iframe>` et toute
 * référence externe sont donc refusés par construction, sans énumération.
 */
export function checkSvgAllowlist(svg: string): SvgAllowlistVerdict {
  // Un DOCTYPE ou une entité déclarée permet à un analyseur XML de développer du
  // contenu que l'analyse HTML ne voit pas : refus avant toute analyse.
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(svg)) {
    return { ok: false, reason: "DOCTYPE ou déclaration d'entité non autorisé" };
  }
  let reason: string | null = null;
  const refuse = (r: string) => {
    if (!reason) reason = r;
  };

  sanitizeHtml(svg, {
    allowedTags: false,
    allowedAttributes: false,
    nonTextTags: [],
    transformTags: {
      "*": (tagName, attribs) => {
        const tag = tagName.toLowerCase();
        if (!ALLOWED_ELEMENTS.has(tag)) {
          refuse(`élément <${tag}> non autorisé`);
          return { tagName, attribs };
        }
        for (const [rawName, value] of Object.entries(attribs)) {
          const name = rawName.toLowerCase();
          if (!ALLOWED_ATTRIBUTES.has(name)) {
            refuse(`attribut ${name} non autorisé`);
          } else if (name === "href" || name === "xlink:href") {
            if (!isSafeHref(tag, value)) refuse("référence externe ou active non autorisée");
          } else if (name === "style" && value.includes("\\")) {
            refuse("échappement CSS non autorisé dans style");
          } else if (hasActiveScheme(value) || (name === "style" && DANGEROUS_CSS.test(value))) {
            refuse(`valeur de ${name} non autorisée`);
          } else if (/url\(\s*(?!['"]?\s*#)/i.test(value)) {
            refuse(`url() externe dans ${name}`);
          }
        }
        return { tagName, attribs };
      },
    },
  });

  // Le texte d'un <style> n'est pas exposé par l'analyseur : lecture directe.
  for (const block of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if ((block[1] ?? "").includes("\\")) refuse("échappement CSS non autorisé dans une feuille de style");
    if (DANGEROUS_CSS.test(block[1] ?? "")) refuse("feuille de style avec import ou url() externe");
  }

  return reason ? { ok: false, reason } : { ok: true };
}
