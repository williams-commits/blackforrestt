"use client";

import Link from "next/link";
import { MessageCircle, X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { SimpleDialog as Dialog } from "@/components/ui/Dialog";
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
  const MetaIcon = selected ? notificationMeta(selected.type).icon : null;

  return (
    <Dialog
      open={selected !== null}
      onClose={onClose}
      title={selected?.title ?? "Notification"}
      description={selected ? `${fmtDateTime(selected.createdAt)} · ${fmtAgo(selected.createdAt)}` : undefined}
      className="sm:max-w-md"
    >
      {selected && MetaIcon && (
        <div className="space-y-4 px-5 py-4">
          {actionError && <Alert tone="err">{actionError}</Alert>}
          <div className="flex items-center gap-2.5">
            <span className={`flex size-9 items-center justify-center rounded-full ${notificationTileClass(selected.type)}`}>
              <MetaIcon size={15} strokeWidth={2} aria-hidden />
            </span>
            <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${NOTIFICATION_TONE_CLASSES[notificationMeta(selected.type).tone]}`}>
              {notificationMeta(selected.type).label}
            </span>
            {!selected.readAt && <span className="text-xs font-semibold text-primary">● unread</span>}
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{selected.body}</p>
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
      )}
    </Dialog>
  );
}
