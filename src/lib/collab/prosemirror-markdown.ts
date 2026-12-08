import { serializeAtomicNode } from "@/lib/documents/atomic-markdown";

/** Normalise un niveau de titre venant des attributs de nœud : entier entre 1 et 6. */
export function clampHeadingLevel(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return n === Infinity ? 6 : 1;
  return Math.min(6, Math.max(1, Math.floor(n)));
}

/** Convertisseur pur ProseMirror JSON vers Markdown (sans accès base ni disque). */
/**
 * Simple ProseMirror JSON → Markdown converter.
 * Handles the most common node types.
 */
export function prosemirrorJsonToMarkdown(
  json: Record<string, unknown>,
  options: { images?: boolean } = {},
): string {
  const content = json.content as Array<Record<string, unknown>> | undefined;
  if (!content) return "";

  // `images: false` reproduit le convertisseur antérieur à B123 (les images disparaissent) ; usage réservé à la
  // comparaison du script media:rewrite-collab. Appel synchrone : le drapeau ne fuit pas entre appels.
  const previous = renderImages;
  renderImages = options.images !== false;
  try {
    return content.map(nodeToMarkdown).join("\n");
  } finally {
    renderImages = previous;
  }
}

let renderImages = true;

function nodeToMarkdown(node: Record<string, unknown>): string {
  const type = node.type as string;
  const content = node.content as Array<Record<string, unknown>> | undefined;
  const attrs = node.attrs as Record<string, unknown> | undefined;

  const atomic = serializeAtomicNode(node);
  if (atomic !== null) return atomic + "\n";

  switch (type) {
    case "paragraph":
      return inlineContent(content) + "\n";

    case "heading": {
      const level = clampHeadingLevel(attrs?.level);
      return "#".repeat(level) + " " + inlineContent(content) + "\n";
    }

    case "bulletList":
      return (content || [])
        .map((item) => {
          const inner = (item.content as Array<Record<string, unknown>> | undefined) || [];
          return "- " + inner.map(nodeToMarkdown).join("").trim();
        })
        .join("\n") + "\n";

    case "orderedList":
      return (content || [])
        .map((item, i) => {
          const inner = (item.content as Array<Record<string, unknown>> | undefined) || [];
          return `${i + 1}. ` + inner.map(nodeToMarkdown).join("").trim();
        })
        .join("\n") + "\n";

    case "taskList":
      return (content || [])
        .map((item) => {
          const checked = (item.attrs as Record<string, unknown>)?.checked ? "x" : " ";
          const inner = (item.content as Array<Record<string, unknown>> | undefined) || [];
          return `- [${checked}] ` + inner.map(nodeToMarkdown).join("").trim();
        })
        .join("\n") + "\n";

    case "codeBlock": {
      const lang = (attrs?.language as string) || "";
      return "```" + lang + "\n" + inlineContent(content) + "\n```\n";
    }

    case "blockquote":
      return (content || [])
        .map((c) => "> " + nodeToMarkdown(c).trim())
        .join("\n") + "\n";

    case "horizontalRule":
      return "---\n";

    case "hardBreak":
      return "\n";

    case "image":
      return renderImages ? imageToMarkdown(attrs) + "\n" : "";

    default:
      return inlineContent(content);
  }
}

/** `![alt](src "title")` ; `src` est écrit tel quel, sans transformation. */
function imageToMarkdown(attrs: Record<string, unknown> | undefined): string {
  const rawSrc = typeof attrs?.src === "string" ? attrs.src : "";
  if (!rawSrc) return "";
  // Une image base64 ne s'écrit pas dans le Markdown (volume, blobs Git, RAG) : on garde l'alt et un src vide.
  const src = rawSrc.startsWith("data:") ? "" : rawSrc;
  const alt = typeof attrs?.alt === "string" ? attrs.alt.replace(/([\\\[\]])/g, "\\$1") : "";
  const title = typeof attrs?.title === "string" && attrs.title ? attrs.title : "";
  const titlePart = title ? ` "${title.replace(/(["\\])/g, "\\$1")}"` : "";
  return `![${alt}](${src}${titlePart})`;
}

function inlineContent(content: Array<Record<string, unknown>> | undefined): string {
  if (!content) return "";
  return content
    .map((node) => {
      if (node.type === "text") {
        let text = node.text as string;
        const marks = node.marks as Array<Record<string, unknown>> | undefined;
        if (marks) {
          for (const mark of marks) {
            switch (mark.type) {
              case "bold":
              case "strong":
                text = `**${text}**`;
                break;
              case "italic":
              case "em":
                text = `*${text}*`;
                break;
              case "code":
                text = "`" + text + "`";
                break;
              case "link": {
                const href = (mark.attrs as Record<string, unknown>)?.href || "";
                text = `[${text}](${href})`;
                break;
              }
            }
          }
        }
        return text;
      }
      if (node.type === "hardBreak") return "\n";
      if (node.type === "image") return !renderImages ? "" : imageToMarkdown(node.attrs as Record<string, unknown> | undefined);
      const atomic = serializeAtomicNode(node);
      if (atomic !== null) return atomic;
      return inlineContent(node.content as Array<Record<string, unknown>> | undefined);
    })
    .join("");
}
