"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const LENGTH = 6;

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Appelé quand les 6 chiffres sont saisis. */
  onComplete?: (value: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
}

/** Saisie d'un code à 6 chiffres : une case par chiffre, collage et retour arrière gérés. */
export function OtpInput({ value, onChange, onComplete, invalid, disabled, autoFocus }: OtpInputProps) {
  const t = useTranslations("auth.mfa");
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  function commit(next: string) {
    const clean = next.replace(/\D/g, "").slice(0, LENGTH);
    onChange(clean);
    if (clean.length === LENGTH) onComplete?.(clean);
    return clean;
  }

  function focusAt(i: number) {
    refs.current[Math.max(0, Math.min(LENGTH - 1, i))]?.focus();
  }

  return (
    <div role="group" aria-label={t("groupLabel")} className="flex justify-center gap-2">
      {Array.from({ length: LENGTH }, (_, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={1}
          value={value[i] ?? ""}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          aria-label={t("digitLabel", { n: i + 1 })}
          aria-invalid={invalid || undefined}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const digit = e.target.value.replace(/\D/g, "").slice(-1);
            const chars = value.padEnd(LENGTH, " ").split("");
            chars[i] = digit || " ";
            const clean = commit(chars.join("").replace(/ /g, ""));
            if (digit) focusAt(Math.min(i + 1, clean.length));
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !value[i]) {
              e.preventDefault();
              focusAt(i - 1);
            } else if (e.key === "ArrowLeft") focusAt(i - 1);
            else if (e.key === "ArrowRight") focusAt(i + 1);
          }}
          onPaste={(e) => {
            e.preventDefault();
            const clean = commit(e.clipboardData.getData("text"));
            focusAt(clean.length);
          }}
          className={cn(
            "h-[52px] w-11 rounded-lg border bg-background text-center font-mono text-[22px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
            invalid ? "border-destructive" : "border-border",
          )}
        />
      ))}
    </div>
  );
}
