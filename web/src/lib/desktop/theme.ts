import { useEffect } from 'react'

import { useTheme } from '@/lib/ui/theme'

import { hasNativeBridge, reportNativeTheme } from './nativeBridge'

/**
 * Tells the desktop shell which theme the app is in, whenever that changes.
 *
 * The shell paints the window before the app exists: a splash from its own bundled page,
 * on its own origin, while the backend starts. The theme lives in this page's
 * `localStorage` (`lib/ui/theme.tsx`), which that page cannot read, so without being told
 * the shell could only guess dark — and a light app opened on a dark splash. It keeps what
 * it is told beside the database and starts the next launch in it (`remember_theme` in
 * `desktop/src-tauri/src/lib.rs`).
 *
 * The preference rather than the resolved theme: `system` is resolved again at the next
 * launch, against the OS as it is then. A no-op in a browser tab.
 */
export function useShellTheme(): void {
  const { preference } = useTheme()
  useEffect(() => {
    if (hasNativeBridge()) void reportNativeTheme(preference)
  }, [preference])
}
