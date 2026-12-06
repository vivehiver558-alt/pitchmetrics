// Source-code export utility.
// Bundles the app's own source files into a single Markdown document so the
// user can download the full source from the Download / diagnostics pages.
// Files are embedded at build time via import.meta.glob (?raw).

const modules = import.meta.glob(
  [
    '/src/**/*.{ts,tsx,css}',
    '/public/*.py',
    '/index.html',
    '/package.json',
    '/vite.config.ts',
    '/server.ts',
    '/tsconfig.json',
  ],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

export interface SourceBundle {
  content: string;
  fileCount: number;
  byteSize: number;
}

export async function buildAllSourceBundle(): Promise<SourceBundle> {
  const paths = Object.keys(modules)
    .filter((p) => !p.endsWith('exportSourceCode.ts'))
    .sort();
  const parts: string[] = [
    '# PitchMetrics — Source Code Export',
    '',
    `Exported: ${new Date().toISOString()}`,
    `Files: ${paths.length}`,
    '',
  ];
  for (const p of paths) {
    const rel = p.replace(/^\//, '');
    const lang = rel.endsWith('.tsx')
      ? 'tsx'
      : rel.endsWith('.ts')
        ? 'ts'
        : rel.endsWith('.py')
          ? 'python'
          : rel.endsWith('.css')
            ? 'css'
            : rel.endsWith('.html')
              ? 'html'
              : 'json';
    parts.push(`## ${rel}`, '', '```' + lang, modules[p], '```', '');
  }
  const content = parts.join('\n');
  return {
    content,
    fileCount: paths.length,
    byteSize: new Blob([content]).size,
  };
}

export function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
