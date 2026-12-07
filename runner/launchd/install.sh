#!/usr/bin/env bash
# Installs the weekly snapshot rebuild as a launchd agent: Sundays at 03:00, or on the next wake
# if the Mac was asleep then. Points at this checkout's runner/weekly-rebuild.sh.
#
#   runner/launchd/install.sh              install (or reinstall) and load it
#   runner/launchd/install.sh --uninstall  unload and remove it
set -euo pipefail
LABEL=com.bunny-factory.weekly-snapshot
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
RUNNER=$(cd "$(dirname "$0")/.." && pwd)

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [[ ${1:-} == --uninstall ]]; then rm -f "$PLIST"; echo "removed $LABEL"; exit 0; fi

mkdir -p "$RUNNER/out" "$(dirname "$PLIST")"
cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$RUNNER/weekly-rebuild.sh</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>3</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$RUNNER/out/weekly-launchd.log</string>
  <key>StandardErrorPath</key><string>$RUNNER/out/weekly-launchd.log</string>
</dict>
</plist>
PLIST
plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed $LABEL: Sundays 03:00, runs $RUNNER/weekly-rebuild.sh"
echo "run it now with: launchctl kickstart gui/$(id -u)/$LABEL"
