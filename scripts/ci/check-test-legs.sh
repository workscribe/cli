#!/usr/bin/env bash
# Decides whether the blocking jobs of a test run passed (WOR-242). It reads the run's jobs as JSON on standard input (the
# `jobs` array of `GET /repos/{repo}/actions/runs/{id}/jobs`) and exits 1 when a job failed.
#
# A macOS job that no runner ever took (cancelled, no runner name, no step run; the API gives null or an empty string) is not a failure: the hosted macOS pool is
# scarce, and counting it would block every pull request for a reason that is not the code. It is reported as a warning
# so nobody reads "passed" as "tested on macOS". Any other job that did not succeed fails the run, a cancelled macOS job
# that had started included, and so does a run with no test job at all.
set -euo pipefail

jobs_json=$(cat)

report=$(printf '%s' "$jobs_json" | jq -r '
  def never_started: .conclusion == "cancelled" and ((.runner_name // "") == "") and ((.steps // []) | length) == 0;
  [ .[] | select(.name | test("^(Test|Smoke) \\(")) ] as $legs
  | ( $legs | map(select(never_started and (.name | test("macos"))))   | map(.name) ) as $unstarted
  | ( $legs | map(select(.conclusion != "success" and (never_started and (.name | test("macos")) | not))) | map("\(.name): \(.conclusion // "unfinished")") ) as $failed
  | { legs: ($legs | length), unstarted: $unstarted, failed: $failed }
  | @json')

legs=$(printf '%s' "$report" | jq -r '.legs')
if [ "$legs" -eq 0 ]; then
  echo "::error::The run has no test or smoke job to check"
  exit 1
fi

printf '%s' "$report" | jq -r '.unstarted[] | "::warning::\(.) never got a runner, so it did not run: macOS is not tested on this run"'

failed_count=$(printf '%s' "$report" | jq -r '.failed | length')
if [ "$failed_count" -gt 0 ]; then
  printf '%s' "$report" | jq -r '.failed[] | "::error::\(.)"'
  exit 1
fi
echo "All $legs jobs passed or never started on macOS"
