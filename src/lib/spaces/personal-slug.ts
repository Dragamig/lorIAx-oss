import slugify from "slugify";

/**
 * Slug d'espace personnel, unique par construction : `spaces.slug` est unique
 * sur toute l'instance, donc le slug dérivé du seul nom échoue pour un
 * homonyme, et il est vide pour un nom sans caractère latin (japonais, chinois).
 * Le suffixe tiré de l'identifiant du compte lève les deux cas ; le nom
 * translittéré reste lisible quand il existe.
 */
export function personalSpaceSlug(name: string, userId: string): string {
  const base = slugify(name.trim(), { lower: true, strict: true });
  const suffix = userId.replace(/-/g, "").slice(0, 12);
  return base ? `personal-${base}-${suffix}` : `personal-${suffix}`;
}
