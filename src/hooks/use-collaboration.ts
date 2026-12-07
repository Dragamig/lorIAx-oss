"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { decideAuthFailure } from "@/lib/collab/auth-failure";
import { touchDocDatabase } from "@/lib/offline/cache-manager";

interface UseCollaborationOptions {
  documentId: string;
  token: string;
  enabled?: boolean;
  /**
   * Conserver le document Yjs dans IndexedDB pour la lecture hors ligne. Faux pour un
   * contenu `confidential` ou `secret` (ASVS V14.3.3). Lu au démarrage de la connexion,
   * sans la relancer quand la valeur change.
   */
  persistOffline?: boolean;
}

interface CollaborationState {
  provider: HocuspocusProvider | null;
  ydoc: Y.Doc | null;
  isConnected: boolean;
  isSynced: boolean;
  connectionError: string | null;
  /** Accès au document perdu (session intacte) : à distinguer d'une session expirée. */
  accessLost: boolean;
  /** Droit d'écriture retiré en cours d'édition : l'éditeur doit passer en lecture seule. */
  downgradedToReadOnly: boolean;
  /** Number of Yjs updates buffered locally (not yet sent to server) */
  pendingUpdates: number;
  /** True dès que IndexedDB a restauré le document Yjs (~50-100ms, avant la synchro WebSocket) */
  ydocReady: boolean;
}

export function useCollaboration({
  documentId,
  token,
  enabled = true,
  persistOffline = true,
}: UseCollaborationOptions): CollaborationState {
  const [isConnected, setIsConnected] = useState(false);
  const [isSynced, setIsSynced] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [pendingUpdates, setPendingUpdates] = useState(0);
  const [accessLost, setAccessLost] = useState(false);
  const [downgradedToReadOnly, setDowngradedToReadOnly] = useState(false);
  const [ydocReady, setYdocReady] = useState(false);
  /**
   * Jeton réellement utilisé pour la connexion. Il part du jeton fourni par la
   * page, puis peut être remplacé par un jeton fraîchement émis si le serveur
   * refuse celui-ci comme périmé (jeton expiré, ou émis avant le cloisonnement
   * multi-tenant du canal WebSocket et donc dépourvu d'organisation).
   */
  const [activeToken, setActiveToken] = useState(token);
  const tokenRefreshedRef = useRef(false);
  const providerRef = useRef<HocuspocusProvider | null>(null);
  const ydocRef = useRef<Y.Doc | null>(null);
  const idbPersistenceRef = useRef<IndexeddbPersistence | null>(null);
  const persistOfflineRef = useRef(persistOffline);
  persistOfflineRef.current = persistOffline;

  const cleanup = useCallback(() => {
    if (providerRef.current) {
      providerRef.current.destroy();
      providerRef.current = null;
    }
    if (idbPersistenceRef.current) {
      idbPersistenceRef.current.destroy();
      idbPersistenceRef.current = null;
    }
    if (ydocRef.current) {
      ydocRef.current.destroy();
      ydocRef.current = null;
    }
    setIsConnected(false);
    setIsSynced(false);
    setPendingUpdates(0);
    setYdocReady(false);
  }, []);

  // Un nouveau jeton fourni par la page réarme la possibilité de rafraîchir
  useEffect(() => {
    tokenRefreshedRef.current = false;
    setActiveToken(token);
  }, [token, documentId]);

  // Page sans jeton (session sans `sid`) : on en demande un, une seule fois.
  useEffect(() => {
    if (!enabled || !documentId || activeToken || tokenRefreshedRef.current) return;
    tokenRefreshedRef.current = true;
    let live = true;
    fetch("/api/auth/ws-token")
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { token?: string } | null) => {
        if (!live) return;
        if (body?.token) setActiveToken(body.token);
        else setConnectionError("Session expirée — veuillez recharger la page");
      })
      .catch(() => {
        if (live) setConnectionError("Session expirée — veuillez recharger la page");
      });
    return () => {
      live = false;
    };
  }, [enabled, documentId, activeToken]);

  // Le contenu devient confidentiel ou secret en cours de session : on efface la copie Yjs locale.
  useEffect(() => {
    if (persistOffline) return;
    const idb = idbPersistenceRef.current;
    if (idb) {
      idbPersistenceRef.current = null;
      void idb.clearData().catch(() => undefined);
    }
  }, [persistOffline]);

  useEffect(() => {
    if (!enabled || !documentId || !activeToken) {
      cleanup();
      return;
    }

    let mounted = true;

    // Create Yjs document
    const ydoc = new Y.Doc();
    ydocRef.current = ydoc;

    // Persist Y.Doc in IndexedDB for offline reading (jamais pour un contenu classifié)
    if (persistOfflineRef.current) {
      touchDocDatabase(`loriax-doc-${documentId}`);
      const idbPersistence = new IndexeddbPersistence(`loriax-doc-${documentId}`, ydoc);
      idbPersistenceRef.current = idbPersistence;

      // Signal dès que IndexedDB a restauré le contenu Yjs (avant la synchro WebSocket)
      // Guard against calling setState after unmount (fast document navigation)
      idbPersistence.whenSynced.then(() => {
        if (mounted) setYdocReady(true);
      });
    } else if (mounted) {
      setYdocReady(true);
    }

    // Determine WebSocket URL
    const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${wsProtocol}//${window.location.host}/ws/collab`;

    // Track local Yjs updates that haven't been synced
    let localPending = 0;
    const handleYjsUpdate = (_update: Uint8Array, origin: unknown) => {
      // Updates originating from the provider (server) are not "pending"
      if (origin !== provider) {
        localPending++;
        setPendingUpdates(localPending);
      }
    };
    ydoc.on("update", handleYjsUpdate);

    // Create Hocuspocus provider
    const provider = new HocuspocusProvider({
      url: wsUrl,
      name: documentId,
      document: ydoc,
      token: activeToken,
      onAuthenticated() {
        // Succès : un prochain jeton périmé pourra de nouveau être renouvelé.
        tokenRefreshedRef.current = false;
        setAccessLost(false);
      },
      onStateless({ payload }) {
        try {
          const msg = JSON.parse(payload) as { type?: string };
          if (msg.type === "readonly") setDowngradedToReadOnly(true);
        } catch {
          // Message sans état étranger : ignoré
        }
      },
      onClose({ event }) {
        if (event?.reason === "Accès refusé") setAccessLost(true);
      },
      onConnect() {
        setIsConnected(true);
        setConnectionError(null);
      },
      onDisconnect() {
        setIsConnected(false);
        setIsSynced(false);
      },
      onSynced() {
        setIsSynced(true);
        // Once synced, all buffered updates have been sent
        localPending = 0;
        setPendingUpdates(0);
      },
      onAuthenticationFailed(data) {
        const reason = data.reason;
        const action = decideAuthFailure(reason, tokenRefreshedRef.current);
        if (action === "access-denied" || action === "denied-after-renew") {
          setConnectionError("Accès refusé — vous n'avez pas les droits sur ce document");
          return;
        }
        if (action === "expired-after-renew") {
          setConnectionError("Session expirée — veuillez recharger la page");
          return;
        }
        if (action === "renew") {
          // Jeton périmé, sans `sid` ou antérieur au cloisonnement : un jeton neuf, une seule fois.
          tokenRefreshedRef.current = true;
          fetch("/api/auth/ws-token")
            .then((res) => (res.ok ? res.json() : null))
            .then((body: { token?: string } | null) => {
              if (!mounted) return;
              if (body?.token) {
                setConnectionError(null);
                setActiveToken(body.token);
              } else {
                setConnectionError("Session expirée — veuillez recharger la page");
              }
            })
            .catch(() => {
              if (mounted) setConnectionError("Session expirée — veuillez recharger la page");
            });
          return;
        }
        setConnectionError(reason || "Erreur d'authentification");
      },
    });

    providerRef.current = provider;

    return () => {
      mounted = false;
      cleanup();
    };
  }, [documentId, activeToken, enabled, cleanup]);

  return {
    provider: providerRef.current,
    ydoc: ydocRef.current,
    isConnected,
    isSynced,
    connectionError,
    accessLost,
    downgradedToReadOnly,
    pendingUpdates,
    ydocReady,
  };
}
