import { Trans, useLingui } from '@lingui/react/macro'

import { DateFormatPicker } from '@/components/shell/DateFormatPicker'
import { LanguagePicker } from '@/components/shell/LanguagePicker'
import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { ThemeToggle } from '@/components/shell/ThemeToggle'

import { SettingCard } from './SettingCard'

/**
 * **Settings › General**: how the app reads, for whoever is at this browser — the language,
 * how dates are written, and the theme.
 *
 * These three used to be rows of the menu at the foot of the rail. They moved here so that
 * every setting has one home under Settings and the menu is left with things to *do*; the
 * theme also stays in that menu as a shortcut, because it is the one setting reached for
 * often (a dark room, a bright one). The controls are the menu's own components, rendered
 * rather than rebuilt, so the two places cannot drift.
 *
 * All three are kept in this browser rather than on the server, and each takes effect as
 * it is chosen, which is why the page has no Save.
 */
export function GeneralSettingsPage() {
  const { t } = useLingui()
  return (
    <PageBody>
      <SetPageChrome
        breadcrumb={[{ label: t`Settings`, to: '/settings' }, { label: t`General` }]}
        manual="guide/settings#general"
      />
      <div className="flex max-w-3xl flex-col gap-3">
        <SettingCard
          title={<Trans>Language</Trans>}
          description={
            <Trans>
              Kept in this browser. The page reloads in the new language, so save an open note
              first.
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
      </div>
    </PageBody>
  )
}
