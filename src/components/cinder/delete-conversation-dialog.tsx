"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Trash2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { DESTRUCTIVE_TEXT_AA } from "@/lib/ui/destructive-aa";

type Props = {
  /** Titre de la conversation à supprimer, ou null si la modale est fermée. */
  title: string | null;
  onCancel(): void;
  onConfirm(): void;
};

/** Confirmation de suppression définitive : modale de l'application, focus sur « Annuler ». */
export function DeleteConversationDialog({ title, onCancel, onConfirm }: Props) {
  const t = useTranslations("cinder.history");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [lastTitle, setLastTitle] = useState("");
  if (title !== null && title !== lastTitle) setLastTitle(title);
  return (
    <Dialog open={title !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent showCloseButton={false} initialFocus={cancelRef}>
        <DialogHeader>
          <DialogTitle>{t("deleteTitle")}</DialogTitle>
          <DialogDescription>{t("deleteBody", { title: lastTitle })}</DialogDescription>
        </DialogHeader>
        <DialogFooter showCloseButton={false}>
          <Hint label={t("cancel")}>
            <Button ref={cancelRef} type="button" variant="outline" aria-label={t("cancel")} onClick={onCancel}>
              <X aria-hidden="true" />
              {t("cancel")}
            </Button>
          </Hint>
          <Hint label={t("confirmDelete")}>
            <Button type="button" variant="destructive" aria-label={t("confirmDelete")} className={DESTRUCTIVE_TEXT_AA} onClick={onConfirm}>
              <Trash2 aria-hidden="true" />
              {t("confirmDelete")}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
