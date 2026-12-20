// Arquivos ignorados de um worktree que `git worktree remove` apagaria sem aviso.
// O remove sem --force recusa alteração e arquivo não rastreado, mas apaga o que o
// .gitignore cobre (.env.local, dados de emulator, *.db). Na dúvida, preserva: só sai sem
// pergunta cache inequívoco. `build/`, `dist/`, `coverage/` são nomes genéricos (podem
// guardar `build/local.db`, `build/.env.local`) e bloqueiam a remoção automática.
const REGENERABLE_DIRS = new Set(['node_modules', '.next', '.turbo']);

// Regenerável só o diretório inteiro ignorado (o git o lista colapsado, `app/.next/`).
// Arquivo ignorado dentro de diretório rastreado (`tools/build/.env`) não entra.
const isRegenerable = (rel) => rel.endsWith('/') && REGENERABLE_DIRS.has(rel.replace(/\/+$/, '').split('/').pop());

// Com --directory o git lista também o diretório não rastreado que só contém ignorados
// (`app/` ao lado de `app/.next/`). Esse contêiner sai: vale o que está dentro dele.
const dropContainers = (entries) =>
  entries.filter((entry) => !(entry.endsWith('/') && entries.some((other) => other !== entry && other.startsWith(entry))));

// `runGit(dir, ...args)` devolve { ok, out, raw? }. Retorna a lista de ignorados que não se
// regeneram, ou null quando não deu para ler (quem chama trata como "não remova").
const preciousIgnoredFiles = (runGit, worktree) => {
  const r = runGit(worktree, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory');
  if (!r.ok) return null;
  // stdout intacto quando o runner o expõe (`raw`): path de ignorado pode ter espaço na borda.
  const entries = (r.raw ?? r.out).split('\0').filter(Boolean);
  return dropContainers(entries).filter((entry) => !isRegenerable(entry));
};

const describeFiles = (files, max = 10) =>
  files.length > max ? `${files.slice(0, max).join(', ')} e mais ${files.length - max}` : files.join(', ');

module.exports = { REGENERABLE_DIRS, preciousIgnoredFiles, describeFiles };
