import type { ReactNode } from 'react'

import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * One setting or one action as a card: its name and what it does on the left, its control
 * on the right. The control sits in the header rather than under it because each of these
 * takes effect the moment it is used — a choice made, a dialog opened, a session ended —
 * so there is no form, no draft and no Save, and nothing needs a body to hold it.
 *
 * Shared by the three sections of Settings › General, every card of which has that shape; the
 * pages that edit stored numbers (Analysis, Correspondence) are forms with a Save and keep
 * the card-with-content shape instead.
 */
export function SettingCard({
  title,
  description,
  children,
}: {
  title: ReactNode
  description: ReactNode
  children: ReactNode
}) {
  return (
    <Card>
      <CardHeader className="flex-wrap items-center gap-x-4 gap-y-2 pb-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        <div className="flex-none">{children}</div>
      </CardHeader>
    </Card>
  )
}
