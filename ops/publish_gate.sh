#!/usr/bin/env bash
# ops/publish_gate.sh <gates folder>
# A person starts this where git and gh are logged in. It pushes each gate's branch, opens its draft pull request and
# marks it ready when the gate has passed. It never merges and never pushes main. Also runs in Git Bash.
set -euo pipefail
export LC_ALL=C

repo="scorp2006/Dawnproof-"
remote="${DAWNPROOF_GITHUB_GIT:-https://github.com}/$repo.git"
gates=$(cd "${1:?usage: publish_gate.sh <gates folder>}" && pwd)
reader="$(cd "$(dirname "$0")" && pwd)/publish_gate.mjs"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

json() { (cd "$(dirname "$1")" && node "$reader" "$(basename "$1")" "$2"); } # a relative name also works for node on Windows
stop() { echo "$*" >&2; exit 1; }

publish() { # <folder> <id>; returns 1 to try again later
  local dir=$1 id=$2 branch sha outside open
  branch=$(json "$dir/publish.json" branch)
  sha=$(json "$dir/publish.json" sha)
  [[ $(json "$dir/publish.json" id) == "$id" && $branch == "winner/$id" && $sha =~ ^[0-9a-f]{40}$ ]] || stop "$dir/publish.json: bad id, branch or sha"
  [[ -f $dir/published && $(<"$dir/published") == "$sha" ]] && return 0
  [[ -d $tmp/repo ]] || git clone -q "$remote" "$tmp/repo" || return 1
  git -C "$tmp/repo" fetch -q origin || return 1
  git -C "$tmp/repo" fetch -q "$dir/branch.bundle" "refs/heads/$branch" || return 1
  # The bundle of a newer round may already be there while publish.json is still the old one.
  [[ $(git -C "$tmp/repo" rev-parse FETCH_HEAD) == "$sha" ]] || return 1
  outside=$(git -C "$tmp/repo" -c core.quotePath=true diff --name-only --no-renames "origin/main...$sha") || return 1
  outside=$(grep -v "^winners/$id/" <<<"$outside" || true)
  [[ -z $outside ]] || stop "Refused: $branch changes files outside winners/$id/:"$'\n'"$outside"
  git -C "$tmp/repo" -c credential.helper= -c 'credential.helper=!gh auth git-credential' push -q "$remote" "$sha:refs/heads/$branch" || return 1
  open=$(gh pr list -R "$repo" --head "$branch" --base main --state open --json number) || return 1
  if [[ -z $(node "$reader" - 0.number <<<"$open") ]]; then
    gh pr create -R "$repo" --draft --head "$branch" --base main --title "$(json "$dir/publish.json" title)" --body "$(json "$dir/publish.json" body)" || return 1
  fi
  printf '%s' "$sha" >"$dir/published"
  echo "$id: published $sha"
}

ready() { # <folder> <id>
  local dir=$1 id=$2 sha number head
  sha=$(json "$dir/ready.json" sha)
  number=$(json "$dir/ready.json" pull_request)
  [[ $sha =~ ^[0-9a-f]{40}$ && $number =~ ^[1-9][0-9]*$ ]] || stop "$dir/ready.json: bad sha or pull request"
  head=$(gh pr view "$number" -R "$repo" --json headRefOid) || return 1
  head=$(node "$reader" - headRefOid <<<"$head")
  [[ $head == "$sha" ]] || stop "Refused: pull request $number is at $head, but the gate passed $sha"
  gh pr ready "$number" -R "$repo" || return 1
  : >"$dir/handled"
  echo "$id: pull request $number is ready for a person to merge"
}

while true; do
  found=0 waiting=0
  for dir in "$gates"/*/; do
    dir=${dir%/}
    id=${dir##*/}
    [[ -d $dir && $id =~ ^[a-z0-9][a-z0-9-]{0,63}$ ]] || continue
    found=1
    [[ -f $dir/handled ]] && continue
    if [[ -f $dir/not-ready.json ]]; then
      : >"$dir/handled"
      echo "$id: not ready, see $dir/not-ready.json"
      continue
    fi
    # Called in an "if", so set -e is off inside: each step that can fail returns by itself.
    if [[ -f $dir/publish.json ]] && ! publish "$dir" "$id"; then
      waiting=1
    elif ! [[ -f $dir/ready.json ]] || ! ready "$dir" "$id"; then
      waiting=1
    fi
  done
  [[ $found == 1 && $waiting == 0 ]] && break
  sleep 15
done
