"use client";

import useSWR from "swr";

type EnabledResponse = { enabled: boolean; aiConfigured?: boolean };

const fetcher = (url: string) => fetch(url).then((r) => r.json() as Promise<EnabledResponse>);

/** True only when the assistant is enabled and an AI is configured; false while unknown. */
export function useCinderEnabled(): boolean {
  const { data } = useSWR("/api/help/enabled", fetcher);
  return Boolean(data?.enabled) && data?.aiConfigured !== false;
}
