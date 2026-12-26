"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { SimpleDialog as Dialog } from "@/components/ui/Dialog";
import { toast } from "@/lib/toast";
import {
  ADDRESS_DOCUMENT_TYPES,
  IDENTITY_DOCUMENT_TYPES,
  KYC_DOCUMENT_TYPES,
  kycDocumentLabel,
  type KycDocumentType,
} from "@/lib/kyc";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert } from "@/components/ui/Alert";
import { Label } from "@/components/ui/label";
import { KycDocumentDropzone, formatKycFileSize } from "@/components/account/KycDocumentDropzone";
import { BookUser, Car, CreditCard, FileText, IdCard, Landmark, Mail, ScrollText, ShieldCheck, Upload, X, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Document-type identity — one icon per KYC document kind. */
const DOCUMENT_ICONS: Record<string, LucideIcon> = {
  PASSPORT: BookUser,
  ID_CARD: IdCard,
  DRIVING_LICENSE: Car,
  PROOF_OF_ADDRESS: FileText,
  UTILITY_BILL: ScrollText,
  BANK_STATEMENT: Landmark,
  GOVERNMENT_LETTER: Mail,
  TENANCY_AGREEMENT: CreditCard,
};
function documentIcon(value: string): LucideIcon {
  return DOCUMENT_ICONS[value] ?? FileText;
}

interface DocumentView {
  id: string;
  docType: string;
  status: string;
  version: number;
  sha256: string;
  sizeBytes: number;
  detectedMime: string | null;
  declaredMime: string;
  uploadedAt: string;
  finalizedAt: string | null;
}

const MAX_BYTES = Number(process.env.NEXT_PUBLIC_KYC_MAX_BYTES ?? 10_485_760);

function statusLabel(status: string): string {
  if (status === "CLEAN") return "Verified";
  if (status === "PENDING_SCAN") return "Awaiting verification";
  if (status === "BLOCKED") return "Rejected";
  if (status === "QUARANTINED") return "Quarantined";
  return status;
}

/** Secure KYC document upload and verification workflow. */
export function KycDocuments() {
  const selectId = useId();
  const fileId = useId();
  const [selectedType, setSelectedType] = useState<KycDocumentType>("PASSPORT");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  const queryClient = useQueryClient();
  // Server state via react-query; uploads/deletes invalidate.
  const { data, error: queryError } = useQuery({
    queryKey: ["account-kyc-documents"],
    queryFn: async () => {
      const response = await fetch("/api/kyc/documents", { cache: "no-store" });
      const payload = (await response.json().catch(() => null)) as { documents?: DocumentView[]; error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Could not load documents.");
      return payload?.documents ?? [];
    },
    staleTime: 60_000,
  });
  const documents = useMemo(() => data ?? [], [data]);
  const refresh = useCallback(
    async () => { await queryClient.invalidateQueries({ queryKey: ["account-kyc-documents"] }); },
    [queryClient],
  );

  const latestByType = useMemo(() => {
    const map = new Map<string, DocumentView>();
    for (const document of documents) if (!map.has(document.docType)) map.set(document.docType, document);
    return map;
  }, [documents]);

  function validateFile(file: File): string | null {
    // Accept by extension OR browser MIME: the server verifies the actual
    // magic bytes, and file.type comes from OS registry mappings that often
    // report exotic types for .jpeg files (while .jpg reports image/jpeg).
    const allowedMime = new Set(["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "application/pdf"]);
    const allowedExtension = /\.(jpe?g|png|pdf)$/i.test(file.name);
    if (!allowedMime.has(file.type) && !allowedExtension) {
      return "Only JPEG, PNG, and PDF documents are accepted.";
    }
    if (file.size <= 0 || file.size > MAX_BYTES) return `Document must be between 1 byte and ${formatKycFileSize(MAX_BYTES)}.`;
    return null;
  }

  async function upload(): Promise<void> {
    if (!selectedFile || loading) {
      setError("Choose a document file before uploading.");
      return;
    }
    const validationError = validateFile(selectedFile);
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("docType", selectedType);
      form.set("file", selectedFile);
      const uploadResponse = await fetch("/api/kyc/documents/upload", { method: "POST", body: form });
      const uploadData = (await uploadResponse.json().catch(() => null)) as { error?: string; documentId?: string } | null;
      if (!uploadResponse.ok || !uploadData?.documentId) {
        throw new Error(uploadData?.error ?? "Document upload failed.");
      }

      setBusyDocId(uploadData.documentId);
      const finalizeResponse = await fetch(`/api/kyc/documents/${uploadData.documentId}/finalize`, { method: "POST" });
      const finalizeData = (await finalizeResponse.json().catch(() => null)) as { error?: string; status?: string } | null;
      if (!finalizeResponse.ok) throw new Error(finalizeData?.error ?? "Document verification failed.");
      if (finalizeData?.status === "BLOCKED" || finalizeData?.status === "QUARANTINED") {
        throw new Error("Document was rejected by malware scanning. Upload a clean file.");
      }

      setSelectedFile(null);
      setUploadOpen(false);
      toast.success("Document verified", `${kycDocumentLabel(selectedType)} uploaded and verified.`);
      await refresh();
    } catch (cause) {
      toast.error("Upload failed", cause instanceof Error ? cause.message : "Document upload failed.");
    } finally {
      setBusyDocId(null);
      setLoading(false);
    }
  }

  async function cancel(docId: string): Promise<void> {
    setBusyDocId(docId);
    setError(null);
    try {
      const response = await fetch(`/api/kyc/documents/${docId}`, { method: "DELETE" });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? "Could not cancel document.");
      toast.info("Document cancelled", "Pending document cancelled.");
      await refresh();
    } catch (cause) {
      toast.error("Cancel failed", cause instanceof Error ? cause.message : "Could not cancel document.");
    } finally {
      setBusyDocId(null);
    }
  }

  function selectFile(file: File | null): void {
    setSelectedFile(file);
    setError(file ? validateFile(file) : null);
  }

  return (
    <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 border-b border-border-soft px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
              <FileText size={16} strokeWidth={1.8} aria-hidden />
            </span>
            Identity documents
          </CardTitle>
          <CardDescription className="mt-1">
            Upload clear identity documents.
          </CardDescription>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setError(selectedFile ? validateFile(selectedFile) : null);
            setUploadOpen(true);
          }}
        >
          <Upload data-icon="inline-start" aria-hidden />
          Add document
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4 py-3 sm:px-5">
        {queryError instanceof Error && <Alert tone="err">{queryError.message}</Alert>}
        <div className="grid gap-x-8 sm:grid-cols-2">
          {KYC_DOCUMENT_TYPES.map((type) => {
            const latest = latestByType.get(type.value);
            return (
              <article key={type.value} className="flex min-w-0 items-center justify-between gap-3 border-b border-border-soft py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  {(() => { const Icon = documentIcon(type.value); return <Icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-muted-foreground" />; })()}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{type.label}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {latest ? `${statusLabel(latest.status)} · ${formatKycFileSize(latest.sizeBytes)}${latest.sha256 ? ` · ${latest.sha256.slice(0, 10)}…` : ""}` : "Not uploaded"}
                    </div>
                  </div>
                </div>
                {latest?.status === "PENDING_SCAN" && (
                  <Button type="button" size="sm" variant="outline" loading={busyDocId === latest.id} onClick={() => void cancel(latest.id)}><X data-icon="inline-start" aria-hidden /> Cancel</Button>
                )}
              </article>
            );
          })}
        </div>
      </CardContent>
      <Dialog
        open={uploadOpen}
        onClose={() => {
          if (!loading) setUploadOpen(false);
        }}
        icon={<Upload size={15} strokeWidth={1.8} aria-hidden />}
        title="Upload verification document"
        description="Choose a document type, then drop a file or browse your device."
        className="sm:max-w-xl"
      >
        <div className="flex flex-col gap-4 px-4 pb-4 sm:px-5 sm:pb-5">
          <div className="min-w-0">
            <Label htmlFor={selectId} className="text-xs font-medium text-muted-foreground">Document type</Label>
            <Select value={selectedType} onValueChange={(value) => setSelectedType(value as KycDocumentType)} disabled={loading}>
              <SelectTrigger id={selectId} className="h-10 w-full" startIcon={<FileText size={13} strokeWidth={2} aria-hidden />}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Identity</SelectLabel>
                  {IDENTITY_DOCUMENT_TYPES.map((item) => {
                    const Icon = documentIcon(item.value);
                    return <SelectItem key={item.value} value={item.value}><span className="flex items-center gap-2"><Icon size={14} strokeWidth={1.75} aria-hidden className="text-muted-foreground" />{item.label}</span></SelectItem>;
                  })}
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>Proof of address</SelectLabel>
                  {ADDRESS_DOCUMENT_TYPES.map((item) => {
                    const Icon = documentIcon(item.value);
                    return <SelectItem key={item.value} value={item.value}><span className="flex items-center gap-2"><Icon size={14} strokeWidth={1.75} aria-hidden className="text-muted-foreground" />{item.label}</span></SelectItem>;
                  })}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <KycDocumentDropzone
            id={fileId}
            file={selectedFile}
            maxBytes={MAX_BYTES}
            disabled={loading}
            onFileChange={selectFile}
          />
          {error && <Alert tone="err">{error}</Alert>}
          <p className="flex items-start gap-2 border-t border-border-soft pt-3 text-xs leading-relaxed text-muted-foreground">
            <ShieldCheck size={14} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0 text-brand" />
            Your document is scanned for malware before verification and stored privately.
          </p>
          <div className="flex flex-col-reverse gap-2 border-t border-border-soft pt-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" disabled={loading} onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="button" loading={loading} loadingLabel="Uploading" onClick={() => void upload()}>
              <Upload data-icon="inline-start" aria-hidden />
              Upload and verify
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}
