import JSZip from 'jszip';

export interface VirtualFileEntry {
  path: string;
  name: string;
  data: Uint8Array;
}

export interface MergeOptions {
  format: 'txt' | 'md';
  packBinaries: boolean;
  stripJunk: boolean;
  stripBuild: boolean;
  unpackNested: boolean;
}

export interface MergeResult {
  outputFilename: string;
  content: string;
  textCount: number;
  binaryCount: number;
  byteSize: number;
  entries: { path: string; kind: 'text' | 'binary'; size: number; mime: string }[];
}

const TEXT_EXTENSIONS = new Set(
  'txt.md.markdown.json.jsonc.js.jsx.ts.tsx.mjs.cjs.html.htm.css.scss.sass.less.xml.svg.yaml.yml.toml.ini.cfg.conf.env.csv.tsv.sql.py.rb.go.rs.java.c.cpp.h.hpp.cs.php.sh.bash.zsh.bat.ps1.dockerfile.gitignore.gitattributes.editorconfig.prettierrc.eslintrc.log.rtf'.split(
    '.'
  )
);

const TEXT_FILENAMES = new Set([
  'readme',
  'license',
  'makefile',
  'dockerfile',
  'procfile',
  '.gitignore',
  '.env',
  '.env.example',
  '.env.local',
  '.prettierrc',
  '.eslintrc',
  '.npmrc',
  '.nvmrc',
]);

const SYSTEM_JUNK = new Set(['__MACOSX', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
const BUILD_DEPS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', '.cache']);

const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  json: 'application/json',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/plain',
  tsx: 'text/plain',
  md: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  pdf: 'application/pdf',
  zip: 'application/zip',
};

export function normalizePath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .filter(p => p.length > 0 && p !== '.' && p !== '..')
    .join('/');
}

function getExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx <= 0 ? '' : filename.slice(idx + 1).toLowerCase();
}

export function getMime(filename: string): string {
  return MIME_MAP[getExt(filename)] ?? 'application/octet-stream';
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** power;
  return `${value >= 10 || power === 0 ? Math.round(value) : value.toFixed(1)} ${units[power]}`;
}

export function isSystemJunk(path: string): boolean {
  return normalizePath(path)
    .split('/')
    .some(seg => SYSTEM_JUNK.has(seg) || seg.startsWith('._'));
}

export function isBuildOrDep(path: string): boolean {
  return normalizePath(path)
    .split('/')
    .some(seg => BUILD_DEPS.has(seg));
}

export function isTextEntry(name: string, data: Uint8Array): boolean {
  const ext = getExt(name);
  const lower = name.toLowerCase();
  if (TEXT_EXTENSIONS.has(ext) || TEXT_FILENAMES.has(lower) || lower.startsWith('.env')) {
    return true;
  }
  if (data.byteLength === 0) return ext === '';
  const sampleLen = Math.min(data.byteLength, 2048);
  let ctrl = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = data[i];
    if (b === 0) return false;
    if (b < 7 || (b > 14 && b < 32)) ctrl++;
  }
  return ctrl / sampleLen < 0.05;
}

function toBase64(bytes: Uint8Array): string {
  const chunk = 32768;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

async function extractZipBuffer(
  buffer: ArrayBuffer | Uint8Array,
  prefix = '',
  unpackNested = true,
  depth = 0
): Promise<VirtualFileEntry[]> {
  if (depth > 4) return [];
  const zip = await JSZip.loadAsync(buffer);
  const result: VirtualFileEntry[] = [];

  for (const obj of Object.values(zip.files)) {
    if (obj.dir) continue;
    const rel = normalizePath(obj.name);
    if (!rel) continue;
    const fullPath = prefix ? `${prefix}/${rel}` : rel;
    const data = await obj.async('uint8array');

    if (unpackNested && rel.toLowerCase().endsWith('.zip')) {
      try {
        const nested = await extractZipBuffer(data, fullPath.slice(0, -4), true, depth + 1);
        result.push(...nested);
        continue;
      } catch {
        // Fall through as regular entry if nested zip is malformed
      }
    }

    const nameIdx = fullPath.lastIndexOf('/');
    const name = nameIdx === -1 ? fullPath : fullPath.slice(nameIdx + 1);
    result.push({ path: fullPath, name, data });
  }

  return result;
}

export async function sha256Short(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes.slice(0, 4))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function convertZipToMergedText(
  zipBytes: ArrayBuffer,
  zipFilename: string,
  naming: 'zip_stem' | 'merged_hash',
  options: MergeOptions
): Promise<MergeResult> {
  const rawEntries = await extractZipBuffer(zipBytes, '', options.unpackNested);
  const deduped = new Map<string, VirtualFileEntry>();

  for (const entry of rawEntries) {
    if (options.stripJunk && isSystemJunk(entry.path)) continue;
    if (options.stripBuild && isBuildOrDep(entry.path)) continue;
    deduped.set(entry.path, entry);
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => a.path.localeCompare(b.path));
  const textEntries = sorted.filter(e => isTextEntry(e.name, e.data));
  const binaryEntries = sorted.filter(e => !isTextEntry(e.name, e.data));

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const sections: string[] = [];

  if (options.format === 'md') {
    for (const e of textEntries) {
      const lang = getExt(e.name) || 'text';
      sections.push(`## ${e.path}\n\n\`\`\`${lang}\n${decoder.decode(e.data)}\n\`\`\``);
    }
    if (binaryEntries.length > 0) {
      if (options.packBinaries) {
        const blocks = binaryEntries.map(e => {
          const mime = getMime(e.name);
          const b64 = toBase64(e.data);
          return `### ${e.path} (${mime}, ${e.data.byteLength} bytes)\n\n\`\`\`text\ndata:${mime};base64,${b64}\n\`\`\``;
        });
        sections.push(
          `## Binary & Image Assets (${binaryEntries.length} files, Base64 encoded)\n\n${blocks.join('\n\n')}`
        );
      } else {
        const lines = binaryEntries.map(e => `- \`${e.path}\` (${getMime(e.name)}, ${formatBytes(e.data.byteLength)})`);
        sections.push(
          `## Binary & Image Files Manifest (${binaryEntries.length} non-text files omitted from text merge)\n\n${lines.join('\n')}`
        );
      }
    }
  } else {
    for (const e of textEntries) {
      sections.push(`=== FILE: ${e.path} ===\n${decoder.decode(e.data)}`);
    }
    if (binaryEntries.length > 0) {
      if (options.packBinaries) {
        const blocks = binaryEntries.map(e => {
          const mime = getMime(e.name);
          const b64 = toBase64(e.data);
          return `=== BINARY_FILE: ${e.path} | ${mime} | ${e.data.byteLength} bytes ===\ndata:${mime};base64,${b64}\n=== END_FILE ===`;
        });
        sections.push(
          `=== ARCHIVEFORGE ASSET BUNDLE v1 (${binaryEntries.length} binary files) ===\n\n${blocks.join('\n\n')}`
        );
      } else {
        const lines = binaryEntries.map(e => `${e.path} | ${getMime(e.name)} | ${formatBytes(e.data.byteLength)}`);
        sections.push(
          `=== BINARY & IMAGE FILES MANIFEST (${binaryEntries.length} non-text files) ===\n${lines.join('\n')}`
        );
      }
    }
  }

  const content = sections.length > 0 ? `${sections.join('\n\n')}\n` : '';
  const ext = options.format === 'md' ? 'md' : 'txt';
  const stem = zipFilename.replace(/\.zip$/i, '') || 'archive';
  const outputFilename =
    naming === 'merged_hash'
      ? `merged-files_${await sha256Short(zipBytes)}.${ext}`
      : `${stem}.${ext}`;

  const entriesSummary = sorted.map(e => ({
    path: e.path,
    kind: (isTextEntry(e.name, e.data) ? 'text' : 'binary') as 'text' | 'binary',
    size: e.data.byteLength,
    mime: getMime(e.name),
  }));

  return {
    outputFilename,
    content,
    textCount: textEntries.length,
    binaryCount: binaryEntries.length,
    byteSize: new TextEncoder().encode(content).byteLength,
    entries: entriesSummary,
  };
}

export async function createSampleZip(): Promise<File> {
  const zip = new JSZip();
  zip.file(
    'demo-project/package.json',
    JSON.stringify({ name: 'demo-project', version: '1.0.0', scripts: { build: 'vite build' } }, null, 2)
  );
  zip.file(
    'demo-project/src/index.ts',
    `export function greet(target: string): string {\n  return \`Hello from \${target}!\`;\n}\n`
  );
  zip.file(
    'demo-project/README.md',
    '# Demo Project\n\nUploaded as a `.zip` and converted into `.txt` automatically in GitHub.\n'
  );
  zip.file('demo-project/.DS_Store', new Uint8Array([0, 0, 0, 1]));
  zip.file('demo-project/node_modules/pkg/index.js', 'module.exports = {};');

  // 1x1 transparent PNG binary sample
  const pngBytes = Uint8Array.from(
    atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='),
    c => c.charCodeAt(0)
  );
  zip.file('demo-project/assets/pixel.png', pngBytes);

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  return new File([blob], 'demo-project.zip', { type: 'application/zip' });
}

export async function buildStarterKitZip(workflowYaml: string, pythonScript: string): Promise<Blob> {
  const zip = new JSZip();
  zip.file('.github/workflows/zip-to-txt.yml', workflowYaml);
  zip.file('.github/scripts/zip_to_txt.py', pythonScript);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
