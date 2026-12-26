"use client";

import { BadgeCheck, Building2, Check, ClipboardCheck, User, IdCard, Circle, FileText, Globe, Hash, MapPin, UserRound } from "lucide-react";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { KycDocuments } from "@/components/account/KycDocuments";
import { ADDRESS_DOCUMENT_TYPES, IDENTITY_DOCUMENT_TYPES } from "@/lib/kyc";
import { Input, DateInput } from "@/components/ui/Input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert } from "@/components/ui/Alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

interface Kyc {
  status: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
  firstName: string | null;
  lastName: string | null;
  docType: string | null;
  note: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
}

interface Props {
  kyc: Kyc | null;
  checklist: {
    cleanDocuments: number;
    cleanIdentityDocuments: number;
    cleanAddressDocuments: number;
    pendingDocuments: number;
    blockedDocuments: number;
  };
  onSubmitted: () => void;
}

function dateYearsAgo(years: number): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

/** Curated country list for KYC — keeps compliance data clean vs free text. */
const KYC_COUNTRIES = [
  "Argentina", "Australia", "Austria", "Belgium", "Brazil", "Canada", "Chile", "China", "Colombia",
  "Czech Republic", "Denmark", "Estonia", "Finland", "France", "Germany", "Greece", "Hong Kong",
  "Hungary", "Iceland", "India", "Indonesia", "Ireland", "Israel", "Italy", "Japan", "Kenya",
  "Latvia", "Liechtenstein", "Lithuania", "Luxembourg", "Malaysia", "Malta", "Mexico", "Monaco",
  "Netherlands", "New Zealand", "Nigeria", "Norway", "Pakistan", "Philippines", "Poland", "Portugal",
  "Qatar", "Romania", "Saudi Arabia", "Singapore", "Slovakia", "Slovenia", "South Africa",
  "South Korea", "Spain", "Sweden", "Switzerland", "Thailand", "Turkey", "Ukraine",
  "United Arab Emirates", "United Kingdom", "United States", "Vietnam",
].sort();

async function responseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Submission failed with status ${response.status}.`;
  } catch {
    return `Submission failed with status ${response.status}.`;
  }
}

/** KYC submission form and compliance review status. */
export function VerificationTab({ kyc, checklist, onSubmitted }: Props) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = kyc?.status ?? "NOT_SUBMITTED";
  const hasSubmittedSummary = (status === "PENDING" || status === "APPROVED") && kyc !== null;
  const docTypeId = useId();

  // "No scan issues" only counts as progress once documents actually exist —
  // an empty account has zero pending/blocked, which must not read as 20% done.
  const hasDocuments =
    checklist.cleanDocuments > 0 || checklist.pendingDocuments > 0 || checklist.blockedDocuments > 0;
  const noScanIssues = hasDocuments && checklist.pendingDocuments === 0 && checklist.blockedDocuments === 0;

  const steps = [
    status !== "NOT_SUBMITTED",
    checklist.cleanIdentityDocuments > 0,
    checklist.cleanAddressDocuments > 0,
    noScanIssues,
    status === "APPROVED",
  ];
  const progress = Math.round((steps.filter(Boolean).length / steps.length) * 100);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    const body = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      const response = await fetch("/api/kyc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(await responseError(response));
        return;
      }
      router.refresh();
      onSubmitted();
    } catch {
      setError("Network error while submitting verification.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <StatusBanner status={status} kyc={kyc} />

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Main column — the current action: submit (or re-submit) for
            unverified accounts; the submitted identity summary otherwise. */}
        <div className="min-w-0 space-y-4">
          {status === "NOT_SUBMITTED" || status === "REJECTED" ? (
        <Card className="min-w-0 gap-0 rounded-lg py-0 shadow-none">
          <CardHeader className="border-b border-border-soft px-4 py-3 sm:px-5">
            <CardTitle className="flex items-center gap-2">
              <BadgeCheck size={16} strokeWidth={1.8} aria-hidden className="text-brand" />
              {status === "REJECTED" ? "Re-submit verification" : "Verify your identity"}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 py-4 sm:px-5">
            <form onSubmit={submit} className="space-y-4">
              {status === "REJECTED" && kyc?.note ? (
                <Alert tone="err">Previous submission rejected: {kyc.note}</Alert>
              ) : null}

              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="First name" name="firstName" placeholder="e.g. Alex" icon={<UserRound size={13} strokeWidth={2} />} defaultValue={kyc?.firstName ?? ""} required maxLength={100} />
                <Field label="Last name" name="lastName" placeholder="e.g. Mercer" icon={<UserRound size={13} strokeWidth={2} />} defaultValue={kyc?.lastName ?? ""} required maxLength={100} />
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label="Date of birth"
                  name="dob"
                  type="date"
                  required
                  min={dateYearsAgo(120)}
                  max={dateYearsAgo(18)}
                />
                <div className="min-w-0">
                  <Label htmlFor="country-field" className="text-xs font-medium text-muted-foreground">Country</Label>
                  <Select name="country" defaultValue="">
                    <SelectTrigger id="country-field" className="h-10 w-full" startIcon={<Globe size={13} strokeWidth={2} aria-hidden />}>
                      <SelectValue placeholder="Select country" />
                    </SelectTrigger>
                    <SelectContent>
                      {KYC_COUNTRIES.map((country) => (
                        <SelectItem key={country} value={country}>{country}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Field label="Address" name="address" placeholder="Street and number" icon={<MapPin size={13} strokeWidth={2} />} required maxLength={200} />
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="City" name="city" placeholder="e.g. London" icon={<Building2 size={13} strokeWidth={2} />} required maxLength={100} />
                <Field label="Postal code" name="postalCode" placeholder="e.g. EC1A 1BB" icon={<Hash size={13} strokeWidth={2} />} maxLength={32} />
              </div>

                <div className="min-w-0">
                  <Label htmlFor={docTypeId} className="text-xs font-medium text-muted-foreground">
                    Document type
                  </Label>
                  <Select name="docType" required defaultValue={kyc?.docType ?? "PASSPORT"}>
                    <SelectTrigger id={docTypeId} className="h-10 w-full" startIcon={<FileText size={13} strokeWidth={2} aria-hidden />}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectLabel>Identity</SelectLabel>
                        {IDENTITY_DOCUMENT_TYPES.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                      </SelectGroup>
                      <SelectGroup>
                        <SelectLabel>Proof of address</SelectLabel>
                        {ADDRESS_DOCUMENT_TYPES.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-xs text-muted-foreground">The selected type must show as Verified above before submission.</p>
                </div>

              {error ? (
                <Alert tone="err">{error}</Alert>
              ) : null}

              <Button
                type="submit"
                variant="default"
                loading={submitting}
                loadingLabel="Submitting verification"
              >
                <BadgeCheck size={13} strokeWidth={2} aria-hidden /> Submit for verification
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

          {status === "PENDING" && kyc && (
            <Card className={`min-w-0 gap-0 rounded-lg py-0 shadow-none ${hasSubmittedSummary ? "lg:h-full" : ""}`}>
              <CardHeader className="border-b border-border-soft px-4 py-3 sm:px-5">
                <CardTitle className="flex items-center gap-2">
                  <FileText size={16} strokeWidth={1.8} aria-hidden className="text-muted-foreground" />
                  Submitted details
                </CardTitle>
                <CardDescription>Under compliance review — this is what we received.</CardDescription>
              </CardHeader>
              <CardContent className={`px-4 py-3 sm:px-5 ${hasSubmittedSummary ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
                <dl className={`text-sm ${hasSubmittedSummary ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<User size={14} strokeWidth={1.75} aria-hidden />} label="Name" value={[kyc.firstName, kyc.lastName].filter(Boolean).join(" ")} />
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<IdCard size={14} strokeWidth={1.75} aria-hidden />} label="Document type" value={kyc.docType ?? "—"} />
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<Check size={14} strokeWidth={1.75} aria-hidden />} label="Submitted" value={kyc.submittedAt ? new Date(kyc.submittedAt).toLocaleString("en-US") : "—"} />
                </dl>
              </CardContent>
            </Card>
          )}

          {status === "APPROVED" && kyc && (
            <Card className={`min-w-0 gap-0 rounded-lg py-0 shadow-none ${hasSubmittedSummary ? "lg:h-full" : ""}`}>
              <CardHeader className="border-b border-border-soft px-4 py-3 sm:px-5">
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                    <BadgeCheck size={16} strokeWidth={1.8} aria-hidden className="text-up" />
                  </span>
                  Verified identity
                </CardTitle>
                <CardDescription>Your compliance record on file.</CardDescription>
              </CardHeader>
              <CardContent className={`px-4 py-3 sm:px-5 ${hasSubmittedSummary ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
                <dl className={`text-sm ${hasSubmittedSummary ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<User size={14} strokeWidth={1.75} aria-hidden />} label="Name" value={[kyc.firstName, kyc.lastName].filter(Boolean).join(" ")} />
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<IdCard size={14} strokeWidth={1.75} aria-hidden />} label="Document type" value={kyc.docType ?? "—"} />
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<Check size={14} strokeWidth={1.75} aria-hidden />} label="Submitted" value={kyc.submittedAt ? new Date(kyc.submittedAt).toLocaleDateString("en-US") : "—"} />
                  <SummaryRow className={hasSubmittedSummary ? "lg:flex-1" : ""} icon={<BadgeCheck size={14} strokeWidth={1.75} aria-hidden />} label="Approved" value={kyc.reviewedAt ? new Date(kyc.reviewedAt).toLocaleDateString("en-US") : "—"} />
                </dl>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Aside — verification progress; sticky on desktop so it stays
            visible while the (long) form or summary scrolls. */}
        <aside className={hasSubmittedSummary ? "lg:self-stretch" : "lg:sticky lg:top-20 lg:self-start"}>
          <Card className={`gap-0 rounded-lg py-0 shadow-none ${hasSubmittedSummary ? "lg:h-full" : ""}`}>
            <CardHeader className="border-b border-border-soft px-4 py-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle id="verification-checklist-heading" className="flex items-center gap-2">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                      <ClipboardCheck size={16} strokeWidth={1.8} aria-hidden />
                    </span>
                    Verification checklist
                  </CardTitle>
                  <CardDescription className="mt-1">Required steps for verification.</CardDescription>
                </div>
                <span className="shrink-0 pt-1 text-xs font-semibold tnum text-muted-foreground">{progress}% complete</span>
              </div>
            </CardHeader>
            <CardContent className={`px-4 py-4 sm:px-5 ${hasSubmittedSummary ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Verification progress">
                <div className={`h-full rounded-full transition-all ${progress === 100 ? "bg-up" : "bg-brand"}`} style={{ width: `${progress}%` }} />
              </div>
              <ol className={`mt-3 divide-y divide-border-soft ${hasSubmittedSummary ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
                <ChecklistItem fill={hasSubmittedSummary} complete={status !== "NOT_SUBMITTED"} label="Identity and address details submitted" />
                <ChecklistItem fill={hasSubmittedSummary} complete={checklist.cleanIdentityDocuments > 0} label={`Identity document verified (${checklist.cleanIdentityDocuments})`} />
                <ChecklistItem fill={hasSubmittedSummary} complete={checklist.cleanAddressDocuments > 0} label={`Proof of address verified (${checklist.cleanAddressDocuments})`} />
                <ChecklistItem fill={hasSubmittedSummary} complete={noScanIssues} label={hasDocuments ? "No document scan issues outstanding" : "Upload documents for scanning"} />
                <ChecklistItem fill={hasSubmittedSummary} complete={status === "APPROVED"} label="Compliance review approved" />
              </ol>
            </CardContent>
          </Card>
        </aside>
      </div>

      <KycDocuments />
    </div>
  );
}

function SummaryRow({ label, value, icon, className = "" }: {
  label: string;
  value: string;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border-soft py-2.5 last:border-0 ${className}`}>
      <dt className="flex items-center gap-2 text-muted-foreground">{icon} {label}</dt>
      <dd className="font-medium tabular-nums">{value || "—"}</dd>
    </div>
  );
}

function ChecklistItem({ complete, label, fill = false }: { complete: boolean; label: string; fill?: boolean }) {
  return (
    <li className={`flex items-start gap-2.5 border-b border-border-soft py-2.5 last:border-0 ${fill ? "lg:flex-1 lg:items-center" : ""}`}>
      <span aria-hidden="true" className={`mt-0.5 flex size-4 shrink-0 items-center justify-center ${fill ? "lg:mt-0" : ""} ${complete ? "text-up" : "text-muted-foreground"}`}>
        {complete ? <Check size={14} strokeWidth={2.5} /> : <Circle size={12} strokeWidth={2} />}
      </span>
      <span className={`min-w-0 flex-1 text-sm ${complete ? "font-medium text-foreground" : "text-muted-foreground"}`}>{label}</span>
      <span className={`shrink-0 text-[10px] font-medium uppercase tracking-wide ${complete ? "text-up" : "text-muted-foreground"}`}>{complete ? "Complete" : "Pending"}</span>
      <span className="sr-only">{complete ? "Complete" : "Incomplete"}</span>
    </li>
  );
}

function StatusBanner({ status, kyc }: { status: Kyc["status"]; kyc: Kyc | null }) {
  const content = {
    APPROVED: {
      title: "Identity verified",
      description: `${kyc?.reviewedAt ? `Approved ${new Date(kyc.reviewedAt).toLocaleDateString("en-US")}. ` : ""}Your account is verified.`,
      tone: "text-up",
      Icon: BadgeCheck,
    },
    PENDING: {
      title: "Verification under review",
      description: `${kyc?.submittedAt ? `Submitted ${new Date(kyc.submittedAt).toLocaleDateString("en-US")}. ` : ""}You will be notified after review.`,
      tone: "text-brand",
      Icon: FileText,
    },
    REJECTED: {
      title: "Verification rejected",
      description: "Review the compliance note and submit corrected details.",
      tone: "text-down",
      Icon: ClipboardCheck,
    },
    NOT_SUBMITTED: {
      title: "Not verified",
      description: "Complete identity verification before production withdrawals.",
      tone: "text-muted-foreground",
      Icon: Circle,
    },
  }[status];
  const Icon = content.Icon;

  return (
    <div role="status" className={`flex items-start gap-3 border-l-2 border-current px-3 py-2.5 ${content.tone}`}>
      <Icon size={17} strokeWidth={1.9} aria-hidden className={`mt-0.5 shrink-0 ${content.tone}`} />
      <div className="min-w-0">
        <p className={`text-sm font-semibold ${content.tone}`}>{content.title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{content.description}</p>
      </div>
    </div>
  );
}

function Field({
  label,
  name,
  type = "text",
  placeholder,
  icon,
  defaultValue,
  required,
  min,
  max,
  maxLength,
}: {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  icon?: React.ReactNode;
  defaultValue?: string;
  required?: boolean;
  min?: string;
  max?: string;
  maxLength?: number;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      {type === "date" ? (
      <DateInput
        id={id}
        name={name}
        placeholder={placeholder}
        defaultValue={defaultValue}
        required={required}
        min={min}
        max={max}
        maxLength={maxLength}
        className="h-10 w-full min-w-0"
      />
      ) : (
      <Input
        id={id}
        type={type}
        name={name}
        placeholder={placeholder}
        startIcon={icon}
        defaultValue={defaultValue}
        required={required}
        min={min}
        max={max}
        maxLength={maxLength}
        className="h-10 placeholder:text-muted-foreground"
      />
      )}
    </div>
  );
}
