"use client";

import { ArrowLeft, type LucideIcon } from "lucide-react";
import { Link, usePathname } from "@/i18n/routing";
import { cn } from "@/lib/utils";

export type SubNavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Avec `href` : lien (passe par la garde de modifications non enregistrées). Sans : bouton. */
  href?: string;
  /** Correspondance exacte seulement (racine d'un module). */
  exact?: boolean;
};

export type SubNavGroup = { label?: string; items: SubNavItem[] };

export type AdminSubNavProps = {
  title: string;
  icon: LucideIcon;
  groups: SubNavGroup[];
  ariaLabel: string;
  /** Sans libellé, pas de lien de retour. */
  backLabel?: string;
  /** Défaut `/admin/modules`. */
  backHref?: string;
  activeId?: string | null;
  onSelect?: (id: string) => void;
};

function matches(pathname: string, item: SubNavItem): boolean {
  if (!item.href) return false;
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(item.href + "/");
}

/** Entrée active d'après le chemin : exact pour `exact`, sinon préfixe, la plus longue l'emporte. */
export function resolveActiveSubNavId(pathname: string, items: SubNavItem[]): string | null {
  const found = items
    .filter((i) => matches(pathname, i))
    .sort((a, b) => (b.href?.length ?? 0) - (a.href?.length ?? 0))[0];
  return found ? found.id : null;
}

const ENTRY =
  "flex min-h-7 w-full items-center gap-2 rounded-md border-l-2 px-2 py-1 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AdminSubNav({
  title,
  icon: TitleIcon,
  groups,
  ariaLabel,
  backLabel,
  backHref = "/admin/modules",
  activeId,
  onSelect,
}: AdminSubNavProps) {
  const pathname = usePathname();
  const all = groups.flatMap((g) => g.items);
  const current = activeId !== undefined ? activeId : resolveActiveSubNavId(pathname, all);

  return (
    <nav aria-label={ariaLabel} className="flex flex-col gap-3">
      {backLabel ? (
        <Link
          href={backHref}
          className="flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {backLabel}
        </Link>
      ) : null}
      <div className="flex items-center gap-2 px-2">
        <TitleIcon className="h-5 w-5 text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      {groups.map((group, gi) => (
        <div key={group.label ?? `g${gi}`} className="flex flex-col gap-0.5">
          {group.label ? (
            <p
              data-subnav-group-label
              className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              {group.label}
            </p>
          ) : null}
          {group.items.map((item) => {
            const Icon = item.icon;
            const active = item.id === current;
            const cls = cn(
              ENTRY,
              active
                ? "border-primary bg-accent font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            );
            const content = (
              <>
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </>
            );
            return item.href ? (
              <Link key={item.id} href={item.href} aria-current={active ? "page" : undefined} className={cls}>
                {content}
              </Link>
            ) : (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                className={cls}
                onClick={() => onSelect?.(item.id)}
              >
                {content}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
