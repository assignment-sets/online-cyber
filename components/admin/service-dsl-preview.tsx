"use client";

import { useMemo, useState } from "react";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { calculateRequestPricing } from "@/lib/domain/pricing";
import {
  formatPaiseToInr,
  type FormFieldDefinition,
  type SectionDefinition,
} from "@/lib/domain/service-schema";
import type { ServiceDslDocument } from "@/lib/domain/service-dsl";
import { getVisibleFieldKeys } from "@/lib/domain/visibility";
import { ServiceFieldRenderer } from "@/components/storefront/service-field-renderer";
import type { SelectedLocalFile } from "@/components/storefront/file-upload-field";
import { cn } from "@/lib/utils";

interface ServiceDslPreviewProps {
  serviceName: string;
  basePricePaise: number;
  dsl: ServiceDslDocument;
}

function buildInitialPreviewData(
  fields: FormFieldDefinition[]
): Record<string, unknown> {
  const initial: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.type === "info" || field.type === "file") continue;
    if (field.defaultValue !== undefined) {
      initial[field.key] = field.defaultValue;
    } else if (field.type === "checkbox") {
      initial[field.key] = false;
    } else if (field.type === "multiselect") {
      initial[field.key] = [];
    } else {
      initial[field.key] = "";
    }
  }
  return initial;
}

/**
 * Interactive sandbox preview of how the current Service Schema DSL renders
 * for customers, including sections, conditional visibility, and live pricing.
 */
export function ServiceDslPreview({
  serviceName,
  basePricePaise,
  dsl,
}: ServiceDslPreviewProps) {
  const [formData, setFormData] = useState<Record<string, unknown>>(() =>
    buildInitialPreviewData(dsl.fields)
  );
  const [filesByField, setFilesByField] = useState<
    Record<string, SelectedLocalFile[]>
  >({});

  const visibleKeys = useMemo(
    () => getVisibleFieldKeys(dsl.fields, formData),
    [dsl.fields, formData]
  );

  const pricing = useMemo(() => {
    const fileCountsByField: Record<string, number> = {};
    for (const [k, list] of Object.entries(filesByField)) {
      fileCountsByField[k] = list.length;
    }
    const sanitized: Record<string, unknown> = {};
    for (const field of dsl.fields) {
      if (field.type === "file" || field.type === "info") continue;
      const val = formData[field.key];
      if (field.type === "number") {
        const num = typeof val === "number" ? val : Number(val);
        sanitized[field.key] =
          val === "" || val === undefined || !Number.isFinite(num) || num < 0
            ? 0
            : num;
      } else {
        sanitized[field.key] = val;
      }
    }
    try {
      return calculateRequestPricing({
        basePricePaise: Math.max(0, basePricePaise),
        formSchema: dsl.fields,
        pricingRules: dsl.pricingRules,
        formData: sanitized,
        fileCountsByField,
      });
    } catch {
      return calculateRequestPricing({
        basePricePaise: Math.max(0, basePricePaise),
        formSchema: dsl.fields,
        pricingRules: [],
        formData: {},
      });
    }
  }, [basePricePaise, dsl.fields, dsl.pricingRules, filesByField, formData]);

  const unsectionedFields = dsl.fields.filter(
    (f) => !f.sectionId && visibleKeys.has(f.key)
  );
  const sectionedGroups: Array<{
    section: SectionDefinition;
    fields: FormFieldDefinition[];
  }> = dsl.sections
    .map((section) => ({
      section,
      fields: dsl.fields.filter(
        (f) => f.sectionId === section.id && visibleKeys.has(f.key)
      ),
    }))
    .filter((group) => group.fields.length > 0);

  function renderFieldList(fields: FormFieldDefinition[]) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map((field) => {
          const spanClass =
            field.width === "half" ? "sm:col-span-1" : "sm:col-span-2";
          if (field.type === "info") {
            const isWarn = field.tone === "warning";
            return (
              <div key={field.key} className={spanClass}>
                <Alert variant={isWarn ? "destructive" : "default"}>
                  {isWarn ? (
                    <TriangleAlertIcon aria-hidden="true" />
                  ) : (
                    <InfoIcon aria-hidden="true" />
                  )}
                  <AlertTitle>{field.title}</AlertTitle>
                  <AlertDescription>{field.body}</AlertDescription>
                </Alert>
              </div>
            );
          }
          return (
            <div key={field.key} className={cn(spanClass)}>
              <ServiceFieldRenderer
                field={field}
                value={formData[field.key]}
                files={filesByField[field.key] ?? []}
                uploadStatusByClientFileId={{}}
                disabled={false}
                onValueChange={(key, nextVal) =>
                  setFormData((prev) => ({ ...prev, [key]: nextVal }))
                }
                onFilesChange={(key, nextFiles) =>
                  setFilesByField((prev) => ({ ...prev, [key]: nextFiles }))
                }
              />
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
        <span className="font-medium">
          Interactive Preview — {serviceName.trim() || "Untitled Service"}
        </span>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="tabular-nums">
            Total: {formatPaiseToInr(pricing.totalAmountPaise)}
          </Badge>
          {pricing.requiresAdvance ? (
            <Badge variant="secondary" className="tabular-nums">
              50% Advance: {formatPaiseToInr(pricing.advanceRequiredPaise)}
            </Badge>
          ) : null}
        </div>
      </div>

      {dsl.fields.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
          No fields defined yet. Add fields in Visual or JSON mode to preview
          the customer form.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {unsectionedFields.length > 0 ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Service Details</CardTitle>
                <CardDescription>
                  Interact with inputs to test conditional visibility and live
                  pricing.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>{renderFieldList(unsectionedFields)}</FieldGroup>
              </CardContent>
            </Card>
          ) : null}

          {sectionedGroups.map(({ section, fields }) => (
            <Card key={section.id}>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">{section.title}</CardTitle>
                {section.description ? (
                  <CardDescription>{section.description}</CardDescription>
                ) : null}
              </CardHeader>
              <CardContent>
                <FieldGroup>{renderFieldList(fields)}</FieldGroup>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
