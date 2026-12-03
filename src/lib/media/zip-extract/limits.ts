/** Plafonds d'extraction d'un zip côté navigateur : source unique. */
export const ZIP_MAX_FILES = 500;
export const ZIP_MAX_UNZIPPED_BYTES = 2 * 1024 ** 3;
export const ZIP_MAX_FOLDERS = 100;
export const ZIP_MAX_DEPTH = 8;
/** Au-delà, le zip source n'est pas lu en mémoire : repli sur « Garder ». */
export const ZIP_MAX_SOURCE_BYTES = 1024 ** 3;
