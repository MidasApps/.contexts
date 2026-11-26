# Testes do próprio lib/testing.sh. Rodar: bash .claude/skills/devcontainer/scripts/lib/testing.test.sh
set -u

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$LIB_DIR/testing.sh"

# Funções-alvo: cada uma é um "teste" que o run_test interno precisa classificar.
_target_passes() { assert_eq 1 1; }
_target_missing_command() {
  dc_command_that_does_not_exist_42
  assert_eq 1 1
}
_target_exits_early() {
  exit 0
  assert_eq 1 2
}
_target_returns_nonzero() {
  assert_eq 1 1
  return 3
}
_target_fails_assertion() { assert_eq 1 2; }

# Roda run_test numa subshell e devolve a linha de resultado (ok/FAIL); stderr descartado.
_outcome_of() {
  run_test target "$1" 2>/dev/null
}

test_counts_passing_test_as_ok() {
  assert_eq "ok   - target" "$(_outcome_of _target_passes)"
}

test_counts_missing_command_as_failure() {
  assert_eq "FAIL - target" "$(_outcome_of _target_missing_command)"
}

test_counts_early_exit_as_failure() {
  assert_eq "FAIL - target" "$(_outcome_of _target_exits_early)"
}

test_counts_nonzero_return_as_failure() {
  assert_eq "FAIL - target" "$(_outcome_of _target_returns_nonzero)"
}

test_counts_failed_assertion_as_failure() {
  assert_eq "FAIL - target" "$(_outcome_of _target_fails_assertion)"
}

test_removes_test_tmproot_after_run() {
  local marker="$TEST_TMPROOT/inner-root"
  _record_root() { printf '%s' "$TEST_TMPROOT" >"$marker"; }
  _outcome_of _record_root >/dev/null
  assert_file "$marker" "o teste interno gravou seu TEST_TMPROOT"
  assert_no_file "$(cat "$marker")" "TEST_TMPROOT interno apagado"
}

test_make_project_rejects_unknown_kind() {
  make_project nope >/dev/null 2>&1
  assert_eq 2 "$?" "kind desconhecido"
}

run_test "counts a passing test as ok" test_counts_passing_test_as_ok
run_test "counts a test that calls a missing command as failed" test_counts_missing_command_as_failure
run_test "counts a test that exits early as failed" test_counts_early_exit_as_failure
run_test "counts a test that returns non-zero as failed" test_counts_nonzero_return_as_failure
run_test "counts a failed assertion as failed" test_counts_failed_assertion_as_failure
run_test "removes the test temp root after the run" test_removes_test_tmproot_after_run
run_test "make_project rejects an unknown kind" test_make_project_rejects_unknown_kind
finish
