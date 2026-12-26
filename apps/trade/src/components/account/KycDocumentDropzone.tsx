"use client";

import { useState, type DragEvent } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

interface Props {
  id: string;
  file: File | null;
  maxBytes: number;
  disabled?: boolean;
  onFileChange: (file: File | null) => void;
}

export function formatKycFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function KycDocumentDropzone({ id, file, maxBytes, disabled = false, onFileChange }: Props) {
  const [dragDepth, setDragDepth] = useState(0);
  const dragging = dragDepth > 0;

  function handleDragEnter(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    if (disabled || !Array.from(event.dataTransfer.types).includes("Files")) return;
    setDragDepth((depth) => depth + 1);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    if (disabled) return;
    setDragDepth((depth) => Math.max(0, depth - 1));
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragDepth(0);
    if (disabled) return;
    const droppedFile = event.dataTransfer.files.item(0);
    if (droppedFile) onFileChange(droppedFile);
  }

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "relative rounded-lg border border-dashed transition-colors",
        dragging ? "border-brand bg-brand/5" : "border-border-soft bg-muted/20",
        disabled && "pointer-events-none opacity-60",
      )}
    >
      <input
        id={id}
        type="file"
        accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
        disabled={disabled}
        className="peer sr-only"
        onChange={(event) => {
          const selectedFile = event.currentTarget.files?.item(0) ?? null;
          event.currentTarget.value = "";
          if (selectedFile) onFileChange(selectedFile);
        }}
      />
      <label
        htmlFor={id}
        className={cn(
          "flex min-h-44 cursor-pointer flex-col items-center justify-center gap-3 rounded-lg px-5 py-6 text-center outline-none transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50",
          file && "items-stretch pr-14 text-left",
          disabled && "cursor-not-allowed",
        )}
      >
        {file ? (
          <>
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <FileText size={18} strokeWidth={1.8} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{file.name}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{formatKycFileSize(file.size)}</span>
              </span>
            </div>
            <span className="text-xs text-muted-foreground">Drop a replacement or click to choose another file.</span>
          </>
        ) : (
          <>
            <span className="flex size-11 items-center justify-center rounded-full border border-border-soft bg-background text-brand">
              <Upload size={19} strokeWidth={1.8} aria-hidden />
            </span>
            <span>
              <span className="block text-sm font-semibold">Drop your document here</span>
              <span className="mt-1 block text-xs text-muted-foreground">or click to browse your device</span>
            </span>
            <span className="text-xs text-muted-foreground">
              JPG, PNG, or PDF · up to {formatKycFileSize(maxBytes)}
            </span>
          </>
        )}
      </label>
      {file && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Remove selected file"
          disabled={disabled}
          onClick={() => onFileChange(null)}
          className="absolute right-2 top-2"
        >
          <X data-icon="inline-start" aria-hidden />
        </Button>
      )}
    </div>
  );
}
