import { Trans, useLingui } from '@lingui/react/macro'
import { KeyRound, LogOut } from 'lucide-react'
import { useState } from 'react'

import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { useLogout } from '@/lib/api/queries'
import { ChangePasswordDialog } from '@/routes/auth'

import { SettingCard } from './SettingCard'

/**
 * **Settings › Account**: the password and the session — the two things an owner does to
 * the sign-in rather than to the library.
 *
 * Only where there is a password at all (`password_auth`): the desktop app unlocks its own
 * window and the public demo has nothing to protect, so on both the rail has no Account
 * row and the route sends you to General (`app/router.tsx`). The page itself does not ask,
 * so it never draws a half-page of controls that would only answer 404.
 *
 * Both commands are ordinary `secondary` faces. Signing out is not destructive — nothing is
 * lost, the password brings it all back — so it is not red; and neither is the one action
 * the page exists for, so there is no filled primary.
 */
export function AccountSettingsPage() {
  const { t } = useLingui()
  const logout = useLogout()
  const [changing, setChanging] = useState(false)
  return (
    <PageBody>
      <SetPageChrome
        breadcrumb={[{ label: t`Settings`, to: '/settings' }, { label: t`Account` }]}
        manual="guide/settings#account"
      />
      <div className="flex max-w-3xl flex-col gap-3">
        <SettingCard
          title={<Trans>Password</Trans>}
          description={
            <Trans>
              Changing it signs out every other browser; this one stays signed in.
            </Trans>
          }
        >
          <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>
            <KeyRound aria-hidden />
            <Trans>Change password</Trans>
          </Button>
        </SettingCard>
        <SettingCard
          title={<Trans>Session</Trans>}
          description={<Trans>Signs this browser out. The library stays as it is.</Trans>}
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogOut aria-hidden />
            <Trans>Sign out</Trans>
          </Button>
        </SettingCard>
      </div>
      {changing ? <ChangePasswordDialog onClose={() => setChanging(false)} /> : null}
    </PageBody>
  )
}
