import { Switch } from '../ui/switch';

/** A label beside its switch, for a page's heading. */
export function HeadSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <span className="flex min-h-11 items-center gap-2.5 pl-2 text-sm font-medium text-[var(--color-fg)]">
      {label}
      <Switch checked={checked} onChange={onChange} label={label} />
    </span>
  );
}
