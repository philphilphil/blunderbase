import { Trans } from '@lingui/react/macro'
import { KeyRound, LogOut } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { useLogout } from '@/lib/api/queries'
import { ChangePasswordDialog } from '@/routes/auth'

import { SettingCard } from './SettingCard'

/**
 * The **Account** section of Settings › General: the password and the session — the two
 * things an owner does to the sign-in rather than to the library. It was a page of its own
 * (`/settings/account`, which now lands on this section): two buttons did not need one.
 *
 * Only where there is a password at all (`password_auth`): the desktop app unlocks its own
 * window and the public demo has nothing to protect, so on both the General page leaves
 * the section out. The section itself does not ask, so it never draws controls that would
 * only answer 404.
 *
 * Both commands are ordinary `secondary` faces. Signing out is not destructive — nothing is
 * lost, the password brings it all back — so it is not red; and neither is the one action
 * the section exists for, so there is no filled primary.
 */
export function AccountSettings() {
  const logout = useLogout()
  const [changing, setChanging] = useState(false)
  return (
    <>
      <SettingCard
        title={<Trans>Password</Trans>}
        description={
          <Trans>Changing it signs out every other browser; this one stays signed in.</Trans>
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
      {changing ? <ChangePasswordDialog onClose={() => setChanging(false)} /> : null}
    </>
  )
}
