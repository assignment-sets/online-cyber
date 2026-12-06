import { DownloadIcon, FileTextIcon, UploadIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatBytes, type RequestFileWithUrl } from "./admin-types";

interface RequestFileListProps {
  files: RequestFileWithUrl[];
  kind: "input" | "deliverable";
  emptyMessage: string;
}

function formatShortFileType(mimeType: string, filename: string): string {
  const lower = mimeType.toLowerCase();
  if (lower === "application/pdf") return "PDF";
  if (lower === "image/jpeg" || lower === "image/jpg") return "JPG";
  if (lower === "image/png") return "PNG";
  if (lower === "image/webp") return "WEBP";
  if (lower.includes("wordprocessingml") || lower === "application/msword") {
    return "DOC";
  }
  if (lower.includes("spreadsheetml") || lower === "application/vnd.ms-excel") {
    return "XLS";
  }
  if (lower === "text/plain") return "TXT";
  const ext = filename.split(".").pop();
  if (ext && ext.length <= 5 && ext !== filename) {
    return ext.toUpperCase();
  }
  return mimeType;
}

/**
 * Reusable file list for customer input uploads and staff finished deliverables.
 */
export function RequestFileList({
  files,
  kind,
  emptyMessage,
}: RequestFileListProps) {
  if (files.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">{emptyMessage}</p>
    );
  }

  const isDeliverable = kind === "deliverable";

  return (
    <div className="flex flex-col gap-1.5">
      {files.map((file) => {
        const typeLabel = formatShortFileType(
          file.mime_type,
          file.original_filename
        );
        const metaText = `${typeLabel} · ${formatBytes(file.size_bytes)}`;

        return (
          <div
            key={file.id}
            className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-card/60 px-3 py-2.5 transition-colors hover:bg-muted/35"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-md",
                  isDeliverable
                    ? "bg-success/10 text-success"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {isDeliverable ? (
                  <UploadIcon className="size-4" aria-hidden="true" />
                ) : (
                  <FileTextIcon className="size-4" aria-hidden="true" />
                )}
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <div
                  className="truncate text-sm font-medium text-foreground"
                  title={file.original_filename}
                >
                  {file.original_filename}
                </div>
                <div className="truncate text-xs text-muted-foreground tabular-nums">
                  {metaText}
                </div>
              </div>
            </div>

            {file.downloadUrl ? (
              <Button
                variant="outline"
                size="xs"
                className="shrink-0"
                render={
                  <a
                    href={file.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Download ${file.original_filename}`}
                  />
                }
                nativeButton={false}
              >
                <DownloadIcon data-icon="inline-start" aria-hidden="true" />
                Download
              </Button>
            ) : (
              <Badge
                variant="warning"
                title="Purged after retention window"
                className="shrink-0"
              >
                Purged
              </Badge>
            )}
          </div>
        );
      })}
    </div>
  );
}
