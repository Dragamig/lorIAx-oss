export type VideoProvider = "youtube" | "vimeo" | "dailymotion";

export interface VideoInfo {
  provider: VideoProvider;
  videoId: string;
  embedUrl: string;
}

/** Hôtes acceptés par fournisseur (ASVS 5.0 L2, item 39). */
const HOSTS: Record<VideoProvider, readonly string[]> = {
  youtube: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"],
  vimeo: ["vimeo.com", "www.vimeo.com", "player.vimeo.com"],
  dailymotion: ["dailymotion.com", "www.dailymotion.com"],
};

const YOUTUBE_REGEX = /^\/(?:watch|embed\/([a-zA-Z0-9_-]{11})|shorts\/([a-zA-Z0-9_-]{11})|([a-zA-Z0-9_-]{11}))/;
const VIMEO_REGEX = /^\/(?:video\/)?(\d+)/;
const DAILYMOTION_REGEX = /^\/(?:video\/|embed\/video\/)?([a-zA-Z0-9]+)/;

/**
 * Analyse une URL de vidéo. Le schéma doit être `https:` et l'hôte appartenir
 * à la liste du fournisseur : une expression régulière non ancrée acceptait
 * `javascript:alert(1)//youtube.com/watch?v=...`. L'URL d'intégration est
 * reconstruite à partir de l'identifiant, jamais reprise de l'entrée.
 */
export function parseVideoUrl(input: string): VideoInfo | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();

  if (HOSTS.youtube.includes(host)) {
    let id: string | undefined;
    if (host === "youtu.be") {
      id = url.pathname.match(/^\/([a-zA-Z0-9_-]{11})$/)?.[1];
    } else {
      const m = url.pathname.match(YOUTUBE_REGEX);
      id = m?.[1] ?? m?.[2];
      if (!id && url.pathname === "/watch") {
        const v = url.searchParams.get("v");
        if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) id = v;
      }
    }
    return id ? { provider: "youtube", videoId: id, embedUrl: `https://www.youtube.com/embed/${id}` } : null;
  }
  if (HOSTS.vimeo.includes(host)) {
    const id = url.pathname.match(VIMEO_REGEX)?.[1];
    return id ? { provider: "vimeo", videoId: id, embedUrl: `https://player.vimeo.com/video/${id}` } : null;
  }
  if (HOSTS.dailymotion.includes(host)) {
    const id = url.pathname.match(DAILYMOTION_REGEX)?.[1];
    return id
      ? { provider: "dailymotion", videoId: id, embedUrl: `https://www.dailymotion.com/embed/video/${id}` }
      : null;
  }
  return null;
}
