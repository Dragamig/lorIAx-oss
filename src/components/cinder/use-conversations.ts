"use client";

import { useCallback, useEffect, useState } from "react";
import useSWR from "swr";

export type ConversationSummary = { id: string; title: string; lastMessageAt: string };

type ListResponse = { conversations: ConversationSummary[] };

const DEBOUNCE_MS = 250;
const EMPTY: ConversationSummary[] = [];

const fetcher = async (url: string): Promise<ListResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as ListResponse;
};

/** Liste des conversations de l'utilisateur, filtrée par une saisie temporisée (250 ms). */
export function useConversations(enabled = true) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const key = `/api/ai/conversations?q=${encodeURIComponent(debounced.trim())}`;
  const { data, error, isLoading, mutate } = useSWR(enabled ? key : null, fetcher, { keepPreviousData: true });

  const reloadConversations = useCallback(() => {
    void mutate();
  }, [mutate]);

  return {
    conversations: data?.conversations ?? EMPTY,
    query,
    setQuery,
    reloadConversations,
    isLoading: Boolean(isLoading),
    error,
  };
}
