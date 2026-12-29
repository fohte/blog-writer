import { Textarea } from '@fohte/ui/textarea'

import type { PremiseField } from '#article/types'

export interface PremisePanelViewProps {
  values: Record<PremiseField, string>
  onValueChange: (field: PremiseField, value: string) => void
}

const premiseFields: Array<{ field: PremiseField; label: string }> = [
  { field: 'audience', label: '想定読者' },
  { field: 'purpose', label: '目的' },
  { field: 'claim', label: '主張' },
]

export function PremisePanelView({
  values,
  onValueChange,
}: PremisePanelViewProps) {
  return (
    <div className="flex flex-col gap-4">
      {premiseFields.map(({ field, label }) => (
        <div className="flex flex-col gap-1.5" key={field}>
          <label
            className="text-xs font-bold text-muted-foreground"
            htmlFor={`premise-${field}`}
          >
            {label}
          </label>
          <Textarea
            id={`premise-${field}`}
            onChange={(event) => {
              onValueChange(field, event.currentTarget.value)
            }}
            placeholder="まだ空です"
            value={values[field]}
          />
        </div>
      ))}
    </div>
  )
}
