"""Every failure this API reports, in one shape.

A service raises a typed exception; the table below turns it into a status code and a
stable machine-readable name. Nothing here formats a traceback, and the catch-all handler
is what guarantees that: an exception nobody anticipated is still an `ErrorResponse`.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from backend.services import analysis as analysis_service
from backend.services import app_settings as app_settings_service
from backend.services import auth as auth_service
from backend.services import collections as collections_service
from backend.services import correspondence as correspondence_service
from backend.services import engines as engines_service
from backend.services import games as games_service
from backend.services import import_service
from backend.services import maia_live as maia_live_service
from backend.services import maia_model as maia_model_service
from backend.services import maia_switch as maia_switch_service
from backend.services import mcp_keys as mcp_keys_service
from backend.services import notes as notes_service
from backend.services import practice as practice_service
from backend.services import reference as reference_service
from backend.services import repertoire as repertoire_service
from backend.services import runners as runners_service
from backend.services import saved_filters as saved_filters_service
from backend.services import stats as stats_service
from backend.services import streams as streams_service

Handler = Callable[[Request, Any], Awaitable[JSONResponse]]


class ErrorResponse(BaseModel):
    """The body of every non-2xx response."""

    # A stable name a client can branch on, unlike a message that may be reworded.
    error: str
    # What to show a person.
    detail: str
    # Per-field problems, set only when the request itself did not parse.
    fields: list[dict[str, str]] | None = None
    # The engine that refused an analysis board, where one was asked.
    engine_id: int | None = None


class ApiError(HTTPException):
    """An HTTPException that also carries the error name the body should report.

    `headers` is for the few refusals a client is meant to act on rather than read: the
    `WWW-Authenticate` a bearer door owes and the `Retry-After` a limiter offers.
    """

    def __init__(
        self,
        status_code: int,
        error: str,
        detail: str,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=detail, headers=headers)
        self.error = error


# The name reported when an HTTPException was raised without one.
STATUS_NAMES: dict[int, str] = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "too_large",
    422: "invalid_request",
    429: "too_many_requests",
    500: "internal_error",
    501: "not_implemented",
    502: "engine_failed",
    503: "unavailable",
}

# Most specific first: a handler is looked up along the exception's MRO, so a subclass
# registered here always wins over the base class below it.
MAPPINGS: tuple[tuple[type[Exception], int, str], ...] = (
    (import_service.SourceNotImplementedError, 501, "source_not_implemented"),
    (import_service.UnknownSourceError, 404, "unknown_source"),
    (import_service.UnknownJobError, 404, "unknown_job"),
    (import_service.JobNotRunningError, 409, "job_not_running"),
    (analysis_service.UnknownRunError, 404, "unknown_run"),
    (analysis_service.StaleResultError, 409, "stale_result"),
    # 409, the way a full analysis board is: the slots are taken right now, and the caller
    # is being asked to come back rather than being told they asked too often.
    (analysis_service.PositionBusyError, 409, "position_busy"),
    (analysis_service.AnalysisRequestError, 422, "invalid_request"),
    (analysis_service.AnalysisError, 500, "analysis_failed"),
    (engines_service.UnknownEngineError, 404, "unknown_engine"),
    (engines_service.DuplicateEngineError, 409, "duplicate_engine"),
    (engines_service.EngineUnavailableError, 409, "engine_unavailable"),
    (engines_service.EngineProbeError, 422, "engine_probe_failed"),
    (engines_service.EngineOptionError, 422, "invalid_engine_option"),
    (engines_service.EngineValidationError, 422, "invalid_engine"),
    (engines_service.EngineRunError, 502, "engine_failed"),
    (engines_service.EngineServiceError, 500, "engine_error"),
    (auth_service.AlreadyConfiguredError, 409, "already_configured"),
    (auth_service.LockedOutError, 429, "locked_out"),
    (auth_service.InvalidPasswordError, 401, "invalid_password"),
    (auth_service.WeakPasswordError, 422, "weak_password"),
    (auth_service.AuthError, 401, "unauthorized"),
    (runners_service.UnknownRunnerError, 404, "unknown_runner"),
    (runners_service.DuplicateRunnerError, 409, "duplicate_runner"),
    (runners_service.RunnerLockedOutError, 429, "locked_out"),
    (runners_service.RunnerAuthError, 401, "unauthorized"),
    (runners_service.RunnerValidationError, 422, "invalid_runner"),
    (mcp_keys_service.DuplicateMcpKeyError, 409, "duplicate_mcp_key"),
    # 409: a state of the deployment the owner changes under Settings › Features, not a
    # request to retry or to word differently.
    (mcp_keys_service.AssistantDisabledError, 409, "assistant_disabled"),
    (mcp_keys_service.McpKeyValidationError, 422, "invalid_mcp_key"),
    (streams_service.UnknownStreamError, 404, "unknown_stream"),
    (streams_service.StreamLimitError, 409, "stream_limit"),
    (streams_service.StreamUnavailableError, 409, "stream_unavailable"),
    (streams_service.StreamRequestError, 422, "invalid_request"),
    # 409 like a busy analysis board: the engine exists, it cannot answer this second.
    (practice_service.PracticeUnavailableError, 409, "practice_unavailable"),
    (practice_service.PracticeRequestError, 422, "invalid_request"),
    # 409 rather than 503: the board hides its live Maia section on it, which is a shape
    # the deployment is in, not a failure to retry.
    (maia_live_service.LivePolicyRequestError, 422, "invalid_request"),
    (maia_live_service.LiveMaiaUnavailableError, 409, "maia_unavailable"),
    (maia_model_service.UnknownMaiaSizeError, 422, "unknown_maia_size"),
    (maia_model_service.MaiaDownloadRunningError, 409, "maia_download_running"),
    (maia_model_service.MaiaElsewhereError, 409, "maia_elsewhere"),
    (maia_switch_service.MaiaStillOnError, 409, "maia_enabled"),
    # The reference databases are somebody else's service, so their failures are about the
    # owner's token or about Lichess itself, never about this library. 409 for both token
    # states because there is nothing to retry until a person pastes one; 502 for the rest,
    # because the request was fine and the upstream was not. The rate limit has a handler of
    # its own below, so that Lichess's own `Retry-After` reaches the caller.
    (reference_service.TokenMissingError, 409, "lichess_token_missing"),
    (reference_service.ReferenceAuthError, 409, "lichess_token_rejected"),
    (reference_service.ReferenceRateLimitedError, 429, "reference_rate_limited"),
    (reference_service.ReferenceUnavailableError, 502, "reference_unavailable"),
    (reference_service.ReferenceError, 502, "reference_unavailable"),
    # A line that could not be played is the request being wrong, not the tree: nothing is
    # written, so the client can fix the moves and send the same body again.
    (repertoire_service.RepertoireError, 422, "repertoire_invalid_line"),
    # Correspondence. The six conflicts are states rather than bad requests: the library
    # already holds the game, the game has a result and its tree is frozen, a search is
    # still parked inside the subtree somebody asked to delete, that engine is already on
    # that position, the task somebody asked to cancel is already on an engine, or a
    # refresh would queue more work than one press of a button is allowed to — each one is
    # something the caller can act on, and none is a retry.
    (correspondence_service.GameAlreadyStoredError, 409, "duplicate_correspondence_game"),
    (correspondence_service.TreeLockedError, 409, "correspondence_finished"),
    (correspondence_service.NodeBusyError, 409, "correspondence_node_busy"),
    (correspondence_service.SearchBusyError, 409, "correspondence_search_busy"),
    (correspondence_service.TaskRunningError, 409, "correspondence_task_running"),
    (correspondence_service.TooMuchToRefreshError, 409, "correspondence_refresh_too_large"),
    (correspondence_service.UnknownCorrespondenceGameError, 404, "unknown_correspondence_game"),
    (correspondence_service.UnknownNodeError, 404, "unknown_correspondence_node"),
    (correspondence_service.UnknownSearchError, 404, "unknown_correspondence_search"),
    (correspondence_service.CorrespondenceError, 422, "correspondence_invalid"),
    # A move a game cannot take. The finished game is the same conflict as above by another
    # route (`games.append_move` is what refuses it), and an illegal move is the request
    # being wrong — nothing was written, so the same body with a legal move works.
    (games_service.GameFinishedError, 409, "correspondence_finished"),
    (games_service.IllegalMoveError, 422, "illegal_move"),
    (games_service.GameMutationError, 422, "invalid_request"),
    # 409: a sync is storing the games the reset would take out. It ends by itself, and the
    # page has a Stop button for it.
    (games_service.SyncRunningError, 409, "sync_running"),
    # Collections. A name another collection has in any case is a conflict the form shows
    # against the name field; a rule or a colour the vocabulary does not have is the
    # request being wrong, and so is asking a collection with no rule to apply one.
    (collections_service.UnknownCollectionError, 404, "unknown_collection"),
    (collections_service.CollectionNameTakenError, 409, "name_taken"),
    (collections_service.NoRuleError, 422, "no_rule"),
    (collections_service.CollectionRuleError, 422, "invalid_rule"),
    (collections_service.CollectionError, 422, "invalid_collection"),
    (saved_filters_service.UnknownSavedFilterError, 404, "unknown_saved_filter"),
    (saved_filters_service.SavedFilterError, 422, "invalid_saved_filter"),
    (notes_service.NoteNotFoundError, 404, "unknown_note"),
    (notes_service.LineNotFoundError, 404, "unknown_line"),
    (notes_service.UnknownGameError, 404, "unknown_game"),
    # The settings clamp rather than refuse; this is the one set of them that cannot be
    # clamped into sense, and the page shows the message against the form.
    (app_settings_service.SettingsError, 422, "invalid_settings"),
    (stats_service.UnknownDimensionError, 422, "unknown_dimension"),
    # The two families every service layer raises for "you asked for something that is not
    # there" and "you asked for it wrongly". Registered last so a typed subclass wins.
    (LookupError, 404, "not_found"),
    (ValueError, 422, "invalid_request"),
)


def error_response(status_code: int, error: str, detail: str, **extra: Any) -> JSONResponse:
    body = ErrorResponse(error=error, detail=detail, **extra)
    return JSONResponse(status_code=status_code, content=body.model_dump(exclude_none=True))


def install_error_handlers(app: FastAPI) -> None:
    """Register one handler per known failure, plus the two catch-alls."""
    for exception, status_code, name in MAPPINGS:
        app.add_exception_handler(exception, _typed_handler(status_code, name))
    # Registered after the loop, so it replaces the plain handler the table above installed
    # for the same class: the upstream limiter supplies an optional wait. The row stays
    # in the table because that is where the
    # status and the name of every failure are read.
    app.add_exception_handler(reference_service.ReferenceRateLimitedError, _rate_limited_handler)
    # Starlette's, not FastAPI's: an unmatched route and a 405 are raised by the router
    # itself, and FastAPI's HTTPException is a subclass, so this catches both.
    app.add_exception_handler(StarletteHTTPException, _http_handler)
    app.add_exception_handler(RequestValidationError, _validation_handler)
    app.add_exception_handler(Exception, _unexpected_handler)


def _typed_handler(status_code: int, name: str) -> Handler:
    async def handle(_request: Request, exc: Exception) -> JSONResponse:
        extra: dict[str, Any] = {}
        if isinstance(exc, streams_service.StreamUnavailableError):
            extra["engine_id"] = exc.engine_id
        response = error_response(status_code, name, str(exc) or name, **extra)
        if isinstance(exc, auth_service.LockedOutError):
            response.headers["Retry-After"] = str(exc.retry_after)
        return response

    return handle


async def _rate_limited_handler(_request: Request, exc: Exception) -> JSONResponse:
    """A 429 from the reference database, with the wait Lichess asked for when it named one."""
    response = error_response(429, "reference_rate_limited", str(exc) or "reference_rate_limited")
    seconds = getattr(exc, "retry_after", None)
    if seconds:
        response.headers["retry-after"] = str(int(seconds))
    return response


async def _http_handler(_request: Request, exc: HTTPException) -> JSONResponse:
    name = getattr(exc, "error", None) or STATUS_NAMES.get(exc.status_code, "error")
    detail = exc.detail if isinstance(exc.detail, str) else name
    response = error_response(exc.status_code, name, detail)
    # Headers on an HTTPException are part of the answer, not decoration: Starlette's own
    # handler forwards them and a 401 without its `WWW-Authenticate` is not one.
    response.headers.update(exc.headers or {})
    return response


async def _validation_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    fields = [
        {"field": ".".join(str(part) for part in entry.get("loc", ())), "message": entry["msg"]}
        for entry in exc.errors()
    ]
    return error_response(
        422, "invalid_request", "the request did not validate", fields=fields or None
    )


async def _unexpected_handler(_request: Request, exc: Exception) -> JSONResponse:
    """Anything nobody anticipated. The type is named; the traceback is not exposed."""
    return error_response(500, "internal_error", f"unhandled {type(exc).__name__}")
