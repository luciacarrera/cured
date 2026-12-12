/** "Flip side to side" checkbox used in the copy confirmations. */
export function FlipToggle({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="mt-4 flex cursor-pointer items-center justify-center gap-3 text-sm font-medium text-navy-600">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 accent-baby-500"
      />
      Flip side to side
    </label>
  )
}
