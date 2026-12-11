import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'

import { DateFormatPicker } from '@/components/shell/DateFormatPicker'
import { LanguagePicker } from '@/components/shell/LanguagePicker'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { ThemeToggle } from '@/components/shell/ThemeToggle'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import { AccountSettings } from './AccountSettings'
import { FeaturesSettings } from './FeaturesSettings'
import { SettingCard } from './SettingCard'

/**
 * One run of cards under a heading. The `id` is the section's address
 * (`/settings/general#features`), which is where the pages that used to hold these cards
 * now send their links; `scroll-mt` keeps the heading clear of the title bar when the page
 * scrolls to it.
 */
function Section({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="flex scroll-mt-4 flex-col gap-3">
      {/* A section heading in sentence case: spaced caps are for column heads only. */}
      <h2 id={`${id}-heading`} className="text-data font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}

/**
 * **Settings › General**: everything about the app itself on one page, in three sections —
 * **Display** (the language, how dates are written, the theme), **Features** (the optional
 * parts and their switches) and **Account** (the password and the session).
 *
 * They were three pages, General, Features and Account, of three, three and two cards.
 * Each was a rail row for a screen with most of its height empty, and together they were
 * the reason Settings unfolded to seven rows; as sections they are one screen that still
 * fits a window without scrolling far, and the rail is left with the pages that are forms
 * of their own. The old addresses (`/settings/features`, `/settings/account`) land on
 * their sections, as does everything that sends an owner to "where it is switched on".
 *
 * The Display controls are the Help menu's own components, rendered rather than rebuilt,
 * so the two places cannot drift. All three are kept in this browser rather than on the
 * server; like every card here they take effect as they are used, which is why the page
 * has no Save.
 *
 * Account is there only where there is a password to change (`password_auth`): not in the
 * desktop app, not on the public demo.
 */
export function GeneralSettingsPage() {
  const { t } = useLingui()
  const { password_auth: hasPassword } = useRuntimeCapabilities()
  const { hash } = useLocation()

  // Arriving at a section's address shows that section: a redirect from a page that no
  // longer exists, or from a feature's screen while the feature is off, would otherwise
  // drop the reader at the top of a page with what they came for below the fold.
  useEffect(() => {
    if (!hash) return
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])

  return (
    <PageBody>
      <SetPageChrome
        breadcrumb={[{ label: t`Settings`, to: '/settings' }, { label: t`General` }]}
        manual="guide/settings#general"
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <Section id="display" title={<Trans>Display</Trans>}>
          <SettingCard
            title={<Trans>Language</Trans>}
            description={
              <Trans>
                Kept in this browser. The page reloads in the new language, so save an open
                note first.
              </Trans>
            }
          >
            <LanguagePicker />
          </SettingCard>
          <SettingCard
            title={<Trans>Date format</Trans>}
            description={
              <Trans>
                How every date in Blunderbase is written, shown as today&rsquo;s date. Kept in
                this browser.
              </Trans>
            }
          >
            <DateFormatPicker />
          </SettingCard>
          <SettingCard
            title={<Trans>Appearance</Trans>}
            description={
              <Trans>System follows your computer and changes with it. Kept in this browser.</Trans>
            }
          >
            <ThemeToggle />
          </SettingCard>
        </Section>
        <Section id="features" title={<Trans>Features</Trans>}>
          <FeaturesSettings />
        </Section>
        {hasPassword ? (
          <Section id="account" title={<Trans>Account</Trans>}>
            <AccountSettings />
          </Section>
        ) : null}
      </div>
    </PageBody>
  )
}
