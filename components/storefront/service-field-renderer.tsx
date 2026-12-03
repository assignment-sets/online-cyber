"use client";

import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { FormFieldDefinition } from "@/lib/domain/service-schema";
import { resolveDateToken } from "@/lib/domain/visibility";
import { cn } from "@/lib/utils";
import {
  FileUploadField,
  type FileUploadProgressStatus,
  type SelectedLocalFile,
} from "./file-upload-field";

interface ServiceFieldRendererProps {
  field: FormFieldDefinition;
  value: unknown;
  files: SelectedLocalFile[];
  uploadStatusByClientFileId: Record<string, FileUploadProgressStatus>;
  error?: string;
  disabled: boolean;
  onValueChange: (key: string, nextValue: unknown) => void;
  onFilesChange: (key: string, nextFiles: SelectedLocalFile[]) => void;
}

/**
 * Config-driven field renderer supporting all 13 Service Schema DSL v1 field types.
 */
export function ServiceFieldRenderer({
  field,
  value,
  files,
  uploadStatusByClientFileId,
  error,
  disabled,
  onValueChange,
  onFilesChange,
}: ServiceFieldRendererProps) {
  const fieldId = `field-${field.key}`;

  if (field.type === "info") {
    const variant =
      field.tone === "warning"
        ? "warning"
        : field.tone === "note"
          ? "default"
          : "info";
    return (
      <Alert variant={variant}>
        {field.tone === "warning" ? (
          <TriangleAlertIcon aria-hidden="true" />
        ) : (
          <InfoIcon aria-hidden="true" />
        )}
        <AlertTitle>{field.title}</AlertTitle>
        <AlertDescription>{field.body}</AlertDescription>
      </Alert>
    );
  }

  if (field.type === "file") {
    return (
      <FileUploadField
        field={field}
        files={files}
        onFilesChange={(nextFiles) => onFilesChange(field.key, nextFiles)}
        uploadStatusByClientFileId={uploadStatusByClientFileId}
        externalError={error}
        disabled={disabled}
      />
    );
  }

  if (field.type === "checkbox") {
    return (
      <Field
        orientation="horizontal"
        data-invalid={error ? true : undefined}
        className="min-h-11 items-start rounded-lg border px-3 py-2.5"
      >
        <Checkbox
          id={fieldId}
          checked={Boolean(value)}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onCheckedChange={(checked) =>
            onValueChange(field.key, checked === true)
          }
          className="mt-0.5"
        />
        <FieldContent>
          <FieldLabel htmlFor={fieldId} className="cursor-pointer font-medium">
            {field.label}
            {field.required ? " *" : ""}
          </FieldLabel>
          {field.helpText ? (
            <FieldDescription>{field.helpText}</FieldDescription>
          ) : null}
          {error ? <FieldError>{error}</FieldError> : null}
        </FieldContent>
      </Field>
    );
  }

  if (field.type === "radio") {
    const selected = typeof value === "string" ? value : "";
    return (
      <FieldSet data-invalid={error ? true : undefined}>
        <FieldLegend variant="label">
          {field.label}
          {field.required ? " *" : ""}
        </FieldLegend>
        <div
          role="radiogroup"
          aria-label={field.label}
          aria-invalid={error ? true : undefined}
          className={cn(
            "flex gap-2",
            field.layout === "horizontal" ? "flex-row flex-wrap" : "flex-col"
          )}
        >
          {field.options.map((option) => {
            const optionId = `${fieldId}-${option}`;
            const isChecked = selected === option;
            return (
              <label
                key={option}
                htmlFor={optionId}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors",
                  isChecked
                    ? "border-primary bg-primary/5 font-medium"
                    : "border-input hover:bg-muted/50",
                  disabled ? "cursor-not-allowed opacity-50" : ""
                )}
              >
                <input
                  id={optionId}
                  type="radio"
                  name={field.key}
                  value={option}
                  checked={isChecked}
                  disabled={disabled}
                  onChange={() => onValueChange(field.key, option)}
                  className="size-4 accent-primary"
                />
                <span>{option}</span>
              </label>
            );
          })}
        </div>
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </FieldSet>
    );
  }

  if (field.type === "multiselect") {
    const selectedList = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
    return (
      <FieldSet data-invalid={error ? true : undefined}>
        <FieldLegend variant="label">
          {field.label}
          {field.required ? " *" : ""}
        </FieldLegend>
        <FieldGroup className="flex flex-col gap-2">
          {field.options.map((option) => {
            const optionId = `${fieldId}-${option}`;
            const isChecked = selectedList.includes(option);
            return (
              <Field
                key={option}
                orientation="horizontal"
                className="min-h-10 items-center rounded-lg border px-3 py-2"
              >
                <Checkbox
                  id={optionId}
                  checked={isChecked}
                  disabled={disabled}
                  aria-invalid={error ? true : undefined}
                  onCheckedChange={(checked) => {
                    const next =
                      checked === true
                        ? field.options.filter(
                            (opt) => opt === option || selectedList.includes(opt)
                          )
                        : selectedList.filter((opt) => opt !== option);
                    onValueChange(field.key, next);
                  }}
                />
                <FieldLabel
                  htmlFor={optionId}
                  className="cursor-pointer font-normal"
                >
                  {option}
                </FieldLabel>
              </Field>
            );
          })}
        </FieldGroup>
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </FieldSet>
    );
  }

  if (field.type === "select") {
    const placeholderText = field.placeholder?.trim() || `Select ${field.label}`;
    const items = [
      { label: placeholderText, value: null },
      ...(field.options ?? []).map((option) => ({
        label: option,
        value: option,
      })),
    ];
    const currentValue =
      typeof value === "string" && value !== "" ? value : null;

    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Select
          items={items}
          value={currentValue}
          disabled={disabled}
          onValueChange={(nextValue) =>
            onValueChange(field.key, nextValue ?? "")
          }
        >
          <SelectTrigger
            id={fieldId}
            aria-invalid={error ? true : undefined}
            className="h-11 w-full text-base data-[size=default]:h-11 md:h-10 md:text-sm md:data-[size=default]:h-10"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {items.map((item) => (
                <SelectItem
                  key={item.value ?? "__placeholder__"}
                  value={item.value}
                  className="min-h-10 md:min-h-8"
                >
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  if (field.type === "textarea") {
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Textarea
          id={fieldId}
          name={field.key}
          rows={field.rows ?? 4}
          autoComplete="off"
          value={typeof value === "string" ? value : ""}
          placeholder={field.placeholder}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onValueChange(field.key, event.target.value)}
          className="min-h-24 text-base md:text-sm"
        />
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  if (field.type === "number") {
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Input
          id={fieldId}
          name={field.key}
          type="number"
          inputMode={field.integerOnly ? "numeric" : "decimal"}
          autoComplete="off"
          min={field.min}
          max={field.max}
          step={field.step ?? (field.integerOnly ? 1 : undefined)}
          value={value === undefined || value === null ? "" : String(value)}
          placeholder={field.placeholder}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onValueChange(field.key, event.target.value)}
          className="h-11 text-base md:h-10 md:text-sm"
        />
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  if (field.type === "email") {
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Input
          id={fieldId}
          name={field.key}
          type="email"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          value={typeof value === "string" ? value : ""}
          placeholder={field.placeholder ?? "name@example.com"}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onValueChange(field.key, event.target.value)}
          className="h-11 text-base md:h-10 md:text-sm"
        />
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  if (field.type === "phone") {
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Input
          id={fieldId}
          name={field.key}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={typeof value === "string" ? value : ""}
          placeholder={
            field.placeholder ??
            (field.format === "in_mobile" ? "9876543210" : "+91 98765 43210")
          }
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onValueChange(field.key, event.target.value)}
          className="h-11 text-base md:h-10 md:text-sm"
        />
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  if (field.type === "date") {
    const resolvedMin = field.minDate ? resolveDateToken(field.minDate) : undefined;
    const resolvedMax = field.maxDate ? resolveDateToken(field.maxDate) : undefined;
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Input
          id={fieldId}
          name={field.key}
          type="date"
          min={resolvedMin}
          max={resolvedMax}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onValueChange(field.key, event.target.value)}
          className="h-11 text-base md:h-10 md:text-sm"
        />
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  if (field.type === "url") {
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>
          {field.label}
          {field.required ? " *" : ""}
        </FieldLabel>
        <Input
          id={fieldId}
          name={field.key}
          type="url"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          value={typeof value === "string" ? value : ""}
          placeholder={field.placeholder ?? "https://example.com"}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onValueChange(field.key, event.target.value)}
          className="h-11 text-base md:h-10 md:text-sm"
        />
        {field.helpText ? (
          <FieldDescription>{field.helpText}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    );
  }

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={fieldId}>
        {field.label}
        {field.required ? " *" : ""}
      </FieldLabel>
      <Input
        id={fieldId}
        name={field.key}
        type="text"
        autoComplete="off"
        maxLength={field.maxLength}
        value={typeof value === "string" ? value : ""}
        placeholder={field.placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onValueChange(field.key, event.target.value)}
        className="h-11 text-base md:h-10 md:text-sm"
      />
      {field.helpText ? (
        <FieldDescription>{field.helpText}</FieldDescription>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  );
}
