set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/testing.sh"
DETECT="$SCRIPT_DIR/detect.sh"
BASH_BIN="$(command -v bash)"

# Ferramentas que o detect.sh pode usar. O PATH dos testes tem só estas (por link simbólico),
# mais os `claude`/`code` falsos que cada teste escreve: nada do host vaza para a saída.
_DT_TOOLS=(awk cat find grep head readlink sed sort tr uniq timeout)

make_tool_path() {
  local bin="$TEST_TMPROOT/bin" tool src
  mkdir -p "$bin"
  for tool in "${_DT_TOOLS[@]}"; do
    src="$(command -v "$tool")" || continue
    ln -sf "$src" "$bin/$tool"
  done
  printf '%s\n' "$bin"
}

# Escreve um executável falso <bin>/<nome>: quando os argumentos batem com <args>, imprime o
# stdin desta chamada; sem caso que bata, sai com status 1. Pode ser chamado várias vezes.
write_fake() {
  local bin="$1" name="$2" args="$3" cases n
  cases="$bin/.fake-$name"
  mkdir -p "$cases"
  n="$(find "$cases" -name '*.args' | wc -l | tr -d ' ')"
  printf '%s' "$args" >"$cases/$n.args"
  cat >"$cases/$n.out"
  {
    printf '#!%s\n' "$(command -v bash)"
    printf 'for f in %q/*.args; do\n' "$cases"
    printf '  IFS= read -r a <"$f" || true\n'
    printf '  if [ "$*" = "$a" ]; then cat "${f%%.args}.out"; exit 0; fi\n'
    printf 'done\nexit 1\n'
  } >"$bin/$name"
  chmod +x "$bin/$name"
}

run_detect() {
  local repo="$1" bin="${2:-$(make_tool_path)}"
  DETECT_OUT="$(PATH="$bin" TZ=America/Sao_Paulo "$BASH_BIN" "$DETECT" --repo "$repo" 2>"$TEST_TMPROOT/detect.err")"
  DETECT_STATUS=$?
}

# Valor de uma chave na saída do detect, sem as aspas simples.
value_of() {
  printf '%s\n' "$DETECT_OUT" | sed -n "s/^$1='\\(.*\\)'\$/\\1/p"
}

assert_value() {
  assert_eq "$2" "$(value_of "$1")" "$1"
}

test_detects_a_ddc_project() {
  local repo
  repo="$(make_project node)"
  run_detect "$repo"
  assert_eq 0 "$DETECT_STATUS" "exit"
  assert_value IS_DDC yes
  rm -rf "$repo/.contexts"
  run_detect "$repo"
  assert_value IS_DDC no
}

test_leaves_memory_version_empty_outside_ddc() {
  local repo
  repo="$(make_project node)"
  rm -rf "$repo/.contexts"
  run_detect "$repo"
  assert_value MEMORY_NODE_VERSION ""
  mkdir -p "$repo/.contexts/engineering"
  printf '# Engineering Memory Index\n' >"$repo/.contexts/engineering/MEMORY.md"
  run_detect "$repo"
  assert_value MEMORY_NODE_VERSION ""
}

test_reports_node_version_from_nvmrc_and_memory() {
  local repo
  repo="$(make_project node)"
  printf '26.9.0\n' >"$repo/.nvmrc"
  run_detect "$repo"
  assert_value RUNTIME node
  assert_value RUNTIME_VERSION 26.9.0
  assert_value MEMORY_NODE_VERSION 26.10.0
  assert_value PACKAGE_MANAGER pnpm
}

test_reads_memory_version_followed_by_a_label() {
  local repo
  repo="$(make_project node)"
  cat >"$repo/.contexts/engineering/MEMORY.md" <<'EOF'
| Camada | Baseline | Notas de compatibilidade |
|---|---|---|
| Runtime | **Node.js 24 LTS** (Krypton, pin ~24.18) | Node 26 = Current. |
| E2E | **Playwright 1.61.x** | Node 22/24/26. |
EOF
  run_detect "$repo"
  assert_value MEMORY_NODE_VERSION 24
}

test_falls_back_to_engines_node() {
  local repo
  repo="$(make_project node)"
  rm -f "$repo/.nvmrc" "$repo/pnpm-lock.yaml"
  printf '{}\n' >"$repo/package-lock.json"
  run_detect "$repo"
  assert_value RUNTIME_VERSION '>=26.10.0'
  assert_value PACKAGE_MANAGER npm
}

test_detects_python_project() {
  local repo
  repo="$(make_project python)"
  printf 'version = 1\n' >"$repo/uv.lock"
  run_detect "$repo"
  assert_value RUNTIME python
  assert_value RUNTIME_VERSION 3.13
  assert_value PACKAGE_MANAGER uv
}

test_finds_app_dir_in_subfolder() {
  local repo
  repo="$(make_project node-app-subdir)"
  mkdir -p "$repo/node_modules/dep" "$repo/.next" "$repo/dist/x"
  printf '{}\n' >"$repo/node_modules/dep/package.json"
  printf '{}\n' >"$repo/.next/package.json"
  printf '{}\n' >"$repo/dist/x/package.json"
  run_detect "$repo"
  assert_value APP_DIR_CANDIDATES app
  assert_value RUNTIME node
  assert_value RUNTIME_VERSION 26.10.0
}

test_lists_root_and_subfolder_candidates() {
  local repo
  repo="$(make_project node)"
  mkdir -p "$repo/services/api" "$repo/a/b/c"
  printf 'module x\n\ngo 1.23\n' >"$repo/services/api/go.mod"
  printf '[package]\n' >"$repo/a/b/c/Cargo.toml"
  run_detect "$repo"
  assert_value APP_DIR_CANDIDATES '. services/api'
}

test_reports_existing_dockerfile_base_and_missing_markers() {
  local repo
  repo="$(make_project node-with-dockerfile)"
  run_detect "$repo"
  assert_value DOCKERFILES Dockerfile
  assert_value DOCKERFILE_BASES Dockerfile=node:24-alpine
  assert_value HAS_MARKERS Dockerfile=no
}

test_reports_markers_and_platform_flag() {
  local repo
  repo="$(make_project node)"
  mkdir -p "$repo/.devcontainer"
  printf '%s\n' 'FROM --platform=linux/amd64 node:26.10.0-trixie-slim AS base' \
    '# >>> devcontainer:dev — gerado pela skill devcontainer; não editar à mão' \
    '# <<< devcontainer:dev' >"$repo/.devcontainer/Dockerfile"
  printf 'node_modules\n' >"$repo/Dockerfile.dockerignore"
  run_detect "$repo"
  assert_value DOCKERFILES .devcontainer/Dockerfile
  assert_value DOCKERFILE_BASES .devcontainer/Dockerfile=node:26.10.0-trixie-slim
  assert_value HAS_MARKERS .devcontainer/Dockerfile=yes
}

test_lists_compose_services() {
  local repo
  repo="$(make_project node)"
  cat >"$repo/docker-compose.yml" <<'EOF'
# serviços de apoio
services:
  postgres:
    image: pgvector/pgvector:0.8.6-pg18
    environment:
      POSTGRES_PASSWORD: postgres
  "redis":
    image: redis:8
volumes:
  data:
EOF
  run_detect "$repo"
  assert_value COMPOSE_FILES docker-compose.yml
  assert_value COMPOSE_SERVICES 'postgres redis'
}

test_ignores_devcontainer_compose_services() {
  local repo
  repo="$(make_project with-reference-devcontainer)"
  run_detect "$repo"
  assert_value COMPOSE_FILES ""
  assert_value COMPOSE_SERVICES ""
  assert_value HAS_DEVCONTAINER yes
  assert_value HAS_ANSWERS no
  : >"$repo/.devcontainer/devcontainer.answers.env"
  run_detect "$repo"
  assert_value HAS_ANSWERS yes
}

test_reports_firebase_json() {
  local repo
  repo="$(make_project node-app-subdir)"
  printf '{}\n' >"$repo/app/firebase.json"
  run_detect "$repo"
  assert_value FIREBASE_JSON app/firebase.json
  assert_value HAS_DEVCONTAINER no
}

test_extracts_vscode_recommendations_without_jq() {
  local repo
  repo="$(make_project node)"
  mkdir -p "$repo/.vscode"
  cat >"$repo/.vscode/extensions.json" <<'EOF'
{
  // recomendadas pelo time
  "recommendations": [
    "dbaeumer.vscode-eslint",
    "esbenp.prettier-vscode", "bradlc.vscode-tailwindcss"
  ],
  "unwantedRecommendations": ["ms-vscode.vscode-typescript-tslint-plugin"]
}
EOF
  run_detect "$repo"
  assert_value VSCODE_EXTENSIONS 'dbaeumer.vscode-eslint esbenp.prettier-vscode bradlc.vscode-tailwindcss'
}

test_reports_ports_from_package_scripts() {
  local repo
  repo="$(make_project node)"
  cat >"$repo/package.json" <<'EOF'
{
  "name": "sample-app",
  "scripts": {
    "dev": "next dev -p 3000",
    "api": "PORT=8080 node server.js",
    "docs": "serve --port 4000",
    "storybook": "storybook dev --port=6006"
  },
  "config": { "port": "9999" }
}
EOF
  run_detect "$repo"
  assert_value PORTS '3000 4000 6006 8080'
}

test_reports_host_timezone() {
  local repo
  repo="$(make_project empty)"
  run_detect "$repo"
  assert_value HOST_TZ America/Sao_Paulo
}

test_lists_only_user_scope_enabled_host_plugins() {
  local repo bin
  repo="$(make_project node)"
  bin="$(make_tool_path)"
  write_fake "$bin" claude 'plugin list' <<'EOF'
Installed plugins:

  ❯ caveman@caveman
    Version: 4.1.0
    Scope: user
    Status: ✔ enabled
    Note: The packages it lists were not installed

  ❯ claude-mem@thedotmack
    Version: 10.0.6
    Scope: project
    Status: ✘ disabled

  ❯ devflow@local-tools
    Version: 1.0.0
    Scope: user
    Status: ✘ disabled

  ❯ superpowers@claude-plugins-official
    Version: 5.0.0
    Scope: user
    Status: ✔ enabled

  ❯ caveman@caveman
    Version: 4.1.0
    Scope: user
    Status: ✔ enabled
EOF
  write_fake "$bin" claude 'plugin marketplace list' <<'EOF'
Configured marketplaces:

  ❯ claude-plugins-official
    Source: GitHub (anthropics/claude-plugins-official)

  ❯ thedotmack
    Source: GitHub (thedotmack/claude-mem)

  ❯ caveman
    Source: GitHub (JuliusBrussee/caveman)

From claude.ai:

  ❯ (no CLI name) · listed as "Anthropic Directory" (browse on claude.ai)
EOF
  run_detect "$repo" "$bin"
  assert_value HOST_PLUGINS 'caveman@caveman superpowers@claude-plugins-official'
  assert_value HOST_MARKETPLACES 'caveman|JuliusBrussee/caveman claude-plugins-official|anthropics/claude-plugins-official'
}

test_reports_local_and_git_marketplace_sources() {
  local repo bin
  repo="$(make_project node)"
  bin="$(make_tool_path)"
  write_fake "$bin" claude 'plugin list' <<'EOF'
Installed plugins:

  ❯ tool@local-tools
    Scope: user
    Status: ✔ enabled

  ❯ kit@kit-market
    Scope: user
    Status: ✔ enabled

  ❯ builtin@anthropic-plugin-directory
    Scope: user
    Status: ✔ enabled
EOF
  write_fake "$bin" claude 'plugin marketplace list' <<'EOF'
Configured marketplaces:

  ❯ anthropic-plugin-directory
    Source: Built in (Anthropic Directory)

  ❯ local-tools
    Source: Folder (/srv/plugins/local-tools)

  ❯ kit-market
    Source: Git (https://example.com/kit.git)
EOF
  run_detect "$repo" "$bin"
  assert_value HOST_MARKETPLACES 'kit-market|https://example.com/kit.git local-tools|/srv/plugins/local-tools'
}

test_lists_host_vscode_extensions() {
  local repo bin
  repo="$(make_project node)"
  bin="$(make_tool_path)"
  write_fake "$bin" code '--list-extensions' <<'EOF'
anthropic.claude-code
ms-azuretools.vscode-containers
EOF
  run_detect "$repo" "$bin"
  assert_value HOST_EXTENSIONS 'anthropic.claude-code ms-azuretools.vscode-containers'
}

test_works_without_claude_or_code_on_path() {
  local repo
  repo="$(make_project node)"
  run_detect "$repo"
  assert_eq 0 "$DETECT_STATUS" "exit"
  assert_value HOST_PLUGINS ""
  assert_value HOST_MARKETPLACES ""
  assert_value HOST_EXTENSIONS ""
  assert_eq "" "$(cat "$TEST_TMPROOT/detect.err")" "stderr"
}

test_prints_every_key_once() {
  local repo key
  repo="$(make_project empty)"
  run_detect "$repo"
  for key in IS_DDC APP_DIR_CANDIDATES RUNTIME RUNTIME_VERSION MEMORY_NODE_VERSION \
    PACKAGE_MANAGER DOCKERFILES DOCKERFILE_BASES HAS_MARKERS COMPOSE_FILES COMPOSE_SERVICES \
    FIREBASE_JSON HAS_DEVCONTAINER HAS_ANSWERS VSCODE_EXTENSIONS PORTS HOST_TZ HOST_PLUGINS \
    HOST_MARKETPLACES HOST_EXTENSIONS; do
    assert_eq 1 "$(printf '%s\n' "$DETECT_OUT" | grep -c "^$key=")" "$key uma vez"
  done
  assert_value RUNTIME unknown
  assert_value PACKAGE_MANAGER none
}

test_never_prints_env_file_contents() {
  local repo
  repo="$(make_project with-reference-devcontainer)"
  printf 'SECRET=x\nPORT=7777\n' >"$repo/.env"
  printf 'SECRET=y\n' >"$repo/.env.local"
  printf 'LOCAL_WORKSPACE_FOLDER=/home/someone/project\n' >"$repo/.devcontainer/.env"
  run_detect "$repo"
  assert_not_contains "$DETECT_OUT" "SECRET" "segredo"
  assert_not_contains "$DETECT_OUT" "7777" "porta do .env"
  assert_not_contains "$DETECT_OUT" "/home/someone" "caminho do .env"
}

test_rejects_missing_repo_argument() {
  local status
  PATH="$(make_tool_path)" "$BASH_BIN" "$DETECT" >/dev/null 2>"$TEST_TMPROOT/err"
  status=$?
  assert_eq 2 "$status" "exit sem --repo"
  assert_contains "$(cat "$TEST_TMPROOT/err")" "--repo" "uso"
  PATH="$(make_tool_path)" "$BASH_BIN" "$DETECT" --repo "$TEST_TMPROOT/nope" >/dev/null 2>&1
  status=$?
  assert_eq 2 "$status" "exit com repo inexistente"
}

run_test "detects a ddc project" test_detects_a_ddc_project
run_test "leaves memory node version empty outside ddc" test_leaves_memory_version_empty_outside_ddc
run_test "reports node version from nvmrc and memory" test_reports_node_version_from_nvmrc_and_memory
run_test "reads memory version followed by a label" test_reads_memory_version_followed_by_a_label
run_test "falls back to engines.node and npm lockfile" test_falls_back_to_engines_node
run_test "detects a python project" test_detects_python_project
run_test "finds app dir in subfolder" test_finds_app_dir_in_subfolder
run_test "lists root and subfolder candidates up to depth 2" test_lists_root_and_subfolder_candidates
run_test "reports existing dockerfile base and missing markers" test_reports_existing_dockerfile_base_and_missing_markers
run_test "reports markers and skips the platform flag" test_reports_markers_and_platform_flag
run_test "lists compose services" test_lists_compose_services
run_test "ignores services of the devcontainer compose" test_ignores_devcontainer_compose_services
run_test "reports firebase.json" test_reports_firebase_json
run_test "extracts vscode recommendations without jq" test_extracts_vscode_recommendations_without_jq
run_test "reports ports from package scripts" test_reports_ports_from_package_scripts
run_test "reports host timezone" test_reports_host_timezone
run_test "lists only user-scope enabled host plugins" test_lists_only_user_scope_enabled_host_plugins
run_test "reports local and git marketplace sources" test_reports_local_and_git_marketplace_sources
run_test "lists host vscode extensions" test_lists_host_vscode_extensions
run_test "works without claude or code on PATH" test_works_without_claude_or_code_on_path
run_test "prints every key once" test_prints_every_key_once
run_test "never prints env file contents" test_never_prints_env_file_contents
run_test "rejects a missing repo argument" test_rejects_missing_repo_argument
finish
