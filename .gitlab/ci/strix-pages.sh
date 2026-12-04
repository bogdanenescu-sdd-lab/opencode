#!/bin/sh
# Adds this pipeline's Strix scan to the report history and renders the GitLab Pages site from it (job pages).
#
# Each Pages deployment replaces the whole site, so the history of rendered scans lives in the generic package
# strix-reports/history. A missing package starts a new history; any other download error stops the job rather than
# publishing over the history with an empty one.
set -eu
package="$CI_API_V4_URL/projects/$CI_PROJECT_ID/packages/generic/strix-reports/history/site.tar.gz"
mkdir -p history

code=$(curl -s -o history.tar.gz -w '%{http_code}' -H "JOB-TOKEN: $CI_JOB_TOKEN" "$package")
case "$code" in
  200) tar -xzf history.tar.gz -C history ;;
  404) echo "No report history yet; starting one" ;;
  *)
    echo "Could not download the report history (HTTP $code)" >&2
    exit 1
    ;;
esac

if [ -n "${CI_COMMIT_TAG:-}" ]; then title="Release $CI_COMMIT_TAG deep scan"; else title="Nightly $CI_COMMIT_REF_NAME standard scan"; fi
run="$(date -u +%Y%m%dT%H%M%SZ)-$CI_PIPELINE_ID"
python3 .gitlab/ci/strix-report.py run strix/out "history/runs/$run" "$title"
python3 .gitlab/ci/strix-report.py site history public

tar -czf history.tar.gz -C history .
curl -sf -H "JOB-TOKEN: $CI_JOB_TOKEN" --upload-file history.tar.gz "$package" >/dev/null
echo "Published $title"
