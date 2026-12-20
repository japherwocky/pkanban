"""What the deploy user may do as root on the server: restart pkanban.

It owns the checkout, so a sudoers rule that installs a file from there (or
reloads something that reads one) is a way to become root. A systemd unit with
no User= line was, until sys/scripts/root-files.sh took that away from
deploy.sh.
"""

import re
from pathlib import Path

SYS = Path(__file__).parent.parent.parent / "sys"


def lines(name):
    return (SYS / "scripts" / name).read_text(encoding="utf-8").splitlines()


def test_the_only_rule_is_the_restart():
    rules = [
        line.strip()
        for script in (SYS / "scripts").glob("*.sh")
        for line in lines(script.name)
        if "NOPASSWD:" in line
    ]
    assert rules == [
        'echo "$DEPLOY_USER ALL=(root) NOPASSWD: '
        '/usr/bin/systemctl restart $SERVICE_NAME" > "$new"'
    ]


def test_deploy_asks_for_nothing_else():
    # A sudo call without a rule fails the deploy on the server, and nowhere
    # before it.
    code = [
        line.strip()
        for line in lines("deploy.sh")
        if not re.match(r"\s*(#|echo )", line)
    ]
    assert [line for line in code if re.search(r"\bsudo\b", line)] == [
        "sudo -n systemctl restart pkanban"
    ]


def test_a_blocked_deploy_never_points_at_the_installer():
    # install.sh deletes the checkout, and the database is in it.
    assert not any("echo" in line and "install.sh" in line for line in lines("deploy.sh"))


def test_the_unit_runs_as_the_deploy_user():
    unit = (SYS / "systemd" / "pkanban.service").read_text(encoding="utf-8")
    assert "\nUser=pkanban\n" in unit
