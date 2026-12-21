import pythonScriptRaw from '../../.github/scripts/zip_to_txt.py?raw';

export interface WorkflowConfig {
  outputDir: string;
  naming: 'zip_stem' | 'merged_hash';
  format: 'txt' | 'md';
  packBinaries: boolean;
  stripJunk: boolean;
  stripBuild: boolean;
  unpackNested: boolean;
  deleteZip: boolean;
}

export const DEFAULT_WORKFLOW_CONFIG: WorkflowConfig = {
  outputDir: 'files',
  naming: 'zip_stem',
  format: 'txt',
  packBinaries: false,
  stripJunk: true,
  stripBuild: true,
  unpackNested: true,
  deleteZip: false,
};

export const PYTHON_CONVERTER_SCRIPT = pythonScriptRaw;

export function generateWorkflowYaml(cfg: WorkflowConfig): string {
  const cleanDir = cfg.outputDir.trim().replace(/^\/+|\/+$/g, '') || '.';
  const flags: string[] = [
    `--output-dir ${cleanDir === '.' ? '.' : cleanDir}`,
    `--naming ${cfg.naming}`,
    `--format ${cfg.format}`,
  ];
  if (cfg.packBinaries) flags.push('--pack-binaries');
  if (!cfg.stripJunk) flags.push('--keep-junk');
  if (!cfg.stripBuild) flags.push('--keep-build');
  if (!cfg.unpackNested) flags.push('--no-nested');
  if (cfg.deleteZip) flags.push('--delete-zip');

  const stageCommand =
    cleanDir === '.' || cfg.deleteZip
      ? 'git add -A'
      : `git add -A ${cleanDir}/`;

  const publishLocationLabel = cleanDir === '.' ? 'alongside .zip' : `${cleanDir}/`;

  return `name: Zip to TXT

on:
  push:
    paths:
      - '**.zip'
      - '**.ZIP'
  workflow_dispatch:
    inputs:
      convert_all:
        description: 'Convert all .zip files currently in the repository'
        required: false
        default: 'true'

permissions:
  contents: write

jobs:
  convert-zips:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.11'

      - name: Find changed or all .zip files
        id: find_zips
        shell: bash
        run: |
          if [ "\${{ github.event_name }}" = "workflow_dispatch" ]; then
            mapfile -d '' ZIPS < <(find . -type f -iname '*.zip' -not -path './.git/*' -print0)
          else
            if git rev-parse --verify HEAD^ >/dev/null 2>&1; then
              mapfile -d '' ZIPS < <(git diff --name-only -z --diff-filter=AM HEAD^ HEAD -- '*.zip' '**/*.zip' '*.ZIP' '**/*.ZIP')
            else
              mapfile -d '' ZIPS < <(find . -type f -iname '*.zip' -not -path './.git/*' -print0)
            fi
          fi

          if [ "\${#ZIPS[@]}" -eq 0 ]; then
            echo "has_zips=false" >> "$GITHUB_OUTPUT"
            exit 0
          fi

          echo "has_zips=true" >> "$GITHUB_OUTPUT"
          printf '%s\\0' "\${ZIPS[@]}" > /tmp/zips_to_process.nul

      - name: Convert .zip archives to .${cfg.format} in ${publishLocationLabel}
        if: steps.find_zips.outputs.has_zips == 'true'
        shell: bash
        run: |
          xargs -0 python3 .github/scripts/zip_to_txt.py ${flags.join(' ')} < /tmp/zips_to_process.nul

      - name: Publish generated .${cfg.format} files to repository
        if: steps.find_zips.outputs.has_zips == 'true'
        shell: bash
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

          ${stageCommand}
          if git diff --cached --quiet; then
            echo "No changes to publish."
            exit 0
          fi

          git commit -m "Publish merged .${cfg.format} files from uploaded zip [skip ci]"
          git pull --rebase origin "\${{ github.ref_name }}"
          git push origin "HEAD:\${{ github.ref_name }}"
`;
}
