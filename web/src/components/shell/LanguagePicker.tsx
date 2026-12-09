import { useLingui } from '@lingui/react/macro'

import { Segmented } from '@/components/ui/segmented'
import { useLocale } from '@/lib/i18n/I18nProvider'
import { LOCALE_NAMES, LOCALES, type Locale } from '@/lib/i18n/locale'

/**
 * The language, as Settings › General draws it: a `Segmented`, the same one-of-two shape as
 * Appearance beside it, at the same `xs` size so the two read as one family of choices.
 *
 * Each language is named in itself, so the control is legible whatever the page currently
 * speaks — someone who switched to a language they cannot read still finds their own.
 */
export function LanguagePicker() {
  const { t } = useLingui()
  const { locale, setLocale } = useLocale()
  return (
    <Segmented<Locale>
      label={t`Language`}
      size="xs"
      value={locale}
      onChange={(next) => void setLocale(next)}
      options={LOCALES.map((option) => ({
        value: option,
        label: <span lang={option}>{LOCALE_NAMES[option]}</span>,
      }))}
    />
  )
}
