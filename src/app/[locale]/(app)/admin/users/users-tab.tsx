"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { MoreVertical, Trash2, Shield, ShieldCheck, ShieldAlert, ShieldOff, KeyRound, Ticket, Copy, UserPlus, BadgeCheck, MailWarning, Send } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { HelpTip } from "@/components/ui/help-tip";
import { VizHashAvatar } from "@/components/ui/vizhash-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSession } from "next-auth/react";

interface MfaStatus {
  enabled: boolean;
  factorCount: number;
}

interface AdminUser {
  id: string;
  email: string;
  name: string;
  globalRole: string;
  capabilities: string[];
  createdAt: string;
  emailVerifiedAt: string | null;
}

const roleLabels: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Administrateur",
  facility_manager: "Gestionnaire de salles",
  automation_manager: "Gestionnaire d'automatisations",
  template_doc_editor: "Éditeur de modèles de documents",
  template_graphic_editor: "Éditeur de modèles graphiques",
  editor: "Éditeur",
  viewer: "Lecteur",
};

const roleBadgeColors: Record<string, string> = {
  super_admin: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
  admin: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400",
  facility_manager: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-400",
  automation_manager: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-400",
  template_doc_editor: "bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-400",
  template_graphic_editor: "bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900/30 dark:text-fuchsia-400",
  editor: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  viewer: "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400",
};

const ROLES_FOR_ADMIN = ["viewer", "editor", "admin"] as const;
const ROLES_FOR_SUPER_ADMIN = ["viewer", "editor", "admin", "super_admin"] as const;

const CAPABILITIES = [
  "facility_manager",
  "automation_manager",
  "template_doc_editor",
  "template_graphic_editor",
] as const;

const capabilityLabels: Record<string, string> = {
  facility_manager: "Gestionnaire de salles",
  automation_manager: "Gestionnaire d'automatisations",
  template_doc_editor: "Éditeur de modèles de documents",
  template_graphic_editor: "Éditeur de modèles graphiques",
};

export function AdminUsersTab() {
  const { data: session } = useSession();
  const currentRole = (session?.user as { globalRole?: string })?.globalRole ?? "admin";

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [mfaStatuses, setMfaStatuses] = useState<Record<string, MfaStatus>>({});
  const [mfaResetTarget, setMfaResetTarget] = useState<AdminUser | null>(null);
  const [mfaResetting, setMfaResetting] = useState(false);
  const [mfaResetPassword, setMfaResetPassword] = useState("");
  const [mfaReauthRequired, setMfaReauthRequired] = useState(false);
  const [codeTarget, setCodeTarget] = useState<AdminUser | null>(null);
  const [codePassword, setCodePassword] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeReauthRequired, setCodeReauthRequired] = useState(false);
  const [issuedCode, setIssuedCode] = useState<{ code: string; expiresAt: string } | null>(null);

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "",
    email: "",
    globalRole: "editor",
  });
  const [activationLink, setActivationLink] = useState<string | null>(null);

  useEffect(() => {
    fetchUsers();
  }, []);

  async function fetchUsers() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/users");
      const data = await res.json();
      setUsers(data);
      void fetchMfaStatuses();
    } catch {
      toast.error("Erreur lors du chargement des utilisateurs");
    }
    setLoading(false);
  }

  async function fetchMfaStatuses() {
    try {
      const res = await fetch("/api/admin/users/mfa-status");
      if (!res.ok) return;
      const data = await res.json();
      setMfaStatuses(data.statuses ?? {});
    } catch {
      // Colonne MFA indisponible : la liste reste utilisable.
    }
  }

  async function resetMfa(u: AdminUser) {
    setMfaResetting(true);
    try {
      const res = await fetch(`/api/admin/users/${u.id}/mfa/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: mfaResetPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMfaReauthRequired(data.code === "reauth_required");
        toast.error(data.error ?? "Erreur lors de la réinitialisation de la MFA");
        return;
      }
      toast.success(`MFA de ${u.name} réinitialisée`, { description: "Ses sessions ont été fermées." });
      setMfaResetTarget(null);
      setMfaResetPassword("");
      setMfaReauthRequired(false);
      fetchMfaStatuses();
    } catch {
      toast.error("Erreur réseau lors de la réinitialisation de la MFA");
    } finally {
      setMfaResetting(false);
    }
  }

  function closeCodeDialog() {
    setCodeTarget(null);
    setCodePassword("");
    setCodeReauthRequired(false);
    setIssuedCode(null);
  }

  async function generateEnrollCode(u: AdminUser) {
    setCodeBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${u.id}/mfa/enroll-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: codePassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCodeReauthRequired(data.code === "reauth_required");
        toast.error(data.error ?? "Erreur lors de la génération du code");
        return;
      }
      setCodePassword("");
      setCodeReauthRequired(false);
      setIssuedCode({ code: data.code, expiresAt: data.expiresAt });
      toast.success(`Code d'enrôlement généré pour ${u.name}`);
    } catch {
      toast.error("Erreur réseau lors de la génération du code");
    } finally {
      setCodeBusy(false);
    }
  }

  async function copyIssuedCode() {
    if (!issuedCode) return;
    try {
      await navigator.clipboard.writeText(issuedCode.code);
      toast.success("Code copié");
    } catch {
      toast.error("Copie impossible, recopiez le code à la main");
    }
  }

  function openDialog() {
    setForm({ name: "", email: "", globalRole: "editor" });
    setActivationLink(null);
    setDialogOpen(true);
  }

  async function handleCreate() {
    if (!form.name.trim() || !form.email.trim()) {
      toast.error("Nom et email requis");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Erreur lors de la création");
        return;
      }
      fetchUsers();
      if (data.emailSent) {
        toast.success("Utilisateur créé, un lien d'activation a été envoyé");
        setDialogOpen(false);
      } else {
        // SMTP absent : le lien n'est affiché qu'une fois, dans ce panneau.
        setActivationLink(data.activationUrl ?? null);
        toast.success("Utilisateur créé", { description: "Le courriel n'a pas pu être envoyé, copiez le lien d'activation" });
      }
    } catch {
      toast.error("Erreur lors de la création");
    } finally {
      setCreating(false);
    }
  }

  async function resendVerification(u: AdminUser) {
    try {
      const res = await fetch("/api/admin/users/verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: u.id, action: "resend" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setUsers((prev) =>
          prev.map((x) => (x.id === u.id ? { ...x, emailVerifiedAt: x.emailVerifiedAt ?? new Date().toISOString() } : x))
        );
        toast.info("Ce compte est déjà vérifié");
        return;
      }
      if (!res.ok) {
        toast.error(data.error ?? "Erreur lors de l'envoi du lien");
        return;
      }
      if (data.sent) {
        toast.success(`Lien de vérification envoyé à ${u.email}`);
      } else if (data.reason === "cooldown") {
        toast.info("Un lien a été envoyé il y a moins d'une minute");
      } else {
        toast.error("Envoi impossible : vérifiez la configuration email");
      }
    } catch {
      toast.error("Erreur réseau lors de l'envoi du lien");
    }
  }

  async function markVerified(u: AdminUser) {
    try {
      const res = await fetch("/api/admin/users/verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: u.id, action: "mark_verified" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 409) {
        toast.error(data.error ?? "Erreur lors de la mise à jour");
        return;
      }
      setUsers((prev) =>
        prev.map((x) => (x.id === u.id ? { ...x, emailVerifiedAt: x.emailVerifiedAt ?? new Date().toISOString() } : x))
      );
      toast.success(`${u.name} marqué comme vérifié`);
    } catch {
      toast.error("Erreur réseau lors de la mise à jour");
    }
  }

  async function updateRole(userId: string, role: string) {
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: userId, globalRole: role }),
      });
      if (!res.ok) {
        const data = await res.json();
        toast.error(data.error ?? "Erreur lors de la mise à jour");
        return;
      }
      toast.success("Rôle mis à jour");
      fetchUsers();
    } catch {
      toast.error("Erreur lors de la mise à jour");
    }
  }

  async function toggleCapability(u: AdminUser, cap: string) {
    const current = u.capabilities ?? [];
    const next = current.includes(cap)
      ? current.filter((c) => c !== cap)
      : [...current, cap];
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: u.id, capabilities: next }),
    });
    if (res.ok) {
      await fetchUsers();
    }
  }

  async function deleteUser(userId: string, name: string) {
    if (!confirm(`Supprimer l'utilisateur « ${name} » ? Cette action est irréversible.`)) {
      return;
    }
    try {
      const res = await fetch("/api/admin/users", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: userId }),
      });
      if (!res.ok) {
        const data = await res.json();
        toast.error(data.error || "Erreur");
        return;
      }
      toast.success("Utilisateur supprimé");
      fetchUsers();
    } catch {
      toast.error("Erreur lors de la suppression");
    }
  }

  const availableRoles = currentRole === "super_admin" ? ROLES_FOR_SUPER_ADMIN : ROLES_FOR_ADMIN;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-pulse text-muted-foreground">Chargement...</div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-lg font-semibold">Utilisateurs</h2>
          <p className="text-sm text-muted-foreground">
            {users.length} utilisateur{users.length > 1 ? "s" : ""} enregistré{users.length > 1 ? "s" : ""}
          </p>
        </div>
        <Button onClick={openDialog} size="sm" className="gap-2">
          <UserPlus className="h-4 w-4" />
          Ajouter un utilisateur
        </Button>
      </div>

      <div className="bg-card border border-border rounded-lg overflow-x-auto">
        <table className="w-full min-w-[960px]">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th className="text-left px-3 py-3 text-sm font-medium text-muted-foreground">Utilisateur</th>
              <th className="text-left px-3 py-3 text-sm font-medium text-muted-foreground">Email</th>
              <th className="text-left px-3 py-3 text-sm font-medium text-muted-foreground">Rôle</th>
              <th className="text-left px-3 py-3 text-sm font-medium text-muted-foreground">Statut</th>
              <th className="text-left px-3 py-3 text-sm font-medium text-muted-foreground">MFA</th>
              <th className="text-left px-3 py-3 text-sm font-medium text-muted-foreground">Inscrit le</th>
              <th className="w-10"></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                <td className="px-3 py-3">
                  <div className="flex items-center gap-3">
                    <VizHashAvatar email={u.email} size={32} />
                    <span className="font-medium">{u.name}</span>
                  </div>
                </td>
                <td className="px-3 py-3 text-sm text-muted-foreground max-w-[200px] truncate" title={u.email}>{u.email}</td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${roleBadgeColors[u.globalRole] || roleBadgeColors.viewer}`}>
                      <Shield className="h-3 w-3" />
                      {roleLabels[u.globalRole] || u.globalRole}
                    </span>
                    {(u.capabilities ?? []).map((cap) => (
                      <span
                        key={cap}
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${roleBadgeColors[cap] || roleBadgeColors.viewer}`}
                      >
                        {capabilityLabels[cap] || cap}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-3">
                  {u.emailVerifiedAt ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
                      <BadgeCheck className="h-3 w-3" />
                      Vérifié
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
                      <MailWarning className="h-3 w-3" />
                      Email non vérifié
                    </span>
                  )}
                </td>
                <td className="px-3 py-3">
                  {(() => {
                    const st = mfaStatuses[u.id];
                    if (!st) return <span className="text-xs text-muted-foreground">…</span>;
                    if (st.enabled) {
                      return (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Activée
                        </span>
                      );
                    }
                    const mandatory = u.globalRole === "admin" || u.globalRole === "super_admin";
                    return mandatory ? (
                      <span
                        className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400"
                        title="MFA obligatoire pour ce rôle, non configurée"
                        aria-label="MFA obligatoire pour ce rôle, non configurée"
                      >
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        Requise
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400">
                        <ShieldOff className="h-3 w-3" aria-hidden="true" />
                        Non activée
                      </span>
                    );
                  })()}
                </td>
                <td className="px-3 py-3 text-sm text-muted-foreground whitespace-nowrap">
                  {new Date(u.createdAt).toLocaleDateString("fr-FR")}
                </td>
                <td className="px-3 py-3">
                  <div className="flex items-center justify-end gap-1">
                  {(() => {
                    const st = mfaStatuses[u.id];
                    const none = !st?.enabled;
                    const protectedTarget = u.globalRole === "super_admin" && currentRole !== "super_admin";
                    const blocked = none || protectedTarget;
                    const tip = protectedTarget
                      ? "Seul un super admin peut réinitialiser la MFA d'un super admin"
                      : none
                        ? "Aucune méthode MFA à réinitialiser"
                        : `Supprimer toutes les méthodes MFA de ${u.name}`;
                    return (
                      <Hint label={tip} disabled={blocked}>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-6 min-w-6"
                          aria-label={`Réinitialiser la MFA de ${u.name}`}
                          disabled={blocked}
                          onClick={() => setMfaResetTarget(u)}
                        >
                          <KeyRound className="h-4 w-4" />
                        </Button>
                      </Hint>
                    );
                  })()}
                  {(() => {
                    const hasFactor = !!mfaStatuses[u.id]?.enabled;
                    const protectedTarget = u.globalRole === "super_admin" && currentRole !== "super_admin";
                    const blocked = hasFactor || protectedTarget;
                    const tip = protectedTarget
                      ? "Seul un super admin peut générer un code pour un super admin"
                      : hasFactor
                        ? "Ce compte a déjà une méthode MFA"
                        : `Générer un code d'enrôlement MFA à transmettre à ${u.name} (valable 24 h, usage unique)`;
                    return (
                      <Hint label={tip} disabled={blocked}>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-6 min-w-6"
                          aria-label={`Générer un code d'enrôlement MFA pour ${u.name}`}
                          disabled={blocked}
                          onClick={() => setCodeTarget(u)}
                        >
                          <Ticket className="h-4 w-4" />
                        </Button>
                      </Hint>
                    );
                  })()}
                  {!u.emailVerifiedAt && (
                    <>
                      <Hint label={`Renvoyer le lien de vérification à ${u.email}`}>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label="Renvoyer le lien"
                          onClick={() => resendVerification(u)}
                        >
                          <Send className="h-4 w-4" />
                        </Button>
                      </Hint>
                      <Hint label="Marquer comme vérifié (irréversible depuis cette liste)">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label="Marquer comme vérifié"
                          onClick={() => markVerified(u)}
                        >
                          <BadgeCheck className="h-4 w-4" />
                        </Button>
                      </Hint>
                    </>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
                      <MoreVertical className="h-4 w-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[200px]">
                      {availableRoles.map((role) => (
                        <DropdownMenuItem
                          key={role}
                          className="whitespace-nowrap"
                          onClick={() => updateRole(u.id, role)}
                          disabled={u.globalRole === role}
                        >
                          Définir {roleLabels[role]}
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="text-xs text-muted-foreground">Badges</DropdownMenuLabel>
                        {CAPABILITIES.map((cap) => {
                          const active = (u.capabilities ?? []).includes(cap);
                          return (
                            <DropdownMenuCheckboxItem
                              key={cap}
                              checked={active}
                              onCheckedChange={() => toggleCapability(u, cap)}
                              className="whitespace-nowrap"
                            >
                              {capabilityLabels[cap]}
                            </DropdownMenuCheckboxItem>
                          );
                        })}
                      </DropdownMenuGroup>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive whitespace-nowrap"
                        onClick={() => deleteUser(u.id, u.name)}
                      >
                        <Trash2 className="h-4 w-4 mr-2" />
                        Supprimer
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Panneau de confirmation : réinitialisation de la MFA */}
      <Dialog open={mfaResetTarget !== null} onOpenChange={(o) => { if (!o && !mfaResetting) { setMfaResetTarget(null); setMfaResetPassword(""); setMfaReauthRequired(false); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Réinitialiser la MFA de {mfaResetTarget?.name} ?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Toutes ses méthodes et ses codes de secours seront supprimés et ses sessions fermées.{" "}
            {mfaResetTarget && (mfaResetTarget.globalRole === "admin" || mfaResetTarget.globalRole === "super_admin")
              ? "Cet utilisateur devra se réenrôler à sa prochaine connexion."
              : "Il pourra se réenrôler depuis son profil."}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="mfa-reset-password">Votre mot de passe</Label>
            <Input
              id="mfa-reset-password"
              type="password"
              autoComplete="current-password"
              value={mfaResetPassword}
              onChange={(e) => setMfaResetPassword(e.target.value)}
              disabled={mfaResetting}
            />
            {mfaReauthRequired && (
              <p role="alert" className="text-sm text-destructive">
                Reconnectez-vous pour confirmer cette action.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setMfaResetTarget(null); setMfaResetPassword(""); setMfaReauthRequired(false); }} disabled={mfaResetting}>
              Annuler
            </Button>
            <Hint label="Confirmer la réinitialisation de la MFA">
              <Button
                variant="destructive"
                aria-label="Confirmer la réinitialisation de la MFA"
                onClick={() => mfaResetTarget && resetMfa(mfaResetTarget)}
                disabled={mfaResetting || mfaResetPassword.length === 0}
              >
                <KeyRound className="h-4 w-4 mr-1.5" />
                {mfaResetting ? "Réinitialisation…" : "Réinitialiser"}
              </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Panneau : code d'enrôlement MFA délivré par un administrateur */}
      <Dialog open={codeTarget !== null} onOpenChange={(o) => { if (!o && !codeBusy) closeCodeDialog(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Code d&apos;enrôlement MFA de {codeTarget?.name}</DialogTitle>
          </DialogHeader>
          {issuedCode ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2 font-mono text-lg tracking-widest">
                <span className="flex-1" data-testid="mfa-enroll-code">{issuedCode.code}</span>
                <Hint label="Copier le code">
                  <Button type="button" variant="ghost" size="icon" aria-label="Copier le code" onClick={copyIssuedCode}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </Hint>
              </div>
              <p role="status" className="text-sm text-muted-foreground">
                Affiché une seule fois. Valable jusqu&apos;au {new Date(issuedCode.expiresAt).toLocaleString("fr-FR")}, usage unique. Transmettez-le hors de l&apos;application.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="mfa-code-password">Votre mot de passe</Label>
              <Input
                id="mfa-code-password"
                type="password"
                autoComplete="current-password"
                value={codePassword}
                onChange={(e) => setCodePassword(e.target.value)}
                disabled={codeBusy}
              />
              {codeReauthRequired && (
                <p role="alert" className="text-sm text-destructive">
                  Reconnectez-vous pour confirmer cette action.
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closeCodeDialog} disabled={codeBusy}>
              {issuedCode ? "Fermer" : "Annuler"}
            </Button>
            {!issuedCode && (
              <Hint label="Générer le code d'enrôlement" disabled={codeBusy || codePassword.length === 0}>
                <Button
                  aria-label="Générer le code d'enrôlement"
                  onClick={() => codeTarget && generateEnrollCode(codeTarget)}
                  disabled={codeBusy || codePassword.length === 0}
                >
                  <Ticket className="h-4 w-4 mr-1.5" />
                  {codeBusy ? "Génération…" : "Générer"}
                </Button>
              </Hint>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog création utilisateur */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ajouter un utilisateur</DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="create-name">Nom</Label>
              <Input
                id="create-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Prénom Nom"
                autoComplete="off"
              />
            </div>

            <div className="grid gap-1.5">
              <div className="flex items-center gap-1">
                <Label htmlFor="create-email">Email</Label>
                <HelpTip label="Un lien d&apos;activation valable 24 h est envoyé par courriel. L&apos;utilisateur choisit lui-même son mot de passe." />
              </div>
              <Input
                id="create-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="prenom.nom@organisation.fr"
                autoComplete="off"
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="create-role">Rôle</Label>
              <Select
                value={form.globalRole}
                onValueChange={(v) => setForm((f) => ({ ...f, globalRole: v ?? f.globalRole }))}
              >
                <SelectTrigger id="create-role">
                  <SelectValue>{roleLabels[form.globalRole]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {availableRoles.map((role) => (
                    <SelectItem key={role} value={role}>
                      {roleLabels[role]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {activationLink && (
              <div className="grid gap-1.5">
                <Label htmlFor="create-activation-link">Lien d&apos;activation (affiché une seule fois)</Label>
                <Input id="create-activation-link" readOnly value={activationLink} onFocus={(e) => e.currentTarget.select()} />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={creating}>
              Annuler
            </Button>
            <Button onClick={handleCreate} disabled={creating}>
              {creating ? "Création…" : "Créer l'utilisateur"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
