import { Trans, useLingui } from '@lingui/react/macro'
import { Download, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { saveDownload } from '@/lib/api/client'
import { useDownloadClaudeExtension } from '@/lib/api/queries'
import { reachableFromInternet } from '@/lib/mcp/reachable'

import { Snippet } from './CopyButton'

/**
 * How the Claude app gets in, which is not by the JSON config further down: the app takes no
 * URL there. It has two doors, and which one works is decided by the address this page is
 * open on, so the page shows the one that does.
 *
 * On an address of the internet it is a custom connector, which needs no file and works in
 * Claude on the web and the phone too. Everywhere else it is the extension the backend puts
 * together (`services/claude_extension.py`), a local bridge with this address filled in.
 *
 * Neither carries the key, not even one minted a moment ago: Claude asks for it and keeps it.
 */
export function ClaudeApp({ origin }: { origin: string }) {
  const { t } = useLingui()

  if (reachableFromInternet(origin)) {
    return (
      <div className="flex flex-col gap-2">
        <Snippet title={t`Claude app`} text={`${origin}/mcp`} copyLabel={t`Copy address`}>
          <Trans>
            In Claude, add a custom connector with this address, choose API key, sent as
            &ldquo;Authorization: Bearer&rdquo;, and paste your key. Claude must be able to reach
            the address from the internet.
          </Trans>
        </Snippet>
        <Extension>
          <Trans>
            If it cannot, use the extension: open the file, press Install in Claude and paste
            your key.
          </Trans>
        </Extension>
      </div>
    )
  }
  return (
    <Extension title={t`Claude app`}>
      <Trans>
        Open the file, press Install in Claude and paste your key. It works while this computer
        can reach Blunderbase.
      </Trans>
    </Extension>
  )
}

/** The download with what to do with the file; a `Snippet`'s shape, without a text to copy. */
function Extension({ title, children }: { title?: string; children: ReactNode }) {
  const download = useDownloadClaudeExtension({ onSuccess: (file) => saveDownload(file) })
  const button = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={download.isPending}
      onClick={() => download.mutate()}
    >
      {download.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
      <Trans>Download extension</Trans>
    </Button>
  )
  // The minimum is what drops the button under the sentence on a phone.
  const text = <p className="min-w-56 flex-1 text-label leading-[1.5] text-dim">{children}</p>

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {title ? <h3 className="flex-1 text-data font-semibold text-ink">{title}</h3> : text}
        {button}
      </div>
      {title ? text : null}
      {download.isError ? (
        <p role="alert" className="text-label text-blunder">
          {download.error.message}
        </p>
      ) : null}
    </div>
  )
}
