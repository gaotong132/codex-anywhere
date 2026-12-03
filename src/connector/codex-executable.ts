import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

type ResolveCodexExecutableOptions = {
  platform?: NodeJS.Platform;
  localAppData?: string;
  preferDesktopPackage?: boolean;
  desktopPackageLocation?: () => Promise<string>;
};

export async function resolveCodexExecutable(
  configured = 'codex',
  options: ResolveCodexExecutableOptions = {},
) {
  const value = String(configured || 'codex').trim() || 'codex';
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return value;

  const localAppData = options.localAppData ?? process.env.LOCALAPPDATA ?? '';
  const managedBinRoot = localAppData ? resolve(localAppData, 'OpenAI', 'Codex', 'bin') : '';
  const defaultCommand = value.toLowerCase() === 'codex' || value.toLowerCase() === 'codex.exe';
  if (!defaultCommand && (!managedBinRoot || !isAbsolute(value) || !isInside(managedBinRoot, value))) return value;

  if (options.preferDesktopPackage) {
    try {
      const location = await (options.desktopPackageLocation || registeredDesktopLocation)();
      if (isAbsolute(location)) {
        const bundled = join(location, 'app', 'resources', 'codex.exe');
        if ((await stat(bundled)).isFile()) return bundled;
      }
    } catch {
      // Older Desktop layouts and Windows editions without AppX use the CLI fallbacks.
    }
  }
  return (managedBinRoot && await newestManagedCodex(managedBinRoot)) || value;
}

async function registeredDesktopLocation() {
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
    "(Get-AppxPackage -Name OpenAI.Codex | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0').InstallLocation",
  ], { windowsHide: true, timeout: 5000 });
  return stdout.trim();
}

async function newestManagedCodex(root: string) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return '';
  }
  const candidates = [join(root, 'codex.exe')]
    .concat(entries.filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name, 'codex.exe')));
  const available = await Promise.all(candidates.map(async (path) => {
    try {
      const details = await stat(path);
      return details.isFile() ? { path, modifiedAt: details.mtimeMs } : null;
    } catch {
      return null;
    }
  }));
  return available
    .filter((candidate): candidate is { path: string; modifiedAt: number } => Boolean(candidate))
    .sort((left, right) => right.modifiedAt - left.modifiedAt)[0]?.path || '';
}

function isInside(root: string, candidate: string) {
  const child = relative(root, resolve(candidate));
  return child === '' || (!child.startsWith('..') && !isAbsolute(child));
}
