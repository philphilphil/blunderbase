"""What switching Maia off does beyond hiding it, and deleting what Maia has said.

The switch itself is `app_settings.MAIA_ENABLED`, and `engines.engine_for_role` is where it
takes hold: while it is off no engine holds the human-move role, so no run and no board can
ask one. Two things are left to do here.

- **The queue.** A fill is nothing but its Maia pass, so the waiting ones go. A waiting full
  run stays and goes ahead without its Maia pass.
- **The stored predictions.** Off keeps them, so switching Maia on again brings everything
  back. Deleting them is a decision of its own, and only possible while Maia is off: a run
  that was already asking Maia when the switch moved writes no prediction either
  (`analysis.finish_run`), so nothing arrives behind the delete.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from backend.db.enums import RunStatus
from backend.db.models import AnalysisRun, MoveEval
from backend.services import analysis as analysis_service
from backend.services import app_settings as app_settings_service
from backend.services import backups as backups_service

logger = logging.getLogger(__name__)

# Rows whose predictions are cleared per commit. The library has one writer, so a delete
# over a large one must let the queue and the browser write in between.
DELETE_BATCH = 20_000


class MaiaStillOnError(RuntimeError):
    """Deleting the predictions was asked for while Maia is switched on."""


def drop_waiting_fills(session: Session) -> int:
    """Take the waiting Maia fills out of the queue. How many there were.

    Uncommitted, so that it lands together with the switch (`app_settings.replace`).
    """
    dropped = session.execute(
        delete(AnalysisRun).where(
            AnalysisRun.maia_only.is_(True), AnalysisRun.status == RunStatus.QUEUED
        )
    ).rowcount
    if dropped:
        analysis_service.emit_on_commit(
            session,
            analysis_service.backfill_event(
                queued=0,
                outstanding=analysis_service.outstanding_runs(session, maia_only=True),
                maia_only=True,
            ),
        )
    return int(dropped)


def stored_predictions(session: Session) -> dict[str, int]:
    """How many positions carry a prediction, and the bytes those take in the library."""
    # `length` of the packed bytes is read off the row's header, so no prediction is decoded.
    positions, size = session.execute(
        select(func.count(), func.coalesce(func.sum(func.length(MoveEval.maia_policy)), 0)).where(
            MoveEval.maia_policy.is_not(None)
        )
    ).one()
    return {"positions": int(positions), "bytes": int(size)}


def delete_predictions(session: Session) -> dict[str, Any]:
    """Delete every stored prediction and give the space back. What was deleted.

    The fills go with their rows. A finished fill settles the levels it was asked for
    (`analysis._settled_maia_levels`), so one left behind would keep "Fill in missing levels"
    from ever asking for them again.

    `compacted` is False when the file could not be shrunk: too little free disk space, or a
    library that stayed busy. The space is then reused as the library grows, and
    `blunderbase db compact` gives it back later.
    """
    if app_settings_service.get_maia_enabled(session):
        raise MaiaStillOnError(
            "Maia is switched on; switch it off under Settings › Features before deleting "
            "its predictions"
        )
    before = stored_predictions(session)
    # A fill still running is left to `finish_run`, which drops it.
    session.execute(
        delete(AnalysisRun).where(
            AnalysisRun.maia_only.is_(True), AnalysisRun.status != RunStatus.RUNNING
        )
    )
    session.commit()

    last = int(session.scalar(select(func.max(MoveEval.id))) or 0)
    for start in range(0, last, DELETE_BATCH):
        session.execute(
            update(MoveEval)
            .where(
                MoveEval.id > start,
                MoveEval.id <= start + DELETE_BATCH,
                MoveEval.maia_policy.is_not(None),
            )
            .values(maia_policy=None)
            .execution_options(synchronize_session=False)
        )
        session.commit()
    session.expire_all()
    logger.info("deleted the Maia predictions of %s positions", before["positions"])
    return {**before, "compacted": _compact(session)}


def _compact(session: Session) -> bool:
    path = session.get_bind().engine.url.database
    if not path or path == ":memory:":
        return False
    try:
        return backups_service.compact_if_room(Path(path))
    except backups_service.BackupError as exc:
        logger.warning("could not shrink the library after deleting the predictions: %s", exc)
        return False
