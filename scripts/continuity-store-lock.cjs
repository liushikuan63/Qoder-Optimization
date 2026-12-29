'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { Worker } = require('node:worker_threads');

const STORE_LOCK_FILE = '.continuity-control.lock';
const POSIX_PERL_CANDIDATES = ['/usr/bin/perl', '/usr/local/bin/perl'];
const WINDOWS_LOCK_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class QoderContinuityStoreLock
{
    [StructLayout(LayoutKind.Sequential)]
    private struct FileInformation
    {
        public uint FileAttributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;
        public uint VolumeSerialNumber;
        public uint FileSizeHigh;
        public uint FileSizeLow;
        public uint NumberOfLinks;
        public uint FileIndexHigh;
        public uint FileIndexLow;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Overlapped
    {
        public IntPtr Internal;
        public IntPtr InternalHigh;
        public uint Offset;
        public uint OffsetHigh;
        public IntPtr Event;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFile(
        string fileName,
        uint desiredAccess,
        uint shareMode,
        IntPtr securityAttributes,
        uint creationDisposition,
        uint flagsAndAttributes,
        IntPtr templateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInformation information);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool LockFileEx(SafeFileHandle handle, uint flags, uint reserved,
        uint bytesToLockLow, uint bytesToLockHigh, ref Overlapped overlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UnlockFileEx(SafeFileHandle handle, uint reserved,
        uint bytesToUnlockLow, uint bytesToUnlockHigh, ref Overlapped overlapped);

    private static FileInformation GetInformation(SafeFileHandle handle)
    {
        FileInformation information;
        if (!GetFileInformationByHandle(handle, out information))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        return information;
    }

    private static ulong FileIndex(FileInformation information)
    {
        return ((ulong)information.FileIndexHigh << 32) | information.FileIndexLow;
    }

    private static SafeFileHandle Open(string path, uint access, uint share, uint disposition, uint flags)
    {
        string absolutePath = Path.GetFullPath(path);
        string extendedPath = absolutePath.StartsWith("\\\\?\\", StringComparison.Ordinal)
            ? absolutePath
            : absolutePath.StartsWith("\\\\", StringComparison.Ordinal)
                ? "\\\\?\\UNC\\" + absolutePath.Substring(2)
                : "\\\\?\\" + absolutePath;
        SafeFileHandle handle = CreateFile(extendedPath, access, share, IntPtr.Zero, disposition, flags, IntPtr.Zero);
        if (handle.IsInvalid) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        return handle;
    }

    public static void Run(string directory, string file, string expectedVolume, string expectedIndex, bool waitForLock)
    {
        const uint fileReadAttributes = 0x00000080;
        const uint genericRead = 0x80000000;
        const uint genericWrite = 0x40000000;
        const uint shareReadWrite = 0x00000003;
        const uint openExisting = 3;
        const uint openAlways = 4;
        const uint fileAttributeDirectory = 0x00000010;
        const uint fileAttributeReparsePoint = 0x00000400;
        const uint fileFlagBackupSemantics = 0x02000000;
        const uint fileFlagOpenReparsePoint = 0x00200000;

        using (SafeFileHandle directoryHandle = Open(directory, fileReadAttributes, shareReadWrite,
                   openExisting, fileFlagBackupSemantics | fileFlagOpenReparsePoint))
        {
            FileInformation directoryInformation = GetInformation(directoryHandle);
            if ((directoryInformation.FileAttributes & fileAttributeDirectory) == 0
                || (directoryInformation.FileAttributes & fileAttributeReparsePoint) != 0
                || directoryInformation.VolumeSerialNumber.ToString(CultureInfo.InvariantCulture) != expectedVolume
                || FileIndex(directoryInformation).ToString(CultureInfo.InvariantCulture) != expectedIndex)
                throw new InvalidOperationException("DATABASE_DIRECTORY_CHANGED");

            using (SafeFileHandle lockHandle = Open(file, genericRead | genericWrite, shareReadWrite,
                       openAlways, fileFlagOpenReparsePoint))
            {
                FileInformation lockInformation = GetInformation(lockHandle);
                if ((lockInformation.FileAttributes & (fileAttributeDirectory | fileAttributeReparsePoint)) != 0
                    || lockInformation.NumberOfLinks != 1)
                    throw new InvalidOperationException("DATABASE_FILE_UNSAFE");

                Overlapped overlapped = new Overlapped();
                uint lockFlags = waitForLock ? 0x00000002u : 0x00000003u;
                if (!LockFileEx(lockHandle, lockFlags, 0, 1, 0, ref overlapped))
                {
                    int error = Marshal.GetLastWin32Error();
                    if (error == 33 && !waitForLock)
                    {
                        Console.WriteLine("BUSY");
                        Console.Out.Flush();
                        return;
                    }
                    throw new System.ComponentModel.Win32Exception(error);
                }

                try
                {
                    Console.WriteLine("ACQUIRED");
                    Console.Out.Flush();
                    while (Console.ReadLine() != null) { }
                }
                finally
                {
                    if (!UnlockFileEx(lockHandle, 0, 1, 0, ref overlapped))
                        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                }
            }
        }
    }
}
'@ | Out-Null
try {
  [QoderContinuityStoreLock]::Run(
    $env:QODER_LOCK_DIRECTORY,
    $env:QODER_LOCK_FILE,
    $env:QODER_LOCK_VOLUME,
    $env:QODER_LOCK_INDEX,
    ($env:QODER_LOCK_WAIT -eq '1'))
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 9
}
`;

const WINDOWS_PRIVATE_LOCK_DIRECTORY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$base = [IO.Path]::GetFullPath($env:QODER_LOCK_BASE)
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$adminsSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$allowed = @($currentSid.Value, $systemSid.Value, $adminsSid.Value)
$baseItem = Get-Item -LiteralPath $base -Force
if (($baseItem.Attributes -band [IO.FileAttributes]::Directory) -eq 0 -or
    ($baseItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'DATABASE_LOCK_DIRECTORY_UNSAFE' }
$ownerAndAccess = [Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Access
$baseAcl = [IO.Directory]::GetAccessControl($base, $ownerAndAccess)
$baseOwnerSid = $baseAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value
if ($baseOwnerSid -notin $allowed) { throw 'DATABASE_LOCK_DIRECTORY_UNSAFE' }
$writeMask = (
  [Security.AccessControl.FileSystemRights]::WriteData -bor
  [Security.AccessControl.FileSystemRights]::AppendData -bor
  [Security.AccessControl.FileSystemRights]::CreateFiles -bor
  [Security.AccessControl.FileSystemRights]::CreateDirectories -bor
  [Security.AccessControl.FileSystemRights]::Delete -bor
  [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
  [Security.AccessControl.FileSystemRights]::WriteAttributes -bor
  [Security.AccessControl.FileSystemRights]::WriteExtendedAttributes -bor
  [Security.AccessControl.FileSystemRights]::ChangePermissions -bor
  [Security.AccessControl.FileSystemRights]::TakeOwnership
)
foreach ($rule in $baseAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
  if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
      ($rule.FileSystemRights -band $writeMask) -ne 0 -and $rule.IdentityReference.Value -notin $allowed) {
    throw 'DATABASE_LOCK_DIRECTORY_UNSAFE'
  }
}

$parent = Join-Path $base 'Qoder-Optimization'
if (-not (Test-Path -LiteralPath $parent)) { [IO.Directory]::CreateDirectory($parent) | Out-Null }
$parentItem = Get-Item -LiteralPath $parent -Force
if (($parentItem.Attributes -band [IO.FileAttributes]::Directory) -eq 0 -or
    ($parentItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'DATABASE_LOCK_DIRECTORY_UNSAFE' }
$parentAcl = [IO.Directory]::GetAccessControl($parent, $ownerAndAccess)
if ($parentAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $allowed) {
  throw 'DATABASE_LOCK_DIRECTORY_UNSAFE'
}
foreach ($rule in $parentAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
  if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
      ($rule.FileSystemRights -band $writeMask) -ne 0 -and $rule.IdentityReference.Value -notin $allowed) {
    throw 'DATABASE_LOCK_DIRECTORY_UNSAFE'
  }
}

$directory = Join-Path $parent 'StoreLocks'
if (-not (Test-Path -LiteralPath $directory)) { [IO.Directory]::CreateDirectory($directory) | Out-Null }
$item = Get-Item -LiteralPath $directory -Force
if (($item.Attributes -band [IO.FileAttributes]::Directory) -eq 0 -or
    ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'DATABASE_LOCK_DIRECTORY_UNSAFE' }
$existingAcl = [IO.Directory]::GetAccessControl($directory, $ownerAndAccess)
$existingOwner = $existingAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value
if ($existingOwner -notin $allowed) {
  throw 'DATABASE_LOCK_DIRECTORY_UNSAFE'
}

function Test-QoderPrivateLockAcl($candidate, $ownerSid, $allowedSids) {
  if (-not $candidate.AreAccessRulesProtected -or
      $candidate.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $ownerSid.Value) {
    return $false
  }
  $rules = @($candidate.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]))
  if ($rules.Count -ne $allowedSids.Count) { return $false }
  $seen = @{}
  foreach ($rule in $rules) {
    if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
        $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or
        $rule.IdentityReference.Value -notin $allowedSids -or $seen.ContainsKey($rule.IdentityReference.Value)) {
      return $false
    }
    $seen[$rule.IdentityReference.Value] = $true
  }
  return $seen.Count -eq $allowedSids.Count
}

if (-not (Test-QoderPrivateLockAcl $existingAcl $currentSid $allowed)) {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  # An owner can repair the DACL without the separate WRITE_OWNER right.
  if ($existingOwner -ne $currentSid.Value) { $acl.SetOwner($currentSid) }
  $inheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
  foreach ($sid in @($currentSid, $systemSid, $adminsSid)) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
      $sid,
      [Security.AccessControl.FileSystemRights]::FullControl,
      $inheritance,
      [Security.AccessControl.PropagationFlags]::None,
      [Security.AccessControl.AccessControlType]::Allow)
    $acl.AddAccessRule($rule)
  }
  [IO.Directory]::SetAccessControl($directory, $acl)
}
$verified = [IO.Directory]::GetAccessControl($directory, $ownerAndAccess)
if (-not (Test-QoderPrivateLockAcl $verified $currentSid $allowed)) { throw 'DATABASE_LOCK_DIRECTORY_UNSAFE' }
`;

const POSIX_LOCK_SCRIPT = String.raw`
use strict;
use warnings;
use Fcntl qw(:DEFAULT :flock :mode);
my ($directory, $expected_device, $expected_inode, $name, $wait_for_lock) = @ARGV;
die "DATABASE_FILE_UNSAFE\n" unless defined $directory && defined $expected_device
  && defined $expected_inode && defined $name && $name !~ m{/} && $name ne '.' && $name ne '..';
chdir($directory) or die "DATABASE_DIRECTORY_UNAVAILABLE\n";
my @opened_directory = stat('.');
die "DATABASE_DIRECTORY_CHANGED\n" unless @opened_directory && S_ISDIR($opened_directory[2])
  && "$opened_directory[0]" eq $expected_device && "$opened_directory[1]" eq $expected_inode;
my $nofollow = eval { Fcntl::O_NOFOLLOW() };
die "DATABASE_LOCK_UNAVAILABLE\n" unless defined $nofollow;
sysopen(my $handle, $name, O_RDWR | O_CREAT | $nofollow, 0600)
  or die "DATABASE_LOCK_UNAVAILABLE\n";
my @opened = stat($handle);
my @named = lstat($name);
die "DATABASE_FILE_UNSAFE\n" unless @opened && @named && S_ISREG($opened[2])
  && !S_ISLNK($named[2]) && $opened[0] == $named[0] && $opened[1] == $named[1]
  && $opened[3] == 1 && $named[3] == 1;
my $lock_flags = $wait_for_lock ? LOCK_EX : LOCK_EX | LOCK_NB;
if (!flock($handle, $lock_flags)) {
  print "BUSY\n";
  exit 0;
}
my @locked = lstat($name);
die "DATABASE_FILE_CHANGED\n" unless @locked && $opened[0] == $locked[0] && $opened[1] == $locked[1]
  && $locked[3] == 1 && S_ISREG($locked[2]);
$| = 1;
print "ACQUIRED\n";
while (defined <STDIN>) { }
`;

function lockError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function samePath(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function ensureDirectory(directory, includeIdentity = false) {
  const absolute = path.resolve(directory);
  const root = path.parse(absolute).root;
  const parts = path.relative(root, absolute).split(path.sep).filter(Boolean);
  const paths = [root];
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    paths.push(current);
  }
  const before = paths.map(name => {
    try {
      const stat = fs.lstatSync(name, { bigint: true });
      if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(fs.realpathSync(name), name)) {
        throw lockError('DATABASE_DIRECTORY_UNSAFE');
      }
      return { name, identity: [String(stat.dev), String(stat.ino), String(stat.birthtimeMs)] };
    } catch (error) {
      if (error.code === 'ENOENT') return { name, identity: null };
      throw error;
    }
  });
  fs.mkdirSync(absolute, { recursive: true, mode: 0o700 });
  let finalIdentity = null;
  for (const entry of before) {
    const stat = fs.lstatSync(entry.name, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(fs.realpathSync(entry.name), entry.name)) {
      throw lockError('DATABASE_DIRECTORY_UNSAFE');
    }
    const identity = [String(stat.dev), String(stat.ino), String(stat.birthtimeMs)];
    if (entry.identity && JSON.stringify(identity) !== JSON.stringify(entry.identity)) {
      throw lockError('DATABASE_DIRECTORY_CHANGED');
    }
    if (samePath(entry.name, absolute)) {
      finalIdentity = { device: String(stat.dev), index: String(stat.ino) };
    }
  }
  return includeIdentity ? { directory: absolute, identity: finalIdentity } : absolute;
}

function verifyPosixLockDirectory(directory, expectedIdentity = null) {
  if (process.platform === 'win32') return expectedIdentity;
  const stat = fs.lstatSync(directory, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== BigInt(process.getuid())
    || (stat.mode & 0o022n) !== 0n || !samePath(fs.realpathSync(directory), directory)) {
    throw lockError('DATABASE_LOCK_DIRECTORY_UNSAFE');
  }
  const identity = { device: String(stat.dev), index: String(stat.ino) };
  if (expectedIdentity && (identity.device !== expectedIdentity.device || identity.index !== expectedIdentity.index)) {
    throw lockError('DATABASE_LOCK_DIRECTORY_CHANGED');
  }
  return identity;
}

function securePosixLockDirectory() {
  if (typeof process.getuid !== 'function') throw lockError('DATABASE_LOCK_UNAVAILABLE');
  let home;
  try { home = fs.realpathSync.native(process.env.HOME || os.homedir()); }
  catch { throw lockError('DATABASE_LOCK_DIRECTORY_UNAVAILABLE'); }
  const homeStat = fs.lstatSync(home);
  if (!homeStat.isDirectory() || homeStat.uid !== process.getuid() || (homeStat.mode & 0o022) !== 0) {
    throw lockError('DATABASE_LOCK_DIRECTORY_UNSAFE');
  }
  const base = ensureDirectory(path.join(home, '.qoder-store-locks'), true);
  fs.chmodSync(base.directory, 0o700);
  const identity = verifyPosixLockDirectory(base.directory, base.identity);
  return { directory: base.directory, identity };
}

function runWindowsPrivateLockDirectory(base) {
  const absolute = path.resolve(base);
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  const result = spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PRIVATE_LOCK_DIRECTORY_SCRIPT,
  ], {
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
    env: { ...process.env, QODER_LOCK_BASE: absolute },
  });
  if (result.error || result.status !== 0) throw lockError('DATABASE_LOCK_DIRECTORY_UNSAFE');
  const lockDirectory = path.join(absolute, 'Qoder-Optimization', 'StoreLocks');
  const stat = fs.lstatSync(lockDirectory, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(fs.realpathSync(lockDirectory), lockDirectory)) {
    throw lockError('DATABASE_LOCK_DIRECTORY_UNSAFE');
  }
  return {
    directory: lockDirectory,
    identity: { device: String(stat.dev), index: String(stat.ino) },
  };
}

function securePrivateLockDirectory() {
  if (process.platform !== 'win32') return securePosixLockDirectory();
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return runWindowsPrivateLockDirectory(base);
}

function lockWorker() {
  const { workerData, parentPort } = require('node:worker_threads');
  const { spawn } = require('node:child_process');
  const state = new Int32Array(workerData.sharedState);
  let child;
  let output = '';
  let releaseTimer;
  let closeRequested = false;

  const setResult = value => {
    Atomics.store(state, 0, value);
    Atomics.notify(state, 0);
  };

  try {
    if (workerData.platform === 'win32') {
      child = spawn(workerData.powershell, [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', workerData.windowsScript,
      ], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          QODER_LOCK_DIRECTORY: workerData.directory,
          QODER_LOCK_FILE: workerData.file,
          QODER_LOCK_VOLUME: workerData.volume,
          QODER_LOCK_INDEX: workerData.index,
          QODER_LOCK_WAIT: workerData.waitForLock ? '1' : '0',
        },
      });
    } else {
      child = spawn(workerData.perl, ['-e', workerData.posixScript,
        workerData.directory, workerData.volume, workerData.index, workerData.fileName,
        workerData.waitForLock ? '1' : '0'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });
    }

    child.stdout.on('data', chunk => {
      output += chunk.toString('utf8');
      let newline;
      while ((newline = output.indexOf('\n')) >= 0) {
        const line = output.slice(0, newline).trim();
        output = output.slice(newline + 1);
        if (line === 'ACQUIRED') setResult(1);
        else if (line === 'BUSY') {
          setResult(2);
          if (child.stdin) child.stdin.end();
        }
      }
    });
    child.on('error', () => setResult(3));
    child.on('close', () => {
      clearInterval(releaseTimer);
      if (Atomics.load(state, 0) === 1 && Atomics.load(state, 1) === 0) {
        Atomics.store(state, 0, 4);
      } else if (Atomics.load(state, 0) === 0) {
        setResult(3);
      }
      Atomics.store(state, 2, 1);
      Atomics.notify(state, 2);
      parentPort.close();
    });

    releaseTimer = setInterval(() => {
      if (Atomics.load(state, 1) === 1 && !closeRequested) {
        closeRequested = true;
        if (child.stdin) child.stdin.end();
      }
    }, 10);
  } catch {
    setResult(3);
    Atomics.store(state, 2, 1);
    Atomics.notify(state, 2);
    parentPort.close();
  }
}

function waitForState(state, index, expected, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Atomics.load(state, index) === expected) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    Atomics.wait(state, index, expected, Math.min(remaining, 250));
  }
  return true;
}

function acquireLock(directory, fileName, expectedIdentity, waitForLock = false) {
  const absoluteDirectory = path.resolve(directory);
  const resolvedFile = path.join(absoluteDirectory, fileName);
  let directoryStat;
  try { directoryStat = fs.lstatSync(absoluteDirectory, { bigint: true }); }
  catch { throw lockError('DATABASE_LOCK_DIRECTORY_UNAVAILABLE'); }
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()
    || String(directoryStat.dev) !== expectedIdentity.device
    || String(directoryStat.ino) !== expectedIdentity.index) {
    throw lockError('DATABASE_LOCK_DIRECTORY_CHANGED');
  }
  const sharedState = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * 3);
  const state = new Int32Array(sharedState);
  let powershell;
  if (process.platform === 'win32') {
    powershell = process.env.SystemRoot
      ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe';
  }
  let perl;
  if (process.platform !== 'win32') {
    perl = POSIX_PERL_CANDIDATES.find(candidate => fs.existsSync(candidate));
    if (!perl) throw lockError('DATABASE_LOCK_UNAVAILABLE');
    const probe = spawnSync(perl, ['-e', 'exit 0'], { stdio: 'ignore', timeout: 5000 });
    if (probe.error || probe.status !== 0) throw lockError('DATABASE_LOCK_UNAVAILABLE');
  }
  let worker;
  try {
    worker = new Worker(`(${lockWorker.toString()})();`, {
      eval: true,
      workerData: {
        platform: process.platform,
        directory: absoluteDirectory,
        file: resolvedFile,
        fileName,
        volume: String(directoryStat.dev),
        index: String(directoryStat.ino),
        powershell,
        perl,
        windowsScript: WINDOWS_LOCK_SCRIPT,
        posixScript: POSIX_LOCK_SCRIPT,
        waitForLock,
        sharedState,
      },
    });
  } catch {
    throw lockError('DATABASE_LOCK_UNAVAILABLE');
  }
  worker.on('error', () => {
    if (Atomics.load(state, 0) === 0) {
      Atomics.store(state, 0, 3);
      Atomics.notify(state, 0);
    }
  });

  if (waitForLock) {
    while (Atomics.load(state, 0) === 0) Atomics.wait(state, 0, 0, 250);
  } else if (!waitForState(state, 0, 0, 60000)) {
    Atomics.store(state, 1, 1);
    Atomics.notify(state, 1);
    worker.terminate();
    throw lockError('DATABASE_LOCK_TIMEOUT');
  }
  const result = Atomics.load(state, 0);
  if (result === 2) {
    worker.terminate();
    return null;
  }
  if (result !== 1) {
    worker.terminate();
    throw lockError('DATABASE_LOCK_UNAVAILABLE');
  }

  let released = false;
  return {
    release() {
      if (released) return;
      Atomics.store(state, 1, 1);
      Atomics.notify(state, 1);
      if (!waitForState(state, 2, 0, 30000)) {
        worker.terminate();
        throw lockError('DATABASE_LOCK_RELEASE_TIMEOUT');
      }
      if (Atomics.load(state, 0) === 4) {
        released = true;
        throw lockError('DATABASE_LOCK_LOST');
      }
      released = true;
    },
  };
}

function acquireStoreLock(store) {
  const result = ensureDirectory(store, true);
  verifyPosixLockDirectory(result.directory, result.identity);
  return acquireLock(result.directory, STORE_LOCK_FILE, result.identity);
}

function acquireKeyedStoreLock(key, { wait = false } = {}) {
  const result = securePrivateLockDirectory();
  const digest = crypto.createHash('sha256').update(String(key)).digest('hex');
  return acquireLock(result.directory, digest + '.lock', result.identity, wait);
}

module.exports = { acquireStoreLock, acquireKeyedStoreLock };
