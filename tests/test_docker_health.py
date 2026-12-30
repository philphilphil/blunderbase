"""What Docker calls healthy, read out of the files that ship.

The image's check asks the server's own port. A runner from the same image has none, so its
compose file has to switch the check off, or every healthy runner reads "unhealthy"; and a
server moved to another port has to be asked there.
"""

from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

import pytest
import yaml

DOCKER = Path(__file__).resolve().parents[1] / "docker"


def test_a_runner_container_is_not_checked_for_a_server_it_does_not_run() -> None:
    compose = yaml.safe_load((DOCKER / "docker-compose.runner.yml").read_text(encoding="utf-8"))

    assert compose["services"]["blunderbase-runner"]["healthcheck"] == {"disable": True}


@pytest.mark.skipif(os.name == "nt", reason="the command is the container's, for its sh")
@pytest.mark.parametrize(("port", "asked"), [(None, "8765"), ("9000", "9000")])
def test_the_images_check_asks_the_port_the_server_is_on(
    tmp_path: Path, port: str | None, asked: str
) -> None:
    """The command itself is run, as Docker does it, with a `curl` that only says what it
    was asked for: a quoting mistake would look right in the file and fail in the container."""
    dockerfile = (DOCKER / "Dockerfile").read_text(encoding="utf-8")
    found = re.search(r"^HEALTHCHECK(?:.*\\\n)*\s*CMD (.+)$", dockerfile, re.MULTILINE)
    assert found is not None
    curl = tmp_path / "curl"
    curl.write_text('#!/bin/sh\necho "$@"\n', encoding="utf-8")
    curl.chmod(0o755)
    env = {"PATH": f"{tmp_path}{os.pathsep}/usr/bin{os.pathsep}/bin"}
    if port is not None:
        env["BLUNDERBASE_PORT"] = port

    answer = subprocess.run(
        ["/bin/sh", "-c", found[1]], env=env, capture_output=True, text=True, check=True
    )

    assert answer.stdout.split()[-1] == f"http://127.0.0.1:{asked}/health"
