# Helpers de teste da skill devcontainer (bash puro, sem dependências).
#
# Uso num arquivo *.test.sh:
#   source "$(dirname "${BASH_SOURCE[0]}")/lib/testing.sh"
#   test_something() { local dir; dir="$(make_project node)"; assert_file "$dir/package.json"; }
#   run_test "does something" test_something
#   finish
#
# Cada run_test roda o teste numa subshell com TEST_TMPROOT próprio (mktemp -d), apagado ao
# final: variáveis exportadas, cd e arquivos de um teste não vazam para o próximo.

TESTS_PASSED=0
TESTS_FAILED=0
# Falhas de asserção do teste corrente (ou de asserções soltas, fora de run_test).
TEST_FAILURES=0

_test_fail() {
  TEST_FAILURES=$((TEST_FAILURES + 1))
  printf '    assert: %s\n' "$1" >&2
}

# assert_eq <esperado> <obtido> [mensagem]
assert_eq() {
  if [ "$1" != "$2" ]; then
    _test_fail "${3:-assert_eq}: esperado [$1], obtido [$2]"
    return 1
  fi
}

# assert_contains <texto> <trecho> [mensagem]
assert_contains() {
  case "$1" in
    *"$2"*) return 0 ;;
  esac
  _test_fail "${3:-assert_contains}: [$2] não aparece em [$1]"
  return 1
}

# assert_not_contains <texto> <trecho> [mensagem]
assert_not_contains() {
  case "$1" in
    *"$2"*)
      _test_fail "${3:-assert_not_contains}: [$2] não devia aparecer em [$1]"
      return 1
      ;;
  esac
}

# assert_file <caminho> [mensagem]
assert_file() {
  if [ ! -f "$1" ]; then
    _test_fail "${2:-assert_file}: arquivo ausente: $1"
    return 1
  fi
}

# assert_no_file <caminho> [mensagem]
assert_no_file() {
  if [ -e "$1" ]; then
    _test_fail "${2:-assert_no_file}: não devia existir: $1"
    return 1
  fi
}

# Comando inexistente (127) ou não executável (126) dentro do teste é quebra do teste, não
# resultado: sem isto o teste segue e pode terminar "ok".
_test_on_err() {
  local status="$1" command="$2"
  case "$status" in
    126 | 127)
      TEST_CRASHED=1
      printf '    crash: status %s em: %s\n' "$status" "$command" >&2
      ;;
  esac
}

# Roda no EXIT da subshell do teste: limpa o TEST_TMPROOT e, se a função não chegou ao fim
# (exit no meio do teste), troca o status por 3 para que conte como falha.
_test_on_exit() {
  rm -rf "$TEST_TMPROOT"
  if [ "$TEST_COMPLETED" != 1 ]; then
    printf '    crash: o teste saiu antes de terminar\n' >&2
    exit 3
  fi
}

# run_test <nome> <função>: passa só se a função chega ao fim, retorna 0, não quebrou e
# nenhuma asserção falhou.
run_test() {
  local name="$1" fn="$2" status
  (
    TEST_FAILURES=0 TEST_CRASHED=0 TEST_COMPLETED=0
    TEST_TMPROOT="$(mktemp -d "${TMPDIR:-/tmp}/dc-test.XXXXXX")" || exit 1
    export TEST_TMPROOT
    trap _test_on_exit EXIT
    set -E # o trap de ERR vale dentro das funções chamadas pelo teste
    trap '_test_on_err "$?" "$BASH_COMMAND"' ERR
    "$fn"
    fn_status=$?
    trap - ERR
    TEST_COMPLETED=1
    [ "$fn_status" -eq 0 ] && [ "$TEST_CRASHED" -eq 0 ] && [ "$TEST_FAILURES" -eq 0 ]
  )
  status=$?
  if [ "$status" -eq 0 ]; then
    TESTS_PASSED=$((TESTS_PASSED + 1))
    printf 'ok   - %s\n' "$name"
  else
    TESTS_FAILED=$((TESTS_FAILED + 1))
    printf 'FAIL - %s\n' "$name"
  fi
}

# finish: resumo "<n> passed, <m> failed"; exit 1 se algo falhou.
finish() {
  local failed=$((TESTS_FAILED + TEST_FAILURES))
  printf '%d passed, %d failed\n' "$TESTS_PASSED" "$failed"
  [ "$failed" -eq 0 ] || exit 1
  exit 0
}

# --- Factory de projetos --------------------------------------------------------------
# make_project <kind> → imprime o caminho de um projeto novo, criado em mktemp -d (dentro
# de TEST_TMPROOT quando há um). Kinds: empty, node, node-app-subdir, node-with-dockerfile,
# python, with-reference-devcontainer. Tudo é escrito em linha: nenhum caminho do host é
# lido, porque o framework é distribuído e não pode depender da máquina de quem o escreveu.
make_project() {
  local kind="${1:-}" dir
  dir="$(mktemp -d "${TEST_TMPROOT:-${TMPDIR:-/tmp}}/dc-project.XXXXXX")" || return 1
  _mp_memory "$dir"
  case "$kind" in
    empty) ;;
    node) _mp_node "$dir" ;;
    node-app-subdir) mkdir -p "$dir/app" && _mp_node "$dir/app" ;;
    node-with-dockerfile) _mp_node "$dir" && _mp_alpine_dockerfile "$dir" ;;
    python) _mp_python "$dir" ;;
    with-reference-devcontainer) _mp_node "$dir" && _mp_reference_devcontainer "$dir" ;;
    *)
      printf 'make_project: kind desconhecido: %s\n' "$kind" >&2
      rm -rf "$dir"
      return 2
      ;;
  esac
  printf '%s\n' "$dir"
}

_mp_memory() {
  mkdir -p "$1/.contexts/engineering"
  cat >"$1/.contexts/engineering/MEMORY.md" <<'EOF'
# Memória de engenharia

| Camada | Baseline | Notas de compatibilidade |
|---|---|---|
| Runtime | **Node.js 26.10.0** (Current) | ADR 0004. |
EOF
}

_mp_node() {
  cat >"$1/package.json" <<'EOF'
{
  "name": "sample-app",
  "private": true,
  "engines": { "node": ">=26.10.0" },
  "scripts": { "dev": "next dev -p 3000" }
}
EOF
  printf '26.10.0\n' >"$1/.nvmrc"
  printf "lockfileVersion: '9.0'\n" >"$1/pnpm-lock.yaml"
}

_mp_alpine_dockerfile() {
  cat >"$1/Dockerfile" <<'EOF'
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

FROM node:24-alpine AS runner
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
CMD ["node", "server.js"]
EOF
}

_mp_python() {
  cat >"$1/pyproject.toml" <<'EOF'
[project]
name = "sample-app"
version = "0.1.0"
requires-python = ">=3.13"
EOF
  printf '3.13\n' >"$1/.python-version"
}

# .devcontainer/ mínimo no formato da implementação de referência: compose com workspace,
# Dockerfile próprio (Debian completo, sem marcadores da skill) e initialize.sh.
_mp_reference_devcontainer() {
  local dc="$1/.devcontainer"
  mkdir -p "$dc"
  cat >"$dc/devcontainer.json" <<'EOF'
{
  "name": "sample-app (Claude Code)",
  "dockerComposeFile": ["docker-compose.yml", "docker-compose.compartilhada.yml"],
  "service": "workspace",
  "runServices": ["workspace"],
  "shutdownAction": "stopCompose",
  "initializeCommand": "bash .devcontainer/initialize.sh",
  "workspaceFolder": "${localWorkspaceFolder}",
  "remoteUser": "node",
  "postCreateCommand": "bash .devcontainer/post-create.sh",
  "postStartCommand": "bash .devcontainer/post-start.sh"
}
EOF
  cat >"$dc/docker-compose.yml" <<'EOF'
services:
  workspace:
    build:
      context: .
      dockerfile: Dockerfile
      args:
        TZ: ${TZ:-UTC}
    command: sleep infinity
    init: true
    cap_add:
      - NET_ADMIN
      - NET_RAW
    environment:
      CLAUDE_CONFIG_DIR: /home/node/.claude
      DEVCONTAINER_FIREWALL: ${DEVCONTAINER_FIREWALL:-off}
    volumes:
      - ${LOCAL_WORKSPACE_FOLDER}:${LOCAL_WORKSPACE_FOLDER}:cached
      - claude-config:/home/node/.claude
volumes:
  claude-config:
EOF
  cat >"$dc/Dockerfile" <<'EOF'
FROM node:26.10.0-trixie
ARG TZ
ENV TZ="$TZ"
RUN apt-get update && apt-get install -y --no-install-recommends git zsh \
  && rm -rf /var/lib/apt/lists/*
USER node
EOF
  cat >"$dc/initialize.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
printf 'LOCAL_WORKSPACE_FOLDER=%s\n' "$(pwd -P)" >.devcontainer/.env
EOF
}
