# Leitura e validação dos arquivos de respostas da skill devcontainer (bash 4+, sem jq).
#
#   load_answers <repo>   exporta DC_* de <repo>/.devcontainer/devcontainer.answers.env
#                         (versionado) e devcontainer.local.env (do dev, opcional), com defaults
#   validate_answers      imprime em stderr todos os erros, "DC_X: motivo" um por linha;
#                         retorna 2 se houver algum, 0 se não
#
# Esquema e doutrina: .contexts/engineering/processes/devcontainer.md §2.3.
#
# Segurança: o arquivo é lido com `source`, mas só depois de cada linha casar com uma
# gramática estrita (KEY=valor sem expansão, comando ou til) e só numa subshell que devolve
# os valores como texto. Nada de eval: o pai só aceita nomes da lista de chaves conhecidas.
#
# Locale: load_answers e validate_answers fixam LC_ALL=C (local à função). Em pt_BR.UTF-8,
# [a-z] casa "ç" e "á", o que deixaria passar nome, pacote ou domínio acentuado.

_DC_PROJECT_KEYS=(
  DC_SCHEMA_VERSION DC_PROJECT_NAME DC_APP_DIR DC_PARITY DC_BASE_IMAGE DC_DEV_USER
  DC_SYSTEM_PACKAGES DC_SERVICES DC_PROJECT_COMPOSE DC_FORWARD_PORTS DC_INSTALL_DEPS_CMD
  DC_VSCODE_EXTENSIONS DC_BYPASS_PERMISSIONS DC_FIREWALL_EXTRA_DOMAINS
)
_DC_LOCAL_KEYS=(DC_CLAUDE_MARKETPLACES DC_CLAUDE_PLUGINS DC_SHARED_FOLDER DC_FIREWALL)
_DC_REQUIRED_KEYS=(
  DC_SCHEMA_VERSION DC_PROJECT_NAME DC_APP_DIR DC_PARITY DC_BASE_IMAGE DC_DEV_USER
  DC_BYPASS_PERMISSIONS
)
_DC_SERVICE_CATALOG=(postgres firebase)
_DC_ANSWERS_FILE=devcontainer.answers.env
_DC_LOCAL_FILE=devcontainer.local.env

# Gramática de uma linha: valor entre aspas duplas ou simples sem " ' $ ` \ ~ dentro, ou sem
# aspas só com caracteres que o shell não expande. Mesma lista nos dois tipos de aspas, para
# a regra caber numa frase da documentação e nenhum valor depender de qual aspa foi usada.
_DC_RE_ASSIGN='^(DC_[A-Z0-9_]+)=(.*)$'
_DC_RE_DQUOTED="^\"[^\"'\$\`\\\\~]*\"\$"
_DC_RE_SQUOTED="^'[^\"'\$\`\\\\~]*'\$"
_DC_RE_BARE='^[A-Za-z0-9_.,:/@+=%-]*$'
_DC_RE_SKIP='^[[:space:]]*(#.*)?$'

_dc_load_errors=()
_dc_assignments=""
_dc_errors=()
_dc_error_keys=" "

_dc_in_list() {
  local needle="$1" item
  shift
  for item in "$@"; do
    [ "$item" = "$needle" ] && return 0
  done
  return 1
}

# --- Leitura -------------------------------------------------------------------------

load_answers() {
  local LC_ALL=C
  local repo="${1:-}" key
  if [ -z "$repo" ]; then
    printf 'load_answers: informe o diretório do repositório\n' >&2
    return 2
  fi
  _dc_load_errors=()
  for key in "${_DC_PROJECT_KEYS[@]}" "${_DC_LOCAL_KEYS[@]}"; do
    unset "$key"
  done
  # Opcionais existem sempre (vazias) para quem lê com set -u; obrigatórias ficam sem valor
  # até o arquivo defini-las, e o validador acusa a falta.
  for key in "${_DC_PROJECT_KEYS[@]}" "${_DC_LOCAL_KEYS[@]}"; do
    _dc_in_list "$key" "${_DC_REQUIRED_KEYS[@]}" || export "$key="
  done
  export DC_SHARED_FOLDER=parent DC_FIREWALL=off
  _dc_load_file "$repo/.devcontainer/$_DC_ANSWERS_FILE" DC_ANSWERS_FILE project
  _dc_load_file "$repo/.devcontainer/$_DC_LOCAL_FILE" DC_LOCAL_FILE local
  return 0
}

# _dc_load_file <arquivo> <chave de erro> <project|local>
_dc_load_file() {
  local file="$1" error_key="$2" scope="$3" name value
  [ -f "$file" ] || return 0
  _dc_valid_assignments "$file" "$error_key"
  while IFS= read -r -d '' name && IFS= read -r -d '' value; do
    _dc_accept_key "$name" "$value" "$scope" "${file##*/}"
  done < <(_dc_source_assignments "$_dc_assignments")
}

# Guarda em _dc_assignments só as linhas de atribuição válidas; cada linha fora da gramática
# vira erro. Não roda em $(...) para que os erros cheguem ao shell que chamou.
_dc_valid_assignments() {
  local file="$1" error_key="$2" line number=0 value
  _dc_assignments=""
  while IFS= read -r line || [ -n "$line" ]; do
    number=$((number + 1))
    line="${line%$'\r'}"
    [[ $line =~ $_DC_RE_SKIP ]] && continue
    if [[ $line =~ $_DC_RE_ASSIGN ]]; then
      value="${BASH_REMATCH[2]}"
      if [[ $value =~ $_DC_RE_DQUOTED || $value =~ $_DC_RE_SQUOTED || $value =~ $_DC_RE_BARE ]]; then
        _dc_assignments+="$line"$'\n'
        continue
      fi
    fi
    _dc_load_errors+=("$error_key: linha $number fora do formato DC_CHAVE=valor sem expansões (${file##*/})")
  done <"$file"
}

# Subshell controlada: limpa DC_*, lê as atribuições já validadas e devolve nome\0valor\0.
_dc_source_assignments() {
  (
    local name
    unset "${!DC_@}" 2>/dev/null
    source /dev/stdin <<<"$1" >/dev/null 2>&1
    for name in "${!DC_@}"; do
      printf '%s\0%s\0' "$name" "${!name}"
    done
  )
}

# _dc_accept_key <nome> <valor> <project|local> <arquivo>
_dc_accept_key() {
  local name="$1" value="$2" scope="$3" file="$4"
  local own=("${_DC_PROJECT_KEYS[@]}") other=("${_DC_LOCAL_KEYS[@]}") other_file="$_DC_LOCAL_FILE"
  if [ "$scope" = local ]; then
    own=("${_DC_LOCAL_KEYS[@]}")
    other=("${_DC_PROJECT_KEYS[@]}")
    other_file="$_DC_ANSWERS_FILE"
  fi
  if _dc_in_list "$name" "${own[@]}"; then
    export "$name=$value"
  elif _dc_in_list "$name" "${other[@]}"; then
    _dc_load_errors+=("$name: chave de $other_file, não de $file")
  else
    _dc_load_errors+=("$name: chave desconhecida em $file")
  fi
}

# --- Validação -----------------------------------------------------------------------

validate_answers() {
  local LC_ALL=C
  local line
  _dc_errors=()
  _dc_error_keys=" "
  _dc_validate_project
  _dc_validate_local
  _dc_validate_no_absolute_paths
  for line in ${_dc_load_errors[@]+"${_dc_load_errors[@]}"} ${_dc_errors[@]+"${_dc_errors[@]}"}; do
    printf '%s\n' "$line" >&2
  done
  [ "${#_dc_load_errors[@]}" -eq 0 ] && [ "${#_dc_errors[@]}" -eq 0 ] && return 0
  return 2
}

# Um erro por chave: o primeiro problema encontrado basta para o dev corrigir o campo, e
# evita cascata (ex.: imagem sem tag + usuário que não combina com ela).
_dc_error() {
  _dc_has_error "$1" && return 0
  _dc_errors+=("$1: $2")
  _dc_error_keys+="$1 "
}

_dc_has_error() {
  [[ $_dc_error_keys == *" $1 "* ]]
}

_dc_validate_project() {
  validate_required "${_DC_REQUIRED_KEYS[@]}"
  validate_enum DC_SCHEMA_VERSION 1
  validate_pattern DC_PROJECT_NAME '^[a-z0-9-]+$' 'use só minúsculas, dígitos e hífen'
  validate_relpath DC_APP_DIR
  validate_enum DC_PARITY stages dev-only
  validate_image_tag DC_BASE_IMAGE
  _dc_validate_dev_user
  validate_list_pattern DC_SYSTEM_PACKAGES '^[a-z0-9][a-z0-9+.-]+(=[A-Za-z0-9.+~:-]+)?$' \
    'pacote apt inválido'
  validate_list_subset DC_SERVICES "${_DC_SERVICE_CATALOG[@]}"
  validate_relpath DC_PROJECT_COMPOSE
  validate_ports DC_FORWARD_PORTS
  validate_list_pattern DC_VSCODE_EXTENSIONS '^[A-Za-z0-9][A-Za-z0-9-]*\.[A-Za-z0-9][A-Za-z0-9.-]*$' \
    'id de extensão fora do formato publisher.name'
  validate_enum DC_BYPASS_PERMISSIONS on off
  validate_list_pattern DC_FIREWALL_EXTRA_DOMAINS \
    '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$' \
    'hostname inválido'
}

_dc_validate_local() {
  validate_list_pattern DC_CLAUDE_MARKETPLACES \
    '^[A-Za-z0-9._-]+\|([A-Za-z0-9._-]+/[A-Za-z0-9._-]+|/.+)$' \
    'item fora do formato nome|owner/repo ou nome|/caminho/absoluto'
  validate_list_pattern DC_CLAUDE_PLUGINS '^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$' \
    'item fora do formato plugin@marketplace'
  _dc_validate_shared_folder
  validate_enum DC_FIREWALL on off
}

# Pasta compartilhada: parent, off ou caminho absoluto. / e $HOME são recusados porque
# expõem tudo (inclusive ~/.ssh e ~/.claude do host) a um agente em bypass (doutrina §4).
_dc_validate_shared_folder() {
  local value="${DC_SHARED_FOLDER:-}" trimmed home="${HOME:-}"
  case "$value" in
    parent | off) return 0 ;;
    /*) ;;
    *)
      _dc_error DC_SHARED_FOLDER "use parent, off ou um caminho absoluto (recebido: $value)"
      return 0
      ;;
  esac
  case "$value/" in
    */../* | */./*)
      _dc_error DC_SHARED_FOLDER "caminho com . ou .. ($value); informe o caminho já resolvido"
      return 0
      ;;
  esac
  trimmed="${value%"${value##*[!/]}"}"
  home="${home%"${home##*[!/]}"}"
  if [ -z "$trimmed" ] || { [ -n "$home" ] && [ "$trimmed" = "$home" ]; }; then
    _dc_error DC_SHARED_FOLDER "$value expõe a raiz ou a home do host; escolha uma pasta de projetos"
  fi
}

# expected_dev_user <imagem> → imprime o usuário não-root do container para a base: node
# quando o repositório da imagem é node (imagens oficiais já trazem esse usuário, uid 1000),
# dev nas demais (a skill cria). Fonte única da regra: o validador e o Dockerfile usam esta.
expected_dev_user() {
  local name="${1%%@*}"
  name="${name##*/}"
  if [ "${name%%:*}" = node ]; then
    printf 'node\n'
  else
    printf 'dev\n'
  fi
}

_dc_validate_dev_user() {
  local user="${DC_DEV_USER:-}" image="${DC_BASE_IMAGE:-}" expected
  [ -n "$user" ] || return 0
  if [ "$user" = root ]; then
    _dc_error DC_DEV_USER "root não é permitido; o container roda com usuário não-root"
    return 0
  fi
  _dc_has_error DC_BASE_IMAGE && return 0
  expected="$(expected_dev_user "$image")"
  [ "$user" = "$expected" ] ||
    _dc_error DC_DEV_USER "para a base $image o usuário é $expected (recebido: $user)"
}

# O arquivo versionado não pode carregar caminho do host: seria o caminho da máquina de
# alguém num arquivo de todos (anti-objetivo do spec §2). Pega palavra que começa com / ou ~
# e opção na forma --x=/caminho ou --x=~/caminho.
_dc_validate_no_absolute_paths() {
  local key word words
  for key in "${_DC_PROJECT_KEYS[@]}"; do
    _dc_has_error "$key" && continue
    read -r -a words <<<"${!key:-}"
    for word in ${words[@]+"${words[@]}"}; do
      if [[ $word == /* || $word == "~"* || $word == *=/* || $word == *="~"* ]]; then
        _dc_error "$key" "caminho do host ($word) no arquivo versionado; use caminho relativo ao repositório"
        break
      fi
    done
  done
}

# --- Validadores reutilizáveis (recebem o nome da chave; valor vazio = não informado) -----

# validate_required <chave>...
validate_required() {
  local key
  for key in "$@"; do
    [ -n "${!key:-}" ] || _dc_error "$key" "obrigatória e não informada"
  done
}

# validate_enum <chave> <permitido>...
validate_enum() {
  local key="$1" value="${!1:-}"
  shift
  [ -n "$value" ] || return 0
  _dc_in_list "$value" "$@" || _dc_error "$key" "valor $value fora de: $*"
}

# validate_pattern <chave> <regex> <motivo>
validate_pattern() {
  local key="$1" re="$2" value="${!1:-}"
  [ -n "$value" ] || return 0
  [[ $value =~ $re ]] || _dc_error "$key" "$3 (recebido: $value)"
}

# validate_relpath <chave>: relativo à raiz do repo, sem sair dela. Lista fechada de
# caracteres porque o valor vai parar em YAML, JSON e linha de comando gerados.
validate_relpath() {
  local key="$1" value="${!1:-}"
  [ -n "$value" ] || return 0
  if [[ $value == /* ]]; then
    _dc_error "$key" "caminho absoluto ($value); use caminho relativo à raiz do repositório"
  elif ! [[ $value =~ ^[A-Za-z0-9._/-]+$ ]]; then
    _dc_error "$key" "caminho com caractere fora de A-Z a-z 0-9 . _ / - ($value)"
  fi
  case "/$value/" in
    */../*) _dc_error "$key" "caminho sai do repositório com .. ($value)" ;;
  esac
}

# validate_image_tag <chave>: repositório em minúsculas, tag explícita (nunca latest) e,
# opcionalmente, @sha256:<64 hex>.
validate_image_tag() {
  local key="$1" value="${!1:-}" ref digest="" last tag="" repo
  [ -n "$value" ] || return 0
  ref="${value%%@*}"
  [ "$ref" = "$value" ] || digest="${value#*@}"
  last="${ref##*/}"
  repo="$ref"
  if [[ $last == *:* ]]; then
    tag="${last##*:}"
    repo="${ref%:*}"
  fi
  if ! [[ $repo =~ ^[a-z0-9][a-z0-9._/:-]*$ ]]; then
    _dc_error "$key" "repositório da imagem inválido ($value); use só minúsculas, dígitos, . _ - / e :porta"
  elif [ -z "$tag" ]; then
    _dc_error "$key" "imagem sem tag explícita ($value); use por exemplo node:26.10.0-trixie-slim"
  elif [ "$tag" = latest ]; then
    _dc_error "$key" "tag latest não fixa versão ($value); use a tag pinada"
  elif ! [[ $tag =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]]; then
    _dc_error "$key" "tag inválida ($value)"
  elif [ -n "$digest" ] && ! [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]; then
    _dc_error "$key" "digest fora do formato sha256:<64 hex> ($value)"
  fi
}

# validate_ports <chave>: lista de inteiros 1–65535.
validate_ports() {
  local key="$1" port bad=() ports
  read -r -a ports <<<"${!1:-}"
  for port in ${ports[@]+"${ports[@]}"}; do
    if ! [[ $port =~ ^[0-9]{1,5}$ ]] || [ $((10#$port)) -lt 1 ] || [ $((10#$port)) -gt 65535 ]; then
      bad+=("$port")
    fi
  done
  [ "${#bad[@]}" -eq 0 ] || _dc_error "$key" "porta fora de 1–65535: ${bad[*]}"
}

# validate_list_subset <chave> <permitido>...
validate_list_subset() {
  local key="$1" item bad=() items
  shift
  read -r -a items <<<"${!key:-}"
  for item in ${items[@]+"${items[@]}"}; do
    _dc_in_list "$item" "$@" || bad+=("$item")
  done
  [ "${#bad[@]}" -eq 0 ] || _dc_error "$key" "fora do catálogo ($*): ${bad[*]}"
}

# validate_list_pattern <chave> <regex> <motivo>: cada item da lista casa com o regex.
validate_list_pattern() {
  local key="$1" re="$2" reason="$3" item bad=() items
  read -r -a items <<<"${!key:-}"
  for item in ${items[@]+"${items[@]}"}; do
    [[ $item =~ $re ]] || bad+=("$item")
  done
  [ "${#bad[@]}" -eq 0 ] || _dc_error "$key" "$reason: ${bad[*]}"
}
