"use client";
type Props = { label: string; value: string; onChange: (value: string) => void; hideLabel?: boolean; placeholder?: string; invalid?: boolean };

export function TextField({ label, value, onChange }: Props) {
  return <label className="field"><span>{label}</span><input value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}

export function TextArea({ label, value, onChange, hideLabel, placeholder, invalid }: Props) {
  return <label className="field">{!hideLabel && <span>{label}</span>}
    <textarea aria-label={hideLabel ? label : undefined} aria-invalid={invalid || undefined} rows={2} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
