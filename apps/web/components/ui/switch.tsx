'use client';

/** On/off switch (n-switch in pond.css): its knob is a lily pad that rolls as it crosses. */
export function Switch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="n-switch disabled:cursor-not-allowed disabled:opacity-50"
    />
  );
}
