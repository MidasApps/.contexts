// Leitura conservadora de um comando Bash/PowerShell para os hooks de git.
// Não é um parser de shell: tira o que é texto (heredoc, here-string, strings com
// espaço), junta continuações de linha, divide em segmentos, pula prefixos que não
// trocam o programa (`rtk`, `timeout 60`, `env X=1`, `(`) e acompanha o diretório
// de cada segmento (`cd`, `git -C`).
const os = require('os');
const path = require('path');

const QUOTED_PLACEHOLDER = '__Q__';

// Corpo de heredoc (`<<'EOF' ... EOF`) e here-string do PowerShell (`@' ... '@`).
const stripHeredocs = (cmd) =>
  cmd
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$|\))/g, '<<HEREDOC')
    .replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n\1@/g, QUOTED_PLACEHOLDER);

// String entre aspas: vira o conteúdo se for um token simples ("main", "../repo"),
// senão um marcador, para que mensagem de commit ou texto livre nunca case.
const stripQuotes = (cmd) =>
  cmd.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, single, double) => {
    const inner = single ?? double;
    return /^[^\s;&|<>()$`]+$/.test(inner) ? inner : QUOTED_PLACEHOLDER;
  });

// Redirecionamentos (`2>&1`, `> /dev/null`, `&> log`, `*> $null`, `< in`) não são argumentos.
const stripRedirections = (cmd) =>
  cmd
    .replace(/[0-9*]*>&[0-9]*-?/g, ' ')
    .replace(/(?:&>>?|[0-9*]*>>?\|?|[0-9]*<(?!<))\s*[^\s;&|<>()]+/g, ' ');

// Continuação de linha: `\` + quebra no Bash, crase + quebra no PowerShell. Depois dos
// heredocs (o corpo já saiu) e antes de dividir, para `git push \⏎ origin main` ser um comando.
// Em Bash a crase abre substituição de comando, por isso a regra da crase é só do PowerShell.
const joinContinuations = (cmd, powershell) =>
  powershell ? cmd.replace(/`\r?\n/g, ' ') : cmd.replace(/\\\r?\n/g, ' ');

const sanitize = (cmd, { powershell = false } = {}) =>
  stripRedirections(stripQuotes(joinContinuations(stripHeredocs(String(cmd || '')), powershell)));

const splitSegments = (cmd, opts) =>
  sanitize(cmd, opts)
    .split(/\|\||&&|[;|&\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

const LEADING_NOISE = new Set(['(', '{', 'command', 'exec', 'time', 'sudo', 'then', 'do', '&', 'nohup']);

// Wrappers com opções próprias: quantos tokens cada flag consome e quantos posicionais vêm antes do programa.
const WRAPPERS = {
  rtk: { valueFlags: [], positionals: 0 },
  env: { valueFlags: ['-u', '--unset', '-C', '--chdir', '-S', '--split-string'], positionals: 0 },
  nice: { valueFlags: ['-n', '--adjustment'], positionals: 0 },
  timeout: { valueFlags: ['-k', '--kill-after', '-s', '--signal'], positionals: 1 }, // a duração
};

// Índice do primeiro token depois do wrapper `tokens[i]` (flags, valores e a duração do timeout).
const skipWrapper = (tokens, i) => {
  const name = tokens[i];
  const spec = WRAPPERS[name];
  let j = i + 1;
  if (name === 'rtk' && tokens[j] === 'proxy') j++;
  while (j < tokens.length && tokens[j].startsWith('-') && tokens[j] !== '-') {
    j += spec.valueFlags.includes(tokens[j]) ? 2 : 1;
  }
  return j + spec.positionals;
};

// `(git push origin main)`: tira o `)` que fecha o subshell, sem tocar em `@{u}` nem em `$(...)` equilibrado.
const stripClosingParens = (t) => {
  let token = t;
  const count = (ch) => token.split(ch).length - 1;
  while (token.endsWith(')') && count(')') > count('(')) token = token.slice(0, -1);
  return token;
};

// Tokens do segmento sem prefixos que não mudam o programa (`FOO=1`, `env`, `rtk proxy`, `timeout 60`, `(`).
const tokensOf = (segment) => {
  const tokens = segment
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => stripClosingParens(t.replace(/^[({]+/, '')));
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (LEADING_NOISE.has(t) || /^\w+=/.test(t) || t === '' || t === '}') i++;
    else if (Object.hasOwn(WRAPPERS, t)) i = skipWrapper(tokens, i);
    else break;
  }
  return tokens.slice(i);
};

const resolveDir = (base, target) => {
  if (!target || target === '~') return os.homedir();
  if (target.startsWith('~/')) return path.join(os.homedir(), target.slice(2));
  return path.resolve(base, target);
};

const CD_COMMANDS = new Set(['cd', 'pushd', 'set-location', 'sl', 'chdir']);

// Comandos de um programa (`git`/`gh`) com o diretório em que cada um roda.
// `git -C <dir>` é resolvido aqui; as opções globais ficam fora de `args`.
// `opts.powershell`: o comando veio da ferramenta PowerShell (continuação por crase).
const commandsFor = (program, cmd, cwd, opts = {}) => {
  const found = [];
  let dir = cwd;
  for (const segment of splitSegments(cmd, opts)) {
    const tokens = tokensOf(segment);
    if (!tokens.length) continue;
    const head = path.basename(tokens[0]).toLowerCase().replace(/\.exe$/, '');
    if (CD_COMMANDS.has(head)) {
      const target = tokens.slice(1).find((t) => !t.startsWith('-'));
      if (target !== QUOTED_PLACEHOLDER) dir = resolveDir(dir, target);
      continue;
    }
    if (head !== program) continue;
    let runDir = dir;
    let i = 1;
    while (i < tokens.length && tokens[i].startsWith('-')) {
      const opt = tokens[i];
      if (program === 'git' && opt === '-C') runDir = resolveDir(runDir, tokens[i + 1]);
      i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(opt) ? 2 : 1;
    }
    found.push({ sub: tokens[i], args: tokens.slice(i + 1), dir: runDir });
  }
  return found;
};

// Separa flags (com os valores das que pedem valor) de argumentos posicionais.
const splitArgs = (args, valueFlags) => {
  const flags = [];
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const name = arg.split('=')[0];
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : valueFlags.has(name) ? args[++i] : undefined;
      flags.push({ name, value });
    } else {
      positionals.push(arg);
    }
  }
  return { flags, positionals, has: (...names) => flags.some((f) => names.includes(f.name)) };
};

// Valor entre aspas simples para um comando sugerido: em Bash `'` vira `'\''`; em PowerShell, `''`.
const shellQuote = (value, powershell = false) =>
  powershell ? `'${String(value).replace(/'/g, "''")}'` : `'${String(value).replace(/'/g, "'\\''")}'`;

module.exports = { QUOTED_PLACEHOLDER, sanitize, splitSegments, commandsFor, splitArgs, shellQuote };
