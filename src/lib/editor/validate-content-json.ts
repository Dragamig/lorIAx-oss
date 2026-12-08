import { apiEditorSchema, API_REJECTED_BLOCKS } from "./api-schema";

export const MAX_CONTENT_JSON_BYTES = 524288;
export const MAX_CONTENT_JSON_DEPTH = 20;

export class ContentJsonError extends Error {
  constructor(
    message: string,
    public readonly path?: string,
  ) {
    super(message);
    this.name = "ContentJsonError";
  }
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const join = (base: string, key: string | number) =>
  base ? `${base}.${key}` : String(key);

const CONTROL_OR_SPACE = /[\u0000-\u0020\u007f-\u009f]/;
const MAX_ATTR_STRING = 2000;
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_CELLS = 50;
const MAX_CHART_ROWS = 500;
const MAX_CHART_COLUMNS = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATABASE_VIEW_MODES = ["table", "kanban"];
const TASK_STATUSES = ["open", "in_progress", "done"];
const LINK_DEFAULTS = { target: "_blank", rel: "noopener noreferrer nofollow", class: null };

function isInternalPath(v: string): boolean {
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return false;
  try {
    return new URL(v, "https://base.invalid").host === "base.invalid";
  } catch {
    return false;
  }
}

/** href : http(s), mailto, tel, chemin interne ou ancre. */
function isSafeLink(href: unknown): boolean {
  if (href === null || href === undefined) return true;
  if (typeof href !== "string") return false;
  if (CONTROL_OR_SPACE.test(href)) return false;
  if (href.startsWith("#")) return true;
  if (href.startsWith("/")) return isInternalPath(href);
  return /^(https?:|mailto:|tel:)/i.test(href);
}

/** src : http(s) ou chemin média interne. */
function isSafeImageSrc(src: unknown): boolean {
  if (src === null || src === undefined) return true;
  if (typeof src !== "string") return false;
  if (CONTROL_OR_SPACE.test(src)) return false;
  if (src.startsWith("/")) return isInternalPath(src);
  return /^https?:\/\//i.test(src);
}

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function attrPath(path: string, key: string) {
  return join(join(path, "attrs"), key);
}

function parseJsonArray(v: unknown, max: number): unknown[] | null {
  if (typeof v !== "string" || v.length > MAX_CONTENT_JSON_BYTES) return null;
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) && parsed.length <= max ? parsed : null;
  } catch {
    return null;
  }
}

function validateAttrs(type: string, node: Json, attrs: Json, path: string): void {
  const fail = (msg: string, key: string): never => {
    throw new ContentJsonError(msg, attrPath(path, key));
  };
  // Chaînes plafonnées, quel que soit le nœud
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "string" && v.length > MAX_ATTR_STRING && !(type === "chartBlock" && ["data", "columns", "colors", "dataSource"].includes(k))) {
      fail(`Attribut « ${k} » trop long (maximum ${MAX_ATTR_STRING} caractères)`, k);
    }
  }
  switch (type) {
    case "heading":
      if (attrs.level !== undefined && !isInt(attrs.level, 1, 6)) {
        fail("level doit être un entier de 1 à 6", "level");
      }
      break;
    case "orderedList":
      if (attrs.start !== undefined && !isInt(attrs.start, 0, 100000)) {
        fail("start doit être un entier de 0 à 100000", "start");
      }
      break;
    case "taskItem":
      if (attrs.nodeId !== undefined && attrs.nodeId !== null) {
        if (typeof attrs.nodeId !== "string" || !UUID_RE.test(attrs.nodeId)) {
          fail("nodeId doit être un UUID", "nodeId");
        }
      }
      if (attrs.status !== undefined && !TASK_STATUSES.includes(attrs.status as string)) {
        fail(`status doit valoir : ${TASK_STATUSES.join(", ")}`, "status");
      }
      // L'API n'assigne personne (risque inter-organisation)
      attrs.assigneeId = null;
      attrs.assigneeName = null;
      break;
    case "tableCell":
    case "tableHeader": {
      if (attrs.colspan !== undefined && !isInt(attrs.colspan, 1, 20)) {
        fail("colspan doit être un entier de 1 à 20", "colspan");
      }
      if (attrs.rowspan !== undefined && !isInt(attrs.rowspan, 1, 20)) {
        fail("rowspan doit être un entier de 1 à 20", "rowspan");
      }
      const cw = attrs.colwidth;
      if (cw !== undefined && cw !== null) {
        if (!Array.isArray(cw) || cw.length > 20 || !cw.every((n) => isInt(n, 1, 2000))) {
          fail("colwidth doit être null ou un tableau d'entiers de 1 à 2000", "colwidth");
        }
      }
      break;
    }
    case "databaseBlock": {
      if (typeof attrs.databaseId !== "string" || !UUID_RE.test(attrs.databaseId)) {
        fail("databaseId doit être un UUID", "databaseId");
      }
      const viewMode = attrs.viewMode ?? "table";
      if (!DATABASE_VIEW_MODES.includes(viewMode as string)) {
        fail(`viewMode doit valoir : ${DATABASE_VIEW_MODES.join(", ")}`, "viewMode");
      }
      if (attrs.databaseName !== undefined && typeof attrs.databaseName !== "string") {
        fail("databaseName doit être une chaîne", "databaseName");
      }
      // Seuls ces attributs passent : intent, readOnly, tri et filtre locaux sont retirés.
      // databaseName est réécrit côté serveur avec le vrai nom de la base.
      node.attrs = {
        databaseId: attrs.databaseId,
        viewMode,
        ...(attrs.databaseName !== undefined ? { databaseName: attrs.databaseName } : {}),
      };
      break;
    }
    case "chartBlock": {
      if (attrs.dataSource !== undefined && attrs.dataSource !== null) {
        let ok = false;
        try {
          const ds = JSON.parse(String(attrs.dataSource));
          ok = isObject(ds) && ds.type === "manual" && Object.keys(ds).length === 1;
        } catch {
          ok = false;
        }
        if (!ok) fail('dataSource doit être absent ou {"type":"manual"}', "dataSource");
      }
      if (attrs.data !== undefined && !parseJsonArray(attrs.data, MAX_CHART_ROWS)) {
        fail(`data doit être un tableau JSON de ${MAX_CHART_ROWS} lignes maximum`, "data");
      }
      if (attrs.columns !== undefined && !parseJsonArray(attrs.columns, MAX_CHART_COLUMNS)) {
        fail(`columns doit être un tableau JSON de ${MAX_CHART_COLUMNS} colonnes maximum`, "columns");
      }
      if (attrs.colors !== undefined && !parseJsonArray(attrs.colors, MAX_CHART_COLUMNS)) {
        fail(`colors doit être un tableau JSON de ${MAX_CHART_COLUMNS} entrées maximum`, "colors");
      }
      break;
    }
    case "table": {
      const rows = Array.isArray(node.content) ? node.content : [];
      if (rows.length > MAX_TABLE_ROWS) {
        throw new ContentJsonError(
          `Tableau trop grand (maximum ${MAX_TABLE_ROWS} lignes)`,
          path || undefined,
        );
      }
      rows.forEach((r, i) => {
        if (isObject(r) && Array.isArray(r.content) && r.content.length > MAX_TABLE_CELLS) {
          throw new ContentJsonError(
            `Ligne trop large (maximum ${MAX_TABLE_CELLS} cellules)`,
            join(join(path, "content"), i),
          );
        }
      });
      break;
    }
    case "image":
      if (!isSafeImageSrc(attrs.src)) {
        fail("src d'image refusé (http(s) ou chemin média interne uniquement)", "src");
      }
      break;
  }
}

function walk(node: unknown, path: string, depth: number): void {
  if (!isObject(node) || typeof node.type !== "string") {
    throw new ContentJsonError("Nœud invalide", join(path, "type"));
  }
  if (depth > MAX_CONTENT_JSON_DEPTH) {
    throw new ContentJsonError(
      `Profondeur maximale dépassée (${MAX_CONTENT_JSON_DEPTH})`,
      path || undefined,
    );
  }
  const type = node.type;
  if (API_REJECTED_BLOCKS.includes(type)) {
    throw new ContentJsonError(
      `Le bloc « ${type} » n'est pas pris en charge par l'API (bloc non pris en charge)`,
      join(path, "type"),
    );
  }
  if (!apiEditorSchema.nodes[type]) {
    throw new ContentJsonError(`Nœud inconnu : « ${type} »`, join(path, "type"));
  }
  const attrs = isObject(node.attrs) ? node.attrs : {};
  if (node.attrs !== undefined && !isObject(node.attrs)) {
    throw new ContentJsonError("attrs invalide", join(path, "attrs"));
  }
  validateAttrs(type, node, attrs, path);
  if (node.marks !== undefined) {
    if (!Array.isArray(node.marks)) {
      throw new ContentJsonError("marks invalide", join(path, "marks"));
    }
    node.marks.forEach((mark, i) => {
      const mp = join(join(path, "marks"), i);
      if (!isObject(mark) || typeof mark.type !== "string") {
        throw new ContentJsonError("Mark invalide", join(mp, "type"));
      }
      if (!apiEditorSchema.marks[mark.type]) {
        throw new ContentJsonError(`Mark inconnue : « ${mark.type} »`, join(mp, "type"));
      }
      if (mark.type === "link") {
        const mAttrs: Json = isObject(mark.attrs) ? mark.attrs : {};
        const href = mAttrs.href;
        if (!isSafeLink(href)) {
          throw new ContentJsonError(
            "Lien refusé (http, https, mailto, tel, chemin interne ou ancre uniquement)",
            join(join(mp, "attrs"), "href"),
          );
        }
        if (typeof href === "string" && href.length > MAX_ATTR_STRING) {
          throw new ContentJsonError("Lien trop long", join(join(mp, "attrs"), "href"));
        }
        mark.attrs = { ...mAttrs, ...LINK_DEFAULTS };
      }
    });
  }
  if (node.content !== undefined) {
    if (!Array.isArray(node.content)) {
      throw new ContentJsonError("content invalide", join(path, "content"));
    }
    node.content.forEach((child, i) =>
      walk(child, join(join(path, "content"), i), depth + 1),
    );
  }
}

/** Profondeur mesurée de façon itérative (aucune récursion, aucun risque de dépassement de pile). */
function assertDepth(root: unknown): void {
  const stack: Array<[unknown, number]> = [[root, 1]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop() as [unknown, number];
    if (!isObject(node)) continue;
    if (depth > MAX_CONTENT_JSON_DEPTH) {
      throw new ContentJsonError(`Profondeur maximale dépassée (${MAX_CONTENT_JSON_DEPTH})`);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) stack.push([child, depth + 1]);
    }
  }
}

export function validateContentJson(input: unknown): Record<string, unknown> {
  try {
    return validateContentJsonUnsafe(input);
  } catch (e) {
    if (e instanceof RangeError) {
      throw new ContentJsonError("contentJson trop profond ou trop volumineux");
    }
    throw e;
  }
}

function validateContentJsonUnsafe(input: unknown): Record<string, unknown> {
  if (!isObject(input)) {
    throw new ContentJsonError("contentJson doit être un objet JSON de type doc");
  }
  if (input.type !== "doc") {
    throw new ContentJsonError("La racine doit être de type doc", "type");
  }
  assertDepth(input);
  const size = Buffer.byteLength(JSON.stringify(input), "utf8");
  if (size > MAX_CONTENT_JSON_BYTES) {
    throw new ContentJsonError(
      `contentJson trop volumineux (maximum ${MAX_CONTENT_JSON_BYTES} octets)`,
    );
  }
  walk(input, "", 1);
  try {
    apiEditorSchema.nodeFromJSON(input).check();
  } catch (e) {
    throw new ContentJsonError(
      `Structure invalide : ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return input;
}
