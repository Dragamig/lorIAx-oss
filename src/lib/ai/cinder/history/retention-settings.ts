import { getSetting, setSetting } from "@/lib/settings/system-settings";
import {
  historyRetentionKey,
  normalizeHistoryRetention,
  type HistoryRetentionSettings,
} from "./retention-settings-shared";

/** Délai de l'organisation. Les erreurs de lecture sont propagées : la purge ne devine pas un délai. */
export async function getHistoryRetention(orgId: string): Promise<HistoryRetentionSettings> {
  return normalizeHistoryRetention(await getSetting<unknown>(historyRetentionKey(orgId)));
}

export async function saveHistoryRetention(
  orgId: string,
  value: HistoryRetentionSettings,
): Promise<void> {
  await setSetting(historyRetentionKey(orgId), normalizeHistoryRetention(value));
}
