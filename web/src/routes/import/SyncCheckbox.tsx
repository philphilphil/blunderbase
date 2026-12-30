import { Checkbox } from '@/components/ui/checkbox'

/**
 * One option on the Import page: what the next sync is told ("From the beginning", "Skip
 * evaluation") or which accounts are synced together ("Include in sync").
 *
 * The app's one `Checkbox`, at the `label` size these option rows are set in. "Include in
 * sync" is stored and holds from now on, yet it is a checkbox and not a `Switch`: it ticks
 * an account into the set that Sync all, the automatic sync and the live import work on,
 * and starts nothing itself ("Sync automatically" does, and is the `Switch`). The box and
 * the label are one hit target, and the label names it.
 */
export function SyncCheckbox({
  label,
  title,
  checked,
  onChange,
  disabled,
}: {
  label: string
  /** The tooltip, where what the option does is worth a sentence the strip has no room for. */
  title?: string
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  return (
    <Checkbox
      checked={checked}
      onCheckedChange={(next) => onChange(next)}
      label={label}
      title={title}
      disabled={disabled}
      className="text-label"
    />
  )
}
