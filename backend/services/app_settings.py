"""The analysis settings the owner changes from the Analysis pass and Maia pages.

Everything else Blunderbase is configured with is an environment variable read once at
boot (`backend/config.py`). These are not: they are the ones a person changes while the
app is running and expects to take effect on the next thing they click, so they live in
the database and are read where they are used rather than cached in the process.

There are twenty-six of them, in nine groups, plus seven rows that are not settings at all
(`queue_paused`, `tour_seen`, `engine_discovery_done`, `game_columns`, `note_symbols`,
`note_symbol_pins` and `note_link_secret`, at the bottom).

**The Maia levels.** The ratings every Maia question is asked at — the ratings the owner
is playing towards and the ones they want to contrast with, not the one they have. Batch
analysis bakes *every* configured level into every ply it asks about, and the analysis
board's live queries ask the same set, so no two surfaces ever speak for two different
humans. It is a list rather than a number because the interesting reading is a comparison:
what a 1500 plays here and what a 1900 plays here, side by side. One to five of them, each
clamped to what Maia can answer; an install that never changed the Maia page is pinned
to the default level alone, [2000]. `maia_target_elo` survives as the first of them,
which is what every caller that only ever wanted one level still reads.

**Where the Maia pass runs at all** — `maia_on_analysis`, `maia_both_sides`, each 0 or 1.
The Maia pass costs 40-70% of a node-budget run, so whether a run pays for it is a choice
rather than a fact about a run. On by default because the analysis pass is what every
imported game gets, and it is the one place the human-move columns are worth their price;
one flag rather than one per kind of run, because Maia answers a position rather than a
search budget, so a run the owner asked for with a longer limit would store the same policy
the import pass did. The fill flow (`maia_only`) is what adds levels to a game analysed
without it. `maia_both_sides` off asks Maia about the owner's own moves only, which halves
what a run pays for it. `maia_on_analysis` is read when a run is enqueued, alongside its
budget; `maia_both_sides` is read per plan, alongside the thresholds.

**The analysis budget** — `analysis_nodes`, `analysis_multipv`. What one position costs in
the pass every imported game gets, and how many lines it keeps; also what the Analyse
dialog falls back to when a person names no limit or line count. Read when a run is
enqueued, so they are the budget of the *next* run rather than of every run ever queued.

**The classification thresholds** — `inaccuracy`, `mistake`, `blunder`, in win-percentage
points lost by the mover. Read per plan, which means a game re-analysed after they moved
is judged by the new ones and one analysed before it keeps what it was judged by.

**From which speed a new game arrives with its engine hidden** — `hide_engine_new_games`,
0 to 4. The analysis pass still runs over every imported game; what this decides is whether
its verdict is *shown* before the owner has read the game themselves. 0 is off; anything
else is a rank on `Speed`'s ladder (1 bullet, 2 blitz, 3 rapid, 4 classical), and a game of
the owner's at that speed or slower is stored with `Game.engine_hidden` set — the game
screen keeps every evaluation off it until they press "Show the engine" on that game, the
per-game twin of the browser's ⇧E mode, which hides everything everywhere and is not stored
here at all. A threshold rather than a flag because a bullet game is not one anybody reads
twice, while a classical one is the whole point of reading a game before the engine talks.
Read when a game is stored, so a game already in the library is left as it is either way. A
model game from the reference books and a correspondence game are never hidden by it:
neither is a game of theirs to be reviewed before the engine speaks.

**Correspondence** — `correspondence_enabled`, `correspondence_multipv`, and the two the
bounded half of the mode is configured with, `correspondence_task_nodes` and
`correspondence_task_multipv`. Whether the mode exists at all for this owner (off by
default, because most owners never play correspondence and should never see the rail
entry), how many lines a search over one node keeps, and what one *task* costs and how many
lines it keeps. Ordinary members of `SETTINGS`: four numbers with a range, read where they
are used — the first by the rail and the router, the next as the default a new search is
created with, and the two task numbers as the budget copied onto a task's run when it is
queued, so changing one never moves a task already waiting. There is deliberately no cap on
searches of their own: a search holds one of the machine's engine slots
(`analysis_concurrency`) like a pass or a board does. There used to be a
`correspondence_slots` beside it, and it went because a search is visible wherever the
slots are counted, so one number the owner can see beats two to add up. A
`correspondence_stale_depth` went too: how deep is deep enough is asked by the one thing
that acts on it, a refresh (`correspondence.refresh_subtree`), and a row an older version
stored for it is never read.

There is deliberately no engine setting for the mode: every enabled UCI engine is offered
wherever an engine is chosen, and the analysis role's engine is the one preselected.

**The optional features** — `assistant_enabled`, 0 or 1, and with
`correspondence_enabled` above two of the switches of Settings › Features. A new owner who
is shown everything at once reads none of it, so what is not needed to import and read
games is off until it is asked for. The assistant off refuses `/mcp`, MCP's only door, and
the minting of keys (`services.mcp_keys`). The Board (`services.live`) has no switch of its
own: it is an analysis board the owner always has, and the web app shows the assistant's
panels on it exactly while the assistant is on. Off by default; an installation that
existed before the switch did has it switched on by migration `0037_feature_switches`, so
an upgrade takes nothing away. An ordinary member of `SETTINGS`, read where it is used — on
every request to `/mcp`, so the switch takes effect without a restart. The third switch,
`repertoire_enabled`, hides the repertoire's page and its section of the Board's position
panel (`services.position_knowledge` reads no tree while it is off); an installation that
already held a repertoire move has it switched on by migration `0038_repertoire_switch`.
`maia_enabled` is the human-move model: while it is off no engine holds the human-move role,
so nothing asks Maia, and no surface shows what it said before (`services.maia_switch`).
Migration `0056_maia_switch` switches it on where a Maia engine or a stored prediction was
there already, and registering a new Maia engine does too.
The last two belong together: `note_sharing_enabled` puts a copy-link button on notes, and
`note_previews_enabled` makes those links public ones that show the note without the
password (`services.note_links`). The second means nothing while the first is off, which
`get_note_previews_enabled` answers for both. Off everywhere, upgrades included: opening a
note to whoever holds its link is only ever the owner's own decision. `replace` holds to
that twice: a save that does not name these two leaves them as they are, and one that
leaves sharing off clears the previews, so sharing switched on again starts without them.
A save that does not name `maia_enabled` leaves it too: a runner may have switched it on
behind an open page.

**How many engine processes this host runs at once** — `analysis_concurrency`, the one cap
the analysis workers, the analysis boards and the correspondence searches on this host all
share: it is the engine processes this machine may have going, whatever asked for them. It
used to be an environment variable only; it is a setting now because it is the number an
owner reasons about against the cores, on the Machines page beside every engine row's
`Threads`. The variable `BLUNDERBASE_ANALYSIS_CONCURRENCY` survives as an override for a
deployment that pins the cap from outside — when it is set the row is ignored and the page
says so — and `get_analysis_concurrency` is the one place the override, the row and the
cores-minus-two default are put in order. It sizes a pool, and the pool moves while the
server runs: a save of the settings resizes the running workers (`AnalysisWorkers.resize`),
so the number on the Machines page is the number in force.

**The engine roles** — `analysis_engine_id`, `human_engine_id`. Which engine runs each of
the two jobs, chosen by the owner rather than claimed by an engine.
They are identities, not numbers with a range, so they are outside `SETTINGS` and outside
`replace` entirely — there is no clamp that could rescue an engine id, and a save of the
analysis form must not wipe the deployment's wiring. `services.engines` is where they mean
something; here they are two rows and their accessors, the way `maia_elos` is.

**The owner's Lichess token** — `lichess_token` and `lichess_username`, the token "Connect
Lichess" stored and the account it signed in as. The reference explorer sends it to
`explorer.lichess.ovh`, which no longer answers an anonymous request, and the live import
opens the owner's event stream with it. A credential rather than a number: outside
`SETTINGS` and outside `replace` for the same reason the engine roles are, and read straight
where it is used so that a new one takes effect on the next lookup. A token pasted before
the button existed has no username, and keeps the explorer working without the stream.
Nothing echoes the token back — the surfaces answer whether one is stored, never what it is.

**Whether the queue is draining at all** — `queue_paused`, the top bar's pause button.
Not one of the settings proper and deliberately not a member of `SETTINGS`: it is a switch over
the *queue* rather than a number with a clamp, nobody sets it from the analysis form, and
`replace` rewrites the whole set of keys it knows — so a member would be un-paused by the
next save of the Analysis pass page, which is exactly the bug a pause button must not have.
Its own read/write pair goes at the row directly, the way the engine roles and `maia_elos`
do. `services.analysis.claim_next_run` is the only thing that reads it in anger.

**Whether the owner has seen the app explained** — `tour_seen`, set once the orientation
tour has been finished or skipped. Not one of the settings proper and outside `replace` for the
reason `queue_paused` is. It lives here rather than in the browser because it is a fact
about the owner and not about a browser: a tour that came back on a second machine, or
after clearing site data, would be a tour that had not run once.

**Whether the first start has looked for a Stockfish** — `engine_discovery_done`, written by
`services.engines.register_found_stockfish` once it has registered one, found one it could
not register, or found the installation already had engines. Outside `SETTINGS` and outside
`replace` for the reason `tour_seen` is, and never shown: it is what keeps an engine the
owner deleted from coming back at the next restart.

**Which columns the games list shows, and in what order** — `game_columns`, the Columns
menu on the games screen. Outside `SETTINGS` and outside `replace` for the reason the other
two are. Stored with the library rather than in the browser for the reason `tour_seen` is:
the owner arranged *their* list, and a second machine that showed it the old way would be a
choice that had not been made. Only the shape is checked here — which ids exist is the web
app's column list, and an id this build does not know is kept in its place, so a tab left
open across an upgrade cannot lose a newer column's position by saving.

**The owner's own note symbols** — `note_symbols`, a list of `{sign, meaning}` beside the
signs every chess book shares. Outside `SETTINGS` and outside `replace` for the reason
`game_columns` is, and stored here because it is one short list the owner arranges as a
whole. What a sign may be is `services.note_symbols`'s to say; this only keeps the row.
`note_symbol_pins` beside it is which signs stand on the note box itself, as a list of them.

**What signs the links to notes** — `note_link_secret`, a random value written the first
time a public link is made (`services.note_links`). A credential like the Lichess token:
outside `SETTINGS` and outside `replace`, so saving the settings cannot invalidate every
link ever sent, and no surface shows it.

A value outside what a setting can mean is clamped, never refused: an owner aiming at 2200
gets Maia's top level rather than a form that will not save. The one exception is the
ordering of the three thresholds, because there is no clamp that rescues an inaccuracy
that costs more than a blunder — a set of them that does not rise is refused whole
(`replace`).

The reads here are single-row primary-key lookups on a local database, which is why every
call site does one per request or per plan instead of holding a copy: a setting that took
effect on the next restart would not be a setting anyone could use.
"""

from __future__ import annotations

import re
import secrets
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import delete, select
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from backend.config import (
    MAIA_DEFAULT_RATING,
    MAIA_MAX_RATING,
    MAIA_MIN_RATING,
    MIN_ANALYSIS_CONCURRENCY,
    Settings,
    default_analysis_concurrency,
    get_settings,
)
from backend.db.enums import EngineRole, Platform, Speed, speed_rank
from backend.db.models import AppSetting
from backend.db.types import utcnow
from backend.services import events as events_service

# --- the keys -------------------------------------------------------------

MAIA_TARGET_ELO = "maia_target_elo"
# The list that replaced it. Not one of `SETTINGS`: those are single numbers with a clamp
# and a range, and this is a set of them, so it is read and written by its own pair of
# functions rather than through `set_value` / `replace`.
MAIA_ELOS = "maia_elos"
# The two switches over the Maia pass itself, each stored as 0 or 1. Ordinary members of
# `SETTINGS`: a flag is a number with a range of one step, and giving it its own machinery
# would buy nothing but a second way to read a row.
MAIA_ON_ANALYSIS = "maia_on_analysis"
MAIA_BOTH_SIDES = "maia_both_sides"
ANALYSIS_NODES = "analysis_nodes"
ANALYSIS_MULTIPV = "analysis_multipv"
INACCURACY_THRESHOLD = "inaccuracy_threshold"
MISTAKE_THRESHOLD = "mistake_threshold"
BLUNDER_THRESHOLD = "blunder_threshold"
# From which speed a game the owner imports arrives with `Game.engine_hidden` set — the
# engine's verdict kept off the screen until they ask for it on that game. 0 is never, and
# 1-4 is a rank on the `Speed` ladder meaning "this speed and everything slower". An
# ordinary number with a range, and a member of `SETTINGS` like every other.
HIDE_ENGINE_NEW_GAMES = "hide_engine_new_games"
# Correspondence mode: whether it is on at all, and how many lines a search over one node
# keeps. There is deliberately no reply window: the server a game is played on is the
# authority on its clock, and the owner types the deadline off that page.
CORRESPONDENCE_ENABLED = "correspondence_enabled"
CORRESPONDENCE_MULTIPV = "correspondence_multipv"
# The other switch of Settings › Features: the AI assistant's door (`/mcp` and its keys),
# and with it the assistant's panels on the Board. A flag like
# `correspondence_enabled`, and a member of `SETTINGS` for the reason it is one.
ASSISTANT_ENABLED = "assistant_enabled"
# The repertoire: its rail entry and page, its section of the Board's position panel, and
# its MCP tools. A flag for the reason the other two are: most owners keep their openings
# in an app that drills them, and should not be shown a second place to put them.
REPERTOIRE_ENABLED = "repertoire_enabled"
# Maia, the human-move model: its columns, its passes, its role and its MCP tools. Off only
# stops asking and showing; what is stored stays until the owner deletes it
# (`services.maia_switch`).
MAIA_ENABLED = "maia_enabled"
# Links to notes: the copy button, and under it whether a copied link shows the board and
# the note to somebody without the password. Two flags because the second gives something
# away and the first does not.
NOTE_SHARING_ENABLED = "note_sharing_enabled"
NOTE_PREVIEWS_ENABLED = "note_previews_enabled"
# The three a save has to name to change; see `replace`.
KEPT_KEYS = (MAIA_ENABLED, NOTE_SHARING_ENABLED, NOTE_PREVIEWS_ENABLED)
# Engine processes this host may run at once — passes, boards and correspondence searches
# together. Applied live (a save resizes the running workers) and overridden by the
# environment variable of the same name; see the module docstring.
ANALYSIS_CONCURRENCY = "analysis_concurrency"
# What one correspondence *task* costs and how many lines it keeps. A task is the bounded
# half of the mode — an `AnalysisRun` over one node's position, queued into the ordinary
# analysis queue — so these two are the task's budget in exactly the sense `analysis_nodes`
# and `analysis_multipv` are a pass's: read when the task is queued and copied onto its run.
CORRESPONDENCE_TASK_NODES = "correspondence_task_nodes"
CORRESPONDENCE_TASK_MULTIPV = "correspondence_task_multipv"
# The two role assignments, each a nullable engine id. Not in `SETTINGS` for the same
# reason `MAIA_ELOS` is not: those are single numbers with a range and a clamp, and an
# engine id has neither — the nearest sensible engine to one that is gone is no engine.
ANALYSIS_ENGINE_ID = "analysis_engine_id"
HUMAN_ENGINE_ID = "human_engine_id"

# The owner's Lichess personal API token, as the reference explorer sends it. Outside
# `SETTINGS` for the same reason the engine roles are: it is a credential, not a number
# with a range, and there is no value between "the right token" and "no token" to clamp to.
LICHESS_TOKEN = "lichess_token"
# Whose token that is, as Lichess named the account when the owner signed in with it. Only
# "Connect Lichess" writes it; a pasted token has no name, which is how the two are told apart.
LICHESS_USERNAME = "lichess_username"

# Whether the workers are allowed to claim. Outside `SETTINGS` and outside `replace`'s
# whole-set rewrite on purpose: it is not a number the analysis form posts, and a key that
# form rewrote would resume a queue the owner had paused.
QUEUE_PAUSED = "queue_paused"
# Minutes between scheduled syncs of every connected account; no row means never. A
# number rather than a flag and a number because "on, but at no interval" is not a state.
AUTO_SYNC_MINUTES = "auto_sync_minutes"
# Whether the owner has been through the orientation tour. Outside `SETTINGS` for the same
# reason `queue_paused` is: it is a fact about the person rather than a number with a
# range, and a member of the set `replace` rewrites would be un-seen by the next save of
# the Analysis pass page.
TOUR_SEEN = "tour_seen"
# Whether this installation has had its one look for a Stockfish to register by itself
# (`services.engines.register_found_stockfish`). Outside `SETTINGS` for the reason
# `tour_seen` is: a fact about the installation, not a number anybody edits.
ENGINE_DISCOVERY_DONE = "engine_discovery_done"
# The games list's columns: `{"order": [...], "hidden": [...]}`. Outside `SETTINGS` because
# `replace` rewrites every key it knows, so a member would be wiped by the next save of the
# Analysis pass page; and it is a list of names, not a number with a clamp.
GAME_COLUMNS = "game_columns"
# The owner's own signs for notes: `[{"sign": "★", "meaning": "..."}]`. Outside `SETTINGS`
# for the reason the columns are; checked by `services.note_symbols`, which owns the rules.
NOTE_SYMBOLS = "note_symbols"
# The signs pinned to the note box: `["□", "★"]`. A row of its own, because an empty list means
# "none" and has to be told from never having chosen, which no row at all means.
NOTE_SYMBOL_PINS = "note_symbol_pins"
# The key every public note link is signed with (`services.note_links`). Outside `SETTINGS`
# for the reason the Lichess token is — a credential, never answered to anybody — and
# because a save that cleared it would break every link already sent.
NOTE_LINK_SECRET = "note_link_secret"

ROLE_KEYS: dict[EngineRole, str] = {
    EngineRole.ANALYSIS: ANALYSIS_ENGINE_ID,
    EngineRole.HUMAN: HUMAN_ENGINE_ID,
}

# --- what each one falls back to, and what it may be ----------------------

# The analysis pass is the one every imported game gets, so it is where the human-move
# columns are worth their 40-70%. Both sides by default, because "what will a human opposite
# me fall into" is a question about the positions the opponent moves in.
MAIA_ON_ANALYSIS_DEFAULT = 1
MAIA_BOTH_SIDES_DEFAULT = 1
# Half a million nodes is between what the old quick pass (250k) and deep pass (2M) spent: one
# pass has to be good enough to stand on its own, since there is no longer a second tier
# every game is expected to get, and cheap enough that a fresh import of a few thousand
# games still drains overnight.
ANALYSIS_NODES_DEFAULT = 500_000
# Two lines, so a move's classification can say what else was on the board without paying
# for a full candidate list on every ply of every imported game.
ANALYSIS_MULTIPV_DEFAULT = 2
# Lichess's own judgment thresholds: winning-chance deltas of .1/.2/.3 on its -1..1 scale,
# which on this 0-100 win-percentage scale are 5/10/15 points. Same curve, same cuts, so a
# game reads the same here as it does on lichess.org until the owner says otherwise.
INACCURACY_DEFAULT = 5.0
MISTAKE_DEFAULT = 10.0
BLUNDER_DEFAULT = 15.0
# Off: an install that said nothing shows what the analysis pass found as soon as it has found
# it, which is what every game imported before this setting existed already does.
HIDE_ENGINE_NEW_GAMES_DEFAULT = 0
# Never, and the two ends of the ladder the owner may pick between. 1 is bullet-and-slower,
# which is every game there is; 4 is classical, which with `speed_rank`'s reading of an
# absent speed also covers the games that arrive without a clock.
HIDE_ENGINE_NEVER = 0
HIDE_ENGINE_MAX_SPEED = speed_rank(Speed.CLASSICAL)
# The levels an install that configured nothing asks Maia at: 2000 by default (while
# Maia-3 supports configuring levels up to 2600).
MAIA_ELOS_DEFAULT: tuple[int, ...] = (MAIA_DEFAULT_RATING,)
# Off, because most owners never play correspondence: the rail entry and the routes only
# exist once this is on.
CORRESPONDENCE_ENABLED_DEFAULT = 0
# Off on a fresh installation, for the reason correspondence is: a first run shows what
# importing and reading games needs and nothing else. An installation from before the
# switch existed is turned on by its migration instead, so nobody loses a screen.
ASSISTANT_ENABLED_DEFAULT = 0
REPERTOIRE_ENABLED_DEFAULT = 0
MAIA_ENABLED_DEFAULT = 0
NOTE_SHARING_ENABLED_DEFAULT = 0
NOTE_PREVIEWS_ENABLED_DEFAULT = 0
# Three candidate moves is the shape of correspondence work: the question is which of a
# handful of moves survives a week of looking, not what the single best move is.
CORRESPONDENCE_MULTIPV_DEFAULT = 3
# The machine's cores minus two, which is what the environment variable defaulted to for as
# long as it was the only way to set this. Worked out once at import: it is a fact about
# the machine the process runs on, not about a request.
ANALYSIS_CONCURRENCY_DEFAULT = default_analysis_concurrency()
# Forty million nodes is a minute or two of a modern Stockfish on a few cores: long enough
# that the verdict is worth keeping in the tree, short enough that an expansion of a dozen
# positions finishes while the owner is still looking at the board. Almost two orders of
# magnitude above the analysis pass's per-position budget, because a task is one position
# rather than eighty.
CORRESPONDENCE_TASK_NODES_DEFAULT = 40_000_000
# Three lines, for the reason a search keeps three: expansion turns the first moves of
# these lines into children, and the question a correspondence player is asking is which of
# three or four moves survives.
CORRESPONDENCE_TASK_MULTIPV_DEFAULT = 3

# A budget of no nodes at all is not a cheaper pass, it is no pass; there is deliberately
# no ceiling, because how long the owner is willing to wait is theirs to decide.
MIN_NODES = 1
MIN_MULTIPV = 1
# Five, the same ceiling the Analyse dialog offers and a correspondence search keeps: as many
# lines as an engine pane can be read at a glance.
MAX_ANALYSIS_MULTIPV = 5
# The thresholds are win percentage, which is the whole of the scale.
MIN_THRESHOLD = 0.0
MAX_THRESHOLD = 100.0
# A flag's range: off, on, and nothing in between for a clamp to land on.
FLAG_OFF = 0
FLAG_ON = 1
# Five candidates is as many as an engine pane can be read at a glance, and every extra
# line is engine time taken off the ones that matter.
MAX_CORRESPONDENCE_MULTIPV = 5
# One process is the least a queue can drain with; sixty-four is more engine processes
# than any single machine this runs on has cores for, so a bigger number is a typo.
MAX_ANALYSIS_CONCURRENCY = 64
# How many Maia levels one deployment may carry. Every level is a full extra policy query
# per ply of every run, so this is a budget as much as a UI limit; five columns is also
# about as many as the game panel can put side by side and still be read.
MAX_MAIA_ELOS = 5


class SettingsError(ValueError):
    """A change to the settings that is not a coherent set of them."""


@dataclass(frozen=True, slots=True)
class Setting:
    """One stored number: what it falls back to, and the range it is pulled into."""

    key: str
    default: int | float
    low: int | float
    high: int | float | None
    whole: bool

    def clamp(self, value: int | float) -> int | float:
        """The value brought inside what this setting can mean."""
        pulled = max(self.low, value if self.high is None else min(self.high, value))
        return int(pulled) if self.whole else float(pulled)


SETTINGS: tuple[Setting, ...] = (
    Setting(
        key=MAIA_TARGET_ELO,
        # Unconfigured installs default to 2000; Maia-3 builds accept up to 2600.
        default=MAIA_DEFAULT_RATING,
        low=MAIA_MIN_RATING,
        high=MAIA_MAX_RATING,
        whole=True,
    ),
    Setting(
        key=MAIA_ON_ANALYSIS,
        default=MAIA_ON_ANALYSIS_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=MAIA_BOTH_SIDES,
        default=MAIA_BOTH_SIDES_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=ANALYSIS_NODES, default=ANALYSIS_NODES_DEFAULT, low=MIN_NODES, high=None, whole=True
    ),
    Setting(
        key=ANALYSIS_MULTIPV,
        default=ANALYSIS_MULTIPV_DEFAULT,
        low=MIN_MULTIPV,
        high=MAX_ANALYSIS_MULTIPV,
        whole=True,
    ),
    Setting(
        key=INACCURACY_THRESHOLD,
        default=INACCURACY_DEFAULT,
        low=MIN_THRESHOLD,
        high=MAX_THRESHOLD,
        whole=False,
    ),
    Setting(
        key=MISTAKE_THRESHOLD,
        default=MISTAKE_DEFAULT,
        low=MIN_THRESHOLD,
        high=MAX_THRESHOLD,
        whole=False,
    ),
    Setting(
        key=BLUNDER_THRESHOLD,
        default=BLUNDER_DEFAULT,
        low=MIN_THRESHOLD,
        high=MAX_THRESHOLD,
        whole=False,
    ),
    Setting(
        key=HIDE_ENGINE_NEW_GAMES,
        default=HIDE_ENGINE_NEW_GAMES_DEFAULT,
        low=HIDE_ENGINE_NEVER,
        high=HIDE_ENGINE_MAX_SPEED,
        whole=True,
    ),
    Setting(
        key=CORRESPONDENCE_ENABLED,
        default=CORRESPONDENCE_ENABLED_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=ASSISTANT_ENABLED,
        default=ASSISTANT_ENABLED_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=REPERTOIRE_ENABLED,
        default=REPERTOIRE_ENABLED_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=MAIA_ENABLED,
        default=MAIA_ENABLED_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=NOTE_SHARING_ENABLED,
        default=NOTE_SHARING_ENABLED_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=NOTE_PREVIEWS_ENABLED,
        default=NOTE_PREVIEWS_ENABLED_DEFAULT,
        low=FLAG_OFF,
        high=FLAG_ON,
        whole=True,
    ),
    Setting(
        key=CORRESPONDENCE_MULTIPV,
        default=CORRESPONDENCE_MULTIPV_DEFAULT,
        low=MIN_MULTIPV,
        high=MAX_CORRESPONDENCE_MULTIPV,
        whole=True,
    ),
    Setting(
        key=ANALYSIS_CONCURRENCY,
        default=ANALYSIS_CONCURRENCY_DEFAULT,
        low=MIN_ANALYSIS_CONCURRENCY,
        high=MAX_ANALYSIS_CONCURRENCY,
        whole=True,
    ),
    Setting(
        key=CORRESPONDENCE_TASK_NODES,
        default=CORRESPONDENCE_TASK_NODES_DEFAULT,
        low=MIN_NODES,
        high=None,
        whole=True,
    ),
    Setting(
        key=CORRESPONDENCE_TASK_MULTIPV,
        default=CORRESPONDENCE_TASK_MULTIPV_DEFAULT,
        low=MIN_MULTIPV,
        high=MAX_CORRESPONDENCE_MULTIPV,
        whole=True,
    ),
)

BY_KEY: dict[str, Setting] = {setting.key: setting for setting in SETTINGS}
KEYS: tuple[str, ...] = tuple(BY_KEY)

# The three that are only meaningful as a rising set, in the order they have to rise in.
THRESHOLD_KEYS = (INACCURACY_THRESHOLD, MISTAKE_THRESHOLD, BLUNDER_THRESHOLD)


# --- reading --------------------------------------------------------------


def stored(session: Session, key: str) -> int | float | None:
    """What is stored under `key`, or None because nobody has set it.

    Clamped on the way out as well as on the way in: the row is a JSON value in a database
    a person can open, and no caller of this should have to defend itself against one that
    was edited by hand.
    """
    row = session.get(AppSetting, key)
    return _clean(BY_KEY[key], None if row is None else row.value)


def read(session: Session) -> dict[str, int | float | None]:
    """Every setting as it is stored — None for each one nobody has set."""
    rows = {row.key: row.value for row in session.scalars(select(AppSetting))}
    return {key: _clean(BY_KEY[key], rows.get(key)) for key in KEYS}


def clean_maia_elos(values: object) -> list[int]:
    """Whatever was given as the deployment's Maia levels, as levels it can have.

    Sorted, deduped, each pulled inside what the model can answer for, and no more than
    `MAX_MAIA_ELOS` of them — the lowest ones win a list that is too long, because a
    truncation has to be decided somewhere and dropping the top of the range keeps the
    levels nearest the owner's own play. Anything that is not a rating is dropped rather
    than refused, and a list with nothing left in it is the default: there is no such thing
    as a deployment that asks Maia at no rating at all.
    """
    if isinstance(values, bool) or isinstance(values, int | float):
        values = [values]
    if not isinstance(values, list | tuple):
        return list(MAIA_ELOS_DEFAULT)
    setting = BY_KEY[MAIA_TARGET_ELO]
    levels = {
        int(setting.clamp(value))
        for value in values
        if not isinstance(value, bool) and isinstance(value, int | float)
    }
    if not levels:
        return list(MAIA_ELOS_DEFAULT)
    return sorted(levels)[:MAX_MAIA_ELOS]


def get_maia_elos(session: Session) -> list[int]:
    """Every rating Maia is asked at on this deployment, lowest first.

    The list row if there is one, else the single target elo an install from before the
    list existed still has (a migration converts it, so that fallback is for a row written
    by hand), else the default. Cleaned on the way out as well as on the way in, because
    this is JSON in a database a person can open.
    """
    row = session.get(AppSetting, MAIA_ELOS)
    if row is not None:
        cleaned = clean_maia_elos(row.value)
        if cleaned:
            return cleaned
    legacy = stored(session, MAIA_TARGET_ELO)
    if legacy is not None:
        return [int(legacy)]
    return list(MAIA_ELOS_DEFAULT)


def set_maia_elos(session: Session, values: object | None) -> list[int]:
    """Store the levels, or clear them. Returns the levels in force afterwards.

    Clearing writes no row, exactly as the single settings do: "nobody chose" and "chose
    nothing" are one state, and the state is the default. The legacy `maia_target_elo` row
    goes on every write, so the two keys can never disagree about what is in force.
    """
    session.execute(delete(AppSetting).where(AppSetting.key.in_((MAIA_ELOS, MAIA_TARGET_ELO))))
    if values is None:
        session.commit()
        return list(MAIA_ELOS_DEFAULT)
    levels = clean_maia_elos(values)
    session.add(AppSetting(key=MAIA_ELOS, value=levels))
    session.commit()
    return levels


def get_maia_target_elo(session: Session) -> int:
    """The first rating Maia is asked at — what a caller that wants one level reads.

    Kept because plenty of them do: a runner plan carries one level over the wire for a
    client that predates the list, and a surface that shows a single number shows this one.
    """
    return get_maia_elos(session)[0]


def get_role_engine_id(session: Session, role: EngineRole) -> int | None:
    """The engine the owner assigned to this role, or None because nobody has.

    Only the id is stored, and only the id is answered: whether that engine still exists,
    is switched on, or is of a kind the role can use is `services.engines`'s question, and
    asking it here would put half of it in two places.
    """
    row = session.get(AppSetting, ROLE_KEYS[EngineRole(role)])
    if row is None:
        return None
    value = row.value
    if isinstance(value, bool) or not isinstance(value, int):
        # A hand-edited row. Unassigned is the honest reading of a value that is not an id.
        return None
    return value


def set_role_engine_id(session: Session, role: EngineRole, engine_id: int | None) -> int | None:
    """Assign an engine to a role, or unassign it. Returns what is assigned afterwards.

    None deletes the row rather than writing a null, as every other setting does: "the
    owner has not chosen" and "the owner chose nothing" are one state, and the state is
    that the role does not run.
    """
    key = ROLE_KEYS[EngineRole(role)]
    if engine_id is None:
        session.execute(delete(AppSetting).where(AppSetting.key == key))
        session.commit()
        return None
    row = session.get(AppSetting, key)
    if row is None:
        session.add(AppSetting(key=key, value=int(engine_id)))
    else:
        row.value = int(engine_id)
    session.commit()
    return int(engine_id)


def get_lichess_token(session: Session) -> str | None:
    """The owner's Lichess personal API token, or None because nobody has pasted one.

    Read at the moment it is needed rather than held anywhere, so a token pasted into the
    page is in force for the next lookup and a token revoked upstream is not cached past
    the request that discovers it. Anything in the row that is not a non-empty string is
    read as no token at all — the same treatment a hand-edited engine id gets.
    """
    row = session.get(AppSetting, LICHESS_TOKEN)
    if row is None or not isinstance(row.value, str):
        return None
    return row.value.strip() or None


def set_lichess_token(session: Session, value: str | None) -> str | None:
    """Store a token, or clear it. Returns what is stored afterwards.

    An empty string clears rather than stores: a form that posts a blank box means "take
    it away", and there is no use for a row holding nothing. Cleared, the row is deleted —
    "the owner has not chosen" is the absence of a row here as it is everywhere else.
    """
    return set_lichess_connection(session, value, None)


def get_lichess_username(session: Session) -> str | None:
    """The Lichess account the stored token signed in as, or None for a pasted token."""
    if get_lichess_token(session) is None:
        return None
    row = session.get(AppSetting, LICHESS_USERNAME)
    if row is None or not isinstance(row.value, str):
        return None
    return row.value.strip() or None


def set_lichess_connection(session: Session, token: str | None, username: str | None) -> str | None:
    """Store a token with the account it belongs to, or clear both. Returns the token.

    One write for the pair, so a token is never left beside the name of the account an
    earlier token belonged to.
    """
    token = (token or "").strip()
    username = (username or "").strip() if token else ""
    for key, value in ((LICHESS_TOKEN, token), (LICHESS_USERNAME, username)):
        row = session.get(AppSetting, key)
        if not value:
            if row is not None:
                session.delete(row)
        elif row is None:
            session.add(AppSetting(key=key, value=value))
        else:
            row.value = value
    session.commit()
    return token or None


def get_queue_paused(session: Session) -> bool:
    """Whether the owner has stopped the workers claiming new runs.

    No row means not paused: a deployment that has never touched the button drains its
    queue, which is the only state an install can be in before there is a button to press.
    """
    row = session.get(AppSetting, QUEUE_PAUSED)
    return False if row is None else bool(row.value)


def set_queue_paused(session: Session, paused: bool) -> bool:
    """Pause or resume the queue. Returns the state in force afterwards.

    Resuming deletes the row rather than writing a 0, the way every other write here treats
    "the owner has not chosen": there is one fallback and it is the absence of a row.
    """
    if not paused:
        session.execute(delete(AppSetting).where(AppSetting.key == QUEUE_PAUSED))
        session.commit()
        return False
    row = session.get(AppSetting, QUEUE_PAUSED)
    if row is None:
        session.add(AppSetting(key=QUEUE_PAUSED, value=FLAG_ON))
    else:
        row.value = FLAG_ON
    session.commit()
    return True


def get_tour_seen(session: Session) -> bool:
    """Whether the owner has been through the orientation tour, or waved it away.

    No row means they have not: an install nobody has opened is exactly the install the
    tour is for, which is why the absence of a row is the state that starts it.
    """
    row = session.get(AppSetting, TOUR_SEEN)
    return False if row is None else bool(row.value)


def set_tour_seen(session: Session, seen: bool) -> bool:
    """Record the tour as done, or put it back. Returns the state in force afterwards.

    "Show the tour again" writes False, which deletes the row rather than storing a 0 —
    the same treatment every other write here gives "the owner has not chosen".
    """
    if not seen:
        session.execute(delete(AppSetting).where(AppSetting.key == TOUR_SEEN))
        session.commit()
        return False
    row = session.get(AppSetting, TOUR_SEEN)
    if row is None:
        session.add(AppSetting(key=TOUR_SEEN, value=FLAG_ON))
    else:
        row.value = FLAG_ON
    session.commit()
    return True


def get_engine_discovery_done(session: Session) -> bool:
    """Whether the first-start look for a Stockfish has been settled on this installation.

    No row means it has not, which is what every installation is before its first start.
    """
    row = session.get(AppSetting, ENGINE_DISCOVERY_DONE)
    return False if row is None else bool(row.value)


def set_engine_discovery_done(session: Session) -> None:
    """Record the look as settled. There is no undoing it: it happens once per installation."""
    row = session.get(AppSetting, ENGINE_DISCOVERY_DONE)
    if row is None:
        session.add(AppSetting(key=ENGINE_DISCOVERY_DONE, value=FLAG_ON))
    else:
        row.value = FLAG_ON
    session.commit()


# What a column id may look like. The web app's list is the authority on which ids exist; this
# only keeps a row from holding something no build could ever have named, such as a paragraph.
GAME_COLUMN_ID = re.compile(r"[a-z][a-z0-9_]{0,31}")
# Four times the columns the list has today: room for ids a newer build adds, and a ceiling
# on what a stray client can make every page load read back.
MAX_GAME_COLUMNS = 64


def clean_game_columns(value: object) -> dict[str, list[str]] | None:
    """Whatever was given as the games list's columns, as an arrangement, or None.

    `order` keeps the strings shaped like an id, the first of any repeat, at most
    `MAX_GAME_COLUMNS` of them; `hidden` keeps the ids that are in `order`. Unknown but
    well-formed ids stay where they are, because a newer build may know them. None is "this
    says nothing" — not a dict, no list under `order`, or nothing left in it — and the caller
    reads that as the default rather than as a list with no columns, which is not a state.
    """
    if not isinstance(value, Mapping):
        return None
    raw_order = value.get("order")
    if not isinstance(raw_order, list):
        return None
    order: list[str] = []
    for item in raw_order:
        if isinstance(item, str) and GAME_COLUMN_ID.fullmatch(item) and item not in order:
            order.append(item)
            if len(order) == MAX_GAME_COLUMNS:
                break
    if not order:
        return None
    raw_hidden = value.get("hidden")
    listed = set(order)
    hidden: list[str] = []
    for item in raw_hidden if isinstance(raw_hidden, list) else []:
        if isinstance(item, str) and item in listed and item not in hidden:
            hidden.append(item)
    return {"order": order, "hidden": hidden}


def get_game_columns(session: Session) -> dict[str, list[str]]:
    """The games list's columns as the owner arranged them, or empty lists for the default.

    Empty rather than a list of ids, because the ids and their default order are the web
    app's: an install that never opened the menu shows whatever the running build ships.
    Cleaned on the way out as well, because the row is JSON a person can edit by hand.
    Read past the identity map: `set_game_columns` writes with a Core upsert, which leaves a
    row this session loaded earlier holding the old value (sessions here do not expire on
    commit).
    """
    row = session.get(AppSetting, GAME_COLUMNS, populate_existing=True)
    cleaned = None if row is None else clean_game_columns(row.value)
    return cleaned if cleaned is not None else {"order": [], "hidden": []}


def set_game_columns(session: Session, value: Mapping[str, object] | None) -> dict[str, list[str]]:
    """Store the arrangement, or put the default back. Returns what is in force afterwards.

    None, or a value with nothing usable in it, deletes the row: the default is the absence
    of a row here as everywhere else, and an empty arrangement is not one. The write is a
    single upsert rather than a read and an add, because two first saves in quick succession
    reach the threadpool together, and the second add would collide on the key.
    """
    cleaned = None if value is None else clean_game_columns(value)
    if cleaned is None:
        session.execute(delete(AppSetting).where(AppSetting.key == GAME_COLUMNS))
    else:
        # An ON CONFLICT update runs no Python-side `onupdate`, so the stamp is set here.
        session.execute(
            sqlite_insert(AppSetting)
            .values(key=GAME_COLUMNS, value=cleaned, updated_at=utcnow())
            .on_conflict_do_update(
                index_elements=[AppSetting.key],
                set_={"value": cleaned, "updated_at": utcnow()},
            )
        )
    session.commit()
    return get_game_columns(session)


def get_note_symbols(session: Session) -> list[object]:
    """The owner's own note symbols as the row holds them, unchecked; empty without a row.

    `services.note_symbols.own_symbols` is the one to call: it knows what an entry may be.
    The column rather than the row, for the reason `get_note_link_secret` gives.
    """
    value = session.scalar(select(AppSetting.value).where(AppSetting.key == NOTE_SYMBOLS))
    return value if isinstance(value, list) else []


def set_note_symbols(session: Session, value: list[dict[str, str]]) -> None:
    """Store the owner's own note symbols, already checked. An empty list deletes the row.

    One upsert, for the reason `set_game_columns` gives.
    """
    if not value:
        session.execute(delete(AppSetting).where(AppSetting.key == NOTE_SYMBOLS))
    else:
        session.execute(
            sqlite_insert(AppSetting)
            .values(key=NOTE_SYMBOLS, value=value, updated_at=utcnow())
            .on_conflict_do_update(
                index_elements=[AppSetting.key],
                set_={"value": value, "updated_at": utcnow()},
            )
        )
    session.commit()


def get_note_symbol_pins(session: Session) -> list[object] | None:
    """The signs pinned to the note box, unchecked, or None where nobody has chosen any.

    `services.note_symbols.pinned_symbols` is the one to call, as above.
    """
    value = session.scalar(select(AppSetting.value).where(AppSetting.key == NOTE_SYMBOL_PINS))
    return value if isinstance(value, list) else None


def set_note_symbol_pins(session: Session, value: list[str]) -> None:
    """Store the pinned signs, already checked. An empty list is kept: it is a choice too."""
    session.execute(
        sqlite_insert(AppSetting)
        .values(key=NOTE_SYMBOL_PINS, value=value, updated_at=utcnow())
        .on_conflict_do_update(
            index_elements=[AppSetting.key],
            set_={"value": value, "updated_at": utcnow()},
        )
    )
    session.commit()


# 32 random bytes as `token_urlsafe` spells them. A row holding anything shorter was not
# written here, and signing with it would make links somebody could forge.
NOTE_LINK_SECRET_BYTES = 32
NOTE_LINK_SECRET_LENGTH = 43


def get_note_link_secret(session: Session) -> str | None:
    """The key the note links are signed with, or None because no link was ever made.

    The column rather than the row, so the answer is never the identity map's: the insert in
    `ensure_note_link_secret` may have lost to another request's. A value that is no usable
    key reads as none, so no link signed with it is ever accepted.
    """
    value = session.scalar(select(AppSetting.value).where(AppSetting.key == NOTE_LINK_SECRET))
    if not isinstance(value, str) or len(value) < NOTE_LINK_SECRET_LENGTH:
        return None
    return value


def ensure_note_link_secret(session: Session) -> str:
    """The key the note links are signed with, made the first time it is asked for.

    Insert-or-ignore and then read, rather than a read and an add: two first requests reach
    the threadpool together, and both have to sign with the one key that was stored.
    """
    secret = get_note_link_secret(session)
    if secret is not None:
        return secret
    session.execute(
        sqlite_insert(AppSetting)
        .values(
            key=NOTE_LINK_SECRET,
            value=secrets.token_urlsafe(NOTE_LINK_SECRET_BYTES),
            updated_at=utcnow(),
        )
        .on_conflict_do_nothing(index_elements=[AppSetting.key])
    )
    session.commit()
    secret = get_note_link_secret(session)
    if secret is None:
        # Only a row edited by hand gets here: the insert left it alone, and signing with it
        # would make links somebody could forge.
        raise SettingsError(
            f"the app_settings row {NOTE_LINK_SECRET!r} holds no usable key; delete that row"
        )
    return secret


def _flag(session: Session, key: str) -> bool:
    """One 0/1 setting as the bool its callers want, its default where no row says."""
    value = stored(session, key)
    return bool(BY_KEY[key].default if value is None else value)


def get_maia_on_analysis(session: Session) -> bool:
    """Whether a run queued now — the import pass or one a person asked for — also asks the
    human-move model. Copied onto the run as `AnalysisRun.maia` when it is queued. Never
    while Maia is switched off, whatever this setting is left at."""
    return get_maia_enabled(session) and _flag(session, MAIA_ON_ANALYSIS)


def get_maia_both_sides(session: Session) -> bool:
    """Whether Maia is asked about every ply, or only the ones the owner moved in."""
    return _flag(session, MAIA_BOTH_SIDES)


def get_hide_engine_new_games(session: Session) -> int:
    """From which speed a game the owner imports now arrives with its engine hidden.

    0 is never; 1 to 4 is a rank on the `Speed` ladder meaning that speed and everything
    slower. Read when the game is stored (`import_service.ingest_game`) and turned into
    `Game.engine_hidden` by `hides_engine`, so moving it later moves no game already in the
    library — the same rule a run's budget follows.
    """
    value = stored(session, HIDE_ENGINE_NEW_GAMES)
    return HIDE_ENGINE_NEW_GAMES_DEFAULT if value is None else int(value)


def hides_engine(threshold: int, speed: Speed | None) -> bool:
    """Whether a game at this speed arrives quiet under this threshold.

    Here rather than in the import service because the reading of the number is the
    setting's, not the importer's: the importer knows only that it has a speed and an
    answer to ask for.
    """
    return threshold != HIDE_ENGINE_NEVER and speed_rank(speed) >= threshold


def get_analysis_nodes(session: Session) -> int:
    """The node budget of the analysis pass, as the next import-priority run will carry it —
    and what a requested run falls back to when it names no limit of its own."""
    value = stored(session, ANALYSIS_NODES)
    return ANALYSIS_NODES_DEFAULT if value is None else int(value)


def get_analysis_multipv(session: Session) -> int:
    """How many lines the analysis pass keeps, and a requested run unless it says otherwise."""
    value = stored(session, ANALYSIS_MULTIPV)
    return ANALYSIS_MULTIPV_DEFAULT if value is None else int(value)


def get_correspondence_enabled(session: Session) -> bool:
    """Whether correspondence mode exists for this owner at all.

    Off unless it has been switched on: the rail entry is hidden and the routes redirect
    home, so an owner who never plays correspondence never sees the mode.
    """
    return _flag(session, CORRESPONDENCE_ENABLED)


def get_assistant_enabled(session: Session) -> bool:
    """Whether the AI assistant's door is open: `/mcp` answers and keys can be minted.

    Read per request rather than when the transport is mounted — the route exists from
    start-up either way (`api.app._mount_mcp`), so the switch takes effect on the next
    request without a restart.
    """
    return _flag(session, ASSISTANT_ENABLED)


def get_repertoire_enabled(session: Session) -> bool:
    """Whether the repertoire exists for this owner: its page, its place in the Board's
    position panel and its MCP tools.

    The stored trees are untouched by the switch; off only stops showing them.
    """
    return _flag(session, REPERTOIRE_ENABLED)


def get_maia_enabled(session: Session) -> bool:
    """Whether Maia exists for this owner: asked by runs and the Board, shown on games.

    Off, no engine holds the human-move role (`engines.engine_for_role`), which is the one
    gate every caller goes through. The assignment and the stored predictions stay.
    """
    return _flag(session, MAIA_ENABLED)


def get_note_previews_enabled(session: Session) -> bool:
    """Whether a signed note link shows its note to somebody who is not signed in.

    Both switches, because the second one means nothing on its own: turning note sharing
    off closes every link already sent, whatever the switch below it was left at.
    """
    return _flag(session, NOTE_SHARING_ENABLED) and _flag(session, NOTE_PREVIEWS_ENABLED)


def get_correspondence_multipv(session: Session) -> int:
    """How many lines a correspondence search over one node keeps, unless it says otherwise."""
    value = stored(session, CORRESPONDENCE_MULTIPV)
    return CORRESPONDENCE_MULTIPV_DEFAULT if value is None else int(value)


ConcurrencySource = Literal["env", "setting", "default"]


def analysis_concurrency_source(
    session: Session, settings: Settings | None = None
) -> ConcurrencySource:
    """Which of the three decides the cap: the environment variable, the stored row, or
    neither. The page shows the field read-only under `env`, because a save there would
    change nothing."""
    resolved = settings or get_settings()
    if resolved.analysis_concurrency is not None:
        return "env"
    return "default" if stored(session, ANALYSIS_CONCURRENCY) is None else "setting"


def get_analysis_concurrency(session: Session, settings: Settings | None = None) -> int:
    """How many engine processes the analysis queue runs on this host at once.

    The environment variable wins when it is set, then the stored row, then the machine's
    cores minus two. Read when the workers start, and again by the settings route on every
    save, which hands the answer to `AnalysisWorkers.resize` — so a change here needs no
    restart. The correspondence searches draw on the same pool, so this is their cap too.
    """
    resolved = settings or get_settings()
    if resolved.analysis_concurrency is not None:
        return max(MIN_ANALYSIS_CONCURRENCY, int(resolved.analysis_concurrency))
    value = stored(session, ANALYSIS_CONCURRENCY)
    return ANALYSIS_CONCURRENCY_DEFAULT if value is None else int(value)


def get_correspondence_task_nodes(session: Session) -> int:
    """The node budget one correspondence task is queued with.

    Read when the task is queued and copied onto its `AnalysisRun`, exactly as the analysis
    pass's budget is: a task already waiting in the queue keeps what it was queued
    with, and changing this sizes the next one.
    """
    value = stored(session, CORRESPONDENCE_TASK_NODES)
    return CORRESPONDENCE_TASK_NODES_DEFAULT if value is None else int(value)


def get_correspondence_task_multipv(session: Session) -> int:
    """How many lines one correspondence task keeps, and how wide an expansion is that names
    no width of its own: expansion turns the first moves of those lines into children. A
    task that a wider expansion queues keeps more (`correspondence.queue_task`)."""
    value = stored(session, CORRESPONDENCE_TASK_MULTIPV)
    return CORRESPONDENCE_TASK_MULTIPV_DEFAULT if value is None else int(value)


def get_thresholds(session: Session) -> tuple[float, float, float]:
    """The three classification thresholds in force, in the order they rise."""
    values = read(session)
    inaccuracy, mistake, blunder = (_or_default(values, key) for key in THRESHOLD_KEYS)
    return inaccuracy, mistake, blunder


def _or_default(values: Mapping[str, int | float | None], key: str) -> float:
    """One threshold as it would be in force: the value given, else the key's default."""
    value = values.get(key)
    return float(BY_KEY[key].default if value is None else value)


# --- writing --------------------------------------------------------------


def set_value(session: Session, key: str, value: int | float | None) -> int | float | None:
    """Store one setting, or clear it. Returns what is in force afterwards.

    None deletes the row rather than writing a null, because "the owner has not chosen"
    and "the owner chose nothing" have to stay the same state — there is one fallback and
    it is the absence of a row.

    This is the single-value primitive; the rule that the three thresholds rise belongs to
    a write that knows all three, which is `replace`.
    """
    setting = BY_KEY[key]
    if value is None:
        session.execute(delete(AppSetting).where(AppSetting.key == key))
        session.commit()
        return None

    pulled = setting.clamp(value)
    row = session.get(AppSetting, key)
    if row is None:
        session.add(AppSetting(key=key, value=pulled))
    else:
        row.value = pulled
    session.commit()
    return pulled


def set_maia_target_elo(session: Session, value: int | None) -> int:
    """Ask Maia at this one level and nothing else. Returns the level in force after.

    The list, set to one entry — which is what "the target elo" now means. None is not a
    third state here: it clears the row, and the level in force is the default.
    """
    return set_maia_elos(session, None if value is None else [value])[0]


def replace(
    session: Session, values: Mapping[str, int | float | None]
) -> dict[str, int | float | None]:
    """Write the whole of the settings at once. Returns what is in force afterwards.

    Whole, not a patch: a key that is missing from `values` means the same as one given as
    null — cleared, back to its default. That is what makes the answer to a save the state
    of the deployment rather than a diff someone has to apply in their head.

    The two switches of note sharing and Maia's are the exception: left out, they stay as
    they are, and only a null clears them. A settings page that has been open for a while
    saves the values it was loaded with, and carrying these along would reopen links the
    owner has closed since, or switch off the Maia a runner has just brought along. For the
    same reason the previews never outlive sharing: with that off they are cleared, whatever
    was sent.

    Switching Maia off also takes the waiting fills out of the queue, in the same commit,
    and stops the Board's warm process.

    The clamps run first and the ordering rule second, on the values that would actually be
    in force, so that "inaccuracy 30, mistake 20" is refused whether the numbers came from
    the form or from the defaults underneath the boxes it left empty. Nothing is written
    unless the whole set is coherent.
    """
    wanted: dict[str, int | float | None] = {}
    for key in KEYS:
        if key in KEPT_KEYS and key not in values:
            wanted[key] = stored(session, key)
            continue
        value = values.get(key)
        wanted[key] = None if value is None else BY_KEY[key].clamp(value)
    if not wanted[NOTE_SHARING_ENABLED]:
        wanted[NOTE_PREVIEWS_ENABLED] = None
    _require_rising_thresholds(wanted)
    maia_goes_off = get_maia_enabled(session) and not wanted[MAIA_ENABLED]

    session.execute(delete(AppSetting).where(AppSetting.key.in_(KEYS)))
    session.add_all(
        [AppSetting(key=key, value=value) for key, value in wanted.items() if value is not None]
    )
    if maia_goes_off:
        # Imported here because the analysis service reads its settings through this module.
        from backend.services import maia_live, maia_model, maia_switch

        maia_switch.drop_waiting_fills(session)
    session.commit()
    if maia_goes_off:
        maia_live.shutdown()
        maia_model.abandon()
    return wanted


def _require_rising_thresholds(wanted: Mapping[str, int | float | None]) -> None:
    """Refuse a set of thresholds that does not rise; a clamp cannot rescue one.

    Every other bad number has a nearest sensible one and is pulled to it. This does not:
    a deployment where an inaccuracy costs more than a blunder classifies nothing, and
    silently reordering the numbers would answer a save with a form the owner did not fill
    in.
    """
    inaccuracy, mistake, blunder = (_or_default(wanted, key) for key in THRESHOLD_KEYS)
    if not inaccuracy < mistake < blunder:
        raise SettingsError(
            "the classification thresholds have to rise: inaccuracy < mistake < blunder, "
            f"and {inaccuracy:g} < {mistake:g} < {blunder:g} is not. Every threshold left "
            "empty is its default (5, 10, 15 win-percentage points)."
        )


def _clean(setting: Setting, value: object) -> int | float | None:
    """A stored JSON value as this setting's number, or None where it is not one."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return setting.clamp(value)


# --- the sync schedule ----------------------------------------------------


# The floor. Every sync is at least one request to a public API per account, and the
# archives answer nothing new inside a minute anyway; below this the box is a typo.
MIN_AUTO_SYNC_MINUTES = 1


def get_auto_sync_minutes(session: Session) -> int | None:
    """Minutes between scheduled syncs, or None because the owner has not switched it on.

    Anything in the row that is not a whole number at or above the floor is read as off —
    the same treatment a hand-edited engine id gets.
    """
    row = session.get(AppSetting, AUTO_SYNC_MINUTES)
    if row is None or isinstance(row.value, bool) or not isinstance(row.value, int | float):
        return None
    minutes = int(row.value)
    return minutes if minutes >= MIN_AUTO_SYNC_MINUTES else None


def set_auto_sync_minutes(session: Session, minutes: int | None) -> int | None:
    """Schedule a sync every `minutes`, or switch it off. Returns what is in force.

    Off deletes the row rather than writing a 0, the way every other write here treats
    "the owner has not chosen". A value under the floor is pulled up to it rather than
    refused: the box said "as often as you can", and this is that.
    """
    if minutes is None:
        session.execute(delete(AppSetting).where(AppSetting.key == AUTO_SYNC_MINUTES))
        session.commit()
        return None
    wanted = max(MIN_AUTO_SYNC_MINUTES, int(minutes))
    row = session.get(AppSetting, AUTO_SYNC_MINUTES)
    if row is None:
        session.add(AppSetting(key=AUTO_SYNC_MINUTES, value=wanted))
    else:
        row.value = wanted
    session.commit()
    return wanted


def get_disabled_sync_sources(session: Session) -> list[str]:
    row = session.get(AppSetting, "disabled_sync_sources")
    return list(row.value) if row is not None and isinstance(row.value, list) else []


def set_disabled_sync_sources(session: Session, sources: list[str]) -> None:
    """Leave these platforms out of Sync all, the automatic sync and the live import.

    The first two read the list when they next run. The live import holds a stream open, so
    Lichess joining or leaving the list is announced for it to act on now. `sync` in the
    frame tells an open page that the box moved and not the sign-in.
    """
    # Imported here because `lichess_connection` reads its token through this module.
    from backend.services.lichess_connection import EVENT_CONNECTION

    lichess = str(Platform.LICHESS)
    was_out = lichess in get_disabled_sync_sources(session)
    row = session.get(AppSetting, "disabled_sync_sources")
    if row is None:
        session.add(AppSetting(key="disabled_sync_sources", value=sorted(set(sources))))
    else:
        row.value = sorted(set(sources))
    session.commit()
    if (lichess in sources) != was_out:
        events_service.emit({"event": EVENT_CONNECTION, "sync": lichess not in sources})
