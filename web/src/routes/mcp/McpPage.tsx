import { Trans, useLingui } from '@lingui/react/macro'
import { Bot } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'

import { SetPageChrome } from '@/components/shell/PageChrome'
import { PageBody } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { TextLink } from '@/components/ui/text-link'
import { completeUpdate } from '@/lib/api/appSettings'
import { useAppSettings, useSaveAppSettings } from '@/lib/api/queries'
import type { McpKeyCreated } from '@/lib/api/types'
import { useFeatures } from '@/lib/features'
import { MCP_SERVER_NAME } from '@/lib/mcp/status'
import { useRuntimeCapabilities } from '@/lib/runtime/capabilities'

import { Snippet } from './CopyButton'
import { McpKeys } from './McpKeys'

/**
 * The other front door. A client that speaks MCP reads this database the way the app does,
 * so the config for one belongs on the owner's own shelf rather than buried under Import.
 *
 * The URL is this page's own origin, which is the one thing a snippet copied from anywhere
 * else always gets wrong. The server is keyed by the same `MCP_SERVER_NAME` the titlebar
 * shows, so the name in the config a client is handed is the name the chrome talks about.
 *
 * The secret in a snippet is a placeholder unless a key was minted a moment ago. `/mcp`
 * never accepts the owner's password — a password in a config file is a password on
 * disk; a bearer key is what belongs there, and this page is where they are minted. The
 * token exists in the create response and in this component's state, and nowhere else —
 * "Done" on the reveal panel drops it and the snippets go back to the placeholder.
 *
 * In the desktop app the origin is the shell's own 127.0.0.1 port, so the snippets are
 * still right, but two things a server owner never meets are true there: the server is
 * gone when the app is closed, and only this computer can reach it. The page says so in
 * place of the server footnote, which is about the password the app does not have.
 * Desktop is read from the capabilities rather than the hostname:
 * a server install or `make run` opened on localhost is loopback too, and runs whether a
 * window is open or not. Desktop is the one runtime with no password and a writable library.
 */
const PLACEHOLDER = '<your bearer key>'

function clientConfig(origin: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          type: 'http',
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  )
}

function claudeCodeCommand(origin: string, token: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${origin}/mcp --header "Authorization: Bearer ${token}"`
}

function codexCommands(origin: string, token: string): string {
  return [
    `export BLUNDERBASE_MCP_KEY="${token}"   # add to your shell profile too`,
    `codex mcp add ${MCP_SERVER_NAME} --url ${origin}/mcp --bearer-token-env-var BLUNDERBASE_MCP_KEY`,
  ].join('\n')
}

/**
 * The page while the assistant is switched off (Settings › Features): what it is, and the
 * switch, in place of keys and snippets that would open nothing.
 *
 * Off is the default on a fresh installation, and the assistant is the reason many owners
 * chose Blunderbase at all — so the page stays reachable from Help and the palette and says
 * what turning it on gives you, rather than vanishing until somebody finds the right
 * settings page. The one filled button turns it on here; the link goes to Features, where
 * the other optional parts are. It carries the tour's anchor, so the tour's assistant step
 * lands on this card when that is what the page holds.
 */
function AssistantOff() {
  const settings = useAppSettings()
  const save = useSaveAppSettings()
  const stored = settings.data
  return (
    <section
      data-tour="assistant"
      className="flex max-w-3xl flex-col gap-3 rounded-xl border border-line bg-panel px-3.5 py-3.5"
    >
      <div className="flex items-center gap-2.5">
        <Bot className="size-3.5 text-faint" aria-hidden />
        <h2 className="text-data font-semibold text-ink">
          <Trans>The AI assistant is off</Trans>
        </h2>
      </div>
      <p className="text-label leading-[1.6] text-dim">
        <Trans>
          Blunderbase has no AI of its own. Switch this on and the assistant you already use —
          Claude, or any client that speaks MCP — reads this database the way the app does:
          your games, the engine&rsquo;s verdicts, your notes — and writes notes back.
        </Trans>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={!stored || save.isPending}
          onClick={() => {
            if (stored) save.mutate({ ...completeUpdate(stored), assistant_enabled: 1 })
          }}
        >
          <Trans>Turn on the assistant</Trans>
        </Button>
        <span className="text-label text-dim">
          <Trans>
            or see every optional part under{' '}
            <TextLink to="/settings/features" placement="inline">
              Settings › Features
            </TextLink>
          </Trans>
        </span>
      </div>
      {save.isError ? (
        <p role="alert" className="text-label text-blunder">
          {save.error.message}
        </p>
      ) : null}
    </section>
  )
}

export function McpPage() {
  const { t } = useLingui()
  const features = useFeatures()
  const chrome = <SetPageChrome breadcrumb={[{ label: t`Assistant` }]} manual="guide/coach" />
  // Nothing until the settings land: the keys and the off card are two different pages,
  // and drawing one only to swap it for the other is a flash of the wrong one.
  if (!features.loaded) return <PageBody>{chrome}</PageBody>
  if (!features.assistant) {
    return (
      <PageBody>
        {chrome}
        <AssistantOff />
      </PageBody>
    )
  }
  return <AssistantOn chrome={chrome} />
}

function AssistantOn({ chrome }: { chrome: ReactNode }) {
  const { t } = useLingui()
  const capabilities = useRuntimeCapabilities()
  const desktop = !capabilities.password_auth && !capabilities.read_only
  const [minted, setMinted] = useState<McpKeyCreated | null>(null)
  const token = minted?.token ?? PLACEHOLDER
  const origin = window.location.origin
  const config = useMemo(() => clientConfig(origin, token), [origin, token])

  return (
    <PageBody>
      {chrome}
      <div className="flex max-w-4xl flex-col gap-4">
        <McpKeys minted={minted} onMinted={setMinted} onDismiss={() => setMinted(null)} />

        <section data-tour="assistant" className="flex flex-col rounded-xl border border-line bg-panel">
          <div className="flex items-center gap-2.5 border-b border-hairline px-3.5 py-3">
            <Bot className="size-3.5 text-faint" aria-hidden />
            <h2 className="text-data font-semibold text-ink">
              <Trans>Connect a client</Trans>
            </h2>
            <div className="flex-1" />
            <span className="font-mono text-meta text-dim">
              <Trans>streamable HTTP at /mcp</Trans>
            </span>
          </div>

          <div className="flex flex-col gap-4 px-3.5 py-3.5">
            <p className="text-label leading-[1.5] text-dim">
              {minted ? (
                <Trans>These carry the key you just minted; copy them before you press Done.</Trans>
              ) : (
                <Trans>
                  Mint a key above and these fill in with it; until then the secret is a
                  placeholder to replace.
                </Trans>
              )}{' '}
              <Trans>Every client reads this database over the same URL your browser is on.</Trans>
            </p>

            <Snippet
              title="Claude Code"
              text={claudeCodeCommand(origin, token)}
              copyLabel={t`Copy command`}
            />

            <Snippet title="Codex" text={codexCommands(origin, token)} copyLabel={t`Copy commands`}>
              <Trans>
                Codex only takes the secret from an environment variable, never from the command
                line, so the first line sets one and the second names it.
              </Trans>
            </Snippet>

            <Snippet title={t`Any MCP client`} text={config} copyLabel={t`Copy config`}>
              <Trans>Drop this into the client&rsquo;s JSON config.</Trans>
            </Snippet>

            {desktop ? (
              <p className="text-label leading-[1.5] text-dim">
                <Trans>
                  The server answers only while the Blunderbase app is open. Its address is
                  this computer alone: an assistant on another machine, or one that runs on
                  the web, cannot reach it.
                </Trans>
              </p>
            ) : (
              <p className="text-label leading-[1.5] text-faint">
                <Trans>
                  Only a key minted here connects an MCP client; your password cannot be used.
                </Trans>
              </p>
            )}
          </div>
        </section>

        <p className="text-label leading-[1.5] text-faint">
          <Trans>
            Nothing to query yet?{' '}
            <TextLink to="/library/import" placement="inline">
              Import some games
            </TextLink>{' '}
            first — the coach only knows what the database holds.
          </Trans>
        </p>
      </div>
    </PageBody>
  )
}
