"use client";

import Link from "next/link";
import { Bell, MessageCircle, X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogRoot,
  DialogTitle,
} from "@/components/ui/Dialog";
import { fmtAgo, fmtDateTime } from "@/lib/dates";
import { NOTIFICATION_TONE_CLASSES, notificationMeta, notificationTileClass } from "@/lib/notificationMeta";

export interface NotificationDetailRow {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export function NotificationDetailDialog({
  selected,
  onClose,
  actionError,
  onOpenMessages,
  messagesHref,
}: {
  selected: NotificationDetailRow | null;
  onClose: () => void;
  actionError?: string | null;
  onOpenMessages?: () => void;
  messagesHref?: string;
}) {
  const isMessage = selected?.type === "ADMIN_CHAT" || selected?.type === "CUSTOMER_MESSAGE";
  const meta = selected ? notificationMeta(selected.type) : null;
  const MetaIcon = meta?.icon ?? Bell;

  return (
    <DialogRoot open={selected !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
        {selected && meta && (
          <>
            <DialogHeader className="relative border-b border-border/80 bg-muted/30 px-5 py-5 pr-14 text-left">
              <div className="flex items-start gap-3">
                <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${notificationTileClass(selected.type)}`}>
                  <MetaIcon size={20} strokeWidth={2} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] ${NOTIFICATION_TONE_CLASSES[meta.tone]}`}>
                      {meta.label}
                    </span>
                    {!selected.readAt && (
                      <span className="rounded-full bg-primary px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-primary-foreground">
                        Unread
                      </span>
                    )}
                  </div>
                  <DialogTitle className="text-lg font-semibold leading-snug tracking-tight text-text">
                    {selected.title}
                  </DialogTitle>
                  <DialogDescription className="mt-1.5 text-xs text-muted-foreground">
                    {fmtDateTime(selected.createdAt)} · {fmtAgo(selected.createdAt)}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <div className="max-h-[55dvh] overflow-y-auto px-5 py-5">
              {actionError && <Alert tone="err" className="mb-4">{actionError}</Alert>}
              <div className="rounded-xl border border-border/70 bg-muted/20 px-4 py-4">
                <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{selected.body}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-muted/20 px-5 py-3">
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                Notification detail
              </span>
              <div className="flex flex-wrap justify-end gap-2">
                {isMessage && onOpenMessages && (
                  <Button type="button" variant="default" onClick={() => { onClose(); onOpenMessages(); }}>
                    <MessageCircle size={13} strokeWidth={2} aria-hidden /> Open conversation
                  </Button>
                )}
                {isMessage && !onOpenMessages && messagesHref && (
                  <Button asChild variant="default">
                    <Link href={messagesHref} onClick={onClose}>
                      <MessageCircle size={13} strokeWidth={2} aria-hidden /> Open conversation
                    </Link>
                  </Button>
                )}
                <Button type="button" variant="ghost" onClick={onClose}>
                  <X size={13} strokeWidth={2} aria-hidden /> Close
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </DialogRoot>
  );
}
