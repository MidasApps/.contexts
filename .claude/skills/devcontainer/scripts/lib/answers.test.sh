# Testes de lib/answers.sh. Rodar: bash .claude/skills/devcontainer/scripts/lib/answers.test.sh
set -u

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$LIB_DIR/testing.sh"
source "$LIB_DIR/answers.sh"

# Respostas mínimas válidas; linhas extras vêm depois e, como o arquivo é lido com source,
# a última atribuição de uma chave vence.
write_answers() {
  local repo="$1"
  shift
  mkdir -p "$repo/.devcontainer"
  {
    printf '%s\n' \
      'DC_SCHEMA_VERSION=1' \
      'DC_PROJECT_NAME=sample-app' \
      'DC_APP_DIR=.' \
      'DC_PARITY=stages' \
      'DC_BASE_IMAGE=node:26.10.0-trixie-slim' \
      'DC_DEV_USER=node' \
      'DC_BYPASS_PERMISSIONS=on'
    [ "$#" -gt 0 ] && printf '%s\n' "$@"
  } >"$repo/.devcontainer/devcontainer.answers.env"
}

write_local() {
  local repo="$1"
  shift
  mkdir -p "$repo/.devcontainer"
  printf '%s\n' "$@" >"$repo/.devcontainer/devcontainer.local.env"
}

# Roda load + validate na mesma subshell; deixa stderr em VALIDATION_ERR e o código em
# VALIDATION_STATUS.
validate_repo() {
  VALIDATION_ERR="$({ load_answers "$1" && validate_answers; } 2>&1 >/dev/null)"
  VALIDATION_STATUS=$?
}

count_lines() {
  if [ -z "$1" ]; then printf '0'; else printf '%s\n' "$1" | wc -l | tr -d ' '; fi
}

test_accepts_minimal_valid_answers() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo"
  load_answers "$repo"
  validate_answers 2>"$TEST_TMPROOT/err"
  assert_eq 0 "$?" "exit"
  assert_eq "" "$(cat "$TEST_TMPROOT/err")" "stderr"
  assert_eq parent "$DC_SHARED_FOLDER" "DC_SHARED_FOLDER default"
  assert_eq sample-app "$DC_PROJECT_NAME" "DC_PROJECT_NAME carregado"
}

test_rejects_app_dir_escaping_repo() {
  local repo value
  repo="$(make_project node)"
  for value in '../x' '/abs' 'app/../../x'; do
    write_answers "$repo" "DC_APP_DIR=$value"
    validate_repo "$repo"
    assert_eq 2 "$VALIDATION_STATUS" "exit para $value"
    assert_contains "$VALIDATION_ERR" "DC_APP_DIR:" "erro para $value"
  done
}

test_rejects_base_image_without_explicit_tag() {
  local repo value
  repo="$(make_project node)"
  for value in node node:latest 'registry.local:5000/node'; do
    write_answers "$repo" "DC_BASE_IMAGE=$value"
    validate_repo "$repo"
    assert_eq 2 "$VALIDATION_STATUS" "exit para $value"
    assert_contains "$VALIDATION_ERR" "DC_BASE_IMAGE:" "erro para $value"
  done
}

test_rejects_unknown_service() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_SERVICES="postgres redis"'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_SERVICES:" "erro"
  assert_eq "redis" "${VALIDATION_ERR##*: }" "só redis aparece como rejeitado"
}

test_rejects_port_out_of_range() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_FORWARD_PORTS="3000 70000"'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_FORWARD_PORTS:" "erro"
  assert_contains "$VALIDATION_ERR" "70000" "nomeia a porta"
}

test_reports_every_invalid_field_at_once() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_PARITY=both' 'DC_BASE_IMAGE=node' 'DC_FORWARD_PORTS=0'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_eq 3 "$(count_lines "$VALIDATION_ERR")" "uma linha por erro"
  assert_contains "$VALIDATION_ERR" "DC_PARITY:" "paridade"
  assert_contains "$VALIDATION_ERR" "DC_BASE_IMAGE:" "imagem"
  assert_contains "$VALIDATION_ERR" "DC_FORWARD_PORTS:" "portas"
}

test_rejects_absolute_paths_in_versioned_file() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_INSTALL_DEPS_CMD="pnpm install --dir /home/someone/app"' \
    'DC_PROJECT_COMPOSE=/srv/compose.yml'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_INSTALL_DEPS_CMD:" "comando com caminho absoluto"
  assert_contains "$VALIDATION_ERR" "DC_PROJECT_COMPOSE:" "compose absoluto"
}

test_ignores_missing_local_file_and_applies_defaults() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo"
  validate_repo "$repo"
  assert_eq 0 "$VALIDATION_STATUS" "exit"
  load_answers "$repo"
  assert_eq parent "$DC_SHARED_FOLDER" "DC_SHARED_FOLDER"
  assert_eq off "$DC_FIREWALL" "DC_FIREWALL"
  assert_eq "" "$DC_SERVICES" "DC_SERVICES vazio"
  assert_eq "" "$DC_CLAUDE_PLUGINS" "DC_CLAUDE_PLUGINS vazio"
}

test_reads_local_preferences_with_absolute_paths() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo"
  write_local "$repo" 'DC_SHARED_FOLDER=/srv/shared' 'DC_FIREWALL=on' \
    'DC_CLAUDE_MARKETPLACES="tools|acme/claude-tools local|/srv/plugins"' \
    'DC_CLAUDE_PLUGINS="lint@tools"'
  validate_repo "$repo"
  assert_eq 0 "$VALIDATION_STATUS" "exit"
  assert_eq "" "$VALIDATION_ERR" "stderr"
  load_answers "$repo"
  assert_eq /srv/shared "$DC_SHARED_FOLDER" "pasta compartilhada"
  assert_eq on "$DC_FIREWALL" "firewall"
}

test_rejects_root_or_home_as_shared_folder() {
  local repo value
  repo="$(make_project node)"
  write_answers "$repo"
  for value in / "$HOME" "$HOME/" /srv/../; do
    write_local "$repo" "DC_SHARED_FOLDER=\"$value\""
    validate_repo "$repo"
    assert_eq 2 "$VALIDATION_STATUS" "exit para $value"
    assert_contains "$VALIDATION_ERR" "DC_SHARED_FOLDER:" "erro para $value"
  done
}

test_rejects_missing_required_keys() {
  local repo
  repo="$(make_project empty)"
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_SCHEMA_VERSION:" "versão"
  assert_contains "$VALIDATION_ERR" "DC_BYPASS_PERMISSIONS:" "bypass"
}

test_rejects_dev_user_mismatching_base() {
  local repo
  repo="$(make_project python)"
  write_answers "$repo" 'DC_BASE_IMAGE=python:3.13-slim-trixie' 'DC_DEV_USER=root'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_DEV_USER:" "usuário"
  write_answers "$repo" 'DC_BASE_IMAGE=python:3.13-slim-trixie' 'DC_DEV_USER=dev'
  validate_repo "$repo"
  assert_eq 0 "$VALIDATION_STATUS" "dev aceito para base não-node"
}

test_rejects_unknown_key() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_SERVICE=postgres'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_SERVICE:" "chave com erro de digitação"
}

test_never_executes_answer_content() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" "DC_PROJECT_NAME=\$(touch $TEST_TMPROOT/pwned)" \
    "DC_INSTALL_DEPS_CMD=\"\$(touch $TEST_TMPROOT/pwned2)\"" \
    "touch $TEST_TMPROOT/pwned3"
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_ANSWERS_FILE:" "linha fora do formato"
  assert_no_file "$TEST_TMPROOT/pwned" "substituição sem aspas"
  assert_no_file "$TEST_TMPROOT/pwned2" "substituição entre aspas"
  assert_no_file "$TEST_TMPROOT/pwned3" "comando solto"
}

test_example_answers_files_are_valid() {
  local repo templates="$LIB_DIR/../../templates"
  repo="$(make_project node)"
  mkdir -p "$repo/.devcontainer"
  cp "$templates/answers.env.example" "$repo/.devcontainer/devcontainer.answers.env" &&
    cp "$templates/local.env.example" "$repo/.devcontainer/devcontainer.local.env"
  assert_eq 0 "$?" "templates existem"
  validate_repo "$repo"
  assert_eq 0 "$VALIDATION_STATUS" "exit"
  assert_eq "" "$VALIDATION_ERR" "stderr"
}

# Primeiro locale UTF-8 instalado em que [a-z] costuma casar letra acentuada; vazio se não há.
utf8_locale() {
  local wanted have
  have="$(locale -a 2>/dev/null)"
  for wanted in pt_BR.UTF-8 pt_BR.utf8 en_US.UTF-8 en_US.utf8 C.UTF-8 C.utf8; do
    if printf '%s\n' "$have" | grep -qx "$wanted"; then
      printf '%s' "$wanted"
      return 0
    fi
  done
}

test_rejects_accented_values_under_utf8_locale() {
  local repo locale_name
  locale_name="$(utf8_locale)"
  [ -n "$locale_name" ] && export LC_ALL="$locale_name"
  repo="$(make_project node)"
  write_answers "$repo" 'DC_PROJECT_NAME="açaí"' 'DC_SYSTEM_PACKAGES="pãcote"' \
    'DC_FIREWALL_EXTRA_DOMAINS="exémplo.com"' 'DC_APP_DIR="ção"'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit (locale ${locale_name:-atual})"
  assert_contains "$VALIDATION_ERR" "DC_PROJECT_NAME:" "nome acentuado"
  assert_contains "$VALIDATION_ERR" "DC_SYSTEM_PACKAGES:" "pacote acentuado"
  assert_contains "$VALIDATION_ERR" "DC_FIREWALL_EXTRA_DOMAINS:" "domínio acentuado"
  assert_contains "$VALIDATION_ERR" "DC_APP_DIR:" "caminho acentuado"
}

test_expected_dev_user_follows_base_image() {
  assert_eq node "$(expected_dev_user node:26.10.0-trixie-slim)" "node:*"
  assert_eq node "$(expected_dev_user docker.io/library/node:26.10.0-trixie-slim)" "node com registry"
  assert_eq dev "$(expected_dev_user python:3.13-slim-trixie)" "python"
  assert_eq dev "$(expected_dev_user acme/mynode:1.0)" "nome que só contém node"
}

test_rejects_dev_user_not_matching_node_rule() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_DEV_USER=dev'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "dev em base node"
  assert_contains "$VALIDATION_ERR" "DC_DEV_USER:" "erro dev em base node"
  write_answers "$repo" 'DC_BASE_IMAGE=python:3.13-slim-trixie' 'DC_DEV_USER=node'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "node em base python"
  assert_contains "$VALIDATION_ERR" "DC_DEV_USER:" "erro node em base python"
}

test_quoted_values_forbid_expansion_characters() {
  local repo line
  repo="$(make_project node)"
  for line in "DC_INSTALL_DEPS_CMD='\$(touch $TEST_TMPROOT/sq)'" \
    "DC_INSTALL_DEPS_CMD='\`touch $TEST_TMPROOT/bq\`'" \
    "DC_INSTALL_DEPS_CMD='a\\b'" "DC_INSTALL_DEPS_CMD='~/x'" \
    'DC_INSTALL_DEPS_CMD="cd ~/x"' "DC_APP_DIR='a\"b'"; do
    write_answers "$repo" "$line"
    validate_repo "$repo"
    assert_eq 2 "$VALIDATION_STATUS" "exit para $line"
    assert_contains "$VALIDATION_ERR" "DC_ANSWERS_FILE:" "gramática para $line"
  done
  assert_no_file "$TEST_TMPROOT/sq" "aspas simples não executam"
  assert_no_file "$TEST_TMPROOT/bq" "crase não executa"
}

test_relpath_accepts_only_safe_characters() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_APP_DIR="a;b"' "DC_PROJECT_COMPOSE='x;y'"
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit"
  assert_contains "$VALIDATION_ERR" "DC_APP_DIR:" "app dir com ;"
  assert_contains "$VALIDATION_ERR" "DC_PROJECT_COMPOSE:" "compose com ;"
  write_answers "$repo" 'DC_APP_DIR=apps/web-1' 'DC_PROJECT_COMPOSE=infra/compose.dev.yml'
  validate_repo "$repo"
  assert_eq 0 "$VALIDATION_STATUS" "caminhos comuns aceitos"
}

test_validates_image_digest_and_lowercase_repository() {
  local repo value digest
  digest="sha256:$(printf '%064d' 0 | tr 0 a)"
  repo="$(make_project node)"
  for value in Node:26.10.0-trixie-slim 'node:26.10.0-trixie-slim@sha256:abc' \
    "node:26.10.0-trixie-slim@md5:$(printf '%064d' 0)"; do
    write_answers "$repo" "DC_BASE_IMAGE=$value"
    validate_repo "$repo"
    assert_eq 2 "$VALIDATION_STATUS" "exit para $value"
    assert_contains "$VALIDATION_ERR" "DC_BASE_IMAGE:" "erro para $value"
  done
  write_answers "$repo" "DC_BASE_IMAGE=node:26.10.0-trixie-slim@$digest"
  validate_repo "$repo"
  assert_eq 0 "$VALIDATION_STATUS" "digest sha256 válido"
}

test_flags_host_paths_inside_words_of_versioned_file() {
  local repo
  repo="$(make_project node)"
  write_answers "$repo" 'DC_INSTALL_DEPS_CMD="pnpm install --dir=/home/someone/app"'
  validate_repo "$repo"
  assert_eq 2 "$VALIDATION_STATUS" "exit para =/"
  assert_contains "$VALIDATION_ERR" "DC_INSTALL_DEPS_CMD:" "=/ no comando"
  # ~ não passa pela gramática do arquivo; o validador também o recusa se o valor vier
  # de outro lugar (defesa em profundidade).
  write_answers "$repo"
  load_answers "$repo"
  DC_INSTALL_DEPS_CMD='cd ~/app'
  validate_answers 2>"$TEST_TMPROOT/err"
  assert_eq 2 "$?" "exit para ~"
  assert_contains "$(cat "$TEST_TMPROOT/err")" "DC_INSTALL_DEPS_CMD:" "palavra com ~"
}

run_test "rejects accented values under a UTF-8 locale" test_rejects_accented_values_under_utf8_locale
run_test "expected dev user follows the base image" test_expected_dev_user_follows_base_image
run_test "rejects dev user not matching the node rule" test_rejects_dev_user_not_matching_node_rule
run_test "quoted values forbid expansion characters" test_quoted_values_forbid_expansion_characters
run_test "relative paths accept only safe characters" test_relpath_accepts_only_safe_characters
run_test "validates image digest and lowercase repository" test_validates_image_digest_and_lowercase_repository
run_test "flags host paths inside words of the versioned file" test_flags_host_paths_inside_words_of_versioned_file
run_test "example answers files are valid" test_example_answers_files_are_valid
run_test "accepts a minimal valid answers file" test_accepts_minimal_valid_answers
run_test "rejects DC_APP_DIR that escapes the repo" test_rejects_app_dir_escaping_repo
run_test "rejects base image without explicit tag" test_rejects_base_image_without_explicit_tag
run_test "rejects unknown service" test_rejects_unknown_service
run_test "rejects port out of range" test_rejects_port_out_of_range
run_test "reports every invalid field at once" test_reports_every_invalid_field_at_once
run_test "rejects absolute paths in the versioned answers file" test_rejects_absolute_paths_in_versioned_file
run_test "ignores missing local file and applies defaults" test_ignores_missing_local_file_and_applies_defaults
run_test "reads local preferences with absolute paths" test_reads_local_preferences_with_absolute_paths
run_test "rejects root or home as shared folder" test_rejects_root_or_home_as_shared_folder
run_test "rejects missing required keys" test_rejects_missing_required_keys
run_test "rejects dev user that does not match the base image" test_rejects_dev_user_mismatching_base
run_test "rejects unknown key" test_rejects_unknown_key
run_test "never executes answer file content" test_never_executes_answer_content
finish
