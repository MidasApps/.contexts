# Detecção do projeto e do host para a skill devcontainer (bash 4+, sem jq, python ou node).
#
#   bash detect.sh --repo <dir>
#
# stdout: KEY='valor', uma chave por linha, sempre na mesma ordem e sempre entre aspas simples
# (listas separadas por espaço). exit 0; uso inválido → exit 2 com a mensagem em stderr.
# Só lê: nada é escrito no repo nem na configuração do host.
#
# Runtime, versão, gerenciador de pacotes e portas vêm do primeiro candidato a raiz do app
# (ordem de APP_DIR_CANDIDATES; "." vem antes das subpastas). Sem candidato, usa a raiz.
#
# Segurança: nunca lê arquivos .env* (só procura nomes de manifesto, Dockerfile, compose,
# firebase.json e .vscode/extensions.json). `claude` e `code` do host são opcionais, rodam
# com stdin fechado e timeout, e a saída deles só passa se casar com um formato estrito.
#
# Locale: LC_ALL=C, como em lib/answers.sh, para que [a-z] não case letras acentuadas.

set -u
export LC_ALL=C

# Pastas que nunca contam: dependências, builds e cópias de histórico do editor.
_DD_PRUNE=(node_modules .git .next dist .venv venv target .history)
_DD_HOST_TIMEOUT=30
_DD_RE_EXTENSION='^[A-Za-z0-9-]+\.[A-Za-z0-9.-]+$'
_DD_RE_NAME='^[A-Za-z0-9._-]+$'

# Imprime KEY='valor', escapando aspas simples do valor.
emit() {
  local value="${2//\'/\'\\\'\'}"
  printf "%s='%s'\n" "$1" "$value"
}

# Junta linhas do stdin numa lista separada por espaço.
_dd_join() {
  tr '\n' ' ' | sed 's/ *$//'
}

# Achata um arquivo numa linha só, para regex sobre JSON sem parser.
_dd_flat() {
  tr '\n\r\t' '   ' <"$1"
}

# Arquivos até <profundidade> (relativos à raiz, sem "./") que casam com a expressão de
# `find` dada, pulando as pastas de _DD_PRUNE. Saída ordenada.
_dd_find() {
  local depth="$1" prune=() dir
  shift
  for dir in "${_DD_PRUNE[@]}"; do
    prune+=(-name "$dir" -o)
  done
  unset 'prune[${#prune[@]}-1]'
  find . -mindepth 1 -maxdepth "$depth" -type d \( "${prune[@]}" \) -prune \
    -o -type f \( "$@" \) -print 2>/dev/null | sed 's|^\./||' | sort
}

_dd_dirname() {
  sed -e '/\//!s/.*/./' -e 's|/[^/]*$||'
}

# Roda um comando do host se ele existir; sem ele, ou se falhar, não imprime nada.
_dd_host_cmd() {
  command -v "$1" >/dev/null 2>&1 || return 0
  if command -v timeout >/dev/null 2>&1; then
    timeout "$_DD_HOST_TIMEOUT" "$@" </dev/null 2>/dev/null
  else
    "$@" </dev/null 2>/dev/null
  fi
}

detect_is_ddc() {
  if [ -d .contexts ]; then printf 'yes'; else printf 'no'; fi
}

# Pastas (profundidade ≤ 2) com manifesto de app; "." é a raiz. Pastas ocultas não contam.
detect_app_dir_candidates() {
  _dd_find 3 -name package.json -o -name pyproject.toml -o -name go.mod -o -name Cargo.toml |
    grep -Ev '^\.|/\.' | _dd_dirname | sort -u | _dd_join
}

detect_runtime() {
  local dir="$1"
  if [ -f "$dir/package.json" ]; then printf 'node'
  elif [ -f "$dir/pyproject.toml" ]; then printf 'python'
  elif [ -f "$dir/go.mod" ]; then printf 'go'
  elif [ -f "$dir/Cargo.toml" ]; then printf 'rust'
  else printf 'unknown'
  fi
}

# Primeira linha de um arquivo de versão, sem espaços; procura no app e depois na raiz.
_dd_version_file() {
  local dir="$1" name="$2" file
  for file in "$dir/$name" "./$name"; do
    if [ -f "$file" ]; then
      head -n 1 "$file" | tr -d '[:space:]'
      return 0
    fi
  done
}

_dd_engines_node() {
  [ -f "$1/package.json" ] || return 0
  _dd_flat "$1/package.json" |
    sed -n 's/.*"engines"[[:space:]]*:[[:space:]]*{[^}]*"node"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
}

# .nvmrc > engines.node para Node; .python-version para Python; vazio nos outros.
detect_runtime_version() {
  local dir="$1" runtime="$2" version=""
  case "$runtime" in
    node)
      version="$(_dd_version_file "$dir" .nvmrc)"
      [ -n "$version" ] || version="$(_dd_engines_node "$dir")"
      ;;
    python) version="$(_dd_version_file "$dir" .python-version)" ;;
  esac
  printf '%s' "$version"
}

# Versão da linha "| Runtime | **Node.js X.Y.Z** ..." do MEMORY.md, que também aparece como
# "**Node.js 24 LTS**" (só a major). Vazio fora do DDC ou sem a linha.
detect_memory_node_version() {
  local memory=.contexts/engineering/MEMORY.md
  [ -f "$memory" ] || return 0
  sed -nE 's/^\|[[:space:]]*Runtime[[:space:]]*\|[[:space:]]*\*\*Node\.js[[:space:]]+([0-9]+(\.[0-9]+)*).*/\1/p' \
    "$memory" | head -n 1
}

_dd_lockfile_manager() {
  local dir="$1"
  if [ -f "$dir/pnpm-lock.yaml" ]; then printf 'pnpm'
  elif [ -f "$dir/package-lock.json" ]; then printf 'npm'
  elif [ -f "$dir/yarn.lock" ]; then printf 'yarn'
  elif [ -f "$dir/bun.lock" ] || [ -f "$dir/bun.lockb" ]; then printf 'bun'
  elif [ -f "$dir/uv.lock" ]; then printf 'uv'
  elif [ -f "$dir/poetry.lock" ]; then printf 'poetry'
  elif [ -f "$dir/requirements.txt" ] || [ -f "$dir/Pipfile.lock" ]; then printf 'pip'
  else return 1
  fi
}

# Pelo lockfile do app; num monorepo o lockfile pode estar na raiz.
detect_package_manager() {
  _dd_lockfile_manager "$1" || _dd_lockfile_manager . || printf 'none'
}

_dd_dockerfiles() {
  _dd_find 3 -name Dockerfile -o -name 'Dockerfile.*' -o -name '*.Dockerfile' |
    grep -v '\.dockerignore$'
}

# Imagem do primeiro FROM, pulando flags como --platform.
_dd_first_from() {
  awk 'toupper($1) == "FROM" { for (i = 2; i <= NF; i++) if ($i !~ /^--/) { print $i; exit } }' "$1"
}

detect_dockerfile_bases() {
  local file
  _dd_dockerfiles | while IFS= read -r file; do
    printf '%s=%s\n' "$file" "$(_dd_first_from "$file")"
  done | _dd_join
}

detect_has_markers() {
  local file mark
  _dd_dockerfiles | while IFS= read -r file; do
    mark=no
    grep -q '^# >>> devcontainer:' "$file" && mark=yes
    printf '%s=%s\n' "$file" "$mark"
  done | _dd_join
}

# Compose do projeto; o de .devcontainer/ é gerado pela skill e não é candidato a serviço.
_dd_compose_files() {
  _dd_find 3 -name 'docker-compose*.yml' -o -name 'docker-compose*.yaml' \
    -o -name 'compose.yml' -o -name 'compose.yaml' -o -name 'compose.*.yml' |
    grep -v '^\.devcontainer/'
}

# Chaves do primeiro nível de indentação sob "services:" (YAML em bloco, sem parser).
_dd_compose_services_of() {
  awk '
    /^services:[[:space:]]*(#.*)?$/ { inside = 1; indent = 0; next }
    inside && /^[^[:space:]#]/ { inside = 0 }
    inside && /^[ ]+[^[:space:]#]/ {
      match($0, /^[ ]+/)
      if (indent == 0) indent = RLENGTH
      if (RLENGTH != indent) next
      name = substr($0, RLENGTH + 1)
      sub(/:.*/, "", name)
      gsub(/["\047]/, "", name)
      print name
    }' "$1"
}

detect_compose_services() {
  local file
  _dd_compose_files | while IFS= read -r file; do
    _dd_compose_services_of "$file"
  done | grep -E "$_DD_RE_NAME" | sort -u | _dd_join
}

detect_vscode_extensions() {
  local file=.vscode/extensions.json
  [ -f "$file" ] || return 0
  grep -v '^[[:space:]]*//' "$file" | tr '\n\r\t' '   ' |
    sed -n 's/.*"recommendations"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p' |
    grep -o '"[^"]*"' | tr -d '"' | grep -E "$_DD_RE_EXTENSION" | awk '!seen[$0]++' | _dd_join
}

# Portas de "-p N", "--port N", "--port=N" e "PORT=N" nos scripts do package.json.
detect_ports() {
  local file="$1/package.json"
  [ -f "$file" ] || return 0
  _dd_flat "$file" |
    sed -n 's/.*"scripts"[[:space:]]*:[[:space:]]*{\([^}]*\)}.*/\1/p' |
    grep -oE '(^|[[:space:]"])(-p|--port)[[:space:]=]+[0-9]+|PORT=[0-9]+' |
    grep -oE '[0-9]+$' | awk '$1 >= 1 && $1 <= 65535' | sort -n -u | _dd_join
}

detect_host_tz() {
  local tz="${TZ:-}"
  tz="${tz#:}"
  if [ -z "$tz" ] && [ -f /etc/timezone ]; then
    tz="$(head -n 1 /etc/timezone | tr -d '[:space:]')"
  fi
  if [ -z "$tz" ] && [ -L /etc/localtime ]; then
    tz="$(readlink /etc/localtime | sed -n 's|.*/zoneinfo/||p')"
  fi
  printf '%s' "$tz" | grep -E '^[A-Za-z0-9_+/-]+$'
}

# Plugins de `claude plugin list` com Scope: user e Status: enabled, como nome@marketplace.
detect_host_plugins() {
  _dd_host_cmd claude plugin list | awk '
    function flush() {
      if (name != "" && scope == "user" && enabled) print name
      name = ""; scope = ""; enabled = 0
    }
    /^[[:space:]]*\342\235\257[[:space:]]/ { flush(); name = $2; next }
    /^[[:space:]]*Scope:/ { scope = $2 }
    /^[[:space:]]*Status:/ { enabled = ($0 ~ /enabled/ && $0 !~ /disabled/) }
    /^[^[:space:]]/ { flush() }
    END { flush() }' |
    grep -E '^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$' | sort -u | _dd_join
}

# nome|fonte dos marketplaces usados pelos plugins de HOST_PLUGINS. Fonte GitHub vira
# owner/repo, Folder vira caminho, Git vira URL; o diretório embutido não precisa de entrada.
detect_host_marketplaces() {
  local plugins="$1" needed=" " plugin
  [ -n "$plugins" ] || return 0
  for plugin in $plugins; do needed+="${plugin#*@} "; done
  _dd_host_cmd claude plugin marketplace list | awk -v needed="$needed" '
    /^[^[:space:]]/ { name = ""; next }
    /^[[:space:]]*\342\235\257[[:space:]]/ { name = $2; next }
    /^[[:space:]]*Source:/ {
      if (name == "" || index(needed, " " name " ") == 0) next
      source = $0
      sub(/^[[:space:]]*Source:[[:space:]]*/, "", source)
      if (source ~ /^Built in/ || source !~ /\(.*\)[[:space:]]*$/) next
      sub(/^[^(]*\(/, "", source)
      sub(/\)[[:space:]]*$/, "", source)
      print name "|" source
    }' |
    grep -E '^[A-Za-z0-9._-]+\|[^[:space:]]+$' | sort -u | _dd_join
}

detect_host_extensions() {
  _dd_host_cmd code --list-extensions | grep -E "$_DD_RE_EXTENSION" | sort -u | _dd_join
}

_dd_usage() {
  printf 'uso: bash detect.sh --repo <dir>\n' >&2
  exit 2
}

_dd_parse_args() {
  REPO=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --repo) [ "$#" -ge 2 ] || _dd_usage; REPO="$2"; shift 2 ;;
      *) _dd_usage ;;
    esac
  done
  [ -n "$REPO" ] || _dd_usage
  if [ ! -d "$REPO" ]; then
    printf 'detect.sh: --repo não é uma pasta: %s\n' "$REPO" >&2
    exit 2
  fi
}

# Chaves de projeto; supõe o diretório atual na raiz do repo.
_dd_emit_project() {
  local candidates app runtime
  candidates="$(detect_app_dir_candidates)"
  app="${candidates%% *}"
  [ -n "$app" ] || app=.
  runtime="$(detect_runtime "$app")"
  emit IS_DDC "$(detect_is_ddc)"
  emit APP_DIR_CANDIDATES "$candidates"
  emit RUNTIME "$runtime"
  emit RUNTIME_VERSION "$(detect_runtime_version "$app" "$runtime")"
  emit MEMORY_NODE_VERSION "$(detect_memory_node_version)"
  emit PACKAGE_MANAGER "$(detect_package_manager "$app")"
  emit DOCKERFILES "$(_dd_dockerfiles | _dd_join)"
  emit DOCKERFILE_BASES "$(detect_dockerfile_bases)"
  emit HAS_MARKERS "$(detect_has_markers)"
  emit COMPOSE_FILES "$(_dd_compose_files | _dd_join)"
  emit COMPOSE_SERVICES "$(detect_compose_services)"
  emit FIREBASE_JSON "$(_dd_find 3 -name firebase.json | _dd_join)"
  emit HAS_DEVCONTAINER "$([ -d .devcontainer ] && printf yes || printf no)"
  emit HAS_ANSWERS "$([ -f .devcontainer/devcontainer.answers.env ] && printf yes || printf no)"
  emit VSCODE_EXTENSIONS "$(detect_vscode_extensions)"
  emit PORTS "$(detect_ports "$app")"
}

_dd_emit_host() {
  local plugins
  plugins="$(detect_host_plugins)"
  emit HOST_TZ "$(detect_host_tz)"
  emit HOST_PLUGINS "$plugins"
  emit HOST_MARKETPLACES "$(detect_host_marketplaces "$plugins")"
  emit HOST_EXTENSIONS "$(detect_host_extensions)"
}

main() {
  _dd_parse_args "$@"
  cd "$REPO" || exit 2
  _dd_emit_project
  _dd_emit_host
}

main "$@"
