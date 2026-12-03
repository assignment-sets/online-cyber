"use client";

import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CopyIcon,
  DownloadIcon,
  PlusIcon,
  UploadIcon,
  Wand2Icon,
} from "lucide-react";
import { toast } from "sonner";
import {
  formatServiceDslJson,
  type ServiceDslDiagnostic,
  type ServiceDslDocument,
} from "@/lib/domain/service-dsl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SERVICE_DSL_SNIPPETS } from "./service-dsl-snippets";

interface ServiceDslEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  diagnostics: ServiceDslDiagnostic[];
  canonicalDoc: ServiceDslDocument;
  isValid: boolean;
  onInsertSnippet: (nextDoc: ServiceDslDocument) => void;
  onFormat: () => void;
  onDiscardInvalid?: () => void;
  hasUnsyncedInvalidChanges?: boolean;
}

const editorTheme = EditorView.theme({
  "&": {
    fontSize: "13px",
    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    height: "420px",
  },
  ".cm-scroller": {
    overflow: "auto",
  },
  ".cm-content": {
    padding: "10px 0",
    caretColor: "var(--foreground)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in oklab, var(--muted) 45%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--muted)",
    color: "var(--foreground)",
  },
  "&.cm-focused": {
    outline: "none",
  },
});

function toCmDiagnostics(
  view: EditorView,
  diagnostics: ServiceDslDiagnostic[]
): Diagnostic[] {
  const doc = view.state.doc;
  return diagnostics.map((d) => {
    const lineNum = Math.min(Math.max(d.line ?? 1, 1), doc.lines);
    const line = doc.line(lineNum);
    const colOffset = Math.max((d.column ?? 1) - 1, 0);
    const from = Math.min(line.from + colOffset, line.to);
    const to = Math.min(Math.max(from + 1, line.to), doc.length);
    return {
      from,
      to,
      severity: "error",
      source: d.code,
      message: `${d.path}: ${d.message}`,
    };
  });
}

/**
 * CodeMirror 6 JSON editor for the Service Schema DSL with live diagnostics,
 * snippet insertion, formatting, copy, and import/export.
 */
export function ServiceDslEditor({
  value,
  onChange,
  diagnostics,
  canonicalDoc,
  isValid,
  onInsertSnippet,
  onFormat,
  onDiscardInvalid,
  hasUnsyncedInvalidChanges,
}: ServiceDslEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const diagnosticsRef = useRef<ServiceDslDiagnostic[]>(diagnostics);
  const onChangeRef = useRef(onChange);
  const lastExternalValueRef = useRef(value);

  useEffect(() => {
    diagnosticsRef.current = diagnostics;
  }, [diagnostics]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        json(),
        lintGutter(),
        linter((view) => toCmDiagnostics(view, diagnosticsRef.current), {
          delay: 150,
        }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap]),
        editorTheme,
        EditorView.contentAttributes.of({
          "aria-label": "Service Schema DSL JSON Editor",
          spellcheck: "false",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextText = update.state.doc.toString();
            lastExternalValueRef.current = nextText;
            onChangeRef.current(nextText);
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: host,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Initialize editor once on mount; external value sync handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external programmatic updates (Visual edits, Format, Snippet, Import) into CodeMirror
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    if (value !== currentText) {
      lastExternalValueRef.current = value;
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: value },
      });
    }
  }, [value]);

  function jumpToDiagnostic(diag: ServiceDslDiagnostic) {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc;
    const lineNum = Math.min(Math.max(diag.line ?? 1, 1), doc.lines);
    const line = doc.line(lineNum);
    const colOffset = Math.max((diag.column ?? 1) - 1, 0);
    const pos = Math.min(line.from + colOffset, line.to);
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    view.focus();
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Service DSL JSON copied to clipboard.");
    } catch {
      toast.error("Unable to copy to clipboard.");
    }
  }

  function handleDownload() {
    const blob = new Blob([value], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "service-schema-dsl.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function handleFileImport(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 100 * 1024) {
      toast.error("Imported JSON file exceeds 100 KB limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange(reader.result);
        toast.success(`Loaded "${file.name}" into JSON editor.`);
      }
    };
    reader.readAsText(file);
  }

  const snippetItems = [
    { label: "Insert snippet…", value: null },
    ...SERVICE_DSL_SNIPPETS.map((s) => ({
      label: s.label,
      value: s.id,
    })),
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {isValid ? (
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2Icon aria-hidden="true" />
              Valid · {canonicalDoc.sections.length} section
              {canonicalDoc.sections.length === 1 ? "" : "s"} ·{" "}
              {canonicalDoc.fields.length} field
              {canonicalDoc.fields.length === 1 ? "" : "s"} ·{" "}
              {canonicalDoc.pricingRules.length} rule
              {canonicalDoc.pricingRules.length === 1 ? "" : "s"}
            </Badge>
          ) : (
            <Badge variant="destructive" className="gap-1">
              <AlertCircleIcon aria-hidden="true" />
              {diagnostics.length} error{diagnostics.length === 1 ? "" : "s"}
            </Badge>
          )}
          {hasUnsyncedInvalidChanges && onDiscardInvalid ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onDiscardInvalid}
            >
              Revert to last valid
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            items={snippetItems}
            value={null}
            onValueChange={(snippetId) => {
              if (!snippetId) return;
              const snippet = SERVICE_DSL_SNIPPETS.find(
                (item) => item.id === snippetId
              );
              if (!snippet) return;
              if (!isValid) {
                toast.error(
                  "Fix current JSON errors before inserting a snippet."
                );
                return;
              }
              const nextDoc = snippet.apply(canonicalDoc);
              onInsertSnippet(nextDoc);
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="Insert DSL snippet"
              className="w-44"
            >
              <PlusIcon aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {snippetItems.map((item) => (
                  <SelectItem
                    key={item.value ?? "__placeholder__"}
                    value={item.value}
                  >
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!isValid}
            onClick={onFormat}
          >
            <Wand2Icon data-icon="inline-start" aria-hidden="true" />
            Format
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy()}
          >
            <CopyIcon data-icon="inline-start" aria-hidden="true" />
            Copy
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownload}
          >
            <DownloadIcon data-icon="inline-start" aria-hidden="true" />
            Export
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon data-icon="inline-start" aria-hidden="true" />
            Import
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleFileImport}
          />
        </div>
      </div>

      <div
        ref={hostRef}
        data-testid="service-dsl-json-editor"
        className="overflow-hidden rounded-lg border focus-within:ring-2 focus-within:ring-ring"
      />

      {diagnostics.length > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-1.5 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
        >
          <p className="text-xs font-semibold text-destructive">
            DSL Validation Errors ({diagnostics.length}) — click an error to
            jump to its location:
          </p>
          <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
            {diagnostics.map((diag, idx) => (
              <li key={`${diag.code}-${diag.path}-${idx}`}>
                <button
                  type="button"
                  onClick={() => jumpToDiagnostic(diag)}
                  className="flex w-full items-start gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <Badge
                    variant="outline"
                    translate="no"
                    className="shrink-0 font-mono"
                  >
                    {diag.line ? `L${diag.line}` : diag.code}
                  </Badge>
                  <span
                    translate="no"
                    className="font-mono text-muted-foreground"
                  >
                    {diag.path}
                  </span>
                  <span className="min-w-0 break-words text-foreground">
                    {diag.message}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Strict Service Schema DSL v1.0 — monetary amounts are in integer paise
          (e.g. <code>300</code> = ₹3.00). Switching back to Visual mode syncs
          automatically without losing advanced JSON properties.
        </p>
      )}
    </div>
  );
}

export { formatServiceDslJson };
