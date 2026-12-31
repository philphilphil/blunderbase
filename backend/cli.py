from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import signal
import sys
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from typing import Any

from backend import __version__
from backend.config import Settings, get_settings
from backend.db.enums import EngineKind, EngineRole, JobStatus, Platform
from backend.db.migrate import head_revision, upgrade_to_head
from backend.db.session import reset_engines, session_scope
from backend.services import accounts as accounts_service
from backend.services import analysis as analysis_service
from backend.services import auth as auth_service
from backend.services import backups as backups_service
from backend.services import engines as engines_service
from backend.services import explorer as explorer_service
from backend.services import games as games_service
from backend.services import import_service
from backend.services import runners as runners_service
from backend.services import stats as stats_service


def _positive_int(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


def _positive_float(value: str) -> float:
    number = float(value)
    if not number > 0:
        raise argparse.ArgumentTypeError("must be above zero")
    return number


def _lines(value: str) -> int:
    """`--lines`: refused past five rather than clamped, the way the dialog's field is."""
    number = int(value)
    if not 1 <= number <= 5:
        raise argparse.ArgumentTypeError("must be 1 to 5")
    return number


def _ply_range(value: str) -> tuple[int, int]:
    """`--ply-range 40:80`: the moves a requested run should look at, end exclusive."""
    start, separator, end = value.partition(":")
    if not separator:
        raise argparse.ArgumentTypeError("expected START:END, e.g. 40:80")
    try:
        window = (int(start), int(end))
    except ValueError:
        raise argparse.ArgumentTypeError("expected START:END, e.g. 40:80") from None
    if window[0] < 0 or window[1] <= window[0]:
        raise argparse.ArgumentTypeError("START must be below END and not negative")
    return window


def _date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise argparse.ArgumentTypeError("expected YYYY-MM-DD") from None


def _option(value: str) -> tuple[str, str]:
    """`--option Threads=8`, as a pair. The engine's own declaration does the coercing.

    Left as a string on purpose: `validate_options` asks the binary what type it declared
    the option with and parses against that, so guessing here — `8` an int, `true` a bool —
    would only be a second, worse answer to a question the engine already answers.
    """
    name, separator, setting = value.partition("=")
    if not separator or not name.strip():
        raise argparse.ArgumentTypeError("expected NAME=VALUE, e.g. Threads=8")
    return name.strip(), setting.strip()


def build_parser(settings: Settings | None = None) -> argparse.ArgumentParser:
    settings = settings or get_settings()
    parser = argparse.ArgumentParser(prog="blunderbase", description="A personal chess database")
    # Handled while parsing, so it answers before the required subcommand is missed.
    parser.add_argument("--version", action="version", version=f"blunderbase {__version__}")
    commands = parser.add_subparsers(dest="command", required=True)

    serve = commands.add_parser(
        "serve", help="run the HTTP API, the analysis workers and MCP at /mcp"
    )
    serve.add_argument("--host", default=settings.host)
    serve.add_argument("--port", type=int, default=settings.port)
    serve.add_argument("--reload", action="store_true")

    imports = commands.add_parser("import", help="import games from a source")
    imports.add_argument("source", choices=sorted(import_service.SOURCES))
    imports.add_argument(
        "target",
        nargs="?",
        help="the PGN file to read (pgn) or the account to sync (lichess, chesscom, fics)",
    )
    imports.add_argument("--username", help="the account to sync (lichess, chesscom, fics)")
    imports.add_argument("--path", help="the PGN file to read (pgn)")
    imports.add_argument("--since", help="resume from this cursor instead of the stored one")
    imports.add_argument("--max-games", type=_positive_int, metavar="N", help="stop after N games")
    imports.add_argument(
        "--not-mine",
        action="store_true",
        help="the PGN holds somebody else's games (pgn): store them for study, count them "
        "in no statistic",
    )

    accounts = commands.add_parser("accounts", help="the usernames that make a game yours")
    account_commands = accounts.add_subparsers(dest="accounts_command", required=True)
    account_commands.add_parser("list", help="every account and the games attributed to it")
    add_account = account_commands.add_parser(
        "add", help="register an account and claim the games it has already played"
    )
    add_account.add_argument("platform", choices=[str(platform) for platform in Platform])
    add_account.add_argument("username")
    account_commands.add_parser(
        "reconcile", help="re-run owner attribution over the games already stored"
    )

    runners = commands.add_parser("runners", help="the machines allowed to run engine work")
    runner_commands = runners.add_subparsers(dest="runners_command", required=True)
    runner_commands.add_parser("list", help="every runner, what it advertises and its backlog")
    create_runner = runner_commands.add_parser(
        "create", help="register a runner and print its token and runner.yaml, once"
    )
    create_runner.add_argument("name")
    create_runner.add_argument(
        "--slots",
        type=_positive_int,
        default=1,
        metavar="N",
        help="engine jobs and analysis boards at once",
    )
    create_runner.add_argument(
        "--server", help="how the runner reaches this server; defaults to BLUNDERBASE_PUBLIC_URL"
    )
    revoke_runner = runner_commands.add_parser(
        "revoke", help="delete a runner, its token and the engines it advertised"
    )
    revoke_runner.add_argument("name")

    engines = commands.add_parser("engines", help="the engine binaries on THIS machine")
    engine_commands = engines.add_subparsers(dest="engines_command", required=True)
    engine_commands.add_parser("list", help="every engine row, where it lives and what it serves")
    add_engine = engine_commands.add_parser(
        "add", help="register a binary on this host and, optionally, give it its roles"
    )
    add_engine.add_argument("name")
    add_engine.add_argument("path", help="a file, a command line with arguments, or a name on PATH")
    add_engine.add_argument(
        "--kind", choices=[str(kind) for kind in EngineKind], default=str(EngineKind.UCI)
    )
    add_engine.add_argument(
        "--option",
        type=_option,
        action="append",
        default=[],
        metavar="NAME=VALUE",
        dest="options",
        help="a UCI option, validated against what the binary declares; repeatable",
    )
    add_engine.add_argument(
        "--role",
        choices=[str(role) for role in EngineRole],
        action="append",
        default=[],
        dest="roles",
        help="assign this engine to a role, taking it from whatever holds it; repeatable",
    )
    add_engine.add_argument(
        "--replace",
        action="store_true",
        help="update the engine of this name instead of refusing, and enable it",
    )
    add_engine.add_argument(
        "--disabled", action="store_true", help="register it without switching it on"
    )
    remove_engine = engine_commands.add_parser(
        "remove", help="delete an engine row and unqueue what only it could have run"
    )
    remove_engine.add_argument("name")

    analyze = commands.add_parser("analyze", help="enqueue engine analysis and run the queue")
    analyze.add_argument(
        "--game-id", type=_positive_int, help="one game; omit for every pending game"
    )
    analyze.add_argument("--fen", help="analyse one position instead of a game")
    analyze.add_argument(
        "--engine",
        metavar="NAME",
        help="the engine to run on, by name or id; omit for the analysis role's",
    )
    analyze.add_argument("--ply-range", type=_ply_range, metavar="START:END")
    analyze.add_argument(
        "--lines", type=_lines, metavar="N", help="lines kept per position, 1 to 5"
    )
    # One limit per move, as the Analyse dialog offers: a search stopped at whichever of
    # two limits came first would be neither number that was typed.
    stop = analyze.add_mutually_exclusive_group()
    stop.add_argument("--nodes", type=_positive_int, metavar="N", help="nodes per move")
    stop.add_argument("--depth", type=_positive_int, metavar="N", help="depth per move")
    stop.add_argument("--seconds", type=_positive_float, metavar="S", help="seconds per move")
    analyze.add_argument("--limit", type=_positive_int, metavar="N", help="queue at most N games")
    analyze.add_argument(
        "--queue-only", action="store_true", help="enqueue without running the workers"
    )
    analyze.add_argument(
        "--timeout", type=float, default=3600.0, help="give up waiting after this many seconds"
    )

    commands.add_parser(
        "set-password",
        help="set or replace the owner's browser password",
    )

    db = commands.add_parser("db", help="database maintenance")
    db_commands = db.add_subparsers(dest="db_command", required=True)
    db_commands.add_parser("upgrade", help="apply pending migrations")
    db_commands.add_parser(
        "rebuild-cards", help="recompute the stored card of every analysed game"
    )
    db_commands.add_parser(
        "rebuild-stats", help="recompute the stored stat summary of every analysed game"
    )
    db_commands.add_parser(
        "rebuild-book", help="recompute the explorer's precomputed book over every position"
    )
    db_commands.add_parser(
        "compact", help="shrink the database file to the size of what is in it"
    )
    backup = db_commands.add_parser(
        "backup", help="write an integrity-checked copy of the complete database"
    )
    backup.add_argument("output", type=Path, help="new .db file to create")
    backup.add_argument("--force", action="store_true", help="replace an existing output file")
    restore = db_commands.add_parser(
        "restore", help="replace the database with an integrity-checked backup"
    )
    restore.add_argument("input", help="backup .db file to restore, or - for standard input")
    restore.add_argument(
        "--force", action="store_true", help="replace the configured database"
    )

    demo = commands.add_parser("demo", help="build an anonymous database for screenshots")
    demo_commands = demo.add_subparsers(dest="demo_command", required=True)
    create_demo = demo_commands.add_parser(
        "create", help="copy chess facts into a separate database and fake every identity"
    )
    create_demo.add_argument(
        "--from",
        dest="source_path",
        type=Path,
        default=settings.database_path,
        help="source library; defaults to BLUNDERBASE_DB_PATH",
    )
    create_demo.add_argument(
        "--output",
        type=Path,
        default=settings.data_dir / "demo.db",
        help="new demo database; defaults to <data-dir>/demo.db",
    )
    create_demo.add_argument("--games", type=_positive_int, default=3_000, metavar="N")
    create_demo.add_argument(
        "--as-of", type=_date, help="newest fake game date; defaults to today"
    )
    create_demo.add_argument(
        "--force", action="store_true", help="replace an existing output database"
    )
    create_demo.add_argument(
        "--runners",
        action="store_true",
        help="copy the runner rows (name, slots, token hash) so a runner that dials into "
        "the source library can dial into the demo with the token it already has; the "
        "demo has no engine of its own, so this is what puts one behind its analysis board",
    )

    return parser


def _import_options(args: argparse.Namespace) -> dict[str, Any]:
    """Only the flags the user actually passed, so an adapter sees its own defaults.

    The bare positional is whatever the source's one required argument is, so
    `import pgn game.pgn` and `import lichess owner` both read the way they are said.
    """
    names = ("username", "path", "since", "max_games")
    options = {name: getattr(args, name) for name in names if getattr(args, name) is not None}
    if args.target is not None:
        options.setdefault("path" if args.source == "pgn" else "username", args.target)
    # A store_true flag is always "given", so it travels only when it is set — otherwise
    # every import would be telling the adapter something it did not ask about.
    if args.not_mine:
        options["mine"] = False
    return options


def command_serve(args: argparse.Namespace, settings: Settings) -> int:
    import uvicorn

    settings.ensure_directories()
    # The app is built from settings when uvicorn imports it, so the flag has to reach
    # them — otherwise `--host 0.0.0.0` binds everywhere while /mcp still believes it is
    # on loopback and answers 421 to every Host but localhost, exactly as
    # BLUNDERBASE_HOST=0.0.0.0 would not. The environment carries it into a --reload child.
    settings.host = args.host
    os.environ["BLUNDERBASE_HOST"] = args.host
    uvicorn.run("backend.api.app:app", host=args.host, port=args.port, reload=args.reload)
    return 0


def command_import(args: argparse.Namespace, settings: Settings) -> int:
    upgrade_to_head(settings)
    with session_scope(settings) as session:
        job = import_service.run_import(session, args.source, **_import_options(args))
        status, message = job.status, job.message
        counts = (job.games_imported, job.games_skipped, job.games_failed)
        errors = list(job.errors)
    imported, skipped, failed = counts
    print(f"{args.source}: {imported} imported, {skipped} skipped, {failed} failed")
    for error in errors:
        print(f"  {error.get('ref')}: {error.get('error')}")
    if status == JobStatus.FAILED:
        print(f"{args.source}: import failed: {message}")
        return 1
    return 0


def _print_accounts(rows: list[dict[str, Any]]) -> None:
    """One line per account: where it plays, who it is, and how much of the library it is."""
    if not rows:
        print("no accounts yet; `blunderbase accounts add lichess <username>` writes one")
        return
    width = max(len(row["username"]) for row in rows)
    for row in rows:
        owner = "owner" if row["is_owner"] else "other"
        print(f"{row['platform']:8} {row['username']:{width}}  {owner}  {row['games']} game(s)")


def command_accounts(args: argparse.Namespace, settings: Settings) -> int:
    """The account rows, which are the only thing that makes a stored game the owner's."""
    upgrade_to_head(settings)
    with session_scope(settings) as session:
        if args.accounts_command == "list":
            _print_accounts(accounts_service.list_accounts(session))
            return 0
        if args.accounts_command == "add":
            account, filled = accounts_service.register_and_reconcile(
                session, args.platform, args.username
            )
            print(f"{account.platform}: {account.username} is the owner's account")
        else:
            filled = accounts_service.reconcile_games(session)
        print(f"{filled.linked} game side(s) linked, {filled.colored} game(s) coloured")
        print(f"{accounts_service.unclaimed_games(session)} game(s) still belong to nobody")
    return 0


def _print_runners(rows: list[dict[str, Any]]) -> None:
    """One line per runner: what it is called, whether it is there, and what waits on it."""
    if not rows:
        print("no runners yet; `blunderbase runners create gpu-box --slots 4` registers one")
        return
    width = max(len(row["name"]) for row in rows)
    for row in rows:
        state = "connected" if row["connected"] else "offline"
        engines = ", ".join(engine["name"] for engine in row["engines"]) or "nothing advertised"
        print(
            f"{row['name']:{width}}  {state:9}  {row['slots']} slot(s)  "
            f"{row['queued_eligible']} queued  {engines}"
        )


def _runner_server_url(args: argparse.Namespace, settings: Settings) -> str:
    """What to write as `server:` in the yaml this command prints.

    Whatever was asked for, then how the deployment says it is reached, then the address
    this process would bind — which is right for a runner on the same machine and is at
    least an honest starting point for one that is not.
    """
    given = (args.server or settings.public_url).strip().rstrip("/")
    return given or f"http://{settings.host}:{settings.port}"


def command_runners(args: argparse.Namespace, settings: Settings) -> int:
    """Register, list and revoke the machines that may be handed engine work.

    `list` reads rows, so it says whether a runner was connected to the *server* — this
    process holds no links of its own. Creating one prints its token and the `runner.yaml`
    around it exactly once: only a hash is stored, so there is nothing to print a second
    time.
    """
    upgrade_to_head(settings)
    with session_scope(settings) as session:
        if args.runners_command == "list":
            _print_runners(runners_service.runner_rows(session))
            return 0
        if args.runners_command == "create":
            try:
                runner, token = runners_service.create_runner(session, args.name, args.slots)
            except runners_service.RunnerValidationError as exc:
                print(f"runners: {exc}")
                return 1
            print(f"runner {runner.name!r} registered with {runner.slots} slot(s)")
            print("This token is shown once. Save the yaml below as runner.yaml on that machine:")
            print()
            print(runners_service.config_yaml(
                runner, token, server_url=_runner_server_url(args, settings)
            ))
            return 0
        runner = runners_service.runner_by_name(session, args.name)
        if runner is None:
            print(f"runners: no runner named {args.name!r}")
            return 1
        name, runner_id = runner.name, runner.id
        runners_service.delete_runner(session, runner_id)
    print(f"runner {name!r} revoked; its token and its advertised engines are gone")
    print("If it is still connected, the running server closes that link within seconds.")
    return 0


def _engine_by_name(session: Any, name: str) -> Any:
    """The engine row of this name, or None. Names are what the CLI has instead of ids."""
    return next(
        (
            engine
            for engine in engines_service.list_engines(session)
            if engine.name == name.strip()
        ),
        None,
    )


def _print_engines(session: Any) -> None:
    """One line per engine: what it is, where it lives, and which roles it holds."""
    rows = engines_service.list_engines(session)
    if not rows:
        print("no engines yet; `blunderbase engines add sf stockfish` registers one")
        return
    held: dict[int, list[str]] = {}
    for role in EngineRole:
        engine = engines_service.engine_for_role(session, role)
        if engine is not None:
            held.setdefault(engine.id, []).append(str(role))
    # The label the pages show, and the identity beside it where the owner renamed the
    # engine — the name is what `engines add`/`remove` and a runner's yaml go by.
    shown = {
        engine.id: engine.label
        if engine.label == engine.name
        else f"{engine.label} ({engine.name})"
        for engine in rows
    }
    width = max(len(label) for label in shown.values())
    host = max(len(engines_service.engine_host(session, engine)) for engine in rows)
    for engine in rows:
        where = engines_service.engine_host(session, engine)
        state = "on" if engine.enabled else "off"
        roles = ", ".join(held.get(engine.id, [])) or "no role"
        print(
            f"{shown[engine.id]:{width}}  {str(engine.kind):4}  {state:3}  {where:{host}}  "
            f"{roles:11}  {engine.path}"
        )


def command_engines(args: argparse.Namespace, settings: Settings) -> int:
    """Register and remove the engine binaries this host may start.

    The headless half of the Engines page. `runners create` has always been able to set up
    a machine's engines from a shell and this could not, which made a scripted dev box —
    `make engines` — impossible without a browser. Everything here is a thin call into
    `services/engines.py`, so the probe, the option validation and the role rules are the
    same ones the page gets.

    An engine advertised by a runner is not touched: its row is that machine's
    advertisement, rewritten every time it connects, and the service refuses to edit it.
    Engines are named here by their identity, `name`, never by the display name the
    Engines page gives them.
    """
    upgrade_to_head(settings)
    with session_scope(settings) as session:
        if args.engines_command == "list":
            _print_engines(session)
            return 0

        existing = _engine_by_name(session, args.name)
        if args.engines_command == "remove":
            if existing is None:
                print(f"engines: no engine named {args.name!r}")
                return 1
            _, unqueued = engines_service.delete_engine(session, existing.id)
            print(f"engine {existing.name!r} removed; {unqueued} queued run(s) unqueued")
            return 0

        options = dict(args.options)
        try:
            if existing is None:
                # `add_engine` fills every still-unassigned role this kind fits on its way
                # out, so a first engine works without a second command.
                engine = engines_service.add_engine(
                    session,
                    args.name,
                    args.path,
                    kind=EngineKind(args.kind),
                    options=options,
                    enabled=not args.disabled,
                )
            elif args.replace:
                # `--replace` is what makes the command re-runnable, which is what a `make`
                # target needs: the same line twice is the same engine, re-probed against
                # whatever the binary says today.
                engine = engines_service.update_engine(
                    session,
                    existing.id,
                    path=args.path,
                    kind=EngineKind(args.kind),
                    options=options,
                    enabled=not args.disabled,
                )
            else:
                print(
                    f"engines: an engine named {args.name!r} is already registered "
                    f"(--replace updates it)"
                )
                return 1
            for role in args.roles:
                engines_service.set_role_engine(session, EngineRole(role), engine.id)
        except engines_service.EngineServiceError as exc:
            print(f"engines: {exc}")
            return 1

        # What it serves once everything is written, rather than what this invocation
        # changed: the useful answer to "did that do what I wanted" is the state, and a
        # `--replace` that assigns nothing still has to say which roles the engine holds.
        held = [
            engines_service.ROLE_LABELS[role]
            for role in EngineRole
            if (serving := engines_service.engine_for_role(session, role)) is not None
            and serving.id == engine.id
        ]
        version = f" {engine.version}" if engine.version else ""
        verb = "updated" if existing is not None else "registered"
        state = "" if engine.enabled else ", switched off"
        print(f"engine {engine.name!r}{version} {verb}: {engine.kind} at {engine.path}{state}")
        print(f"serves {', '.join(held)}" if held else "serves no role yet")
    return 0


def _run_limit(event: Mapping[str, Any]) -> str:
    """What a run stopped each move at, the way the web's run badge prints it.

    `d24`, `10s` or `500k`, then the line count. An event without any limit — an older
    frame, or a Maia fill that searches nothing — prints what it has and no more.
    """
    if event.get("maia_only"):
        return "maia fill"
    if event.get("depth"):
        limit = f"d{event['depth']}"
    elif event.get("seconds"):
        limit = f"{event['seconds']:g}s"
    elif event.get("nodes"):
        nodes = int(event["nodes"])
        if nodes >= 1_000_000:
            limit = f"{nodes / 1_000_000:g}M"
        elif nodes >= 1000:
            limit = f"{nodes / 1000:g}k"
        else:
            limit = f"{nodes} nodes"
    else:
        limit = ""
    multipv = event.get("multipv")
    lines = f"{multipv} line{'' if multipv == 1 else 's'}" if multipv else ""
    return " · ".join(part for part in (limit, lines) if part)


def _print_run_event(event: dict[str, Any]) -> None:
    if event["event"] == analysis_service.EVENT_RUN_PROGRESS:
        return
    name = event["event"].removeprefix("analysis.")
    target = f"game {event['game_id']}" if event.get("game_id") else "position"
    what = ", ".join(part for part in (target, _run_limit(event)) if part)
    detail = event.get("error") or (f"{event['evals']} moves" if "evals" in event else "")
    print(f"run {event['run_id']} ({what}): {name} {detail}".rstrip())


def _engine_id(session: Any, wanted: str | None) -> int | None:
    """`--engine` as an id: a number is taken as one, anything else is looked up by name."""
    if wanted is None:
        return None
    if wanted.strip().isdigit():
        return int(wanted)
    engine = _engine_by_name(session, wanted)
    if engine is None:
        raise analysis_service.AnalysisRequestError(f"no engine named {wanted!r}")
    return engine.id


def command_analyze(args: argparse.Namespace, settings: Settings) -> int:
    """Queue the runs the flags ask for, then drain the queue in this process.

    `--game-id` and `--fen` are a person at a terminal asking, so they go in ahead of the
    import backlog with whatever engine and limit the flags name. With neither, this is
    the backfill: the import pass over every game that has none, at the budget the
    Settings page shows, so the flags for a single run do not apply to it.
    """
    upgrade_to_head(settings)
    try:
        with session_scope(settings) as session:
            if args.fen is not None or args.game_id is not None:
                queued = [
                    analysis_service.request_analysis(
                        session,
                        game_id=args.game_id if args.fen is None else None,
                        fen=args.fen,
                        engine_id=_engine_id(session, args.engine),
                        ply_range=args.ply_range if args.fen is None else None,
                        multipv=args.lines,
                        nodes=args.nodes,
                        depth=args.depth,
                        seconds=args.seconds,
                        priority=analysis_service.REQUESTED_PRIORITY,
                        commit=False,
                    )
                ]
            else:
                queued = analysis_service.enqueue_missing(session, limit=args.limit)
    except (analysis_service.AnalysisRequestError, engines_service.EngineServiceError) as exc:
        print(f"analyze: {exc}")
        return 1

    print(f"queued {len(queued)} run(s)")
    if args.queue_only:
        return 0

    from backend.workers import drain

    cancel = analysis_service.subscribe(_print_run_event)
    try:
        asyncio.run(drain(settings, timeout=args.timeout))
    finally:
        cancel()

    with session_scope(settings) as session:
        outstanding = analysis_service.queue_depth(session)
    if outstanding["queued"] or outstanding["running"]:
        print(f"analyze: {outstanding['queued'] + outstanding['running']} run(s) still pending")
        return 1
    return 0


def command_set_password(args: argparse.Namespace, settings: Settings) -> int:
    """Bootstrap or reset the password without the UI, for a headless deployment.

    Asked for twice and never echoed. It replaces whatever was there, which is the point:
    the owner who has locked themselves out cannot be asked for the old one.
    """
    upgrade_to_head(settings)
    password = getpass.getpass("New password: ")
    if password != getpass.getpass("Repeat password: "):
        print("set-password: the two entries did not match")
        return 1
    try:
        with session_scope(settings) as session:
            replaced = not auth_service.setup_required(session)
            auth_service.reset_password(session, password)
    except auth_service.AuthError as exc:
        print(f"set-password: {exc}")
        return 1
    if replaced:
        print("password replaced; every open session was signed out")
    else:
        print("password set")
    return 0


@contextmanager
def _terminate_like_an_exit() -> Iterator[None]:
    """Let SIGTERM unwind the stack, which deletes the unfinished copy of a library.

    By default it ends the process on the spot, and `docker stop` sends it: the hidden copy,
    as large as the library, would stay in the volume.
    """
    previous = signal.signal(signal.SIGTERM, lambda *_: sys.exit(128 + signal.SIGTERM))
    try:
        yield
    finally:
        signal.signal(signal.SIGTERM, previous)


def command_db(args: argparse.Namespace, settings: Settings) -> int:
    if args.db_command == "backup":
        try:
            copied = backups_service.backup_database(
                settings.database_path, args.output, overwrite=args.force
            )
        except backups_service.BackupError as exc:
            print(f"db backup: {exc}")
            return 1
        print(f"backup: {copied.path}")
        print(
            f"{copied.bytes} bytes, schema {copied.schema_revision}, sha256 {copied.sha256}"
        )
        return 0
    if args.db_command == "restore":
        if args.input == "-" and sys.stdin.isatty():
            print("db restore: - reads standard input, and nothing is piped in. Add < backup.db")
            return 1
        # The CLI normally runs in its own process, but an earlier `main()` call in this one
        # still holds the database open, and the restore would take it for a running server.
        reset_engines()
        try:
            with _terminate_like_an_exit():
                restored = backups_service.restore_database(
                    sys.stdin.buffer if args.input == "-" else Path(args.input),
                    settings.database_path,
                    overwrite=args.force,
                )
        except backups_service.BackupError as exc:
            print(f"db restore: {exc}")
            return 1
        print(f"restored: {restored.path}")
        print(
            f"{restored.bytes} bytes, schema {restored.schema_revision}, sha256 {restored.sha256}"
        )
        if restored.schema_revision != head_revision():
            print(f"upgraded to schema {head_revision()}")
        if restored.kept is not None:
            print(f"the library it replaced: {restored.kept}")
        if not restored.known_stopped:
            print(
                "that library is damaged, so there was no telling whether Blunderbase was running. "
                "If it is, restart it now."
            )
        return 0
    if args.db_command == "upgrade":
        upgrade_to_head(settings)
        print(f"database at {settings.database_path} is at head")
    if args.db_command == "rebuild-cards":
        # For a library analysed before the cards existed. Everything works without it —
        # a game with no card is computed on the way out — so this only makes the games
        # table fast everywhere at once rather than one re-analysis at a time.
        upgrade_to_head(settings)
        with session_scope(settings) as session:
            rebuilt = games_service.rebuild_game_cards(session)
        print(f"rebuilt the card of {rebuilt} game(s)")
    if args.db_command == "rebuild-stats":
        # For a library analysed before the summaries existed, and the same bargain: the
        # dimensions scan the evals until this has run, so it buys speed rather than
        # correctness. The server runs the same sweep at boot; this is for doing it now.
        upgrade_to_head(settings)
        rebuilt = 0
        with session_scope(settings) as session:
            while folded := stats_service.rebuild_stat_summaries(session):
                rebuilt += folded
        print(f"rebuilt the stat summary of {rebuilt} game(s)")
    if args.db_command == "rebuild-book":
        # The explorer's own version of the same bargain: a position the book does not
        # describe is folded live, so this buys speed rather than correctness. The server
        # runs the same sweep in the background; this is for doing the whole library now.
        upgrade_to_head(settings)
        settled = 0
        with session_scope(settings) as session:
            while done := explorer_service.rebuild_position_books(session):
                settled += done
        print(f"settled the explorer book of {settled} position(s)")
    if args.db_command == "compact":
        # The first start after 0055 does this itself. It is here for the one that had too
        # little free disk space, and for a library a lot was deleted from.
        upgrade_to_head(settings)
        try:
            before, after = backups_service.compact_database(settings.database_path)
        except backups_service.BackupError as exc:
            print(f"db compact: {exc}")
            return 1
        print(f"{settings.database_path}: {before / 1e6:.1f} MB before, {after / 1e6:.1f} MB now")
    return 0


def command_demo(args: argparse.Namespace, settings: Settings) -> int:
    """Build the isolated library used for screenshots and the public demo."""
    from backend.services.demo import DemoDataError, create_demo_database

    try:
        summary = create_demo_database(
            args.source_path,
            args.output,
            game_count=args.games,
            as_of=args.as_of,
            force=args.force,
            runners=args.runners,
        )
    except DemoDataError as exc:
        print(f"demo: {exc}")
        return 1
    print(f"demo database: {summary.path}")
    print(
        f"{summary.games} games, {summary.analyzed} analyzed, {summary.notes} notes"
    )
    print(f"serve it with BLUNDERBASE_DB_PATH={summary.path} blunderbase serve")
    print("add BLUNDERBASE_RUNTIME_MODE=demo to serve it to everyone, read-only")
    return 0


COMMANDS = {
    "serve": command_serve,
    "import": command_import,
    "accounts": command_accounts,
    "runners": command_runners,
    "engines": command_engines,
    "analyze": command_analyze,
    "set-password": command_set_password,
    "db": command_db,
    "demo": command_demo,
}


# Where a Mac keeps binaries that a shell finds and a double-clicked app does not.
# Homebrew on Apple silicon, Homebrew on Intel (and most `make install`s), MacPorts.
MACOS_BINARY_DIRS = ("/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin")


def widen_path_for_desktop(environ: dict[str, str] | None = None) -> str:
    """Add the usual macOS binary directories to `PATH`, for the desktop process only.

    An app launched from Finder is started by launchd, which reads no shell profile: its
    `PATH` is `/usr/bin:/bin:/usr/sbin:/sbin` and nothing else. So `stockfish` — sitting in
    `/opt/homebrew/bin` like every Homebrew binary — is on the `PATH` of the terminal the
    owner tested it in and absent from the one the app hands to `Popen`, and adding the
    engine fails with a bare "No such file or directory" for a binary they can see.

    Appended rather than prepended: these are a fallback for what launchd did not provide,
    not a claim to know better than a `PATH` somebody set. Directories already there keep
    their position, and the whole thing is a no-op off macOS — a Windows app inherits the
    user's environment, and a server's `PATH` is deliberate.
    """
    environ = os.environ if environ is None else environ
    if sys.platform != "darwin":
        return environ.get("PATH", "")
    current = [entry for entry in environ.get("PATH", "").split(os.pathsep) if entry]
    widened = current + [entry for entry in MACOS_BINARY_DIRS if entry not in current]
    path = os.pathsep.join(widened)
    environ["PATH"] = path
    return path


def main(argv: Sequence[str] | None = None) -> int:
    settings = get_settings()
    if settings.runtime_mode == "desktop":
        widen_path_for_desktop()
    parser = build_parser(settings)
    args = parser.parse_args(argv)
    if args.command == "analyze":
        _refuse_single_run_flags_in_a_backfill(parser, args)
    return COMMANDS[args.command](args, settings)


# The flags that shape one requested run, by the option a person typed.
SINGLE_RUN_FLAGS = (
    ("engine", "--engine"),
    ("ply_range", "--ply-range"),
    ("lines", "--lines"),
    ("nodes", "--nodes"),
    ("depth", "--depth"),
    ("seconds", "--seconds"),
)


def _refuse_single_run_flags_in_a_backfill(
    parser: argparse.ArgumentParser, args: argparse.Namespace
) -> None:
    """Stop `analyze --depth 30` without a game before it queues something else.

    The backfill is the import pass at the Settings page's budget on the analysis role's
    engine; it has no use for a limit or an engine. Accepting them silently printed
    "queued N run(s)" for runs that were not the ones typed, so they are an error instead.
    """
    if args.game_id is not None or args.fen is not None:
        return
    given = [flag for name, flag in SINGLE_RUN_FLAGS if getattr(args, name, None) is not None]
    if given:
        parser.error(
            f"analyze: {', '.join(given)} shape one run and need --game-id or --fen; "
            "the backfill runs at the analysis pass's own settings"
        )


if __name__ == "__main__":
    raise SystemExit(main())
