# shellcheck shell=sh
# Sourced by every hook lefthook installs (`rc:` in lefthook.yml), before
# lefthook runs.
#
# A push that only deletes has nothing to check. lefthook can't tell: it takes
# the files from HEAD, not from the refs git lists on the hook's stdin, so it
# ran every job, and failed with "Not a valid object name HEAD" where HEAD has
# no commit. No lefthook condition gets that stdin, hence this file.
case $0 in
  */pre-push)
    # Run by hand on a terminal there are no refs to read.
    if [ ! -t 0 ]; then
      pushed=$(cat)
      # git writes `(delete)` as the local ref of a deletion.
      # Skip only on grep's 1, no line that isn't a deletion. A missing or
      # failing grep has to check. `||` keeps a `set -e` shell going.
      if [ -n "$pushed" ]; then
        found=0
        printf '%s\n' "$pushed" | grep -qv '^(delete) ' || found=$?
        [ "$found" -eq 1 ] && exit 0
      fi
      # Hand lefthook the lines just read.
      exec <<REFS
$pushed
REFS
    fi
    ;;
esac
