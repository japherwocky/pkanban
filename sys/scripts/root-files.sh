#!/bin/bash
#
# The files on the box that belong to root: the systemd unit, the nginx
# config and the deploy user's sudoers rule.
#
#   sudo bash root-files.sh      install the ones in this checkout
#   bash root-files.sh --check   say whether the installed ones match it. Any
#                                user can ask; deploy.sh does, and stops if not.
#
# deploy.sh used to install these itself, through sudo rules like "cp this
# unit into /etc/systemd/system". The deploy user owns the checkout, so it
# chose what the unit said, and a unit with no User= line runs as root: those
# rules were a way to become root, for anybody who got in as that user. So now
# a person installs these, after reading what changed.
#
# It does not restart the site. Deploy again after running it, so that new
# code and its new unit start together.

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

DEPLOY_USER="pkanban"
SERVICE_NAME="pkanban"
DOMAIN="pkanban.pearachute.com"
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

REPO_UNIT="$SOURCE_DIR/sys/systemd/pkanban.service"
LIVE_UNIT="/etc/systemd/system/pkanban.service"
REPO_CONF="$SOURCE_DIR/sys/nginx/$DOMAIN.conf"
LIVE_CONF="/etc/nginx/sites-available/$DOMAIN.conf"
SUDOERS="/etc/sudoers.d/pkanban-restart"

# Is the installed file $2 the same as $1 from the checkout? Shows how not.
matches() {
    if cmp -s "$1" "$2"; then
        return 0
    fi
    if [ -e "$2" ]; then
        echo -e "${YELLOW}$2 differs from this checkout (< installed, > checkout):${NC}"
        diff "$2" "$1" || true
    else
        echo -e "${YELLOW}$2 is not installed${NC}"
    fi
    return 1
}

check() {
    local stale=0
    matches "$REPO_UNIT" "$LIVE_UNIT" || stale=1
    matches "$REPO_CONF" "$LIVE_CONF" || stale=1
    # Not the sudoers file: only root can read it.
    if [ "$stale" -eq 0 ]; then
        echo "Installed unit and nginx config match this checkout"
    fi
    return "$stale"
}

install_sudoers() {
    # One command, and none that takes a file from the checkout. Anything that
    # lets this user decide what root runs or loads (a unit, an nginx config,
    # a script under $DEPLOY_USER's home) makes it root. Do not add one.
    local new
    new=$(mktemp)
    echo "$DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart $SERVICE_NAME" > "$new"
    # Checked before it is installed: sudo ignores the rules in a file it
    # cannot parse, and the next deploy could not restart the site.
    if ! visudo -c -f "$new"; then
        rm -f "$new"
        echo -e "${RED}That sudoers rule is invalid; $SUDOERS is unchanged${NC}"
        exit 1
    fi
    install -m 440 -o root -g root "$new" "$SUDOERS"
    rm -f "$new"
    # deploy.sh used to suggest adding this one by hand, to install the nginx
    # config. nginx starts as root, so it was the same way to become root.
    rm -f /etc/sudoers.d/pkanban-nginx
    echo "$DEPLOY_USER may restart $SERVICE_NAME, and nothing else"
}

install_unit() {
    matches "$REPO_UNIT" "$LIVE_UNIT" || true
    install -m 644 -o root -g root "$REPO_UNIT" "$LIVE_UNIT"
    systemctl daemon-reload
    echo "Unit installed"
}

install_nginx_config() {
    local previous
    if [ ! -e "/etc/nginx/sites-enabled/$DOMAIN.conf" ]; then
        echo -e "${YELLOW}nginx does not serve $DOMAIN yet, so its config was not installed.${NC}"
        return 0
    fi
    if matches "$REPO_CONF" "$LIVE_CONF"; then
        echo "nginx config unchanged"
        return 0
    fi

    # This nginx serves every site on the box. A file that fails `nginx -t`
    # left in place would block the next reload for all of them.
    previous=$(mktemp)
    cp "$LIVE_CONF" "$previous"
    install -m 644 -o root -g root "$REPO_CONF" "$LIVE_CONF"
    if ! nginx -t; then
        install -m 644 -o root -g root "$previous" "$LIVE_CONF"
        rm -f "$previous"
        echo -e "${RED}nginx refused the new config. The old one is back, and nginx was not reloaded.${NC}"
        exit 1
    fi
    rm -f "$previous"
    systemctl reload nginx
    echo "nginx config installed and reloaded"
}

case "${1:-}" in
    --check)
        check
        ;;
    "")
        if [ "$(id -u)" -ne 0 ]; then
            echo -e "${RED}This script must be run as root (use sudo)${NC}"
            exit 1
        fi
        install_sudoers
        install_unit
        install_nginx_config
        echo -e "${GREEN}Root's files are the ones in $SOURCE_DIR${NC}"
        ;;
    *)
        echo "Usage: $0 [--check]"
        exit 2
        ;;
esac
