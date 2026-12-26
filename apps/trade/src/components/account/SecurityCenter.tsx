"use client";

import { Globe2, KeyRound, Laptop, LogOut, ShieldAlert, ShieldCheck, ShieldOff, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/lib/toast";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface SessionView {
  id: string;
  deviceName: string;
  browser: string;
  os: string;
  deviceType: string;
  createdAt: string;
  lastSeenAt: string;
  mfaVerifiedAt: string | null;
  current: boolean;
}

/** Compact relative-time formatter: "Active now", "5 min ago", "3 days ago". */
function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "Active now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} hr ago`;
  return `${Math.floor(diff / 86_400_000)} days ago`;
}

function BrowserIcon({ browser }: { browser: string }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-sm font-semibold text-muted-foreground">
      {browser && browser !== "Unknown" ? browser[0].toUpperCase() : <Globe2 size={16} strokeWidth={1.8} aria-hidden />}
    </span>
  );
}

export function SecurityCenter() {
  const [enabled, setEnabled] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [mfaResponse, sessionsResponse] = await Promise.all([
      fetch("/api/security/mfa"),
      fetch("/api/security/sessions"),
    ]);
    if (mfaResponse.ok) {
      const data = await mfaResponse.json() as { enabled: boolean; recoveryCodesRemaining: number };
      setEnabled(data.enabled);
      setRemaining(data.recoveryCodesRemaining);
    }
    if (sessionsResponse.ok) {
      const data = await sessionsResponse.json() as { sessions: SessionView[] };
      setSessions(data.sessions);
    }
    // Mark loaded either way so the empty state is truthful, never a flash.
    setSessionsLoaded(true);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function startEnrollment() {
    setLoading(true);
    setNotice(null);
    const response = await fetch("/api/security/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: password }),
    });
    const data = await response.json().catch(() => null) as { error?: string; secret?: string } | null;
    setLoading(false);
    if (!response.ok || !data?.secret) {
      toast.error("MFA enrollment failed", data?.error ?? "Unable to start MFA enrollment.");
      return;
    }
    setSecret(data.secret);
    setNotice("Add the secret to your authenticator, then enter its six-digit code.");
  }

  async function confirmEnrollment() {
    setLoading(true);
    const response = await fetch("/api/security/mfa", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await response.json().catch(() => null) as {
      error?: string;
      recoveryCodes?: string[];
    } | null;
    setLoading(false);
    if (!response.ok || !data?.recoveryCodes) {
      toast.error("MFA confirmation failed", data?.error ?? "MFA confirmation failed.");
      return;
    }
    setRecoveryCodes(data.recoveryCodes);
    setSecret(null);
    setNotice(null);
    setPassword("");
    setCode("");
    toast.success("MFA enabled", "Store these recovery codes now; they are shown only once.");
    await refresh();
  }

  async function revoke(sessionId: string) {
    setRevokingId(sessionId);
    const response = await fetch("/api/security/sessions", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    });
    setRevokingId(null);
    if (response.ok) toast.success("Session revoked", "That device has been signed out.");
    else toast.error("Unable to revoke session");
    await refresh();
  }

  async function revokeOthers() {
    setLoading(true);
    const response = await fetch("/api/security/sessions", { method: "POST" });
    const data = await response.json().catch(() => null) as { error?: string; revokedCount?: number } | null;
    setLoading(false);
    if (response.ok) toast.success("Sessions revoked", `${data?.revokedCount ?? 0} other device(s) signed out.`);
    else toast.error("Unable to revoke sessions", data?.error ?? "Unable to revoke other sessions.");
    await refresh();
  }

  async function disableMfa() {
    setLoading(true);
    const response = await fetch("/api/security/mfa", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: password, code }),
    });
    const data = await response.json().catch(() => null) as { error?: string } | null;
    setLoading(false);
    if (!response.ok) {
      toast.error("Unable to disable MFA", data?.error ?? "Unable to disable MFA.");
      return;
    }
    setPassword("");
    setCode("");
    setRecoveryCodes([]);
    toast.info("MFA disabled", "Other sessions were revoked.");
    await refresh();
  }

  const otherCount = sessions.filter((s) => !s.current).length;

  return (
    <Card className="gap-0 overflow-hidden rounded-xl py-0 shadow-none">
      <CardHeader className="flex flex-col gap-3 border-b border-border-soft px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
            <ShieldCheck size={17} strokeWidth={1.8} aria-hidden />
          </span>
          <div className="min-w-0">
            <CardTitle className="text-sm font-semibold">Security center</CardTitle>
            <CardDescription className="mt-1">Manage sign-in protection and review devices with account access.</CardDescription>
          </div>
        </div>
        <Badge
          variant="secondary"
          className={enabled ? "bg-(--term-success-bg) text-(--term-success-fg)" : "bg-(--term-warning-bg) text-(--term-warning-fg)"}
        >
          {enabled
            ? <><ShieldCheck aria-hidden /> MFA enabled</>
            : <><ShieldAlert aria-hidden /> MFA not enabled</>}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-6 px-4 py-4 sm:px-5 sm:py-5">
        <section aria-labelledby="security-mfa-heading" className="bevel-surface rounded-xl bg-panel p-4 sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
              <ShieldCheck size={16} strokeWidth={1.8} aria-hidden />
            </span>
            <div className="min-w-0">
              <h3 id="security-mfa-heading" className="text-sm font-semibold text-foreground">Multi-factor authentication</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {enabled
                  ? `${remaining} recovery code${remaining === 1 ? "" : "s"} remaining.`
                  : "Add an authenticator app to create a second step when you sign in."}
              </p>
            </div>
          </div>

          {!enabled && !secret && (
            <div className="mt-4 flex min-w-0 flex-col gap-2 sm:flex-row">
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Current password"
                aria-label="Current password for MFA enrollment"
                autoComplete="current-password"
                startIcon={<KeyRound size={13} strokeWidth={2} />}
                className="h-10 min-w-0 flex-1"
              />
              <Button type="button" loading={loading} onClick={() => void startEnrollment()} className="w-full sm:w-auto">
                <ShieldCheck data-icon="inline-start" aria-hidden /> Start MFA setup
              </Button>
            </div>
          )}
          {secret && (
            <div className="mt-4 space-y-3">
              <div className="rounded-lg bg-card p-3">
                <p className="text-xs font-medium text-muted-foreground">Authenticator setup key</p>
                <code className="mt-2 block break-all font-mono text-xs text-foreground">{secret}</code>
              </div>
              {notice && <p role="status" className="text-xs leading-relaxed text-muted-foreground">{notice}</p>}
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="Six-digit code"
                  aria-label="Authenticator code"
                  startIcon={<ShieldCheck size={13} strokeWidth={2} />}
                  className="h-10 min-w-0 flex-1"
                />
                <Button type="button" loading={loading} onClick={() => void confirmEnrollment()} className="w-full sm:w-auto">
                  <ShieldCheck data-icon="inline-start" aria-hidden /> Enable MFA
                </Button>
              </div>
            </div>
          )}
          {recoveryCodes.length > 0 && (
            <div className="mt-4 rounded-lg bg-(--term-success-bg) p-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={14} strokeWidth={2} aria-hidden className="text-(--term-success-fg)" />
                <p className="text-xs font-semibold text-(--term-success-fg)">Save your recovery codes</p>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-(--term-success-fg)">
                Store these somewhere safe. They are shown only once.
              </p>
              <ul className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
                {recoveryCodes.map((recoveryCode) => (
                  <li key={recoveryCode} className="rounded-md bg-card px-2 py-1.5 text-center text-foreground">
                    {recoveryCode}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {enabled && (
            <div className="mt-4 space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                Disabling MFA requires your password and an authenticator or recovery code.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Current password"
                  autoComplete="current-password"
                  aria-label="Current password for disabling MFA"
                  startIcon={<KeyRound size={13} strokeWidth={2} />}
                  className="h-10"
                />
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="Authenticator or recovery code"
                  autoComplete="one-time-code"
                  aria-label="MFA code for disabling MFA"
                  startIcon={<ShieldCheck size={13} strokeWidth={2} />}
                  className="h-10"
                />
              </div>
              <Button type="button" variant="outline" loading={loading} onClick={() => void disableMfa()}>
                <ShieldOff data-icon="inline-start" aria-hidden /> Disable MFA
              </Button>
            </div>
          )}
        </section>

        {/* ── Active sessions ── */}
        <section aria-labelledby="security-sessions-heading" className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                <Laptop size={16} strokeWidth={1.8} aria-hidden />
              </span>
              <div className="min-w-0">
                <h3 id="security-sessions-heading" className="text-sm font-semibold text-foreground">Active sessions</h3>
                <p className="mt-1 text-xs text-muted-foreground">Review devices currently signed in to your account.</p>
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Badge variant="secondary" className="self-start tabular-nums">{sessions.length} active</Badge>
              {otherCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  loading={loading}
                  onClick={() => void revokeOthers()}
                  className="w-full sm:w-auto"
                >
                  <LogOut data-icon="inline-start" aria-hidden /> Sign out all others ({otherCount})
                </Button>
              )}
            </div>
          </div>

          {!sessionsLoaded ? (
            <div className="grid gap-2 md:grid-cols-2" role="status" aria-label="Loading sessions">
              {[0, 1].map((i) => (
                <div key={i} className="bevel-surface flex items-center gap-3 rounded-xl bg-panel p-3">
                  <Skeleton className="size-9 rounded-lg" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-3.5 w-40 max-w-full" />
                    <Skeleton className="h-2.5 w-24 max-w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <div className="bevel-surface rounded-xl bg-panel px-4 py-6 text-center">
              <p className="text-xs text-muted-foreground">No active sessions found.</p>
            </div>
          ) : (
            <ul className="grid min-w-0 gap-2 md:grid-cols-2">
              {sessions.map((session) => (
                <li
                  key={session.id}
                  className={`bevel-surface flex min-w-0 items-center gap-3 rounded-xl p-3 transition-colors ${
                    session.current
                      ? "bg-primary/10"
                      : "bg-panel hover:bg-panel-2"
                  }`}
                >
                  <BrowserIcon browser={session.browser} />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium text-foreground">
                        {session.browser === "Unknown" && session.os === "Unknown"
                          ? session.deviceName
                          : `${session.browser} on ${session.os}`}
                      </span>
                      {session.current && (
                        <Badge variant="secondary" className="shrink-0 bg-primary/10 text-primary">This device</Badge>
                      )}
                      {session.mfaVerifiedAt && !session.current && (
                        <Badge variant="secondary" className="shrink-0 bg-(--term-success-bg) text-(--term-success-fg)">MFA verified</Badge>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{formatRelative(session.lastSeenAt)}</span>
                      <span className="text-border">·</span>
                      <span className="capitalize">{session.deviceType}</span>
                    </div>
                  </div>

                  {!session.current && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void revoke(session.id)}
                      loading={revokingId === session.id}
                      loadingLabel="Revoking…"
                      className="shrink-0 text-muted-foreground hover:bg-down/10 hover:text-down"
                    >
                      <X data-icon="inline-start" aria-hidden /> Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
