"use client";

import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronDown, Globe } from "lucide-react";
import {
  LOCALE_COOKIE,
  LOCALE_DISPLAY,
  normalizeLocale,
  TRADE_UI_LOCALES,
  type TradeUiLocale,
} from "@/i18n/config";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function LanguageSwitcher() {
  const activeLocale = normalizeLocale(useLocale());
  const t = useTranslations("language");

  function selectLocale(locale: TradeUiLocale) {
    if (locale === activeLocale) return;

    const parts = window.location.hostname.split(".");
    const domain = parts.slice(-2).join(".");
    const cookieDomain = domain.includes(".") ? `; domain=.${domain}` : "";
    document.cookie = `${LOCALE_COOKIE}=${locale}; max-age=31536000; path=/; samesite=lax`;
    if (cookieDomain) {
      document.cookie = `${LOCALE_COOKIE}=${locale}; max-age=31536000; path=/${cookieDomain}; samesite=lax`;
    }

    window.location.reload();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("switch")}
          className="flex h-9 items-center gap-1.5 rounded-md px-2 text-xs font-semibold uppercase text-text-muted transition-colors hover:bg-panel-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Globe size={15} strokeWidth={1.8} aria-hidden />
          <span>{activeLocale}</span>
          <ChevronDown size={12} strokeWidth={2} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuGroup>
          {TRADE_UI_LOCALES.map((locale) => {
            const info = LOCALE_DISPLAY[locale];
            const selected = locale === activeLocale;
            return (
              <DropdownMenuItem
                key={locale}
                onSelect={() => selectLocale(locale)}
                className="gap-2"
                aria-current={selected ? "true" : undefined}
              >
                <span className="min-w-0 flex-1">{info.native}</span>
                <span className="text-(length:--term-text-2xs) uppercase text-text-faint">{locale}</span>
                {selected && <Check size={14} aria-hidden />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
