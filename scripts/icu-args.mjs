/**
 * Extrait les noms d'arguments ICU d'un message, y compris dans les branches
 * imbriquées de plural / select / selectordinal. Seuls les vrais arguments
 * comptent : {name}, {name, type, …}. Le texte des branches n'est jamais pris
 * pour un nom de variable.
 */
const BRANCH_TYPES = new Set(["plural", "select", "selectordinal"]);

function parseMessage(s, start, args) {
  let i = start;
  while (i < s.length) {
    const c = s[i];
    if (c === "}") return i;
    if (c === "{") {
      i = parseArgument(s, i + 1, args);
    } else {
      i++;
    }
  }
  return i;
}

// i = position juste après « { » ; renvoie la position après le « } » fermant.
function parseArgument(s, i, args) {
  let end = i;
  while (end < s.length && s[end] !== "," && s[end] !== "}") end++;
  const name = s.slice(i, end).trim();
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) args.add(name);
  if (s[end] === "}") return end + 1;
  if (end >= s.length) return end;

  // « , type [, reste] »
  let j = end + 1;
  let typeEnd = j;
  while (typeEnd < s.length && s[typeEnd] !== "," && s[typeEnd] !== "}") typeEnd++;
  const type = s.slice(j, typeEnd).trim();
  if (s[typeEnd] === "}") return typeEnd + 1;
  j = typeEnd + 1;

  if (!BRANCH_TYPES.has(type)) {
    // number / date / time : style libre jusqu'au « } » fermant
    while (j < s.length && s[j] !== "}") j++;
    return j + 1;
  }

  // branches : « selecteur {sous-message} » répétés
  while (j < s.length && s[j] !== "}") {
    if (s[j] === "{") {
      j = parseMessage(s, j + 1, args) + 1;
    } else {
      j++;
    }
  }
  return j + 1;
}

export function icuArgs(value) {
  if (typeof value !== "string") return new Set();
  const args = new Set();
  parseMessage(value, 0, args);
  return args;
}
