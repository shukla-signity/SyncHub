'use client';

import * as React from 'react';
import type { FieldError } from 'react-hook-form';
import { Input } from '@/components/ui/input';

type Props = React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: FieldError;
  hint?: string;
};

/** A labelled input wired for accessibility: the error and hint are announced with the field. */
export function FormField({ label, error, hint, id, name, ...props }: Props) {
  const fieldId = id ?? name ?? label.toLowerCase().replace(/\W+/g, '-');
  const describedBy = [error ? `${fieldId}-error` : null, hint ? `${fieldId}-hint` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={fieldId}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...props}
      />
      {hint && !error ? (
        <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error?.message ? (
        <p id={`${fieldId}-error`} role="alert" className="text-xs text-destructive">
          {error.message}
        </p>
      ) : null}
    </div>
  );
}
