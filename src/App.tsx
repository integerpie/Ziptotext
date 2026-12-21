import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  FolderArchive,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import {
  buildStarterKitZip,
  convertZipToMergedText,
  createSampleZip,
  formatBytes,
  type MergeResult,
} from './lib/archiveForgeEngine';
import {
  DEFAULT_WORKFLOW_CONFIG,
  generateWorkflowYaml,
  PYTHON_CONVERTER_SCRIPT,
  type WorkflowConfig,
} from './lib/workflowTemplates';

type ActiveTab = 'workflow' | 'tester';
type SelectedRepoFile = 'yaml' | 'python';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export default function App() {
  const [tab, setTab] = useState<ActiveTab>('workflow');
  const [selectedFile, setSelectedFile] = useState<SelectedRepoFile>('yaml');
  const [config, setConfig] = useState<WorkflowConfig>(DEFAULT_WORKFLOW_CONFIG);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live tester state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [sourceZipName, setSourceZipName] = useState<string | null>(null);
  const [sourceZipBytes, setSourceZipBytes] = useState<ArrayBuffer | null>(null);
  const [mergeResult, setMergeResult] = useState<MergeResult | null>(null);

  const workflowYaml = useMemo(() => generateWorkflowYaml(config), [config]);

  const activeFilePath =
    selectedFile === 'yaml'
      ? '.github/workflows/zip-to-txt.yml'
      : '.github/scripts/zip_to_txt.py';
  const activeFileContent =
    selectedFile === 'yaml' ? workflowYaml : PYTHON_CONVERTER_SCRIPT;

  const copyText = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId(curr => (curr === id ? null : curr));
      }, 1800);
    } catch {
      // Clipboard blocked in restricted contexts
    }
  }, []);

  const runZipConversion = useCallback(
    async (file: File, nextConfig: WorkflowConfig) => {
      setIsTesting(true);
      setTestError(null);
      try {
        const buffer = await file.arrayBuffer();
        setSourceZipName(file.name);
        setSourceZipBytes(buffer);
        const result = await convertZipToMergedText(buffer, file.name, nextConfig.naming, {
          format: nextConfig.format,
          packBinaries: nextConfig.packBinaries,
          stripJunk: nextConfig.stripJunk,
          stripBuild: nextConfig.stripBuild,
          unpackNested: nextConfig.unpackNested,
        });
        setMergeResult(result);
      } catch (err) {
        setTestError(err instanceof Error ? err.message : 'Unable to unpack that .zip archive.');
        setMergeResult(null);
      } finally {
        setIsTesting(false);
      }
    },
    []
  );

  const updateConfig = useCallback(
    <K extends keyof WorkflowConfig>(key: K, value: WorkflowConfig[K]) => {
      setConfig(prev => {
        const next = { ...prev, [key]: value };
        if (sourceZipBytes && sourceZipName) {
          void convertZipToMergedText(sourceZipBytes, sourceZipName, next.naming, {
            format: next.format,
            packBinaries: next.packBinaries,
            stripJunk: next.stripJunk,
            stripBuild: next.stripBuild,
            unpackNested: next.unpackNested,
          }).then(setMergeResult);
        }
        return next;
      });
    },
    [sourceZipBytes, sourceZipName]
  );

  const handleDownloadStarterZip = useCallback(async () => {
    const blob = await buildStarterKitZip(workflowYaml, PYTHON_CONVERTER_SCRIPT);
    triggerDownload(blob, 'github-zip-to-txt-workflow.zip');
  }, [workflowYaml]);

  const handleLoadSampleZip = useCallback(async () => {
    const sample = await createSampleZip();
    setTab('tester');
    await runZipConversion(sample, config);
  }, [config, runZipConversion]);

  const outputPreviewPath = useMemo(() => {
    const dir = config.outputDir.trim().replace(/^\/+|\/+$/g, '');
    const ext = config.format === 'md' ? 'md' : 'txt';
    const file =
      config.naming === 'merged_hash'
        ? `merged-files_a1b2c3d4.${ext}`
        : `your-upload.${ext}`;
    return !dir || dir === '.' ? file : `${dir}/${file}`;
  }, [config]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones, gap-8, single-line controls */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
        <a
          href="#top"
          onClick={e => {
            e.preventDefault();
            setTab('workflow');
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-4 rounded"
        >
          ArchiveForge GitHub Sync
        </a>

        <nav aria-label="Workspace views" className="flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => setTab('workflow')}
            className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-4 rounded ${
              tab === 'workflow' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Workflow Files
            {tab === 'workflow' && (
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 -bottom-[15px] h-0.5 bg-blue-600"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('tester')}
            className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-4 rounded ${
              tab === 'tester' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Live Zip Tester
            {tab === 'tester' && (
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 -bottom-[15px] h-0.5 bg-blue-600"
              />
            )}
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleDownloadStarterZip}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-2"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download Workflow .zip</span>
          </button>
        </div>
      </header>

      {/* Main Two-Column Console */}
      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Left Configuration Sidebar */}
        <aside
          aria-label="Workflow settings"
          className="w-full lg:w-[280px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-5 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Publish Settings</h2>
            <button
              type="button"
              onClick={() => setConfig(DEFAULT_WORKFLOW_CONFIG)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="output-dir" className="block text-xs font-medium text-slate-700">
              Publish Folder in Repo
            </label>
            <input
              id="output-dir"
              type="text"
              value={config.outputDir}
              onChange={e => updateConfig('outputDir', e.target.value)}
              placeholder="files"
              className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
            />
            <p className="text-[11px] text-slate-500">
              Output path:{' '}
              <span className="font-mono-tabular text-slate-700">{outputPreviewPath}</span>
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">File Naming</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => updateConfig('naming', 'zip_stem')}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  config.naming === 'zip_stem'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Zip Name
              </button>
              <button
                type="button"
                onClick={() => updateConfig('naming', 'merged_hash')}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  config.naming === 'merged_hash'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Hash Suffix
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">Output Format</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => updateConfig('format', 'txt')}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  config.format === 'txt'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ArchiveForge .txt
              </button>
              <button
                type="button"
                onClick={() => updateConfig('format', 'md')}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  config.format === 'md'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Markdown .md
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <span className="block text-xs font-medium text-slate-700">Archive Processing</span>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.stripJunk}
                onChange={e => updateConfig('stripJunk', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Strip OS junk (__MACOSX, .DS_Store)</span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.stripBuild}
                onChange={e => updateConfig('stripBuild', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Skip node_modules, .git, dist, build</span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.unpackNested}
                onChange={e => updateConfig('unpackNested', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Unpack nested .zip files inside archives</span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.packBinaries}
                onChange={e => updateConfig('packBinaries', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Embed binaries as Base64 (instead of manifest)</span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.deleteZip}
                onChange={e => updateConfig('deleteZip', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Remove source .zip after publishing .txt</span>
            </label>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6">
          {tab === 'workflow' ? (
            <>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Auto-Convert Uploaded .zip Archives in GitHub
                </h1>
                <p className="text-sm text-slate-600 max-w-2xl">
                  Add these two files to your repository. Whenever you upload or push any{' '}
                  <span className="font-mono-tabular text-slate-800">.zip</span> file, GitHub Actions
                  unpacks it with ArchiveForge formatting and commits the resulting{' '}
                  <span className="font-mono-tabular text-slate-800">.{config.format}</span> file into{' '}
                  <span className="font-mono-tabular text-slate-800">
                    {config.outputDir.trim() || '.'}
                  </span>
                  .
                </p>
              </div>

              {/* 3-step setup strip (flat bordered grid, single elevation) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <div className="text-xs font-semibold text-blue-600">01. Add Workflow Files</div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Commit both <span className="font-mono-tabular text-slate-800">.github/</span> files
                    into your repo (or extract the starter .zip at the repo root).
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <div className="text-xs font-semibold text-blue-600">02. Upload Any .zip</div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Drag a <span className="font-mono-tabular text-slate-800">.zip</span> into GitHub
                    Web UI or push via Git. Actions triggers automatically.
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <div className="text-xs font-semibold text-blue-600">03. Published in Files</div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    The workflow commits the merged{' '}
                    <span className="font-mono-tabular text-slate-800">.{config.format}</span> directly
                    into <span className="font-mono-tabular text-slate-800">{config.outputDir || '.'}/</span>{' '}
                    with <span className="font-mono-tabular text-slate-800">[skip ci]</span>.
                  </p>
                </div>
              </div>

              {/* File Viewer */}
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setSelectedFile('yaml')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedFile === 'yaml'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>.github/workflows/zip-to-txt.yml</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedFile('python')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedFile === 'python'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>.github/scripts/zip_to_txt.py</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText(selectedFile, activeFileContent)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedId === selectedFile ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy File</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          new Blob([activeFileContent], { type: 'text/plain;charset=utf-8' }),
                          selectedFile === 'yaml' ? 'zip-to-txt.yml' : 'zip_to_txt.py'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>

                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
                  <span className="font-mono-tabular truncate">{activeFilePath}</span>
                  <span className="font-mono-tabular shrink-0">
                    {activeFileContent.split('\n').length} lines · zero external packages
                  </span>
                </div>

                <pre className="p-4 text-xs font-mono-tabular leading-relaxed text-slate-800 overflow-x-auto max-h-[520px] bg-white">
                  <code>{activeFileContent}</code>
                </pre>
              </section>

              <p className="text-xs text-slate-500">
                Note: In GitHub repo Settings → Actions → General → Workflow permissions, make sure{' '}
                <strong className="font-semibold text-slate-700">Read and write permissions</strong> is
                enabled if your organization restricts default token writes (the workflow also declares{' '}
                <span className="font-mono-tabular text-slate-700">permissions: contents: write</span>).
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                    Live Zip-to-TXT Preview
                  </h1>
                  <p className="text-sm text-slate-600">
                    Drop any <span className="font-mono-tabular text-slate-800">.zip</span> archive here
                    to preview the exact output GitHub Actions will publish into{' '}
                    <span className="font-mono-tabular text-slate-800">
                      {config.outputDir.trim() || '.'}/
                    </span>
                    .
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleLoadSampleZip}
                  className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  <span>Test with Sample .zip</span>
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0];
                  if (f) void runZipConversion(f, config);
                  e.target.value = '';
                }}
              />

              {/* Dropzone */}
              <div
                onDragOver={e => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={e => {
                  e.preventDefault();
                  setIsDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void runZipConversion(f, config);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`border border-dashed rounded-xl p-8 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600 mb-3">
                  <Upload className="w-5 h-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-semibold text-slate-900">
                  {isTesting ? 'Converting archive…' : 'Drop a .zip archive or click to browse'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Runs 100% locally in your browser using the same ArchiveForge rules as the GitHub
                  Action
                </p>
              </div>

              {testError && (
                <div
                  role="alert"
                  className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700"
                >
                  {testError}
                </div>
              )}

              {mergeResult ? (
                <div className="space-y-4">
                  {/* Output Header + Actions */}
                  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                          <FolderArchive className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                          <span className="font-mono-tabular truncate">
                            {config.outputDir.trim() && config.outputDir.trim() !== '.'
                              ? `${config.outputDir.trim().replace(/^\/+|\/+$/g, '')}/${mergeResult.outputFilename}`
                              : mergeResult.outputFilename}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 font-mono-tabular">
                          {mergeResult.textCount} text files · {mergeResult.binaryCount} binary files ·{' '}
                          {formatBytes(mergeResult.byteSize)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => copyText('merged-output', mergeResult.content)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {copiedId === 'merged-output' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Copy Output</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(
                              new Blob([mergeResult.content], { type: 'text/plain;charset=utf-8' }),
                              mergeResult.outputFilename
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Download .{config.format}</span>
                        </button>
                      </div>
                    </div>

                    <pre className="p-4 text-xs font-mono-tabular leading-relaxed text-slate-800 overflow-x-auto max-h-[380px] bg-white">
                      <code>{mergeResult.content || '(Empty archive after filters)'}</code>
                    </pre>
                  </section>

                  {/* Processed Entries Table */}
                  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-slate-900">
                        Archive Contents ({mergeResult.entries.length} entries)
                      </h2>
                      <span className="text-xs text-slate-500 font-mono-tabular">
                        Source: {sourceZipName}
                      </span>
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 px-4 font-medium">Path</th>
                            <th className="py-2 px-4 font-medium">Handling</th>
                            <th className="py-2 px-4 font-medium text-right">Size</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {mergeResult.entries.map(entry => (
                            <tr key={entry.path} className="hover:bg-slate-50">
                              <td className="py-2 px-4 font-mono-tabular text-slate-800 truncate max-w-md">
                                {entry.path}
                              </td>
                              <td className="py-2 px-4 text-slate-600">
                                {entry.kind === 'text'
                                  ? 'Merged text'
                                  : config.packBinaries
                                    ? `Base64 (${entry.mime})`
                                    : `Manifest (${entry.mime})`}
                              </td>
                              <td className="py-2 px-4 font-mono-tabular text-slate-600 text-right">
                                {formatBytes(entry.size)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-800">No archive loaded yet</p>
                  <p className="text-xs text-slate-500">
                    Upload a .zip above or click “Test with Sample .zip” to inspect the converted
                    output.
                  </p>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
