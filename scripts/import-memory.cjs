'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { TextDecoder } = require('node:util');
const { archiveEntries, MAX_BYTES: MAX_ARCHIVE_BYTES } = require('./archive-entries.cjs');
const { clientRoot } = require('./client-root.js');
const { scanMemoryText, MAX_SCAN_BYTES } = require('./memory-risk.cjs');
const { acquireKeyedStoreLock } = require('./continuity-store-lock.cjs');

const QUARANTINE_DIRECTORY = '.memory-quarantine';
const IMPORTS_DIRECTORY = 'imports';
// Keep the replay manifest bounded while leaving enough room for the archive
// member ceiling. The writer checks this exact budget before publication, so a
// successful import can always be read back by a later replay.
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_ENTRIES = 20000;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');


function codedError(code) {
  return Object.assign(new Error(code), { code });
}

const MAX_WORKER_REQUEST_BYTES = MAX_ARCHIVE_BYTES + MAX_MANIFEST_BYTES + 1024 * 1024;
const MAX_WORKER_GROUP_BYTES = 16 * 1024 * 1024;

// Node does not expose Windows disposition-by-handle. Keep this helper inline so
// packaged consumers need only Node and the inbox Windows PowerShell 5.1.
// File IDs and FILETIME-derived nanoseconds cross JSON as decimal strings.
function windowsHandleFileOpsSource() {
  return String.raw`
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace Qoder {
  public static class HandleFileOps {
    [StructLayout(LayoutKind.Sequential)]
    struct FileTime { public uint Low; public uint High; }
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfo {
      public uint Attributes;
      public FileTime Creation;
      public FileTime Access;
      public FileTime Write;
      public uint Volume;
      public uint SizeHigh;
      public uint SizeLow;
      public uint Links;
      public uint IndexHigh;
      public uint IndexLow;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Disposition { [MarshalAs(UnmanagedType.Bool)] public bool Delete; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share,
      IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInfo info);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetFileInformationByHandle(SafeFileHandle handle, int kind,
      ref Disposition information, uint size);

    static void Check(bool success) {
      if (!success) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    static FileInfo ReadInfo(SafeFileHandle handle) {
      FileInfo info;
      Check(GetFileInformationByHandle(handle, out info));
      return info;
    }
    static string BirthNanoseconds(FileInfo info) {
      ulong ticks = ((ulong)info.Creation.High << 32) | info.Creation.Low;
      return (((decimal)ticks - 116444736000000000m) * 100m).ToString("0",
        System.Globalization.CultureInfo.InvariantCulture);
    }
    static string Inode(FileInfo info) {
      return (((ulong)info.IndexHigh << 32) | info.IndexLow).ToString();
    }
    static void SetPending(SafeFileHandle handle, bool pending) {
      Disposition disposition = new Disposition { Delete = pending };
      Check(SetFileInformationByHandle(handle, 4, ref disposition,
        (uint)Marshal.SizeOf(typeof(Disposition))));
    }
    public static bool DeleteVerified(string path, string dev, string ino,
      string birthtimeNs, bool directory) {
      // Excluding FILE_SHARE_DELETE pins this exact object and its directory
      // entry until disposition is set. OPEN_REPARSE_POINT avoids following it.
      using (SafeFileHandle handle = CreateFileW(path, 0x10080, directory ? 3u : 0u,
          IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
        if (handle.IsInvalid) return false;
        FileInfo info = ReadInfo(handle);
        if ((info.Attributes & 0x400) != 0 || ((info.Attributes & 0x10) != 0) != directory
            || info.Volume.ToString() != dev || Inode(info) != ino
            || BirthNanoseconds(info) != birthtimeNs || (!directory && info.Links != 1)) return false;
        SetPending(handle, true);
        return true;
      }
    }
    public static string WritePrivate(string directory, string name, long length, Stream input) {
      string target = Path.Combine(directory, name);
      using (SafeFileHandle handle = CreateFileW(target, 0x40010080, 0, IntPtr.Zero,
          1, 0x00200000, IntPtr.Zero)) {
        if (handle.IsInvalid) {
          int error = Marshal.GetLastWin32Error();
          if (error == 80 || error == 183) throw new IOException("EEXIST");
          throw new Win32Exception(error);
        }
        // A hardlink made before delete-pending is visible in Links. While
        // delete-pending, Windows rejects new links and name-based opens.
        FileInfo initial = ReadInfo(handle);
        if (initial.Links != 1 || (initial.Attributes & 0x410) != 0)
          throw new IOException("QUARANTINE_WRITE_VERIFY_FAILED");
        // QODER_PRIVATE_PENDING_BOUNDARY
        SetPending(handle, true);
        // Delete-pending removes this pathname. A link inserted between the
        // first count and disposition remains visible here and must abort.
        if (ReadInfo(handle).Links != 0)
          throw new IOException("QUARANTINE_WRITE_VERIFY_FAILED");
        using (FileStream stream = new FileStream(handle, FileAccess.Write, 4096, false)) {
          byte[] buffer = new byte[64 * 1024];
          long remaining = length;
          while (remaining > 0) {
            int count = input.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
            if (count <= 0) throw new EndOfStreamException();
            stream.Write(buffer, 0, count);
            remaining -= count;
          }
          stream.Flush(true);
          FileInfo complete = ReadInfo(handle);
          if (complete.Links != 0) throw new IOException("QUARANTINE_WRITE_VERIFY_FAILED");
          string identity = complete.Volume + "|" + Inode(complete) + "|" + BirthNanoseconds(complete);
          // Clearing disposition publishes complete, flushed bytes. The private
          // staging ACL remains the principal boundary after this point.
          SetPending(handle, false);
          return identity;
        }
      }
    }
  }
}`;
}

function importerDirectoryWorker(windowsHandleFileOpsSource) {
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const crypto = require('node:crypto');
  const childProcess = require('node:child_process');
  const MAX_REQUEST_BYTES = 277 * 1024 * 1024;
  const MAX_HEADER_BYTES = 8 * 1024 * 1024;
  const MAX_ENTRIES = 20000;
  const createdFiles = [];

  const nativeFields = stat => ({
    dev: String(stat.dev),
    ino: String(stat.ino),
    birthtimeNs: String(stat.birthtimeNs),
  });
  const sameNative = (left, right) => left && right && left.dev === right.dev
    && left.ino === right.ino && left.birthtimeNs === right.birthtimeNs;
  const runWindowsFileOps = (action, entries, inputBuffer) => {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const directory = process.cwd();
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -TypeDefinition @'",
      windowsHandleFileOpsSource(),
      "'@",
      '$stdin = [Console]::OpenStandardInput()',
      '$header = New-Object System.IO.MemoryStream',
      'while (($value = $stdin.ReadByte()) -ge 0) { if ($value -eq 10) { break }; $header.WriteByte([byte]$value) }',
      '$request = [System.Text.Encoding]::UTF8.GetString($header.ToArray()) | ConvertFrom-Json',
      '$directory = [System.IO.Path]::GetFullPath($request.directory)',
      '$results = @()',
      '$failure = $null',
      "if ($request.action.StartsWith('write-')) { $entries = $request.files } else { $entries = $request.entries }",
      'foreach ($entry in $entries) {',
      '  try {',
      "    if ($request.action.StartsWith('write-')) {",
      '      $identity = [Qoder.HandleFileOps]::WritePrivate($directory, $entry.name, [long]$entry.size, $stdin)',
      '      $results += @{ name = $entry.name; identity = $identity }',
      '    } else {',
      '      $target = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($directory, $entry.name))',
      '      $removed = [Qoder.HandleFileOps]::DeleteVerified($target, $entry.native.dev, $entry.native.ino, $entry.native.birthtimeNs, [bool]$entry.directory)',
      '      $results += @{ name = $entry.name; removed = $removed }',
      '    }',
      '  } catch { $failure = $_.Exception.Message; break }',
      '}',
      '$response = ConvertTo-Json -Compress -Depth 4 -InputObject @{ results = $results; error = $failure }',
      '[Console]::Out.WriteLine($response)',
    ].join('\n');
    let requestInput;
    if (inputBuffer) {
      const lineEnd = inputBuffer.indexOf(10);
      if (lineEnd < 0) throw Object.assign(new Error('invalid file operation request'), { code: 'INVALID_WORKER_REQUEST' });
      const request = JSON.parse(inputBuffer.subarray(0, lineEnd).toString('utf8'));
      request.directory = directory;
      requestInput = Buffer.concat([
        Buffer.from(JSON.stringify(request) + '\n'),
        inputBuffer.subarray(lineEnd + 1),
      ]);
    } else {
      requestInput = Buffer.from(JSON.stringify({ action, entries, directory }) + '\n');
    }
    // Add-Type may create compiler artifacts relative to the process cwd. Keep
    // them outside the exact-layout staging directory and address it by path.
    const result = childProcess.spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      cwd: os.tmpdir(),
      input: requestInput,
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    let response;
    try { response = JSON.parse(result.stdout); }
    catch { throw Object.assign(new Error('invalid native response'), { code: 'QUARANTINE_NATIVE_FILE_OPERATION_FAILED' }); }
    if (result.error || result.status !== 0 || response.error) {
      let code = 'QUARANTINE_NATIVE_FILE_OPERATION_FAILED';
      if (action === 'write' && /QUARANTINE_WRITE_VERIFY_FAILED/.test(response.error || '')) code = 'QUARANTINE_WRITE_VERIFY_FAILED';
      else if (action === 'write' && /(?:^|\b)EEXIST(?:\b|$)|already exists|0x80070050|0x800700B7/i.test((result.stderr || '') + (response.error || ''))) code = 'EEXIST';
      else if (action === 'write' && /(?:^|\b)ENOSPC(?:\b|$)/.test(response.error || '')) code = 'ENOSPC';
      else if (/RACE_FIXTURE_UNSUPPORTED/.test(response.error || '')) code = 'RACE_FIXTURE_UNSUPPORTED';
      const error = Object.assign(new Error(code), { code });
      if (action === 'write') error.nativeCompleted = response.results || [];
      throw error;
    }
    return response.results;
  };

  const normalizePath = value => process.platform === 'win32' ? value.toLowerCase() : value;
  const validName = value => typeof value === 'string' && Buffer.byteLength(value) <= 255
    && value !== '.' && value !== '..' && !/[\\/\0:]/.test(value);
  const directoryFields = stat => ({
    dev: stat.dev,
    ino: stat.ino,
    mode: stat.mode,
    birthtimeMs: stat.birthtimeMs,
  });
  const fileFields = stat => ({
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    nlink: stat.nlink,
  });
  const matchesNativeAt = (name, expected) => process.platform !== 'win32'
    || !!expected.native && sameNative(nativeFields(fs.lstatSync(name, { bigint: true })), expected.native);
  const matchesDirectory = (stat, expected, name) => stat.isDirectory() && !stat.isSymbolicLink()
    && stat.dev === expected.dev && stat.ino === expected.ino && stat.mode === expected.mode
    && stat.birthtimeMs === expected.birthtimeMs && (!name || matchesNativeAt(name, expected));
  const matchesFile = (stat, expected, name) => stat.isFile() && !stat.isSymbolicLink()
    && stat.dev === expected.dev && stat.ino === expected.ino && stat.size === expected.size
    && stat.mtimeMs === expected.mtimeMs && stat.ctimeMs === expected.ctimeMs
    && stat.nlink === expected.nlink && (!name || matchesNativeAt(name, expected));
  const matchesMovedFile = (stat, expected, name) => stat.isFile() && !stat.isSymbolicLink()
    && stat.dev === expected.dev && stat.ino === expected.ino && stat.size === expected.size
    && stat.mtimeMs === expected.mtimeMs && stat.nlink === expected.nlink && (!name || matchesNativeAt(name, expected));
  const statPath = value => {
    try { return fs.lstatSync(value); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const verifyDirectory = (actual, expected, name) => {
    if (!matchesDirectory(actual, expected, name)
      || normalizePath(path.resolve(name)) !== normalizePath(expected.directory)
      || normalizePath(fs.realpathSync.native(name)) !== normalizePath(expected.realpath)) {
      const error = new Error('directory identity changed');
      error.code = 'QUARANTINE_DIRECTORY_CHANGED';
      throw error;
    }
  };
  const verifyWorkingDirectories = request => {
    let current;
    let parent;
    try {
      current = fs.lstatSync('.');
      parent = fs.lstatSync('..');
      verifyDirectory(current, request.directory, '.');
      verifyDirectory(parent, request.parent, '..');
      if (normalizePath(process.cwd()) !== normalizePath(request.directory.directory)) {
        const error = new Error('working directory path changed');
        error.code = 'QUARANTINE_DIRECTORY_CHANGED';
        throw error;
      }
    } catch (error) {
      if (error.code === 'QUARANTINE_DIRECTORY_CHANGED') throw error;
      const changed = new Error('working directory unavailable');
      changed.code = 'QUARANTINE_DIRECTORY_CHANGED';
      throw changed;
    }
  };
  const verifyChildDirectory = (name, expected) => {
    if (!validName(name)) throw Object.assign(new Error('invalid name'), { code: 'INVALID_WORKER_REQUEST' });
    let before;
    try { before = fs.lstatSync(name); }
    catch { throw Object.assign(new Error('directory unavailable'), { code: 'QUARANTINE_DIRECTORY_CHANGED' }); }
    if (!matchesDirectory(before, expected, name)) throw Object.assign(new Error('directory changed'), { code: 'QUARANTINE_DIRECTORY_CHANGED' });
    const realpath = fs.realpathSync.native(name);
    const after = fs.lstatSync(name);
    if (!matchesDirectory(after, expected, name) || normalizePath(realpath) !== normalizePath(expected.realpath)) {
      throw Object.assign(new Error('directory changed'), { code: 'QUARANTINE_DIRECTORY_CHANGED' });
    }
  };
  const writeAll = (fd, bytes) => {
    let offset = 0;
    while (offset < bytes.length) {
      if (fs.fstatSync(fd).nlink !== 1) {
        throw Object.assign(new Error('payload file has an unexpected hardlink'), { code: 'QUARANTINE_WRITE_VERIFY_FAILED' });
      }
      offset += fs.writeSync(fd, bytes, offset, bytes.length - offset);
    }
  };
  const createFile = (name, bytes) => {
    if (!validName(name) || !Buffer.isBuffer(bytes)) {
      throw Object.assign(new Error('invalid file request'), { code: 'INVALID_WORKER_REQUEST' });
    }
    let fd;
    let identity;
    try {
      fd = fs.openSync(name, 'wx', 0o600);
      identity = { ...fileFields(fs.fstatSync(fd)), native: nativeFields(fs.fstatSync(fd, { bigint: true })) };
      if (identity.nlink !== 1) {
        throw Object.assign(new Error('payload file has an unexpected hardlink'), { code: 'QUARANTINE_WRITE_VERIFY_FAILED' });
      }
      createdFiles.push({ name, identity });
      writeAll(fd, bytes);
      const completed = { ...fileFields(fs.fstatSync(fd)), native: identity.native };
      if (completed.nlink !== 1) {
        throw Object.assign(new Error('payload file has an unexpected hardlink'), { code: 'QUARANTINE_WRITE_VERIFY_FAILED' });
      }
      const current = fs.lstatSync(name);
      if (!matchesFile(current, completed, name)) throw Object.assign(new Error('file identity changed'), { code: 'QUARANTINE_WRITE_VERIFY_FAILED' });
      createdFiles[createdFiles.length - 1].identity = completed;
      fs.closeSync(fd);
      fd = undefined;
      return completed;
    } catch (error) {
      if (fd !== undefined) {
        try {
          const partial = { ...fileFields(fs.fstatSync(fd)), native: identity && identity.native };
          const current = statPath(name);
          if (current && matchesFile(current, partial, name)) {
            const owned = createdFiles.find(entry => entry.name === name);
            if (owned) owned.identity = partial;
            else createdFiles.push({ name, identity: partial });
          }
        } catch {}
        try { fs.closeSync(fd); } catch {}
      }
      throw error;
    }
  };

  const removeOwnedFile = (name, expected) => {
    const current = statPath(name);
    if (!current || !matchesFile(current, expected, name) || current.nlink !== 1) return false;
    if (process.platform === 'win32') {
      if (!expected.native) return false;
      // QODER_LOCK_HANDLE_DELETE_BOUNDARY
      return runWindowsFileOps('remove', [{ name, native: expected.native, directory: false }])[0].removed;
    }
    const detachedName = '.remove-' + crypto.randomUUID();
    if (statPath(detachedName)) return false;
    fs.renameSync(name, detachedName);
    const detached = statPath(detachedName);
    // A same-directory rename can update ctime on POSIX filesystems. Compare
    // the stable object and content fields while still rejecting a substituted
    // inode, changed bytes, or a newly linked file.
    if (!detached || !matchesMovedFile(detached, expected, detachedName) || detached.nlink !== 1) {
      if (!statPath(name) && detached) fs.renameSync(detachedName, name);
      return false;
    }
    fs.unlinkSync(detachedName);
    return true;
  };

  const removeOwnedEmptyDirectory = (name, expected) => {
    const current = statPath(name);
    if (!current || !matchesDirectory(current, expected, name)
      || normalizePath(path.resolve(name)) !== normalizePath(expected.directory)
      || normalizePath(fs.realpathSync.native(name)) !== normalizePath(expected.realpath)) return false;
    if (process.platform === 'win32') {
      if (!expected.native) return false;
      return runWindowsFileOps('remove', [{ name, native: expected.native, directory: true }])[0].removed;
    }
    const detachedName = '.remove-' + crypto.randomUUID();
    if (statPath(detachedName)) return false;
    fs.renameSync(name, detachedName);
    const detached = statPath(detachedName);
    if (!detached || !matchesDirectory(detached, expected, detachedName)
      || fs.readdirSync(detachedName).length !== 0) {
      if (!statPath(name) && detached) fs.renameSync(detachedName, name);
      return false;
    }
    fs.rmdirSync(detachedName);
    return true;
  };

  const protectPrivateDirectory = directoryPath => {
    if (fs.readdirSync('.').length !== 0) {
      throw Object.assign(new Error('private staging directory is not empty'), { code: 'QUARANTINE_DIRECTORY_CHANGED' });
    }
    if (process.platform !== 'win32') {
      fs.chmodSync('.', 0o700);
      if ((fs.statSync('.').mode & 0o777) !== 0o700) {
        throw Object.assign(new Error('private staging mode could not be applied'), { code: 'QUARANTINE_PRIVATE_DIRECTORY_UNAVAILABLE' });
      }
      return;
    }

    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      '$path = [System.IO.Path]::GetFullPath($env:QODER_IMPORT_PRIVATE_DIRECTORY)',
      '$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
      '$acl = New-Object System.Security.AccessControl.DirectorySecurity',
      '$acl.SetAccessRuleProtection($true, $false)',
      '$inheritance = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit',
      '$properties = [System.Security.AccessControl.PropagationFlags]::None',
      "foreach ($sidText in @($currentSid.Value, 'S-1-5-18')) {",
      '  $sid = New-Object System.Security.Principal.SecurityIdentifier($sidText)',
      "  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, [System.Security.AccessControl.FileSystemRights]::FullControl, $inheritance, $properties, [System.Security.AccessControl.AccessControlType]::Allow)",
      '  [void]$acl.AddAccessRule($rule)',
      '}',
      '[System.IO.Directory]::SetAccessControl($path, $acl)',
      '$actual = [System.IO.Directory]::GetAccessControl($path)',
      '$rules = @($actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))',
      'if (-not $actual.AreAccessRulesProtected -or $rules.Count -ne 2) { throw \'private directory ACL verification failed\' }',
      "if (@($rules | Where-Object { $_.IsInherited -or $_.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow -or $_.FileSystemRights -ne [System.Security.AccessControl.FileSystemRights]::FullControl -or $_.InheritanceFlags -ne $inheritance -or $_.PropagationFlags -ne $properties }).Count -ne 0) { throw 'private directory ACL rule mismatch' }",
      '$allowedSids = @($rules | ForEach-Object { $_.IdentityReference.Value } | Sort-Object)',
      '$expectedSids = @($currentSid.Value, \'S-1-5-18\') | Sort-Object',
      'if (($allowedSids -join \',\') -ne ($expectedSids -join \',\')) { throw \'private directory ACL principals mismatch\' }',
      "Write-Output 'PRIVATE_ACL_VERIFIED'",
    ].join('\n');
    const secured = childProcess.spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, QODER_IMPORT_PRIVATE_DIRECTORY: path.resolve(directoryPath) },
    });
    if (secured.error || secured.status !== 0 || !secured.stdout.includes('PRIVATE_ACL_VERIFIED')) {
      throw Object.assign(new Error('private staging ACL could not be verified'), { code: 'QUARANTINE_PRIVATE_DIRECTORY_UNAVAILABLE' });
    }
  };

  try {
    const input = fs.readFileSync(0);
    if (input.length > MAX_REQUEST_BYTES) throw Object.assign(new Error('request too large'), { code: 'INVALID_WORKER_REQUEST' });
    const lineEnd = input.indexOf(10);
    if (lineEnd <= 0 || lineEnd > MAX_HEADER_BYTES) throw Object.assign(new Error('invalid request header'), { code: 'INVALID_WORKER_REQUEST' });
    const request = JSON.parse(input.subarray(0, lineEnd).toString('utf8'));
    if (!request || typeof request !== 'object' || !request.directory || !request.parent) {
      throw Object.assign(new Error('invalid request'), { code: 'INVALID_WORKER_REQUEST' });
    }
    verifyWorkingDirectories(request);

    let result;
    if (request.action === 'mkdir-child' || request.action === 'mkdir-new-child') {
      if (!validName(request.name)) throw Object.assign(new Error('invalid directory name'), { code: 'INVALID_WORKER_REQUEST' });
      if (request.action === 'mkdir-new-child' && statPath(request.name)) {
        throw Object.assign(new Error('directory already exists'), { code: 'EEXIST' });
      }
      fs.mkdirSync(request.name, { mode: 0o700 });
      const created = fs.lstatSync(request.name);
      if (!created.isDirectory() || created.isSymbolicLink()) throw Object.assign(new Error('unsafe directory'), { code: 'UNSAFE_DIRECTORY' });
      const identity = {
        directory: path.resolve(request.directory.directory, request.name),
        realpath: normalizePath(fs.realpathSync.native(request.name)),
        ...directoryFields(created),
        native: nativeFields(fs.lstatSync(request.name, { bigint: true })),
      };
      verifyChildDirectory(request.name, identity);
      verifyWorkingDirectories(request);
      result = { directory: identity };
    } else if (request.action === 'protect-private-directory') {
      protectPrivateDirectory(request.directory.directory);
      verifyWorkingDirectories(request);
      result = { protected: true };
    } else if (request.action === 'lock-create') {
      const identity = createFile(request.name, Buffer.alloc(0));
      verifyWorkingDirectories(request);
      result = { file: { name: request.name, identity } };
    } else if (request.action === 'lock-remove') {
      if (!validName(request.name) || !request.fileIdentity) throw Object.assign(new Error('invalid lock request'), { code: 'INVALID_WORKER_REQUEST' });
      const removed = removeOwnedFile(request.name, request.fileIdentity);
      verifyWorkingDirectories(request);
      result = { removed };
    } else if (request.action === 'write-items' || request.action === 'write-manifest') {
      if (!Array.isArray(request.files) || request.files.length > MAX_ENTRIES) {
        throw Object.assign(new Error('invalid file list'), { code: 'INVALID_WORKER_REQUEST' });
      }
      let offset = lineEnd + 1;
      const names = new Set();
      const nativeWrites = [];
      for (const entry of request.files) {
        if (!entry || !validName(entry.name) || names.has(entry.name)
          || !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_REQUEST_BYTES
          || offset + entry.size > input.length) {
          throw Object.assign(new Error('invalid file entry'), { code: 'INVALID_WORKER_REQUEST' });
        }
        names.add(entry.name);
        const bytes = input.subarray(offset, offset + entry.size);
        if (request.action === 'write-items'
          && (!/^[a-f0-9]{64}$/.test(entry.sha256 || '')
            || crypto.createHash('sha256').update(bytes).digest('hex') !== entry.sha256)) {
          throw Object.assign(new Error('payload digest mismatch'), { code: 'QUARANTINE_WRITE_VERIFY_FAILED' });
        }
        if (process.platform === 'win32') {
          nativeWrites.push({ name: entry.name, size: bytes.length });
        } else {
          createFile(entry.name, bytes);
        }
        offset += entry.size;
        if (request.action === 'write-manifest' && request.files.length !== 1) {
          throw Object.assign(new Error('invalid manifest request'), { code: 'INVALID_WORKER_REQUEST' });
        }
      }
      if (offset !== input.length || (request.action === 'write-manifest' && request.files.length !== 1)) {
        throw Object.assign(new Error('invalid file payload'), { code: 'INVALID_WORKER_REQUEST' });
      }
      if (process.platform === 'win32' && nativeWrites.length) {
        let written;
        try { written = runWindowsFileOps('write', nativeWrites, input); }
        catch (error) {
          for (const entry of error.nativeCompleted || []) {
            const [dev, ino, birthtimeNs] = entry.identity.split('|');
            const native = { dev, ino, birthtimeNs };
            const observed = fs.lstatSync(entry.name, { bigint: true });
            if (observed.isFile() && !observed.isSymbolicLink() && sameNative(nativeFields(observed), native)) {
              createdFiles.push({ name: entry.name, identity: { ...fileFields(fs.lstatSync(entry.name)), native } });
            }
          }
          throw error;
        }
        for (const entry of written) {
          const [dev, ino, birthtimeNs] = entry.identity.split('|');
          const native = { dev, ino, birthtimeNs };
          const observed = fs.lstatSync(entry.name, { bigint: true });
          if (!observed.isFile() || observed.isSymbolicLink() || !sameNative(nativeFields(observed), native)) {
            throw Object.assign(new Error('written file changed'), { code: 'QUARANTINE_WRITE_VERIFY_FAILED' });
          }
          createdFiles.push({ name: entry.name, identity: { ...fileFields(fs.lstatSync(entry.name)), native } });
        }
      }
      verifyWorkingDirectories(request);
      result = { files: createdFiles };
    } else if (request.action === 'remove-files') {
      if (!Array.isArray(request.files) || request.files.length > MAX_ENTRIES) {
        throw Object.assign(new Error('invalid cleanup list'), { code: 'INVALID_WORKER_REQUEST' });
      }
      const removed = [];
      const preserved = [];
      for (const entry of request.files) {
        if (!entry || !validName(entry.name) || !entry.identity) {
          throw Object.assign(new Error('invalid cleanup entry'), { code: 'INVALID_WORKER_REQUEST' });
        }
        try {
          verifyWorkingDirectories(request);
          if (removeOwnedFile(entry.name, entry.identity)) removed.push(entry.name);
          else preserved.push(entry.name);
        } catch {
          preserved.push(entry.name);
        }
      }
      verifyWorkingDirectories(request);
      result = { removed, preserved };
    } else if (request.action === 'rmdir-child') {
      if (!validName(request.name) || !request.directoryIdentity) throw Object.assign(new Error('invalid cleanup request'), { code: 'INVALID_WORKER_REQUEST' });
      result = { removed: removeOwnedEmptyDirectory(request.name, request.directoryIdentity) };
      verifyWorkingDirectories(request);
    } else if (request.action === 'publish') {
      if (!validName(request.name) || !validName(request.finalName) || !request.directoryIdentity) {
        throw Object.assign(new Error('invalid publish request'), { code: 'INVALID_WORKER_REQUEST' });
      }
      verifyChildDirectory(request.name, request.directoryIdentity);
      if (statPath(request.finalName)) throw Object.assign(new Error('batch already exists'), { code: 'EEXIST' });
      fs.renameSync(request.name, request.finalName);
      const published = fs.lstatSync(request.finalName);
      if (!matchesDirectory(published, request.directoryIdentity, request.finalName)) {
        throw Object.assign(new Error('published directory changed'), { code: 'QUARANTINE_DIRECTORY_CHANGED' });
      }
      verifyWorkingDirectories(request);
      result = { directory: request.directoryIdentity };
    } else throw Object.assign(new Error('unknown action'), { code: 'INVALID_WORKER_REQUEST' });

    process.stdout.write(JSON.stringify({ ok: true, ...result }));
  } catch (error) {
    process.stdout.write(JSON.stringify({
      ok: false,
      code: typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'WORKER_FAILED',
      createdFiles,
    }));
  }
}

function encodeWorkerRequest(request, byteParts = []) {
  const header = Buffer.from(JSON.stringify(request) + '\n');
  const size = byteParts.reduce((total, bytes) => total + bytes.length, header.length);
  if (size > MAX_WORKER_REQUEST_BYTES) throw codedError('QUARANTINE_WRITE_LIMIT_EXCEEDED');
  return Buffer.concat([header, ...byteParts], size);
}

function runImporterDirectoryWorker(directory, parent, request, byteParts = []) {
  if (!sameDirectoryIdentity(directory, directory.directory)
    || !sameDirectoryIdentity(parent, parent.directory)) throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  const input = encodeWorkerRequest({ ...request, directory, parent }, byteParts);
  const workerSource = '(' + importerDirectoryWorker.toString() + ')(' + windowsHandleFileOpsSource.toString() + ')';
  const result = childProcess.spawnSync(process.execPath, ['-e', workerSource], {
    cwd: directory.directory,
    input,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout: 5 * 60 * 1000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0 && !result.stdout) {
    const code = result.error && result.error.code === 'ETIMEDOUT' ? 'QUARANTINE_WORKER_TIMEOUT' : 'QUARANTINE_WORKER_FAILED';
    throw codedError(code);
  }
  let response;
  try { response = JSON.parse(result.stdout); }
  catch { throw codedError('QUARANTINE_WORKER_FAILED'); }
  return response;
}

function requireWorkerSuccess(response) {
  if (!response || response.ok !== true) throw codedError(response && response.code || 'QUARANTINE_WORKER_FAILED');
  return response;
}

function sameFileIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function directoryIdentity(directory) {
  let stat;
  try { stat = fs.lstatSync(directory); }
  catch { throw codedError('DIRECTORY_UNAVAILABLE'); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw codedError('UNSAFE_DIRECTORY');
  let realpath;
  try { realpath = fs.realpathSync.native(directory); }
  catch { throw codedError('DIRECTORY_UNAVAILABLE'); }
  return {
    directory: path.resolve(directory),
    realpath: process.platform === 'win32' ? realpath.toLowerCase() : realpath,
    dev: stat.dev,
    ino: stat.ino,
    mode: stat.mode,
    birthtimeMs: stat.birthtimeMs,
    native: (() => {
      const exact = fs.lstatSync(directory, { bigint: true });
      return { dev: String(exact.dev), ino: String(exact.ino), birthtimeNs: String(exact.birthtimeNs) };
    })(),
  };
}

function sameDirectoryIdentity(expected, directory) {
  let actual;
  try { actual = directoryIdentity(directory); }
  catch { return false; }
  return actual.directory === expected.directory
    && actual.realpath === expected.realpath
    && actual.dev === expected.dev
    && actual.ino === expected.ino
    && actual.mode === expected.mode
    && actual.birthtimeMs === expected.birthtimeMs;
}

function captureDirectoryChain(...directories) {
  return directories.map(directoryIdentity);
}

function assertDirectoryChain(chain) {
  if (!Array.isArray(chain) || !chain.length || chain.some(entry => !sameDirectoryIdentity(entry, entry.directory))) {
    throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  }
}

function assertDirectoryPrefix(chain, count) {
  if (!Array.isArray(chain) || count < 1 || chain.length < count
    || chain.slice(0, count).some(entry => !sameDirectoryIdentity(entry, entry.directory))) {
    throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  }
}

function readStableFile(file, maxBytes) {
  let fd;
  try {
    let before;
    try { before = fs.lstatSync(file); }
    catch (error) { throw codedError(error.code === 'ENOENT' ? 'FILE_NOT_FOUND' : 'FILE_UNAVAILABLE'); }
    if (!before.isFile() || before.isSymbolicLink()) throw codedError('UNSAFE_FILE');
    if (before.size > maxBytes) throw codedError('FILE_TOO_LARGE');
    try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); }
    catch { throw codedError('FILE_UNAVAILABLE'); }
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || !sameFileIdentity(before, opened)) throw codedError('FILE_CHANGED');
    if (opened.size > maxBytes) throw codedError('FILE_TOO_LARGE');
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw codedError('FILE_CHANGED');
      offset += count;
    }
    if (!sameFileIdentity(opened, fs.fstatSync(fd))) throw codedError('FILE_CHANGED');
    return bytes;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function verifyStableFileHash(file, expectedHash, expectedSize, maxBytes) {
  let fd;
  try {
    let before;
    try { before = fs.lstatSync(file); }
    catch { throw codedError('FILE_NOT_FOUND'); }
    if (!before.isFile() || before.isSymbolicLink()) throw codedError('UNSAFE_FILE');
    if (before.size > maxBytes || before.size !== expectedSize) throw codedError('FILE_CHANGED');
    try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); }
    catch { throw codedError('FILE_UNAVAILABLE'); }
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || !sameFileIdentity(before, opened)) throw codedError('FILE_CHANGED');
    const digest = crypto.createHash('sha256');
    const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, Math.max(1, opened.size)));
    let offset = 0;
    while (offset < opened.size) {
      const count = fs.readSync(fd, chunk, 0, Math.min(chunk.length, opened.size - offset), offset);
      if (!count) throw codedError('FILE_CHANGED');
      digest.update(chunk.subarray(0, count));
      offset += count;
    }
    if (!sameFileIdentity(opened, fs.fstatSync(fd)) || digest.digest('hex') !== expectedHash) {
      throw codedError('FILE_CHANGED');
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function sourceDigest(file) {
  let resolved;
  try { resolved = fs.realpathSync(file); }
  catch { throw codedError('SOURCE_UNAVAILABLE'); }
  if (process.platform === 'win32') resolved = resolved.toLowerCase();
  return hash(resolved);
}

function scannerVersion() {
  const scannerFile = require.resolve('./memory-risk.cjs');
  return 'memory-risk@sha256:' + hash(readStableFile(scannerFile, MAX_SCAN_BYTES * 4));
}

function archivePlan(file, archiveBytes) {
  let entries;
  try { entries = archiveEntries(file, archiveBytes); }
  catch { throw codedError('ARCHIVE_INVALID'); }
  if (!entries) throw codedError('ARCHIVE_UNSUPPORTED');
  const indexes = entries.filter(entry => entry.name === 'MEMORY.md'
    || /^qoder-memory-export-[^/]+\/MEMORY\.md$/.test(entry.name));
  if (indexes.length !== 1) throw codedError('ARCHIVE_MEMORY_INDEX_INVALID');
  const prefix = indexes[0].name.slice(0, -'MEMORY.md'.length);
  const plan = entries.filter(entry => entry.name.startsWith(prefix))
    .map(entry => ({ ...entry, name: entry.name.slice(prefix.length) }))
    .filter(entry => /^[^/]+\.md$/u.test(entry.name) && entry.name !== 'CREDENTIALS-TEMPLATE.md')
    .map(entry => ({ ...entry, itemSha256: hash(entry.data) }));
  if (!plan.some(entry => entry.name === 'MEMORY.md')) throw codedError('ARCHIVE_MEMORY_INDEX_INVALID');
  const seenNames = new Set();
  const seenHashes = new Set();
  for (const entry of plan) {
    if (seenNames.has(entry.name)) throw codedError('ARCHIVE_DUPLICATE_ENTRY');
    if (seenHashes.has(entry.itemSha256)) throw codedError('ARCHIVE_DUPLICATE_CONTENT');
    seenNames.add(entry.name);
    seenHashes.add(entry.itemSha256);
  }
  return plan;
}

function scanEntry(entry) {
  if (entry.data.length > MAX_SCAN_BYTES) return { complete: false };
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(entry.data); }
  catch { return { complete: false }; }
  try {
    const result = scanMemoryText(text);
    return { complete: result.scanComplete === true };
  } catch {
    return { complete: false };
  }
}

function receipt(manifest, preview) {
  return {
    sourceSha256: manifest.sourceSha256,
    archiveSha256: manifest.archiveSha256,
    items: manifest.entries.map(entry => ({
      itemSha256: entry.itemSha256,
      scannerVersion: entry.scannerVersion,
      reviewStatus: preview ? 'preview-only' : entry.status === 'promoted' ? 'historical-promoted-unverified' : 'pending-review',
    })),
  };
}

function assertDirectory(directory) {
  let stat;
  try { stat = fs.lstatSync(directory); }
  catch { throw codedError('DIRECTORY_UNAVAILABLE'); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw codedError('UNSAFE_DIRECTORY');
}

function workerParentIdentity(directory) {
  return directoryIdentity(path.dirname(directory.directory));
}

function ensureChildDirectory(parent, name, errorCode = 'QUARANTINE_DIRECTORY_UNAVAILABLE', requireNew = false) {
  const target = path.join(parent.directory, name);
  let observed;
  try { observed = fs.lstatSync(target); }
  catch (error) {
    if (error.code !== 'ENOENT') throw codedError(errorCode);
    const grandparent = workerParentIdentity(parent);
    let created;
    try {
      created = requireWorkerSuccess(runImporterDirectoryWorker(parent, grandparent, {
        action: requireNew ? 'mkdir-new-child' : 'mkdir-child',
        name,
      })).directory;
    } catch (createError) {
      if (requireNew && createError.code === 'EEXIST') throw codedError('QUARANTINE_DIRECTORY_CHANGED');
      if (createError.code !== 'EEXIST') {
        if (createError.code === 'QUARANTINE_DIRECTORY_CHANGED') throw createError;
        throw codedError(errorCode);
      }
      try { observed = fs.lstatSync(target); }
      catch { throw codedError(errorCode); }
    }
    if (created) {
      let actual;
      try { actual = directoryIdentity(target); }
      catch { throw codedError('QUARANTINE_DIRECTORY_CHANGED'); }
      if (!sameDirectoryStat(fs.lstatSync(target), created) || actual.realpath !== created.realpath
        || actual.dev !== created.dev || actual.ino !== created.ino
        || actual.mode !== created.mode || actual.birthtimeMs !== created.birthtimeMs) {
        throw codedError('QUARANTINE_DIRECTORY_CHANGED');
      }
      return actual;
    }
  }
  if (requireNew && observed) throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  if (!observed || !observed.isDirectory() || observed.isSymbolicLink()) throw codedError('UNSAFE_DIRECTORY');
  let actual;
  try { actual = directoryIdentity(target); }
  catch { throw codedError('UNSAFE_DIRECTORY'); }
  if (!sameDirectoryStat(observed, actual)) throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  return actual;
}

function ensureClientRoot(root) {
  const resolved = path.resolve(root);
  let current = resolved;
  const missing = [];
  let rootStat;
  try { rootStat = fs.lstatSync(resolved); }
  catch (error) {
    if (error.code !== 'ENOENT') throw codedError('CLIENT_ROOT_UNAVAILABLE');
  }
  if (rootStat) {
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw codedError('UNSAFE_DIRECTORY');
    try { return directoryIdentity(resolved).directory; }
    catch { throw codedError('CLIENT_ROOT_UNAVAILABLE'); }
  }
  while (!rootStat) {
    const parent = path.dirname(current);
    if (parent === current) throw codedError('CLIENT_ROOT_UNAVAILABLE');
    missing.unshift(path.basename(current));
    current = parent;
    try { rootStat = fs.statSync(current); }
    catch (error) {
      if (error.code !== 'ENOENT') throw codedError('CLIENT_ROOT_UNAVAILABLE');
    }
  }
  if (!rootStat.isDirectory()) throw codedError('CLIENT_ROOT_UNAVAILABLE');
  let physicalParent;
  try { physicalParent = directoryIdentity(fs.realpathSync.native(current)); }
  catch { throw codedError('CLIENT_ROOT_UNAVAILABLE'); }
  for (const name of missing) {
    try { physicalParent = ensureChildDirectory(physicalParent, name, 'CLIENT_ROOT_UNAVAILABLE'); }
    catch (error) {
      if (['UNSAFE_DIRECTORY', 'QUARANTINE_DIRECTORY_CHANGED'].includes(error.code)) throw error;
      throw codedError('CLIENT_ROOT_UNAVAILABLE');
    }
  }
  return physicalParent.directory;
}

function quarantineRoot(root, create = false) {
  const quarantine = path.join(root, QUARANTINE_DIRECTORY);
  if (!create) {
    assertDirectory(quarantine);
    return quarantine;
  }
  const rootIdentity = directoryIdentity(root);
  return ensureChildDirectory(rootIdentity, QUARANTINE_DIRECTORY).directory;
}

function sameDirectoryStat(stat, identity) {
  return stat.isDirectory() && !stat.isSymbolicLink()
    && stat.dev === identity.dev
    && stat.ino === identity.ino
    && stat.mode === identity.mode
    && stat.birthtimeMs === identity.birthtimeMs;
}

function captureChildDirectory(parentChain, directory, observedStat) {
  const identity = directoryIdentity(directory);
  if (!sameDirectoryStat(observedStat, identity)) throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  const chain = [...parentChain, identity];
  assertDirectoryChain(chain);
  return chain;
}

function findLegacyImports(quarantine, directoryChain) {
  const imports = path.join(quarantine, IMPORTS_DIRECTORY);
  let stat;
  try { stat = fs.lstatSync(imports); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE');
  }
  const chain = captureChildDirectory(directoryChain, imports, stat);
  return { directory: imports, chain };
}

function readManifest(batchDirectory) {
  const file = path.join(batchDirectory, 'manifest.json');
  let bytes;
  try { bytes = readStableFile(file, MAX_MANIFEST_BYTES); }
  catch { throw codedError('QUARANTINE_MANIFEST_UNAVAILABLE'); }
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw codedError('QUARANTINE_MANIFEST_INVALID'); }
  if (!manifest || manifest.schema !== 1 || !/^[a-f0-9]{64}$/.test(manifest.sourceSha256 || '')
      || !/^[a-f0-9]{64}$/.test(manifest.archiveSha256 || '') || !Array.isArray(manifest.entries)
      || manifest.entries.length > MAX_MANIFEST_ENTRIES) throw codedError('QUARANTINE_MANIFEST_INVALID');
  const seen = new Set();
  for (const entry of manifest.entries) {
    if (!entry || !/^[a-f0-9]{64}$/.test(entry.itemSha256 || '')
        || typeof entry.scannerVersion !== 'string' || typeof entry.scanComplete !== 'boolean'
        || !['pending-review', 'promotion-in-progress', 'promoted'].includes(entry.status)
        || seen.has(entry.itemSha256)) throw codedError('QUARANTINE_MANIFEST_INVALID');
    seen.add(entry.itemSha256);
  }
  return manifest;
}

function itemFile(batchDirectory, itemSha256) {
  return path.join(batchDirectory, 'items', itemSha256 + '.bin');
}

function verifyBatch(batchDirectory, expected) {
  assertDirectory(batchDirectory);
  let batchEntries;
  try { batchEntries = fs.readdirSync(batchDirectory, { withFileTypes: true }); }
  catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
  if (batchEntries.length !== 2 || batchEntries.some(entry =>
    (entry.name === 'manifest.json' && (!entry.isFile() || entry.isSymbolicLink()))
    || (entry.name === 'items' && (!entry.isDirectory() || entry.isSymbolicLink()))
    || !['manifest.json', 'items'].includes(entry.name))) {
    throw codedError('QUARANTINE_BATCH_MISMATCH');
  }
  const manifest = readManifest(batchDirectory);
  if (manifest.sourceSha256 !== expected.sourceSha256 || manifest.archiveSha256 !== expected.archiveSha256) {
    throw codedError('SOURCE_CHANGED');
  }
  const expectedItems = [...expected.itemHashes].sort();
  const actualItems = manifest.entries.map(entry => entry.itemSha256).sort();
  if (JSON.stringify(actualItems) !== JSON.stringify(expectedItems)) throw codedError('QUARANTINE_BATCH_MISMATCH');
  const itemsDirectory = path.join(batchDirectory, 'items');
  assertDirectory(itemsDirectory);
  const expectedNames = new Set(manifest.entries.map(entry => entry.itemSha256 + '.bin'));
  let actualNames;
  try { actualNames = fs.readdirSync(itemsDirectory, { withFileTypes: true }); }
  catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
  if (actualNames.length !== expectedNames.size || actualNames.some(entry => !entry.isFile() || entry.isSymbolicLink() || !expectedNames.has(entry.name))) {
    throw codedError('QUARANTINE_BATCH_MISMATCH');
  }
  for (const entry of manifest.entries) {
    let stat;
    try { stat = fs.lstatSync(itemFile(batchDirectory, entry.itemSha256)); }
    catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
    try { verifyStableFileHash(itemFile(batchDirectory, entry.itemSha256), entry.itemSha256, stat.size, MAX_ARCHIVE_BYTES); }
    catch (error) {
      if (error && error.code === 'FILE_CHANGED') throw codedError('QUARANTINE_ITEM_CHANGED');
      throw codedError('QUARANTINE_ITEM_UNAVAILABLE');
    }
  }
  return manifest;
}

function assertBatchUnlocked(batchDirectory, directoryChain) {
  assertDirectoryChain(directoryChain);
  let lock;
  try { lock = fs.lstatSync(path.join(batchDirectory, 'operation.lock')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
  }
  assertDirectoryChain(directoryChain);
  if (lock) throw codedError('QUARANTINE_BUSY');
}

function verifyExistingBatch(batchDirectory, expected, parentChain, observedStat) {
  const batchChain = captureChildDirectory(parentChain, batchDirectory, observedStat);
  const itemsDirectory = path.join(batchDirectory, 'items');
  let itemsStat;
  try { itemsStat = fs.lstatSync(itemsDirectory); }
  catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
  const batchContentsChain = captureChildDirectory(batchChain, itemsDirectory, itemsStat);
  assertBatchUnlocked(batchDirectory, batchContentsChain);
  const manifest = verifyBatch(batchDirectory, expected);
  assertBatchUnlocked(batchDirectory, batchContentsChain);
  return manifest;
}

function acquireImportLock(root) {
  let key = path.resolve(root);
  let current = key;
  const missingParts = [];
  for (;;) {
    try {
      key = path.resolve(fs.realpathSync(current), ...missingParts.slice().reverse());
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
      const parent = path.dirname(current);
      if (parent === current) break;
      missingParts.push(path.basename(current));
      current = parent;
    }
  }
  if (process.platform === 'win32') key = key.toLowerCase();
  let lock;
  try { lock = acquireKeyedStoreLock(key); }
  catch { throw codedError('QUARANTINE_LOCK_UNAVAILABLE'); }
  if (!lock) throw codedError('QUARANTINE_BUSY');
  return lock.release;
}

function assertLegacyQuarantineLockAbsent(quarantine, directoryChain) {
  assertDirectoryChain(directoryChain);
  try {
    fs.lstatSync(path.join(quarantine, 'operation.lock'));
    throw codedError('QUARANTINE_BUSY');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  assertDirectoryChain(directoryChain);
}

function writeWorkerFiles(directory, parent, action, files) {
  const createdFiles = [];
  let group = [];
  let groupBytes = 0;
  const writeGroup = () => {
    if (!group.length) return;
    const requestFiles = group.map(file => ({
      name: file.name,
      size: file.data.length,
      ...(file.sha256 ? { sha256: file.sha256 } : {}),
    }));
    let response;
    try {
      response = runImporterDirectoryWorker(directory, parent, {
        action,
        files: requestFiles,
      }, group.map(file => file.data));
    } catch (error) {
      error.workerCreatedFiles = [...createdFiles];
      throw error;
    }
    const justCreated = response && (response.createdFiles || response.files) || [];
    createdFiles.push(...justCreated);
    if (!response || response.ok !== true) {
      const error = codedError(response && response.code || 'QUARANTINE_WORKER_FAILED');
      error.workerCreatedFiles = [...createdFiles];
      throw error;
    }
    group = [];
    groupBytes = 0;
  };

  for (const file of files) {
    if (group.length && groupBytes + file.data.length > MAX_WORKER_GROUP_BYTES) writeGroup();
    group.push(file);
    groupBytes += file.data.length;
    if (groupBytes > MAX_WORKER_GROUP_BYTES) writeGroup();
  }
  writeGroup();
  return createdFiles;
}

function cleanupStagedBatch(quarantineIdentity, rootIdentity, stageName, stageIdentity, itemsIdentity, createdFiles) {
  if (!stageIdentity) return;
  if (itemsIdentity) {
    const payloads = createdFiles.filter(file => file.name !== 'manifest.json');
    if (payloads.length) {
      try {
        runImporterDirectoryWorker(itemsIdentity, stageIdentity, {
          action: 'remove-files',
          files: payloads,
        });
      } catch {}
    }
    try {
      runImporterDirectoryWorker(stageIdentity, quarantineIdentity, {
        action: 'rmdir-child',
        name: 'items',
        directoryIdentity: itemsIdentity,
      });
    } catch {}
  }
  const manifest = createdFiles.find(file => file.name === 'manifest.json');
  if (manifest) {
    try {
      runImporterDirectoryWorker(stageIdentity, quarantineIdentity, {
        action: 'remove-files',
        files: [manifest],
      });
    } catch {}
  }
  try {
    runImporterDirectoryWorker(quarantineIdentity, rootIdentity, {
      action: 'rmdir-child',
      name: stageName,
      directoryIdentity: stageIdentity,
    });
  } catch {}
}

function stageBatch(root, expected, items, version, quarantine, directoryChain) {
  if (!quarantine) quarantine = quarantineRoot(root, true);
  if (!directoryChain) directoryChain = captureDirectoryChain(root, quarantine);
  const assertStableDirectories = () => assertDirectoryChain(directoryChain);
  assertStableDirectories();
  const finalDirectory = path.join(quarantine, expected.archiveSha256);
  let existing;
  try { existing = fs.lstatSync(finalDirectory); }
  catch (error) { if (error.code !== 'ENOENT') throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE'); }
  assertStableDirectories();
  if (existing) return verifyExistingBatch(finalDirectory, expected, directoryChain, existing);

  const legacyImports = findLegacyImports(quarantine, directoryChain);
  if (legacyImports) {
    const legacyDirectory = path.join(legacyImports.directory, expected.archiveSha256);
    assertDirectoryChain(legacyImports.chain);
    let legacyExisting;
    try { legacyExisting = fs.lstatSync(legacyDirectory); }
    catch (error) {
      if (error.code !== 'ENOENT') throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE');
    }
    assertDirectoryChain(legacyImports.chain);
    if (legacyExisting) return verifyExistingBatch(legacyDirectory, expected, legacyImports.chain, legacyExisting);
  }

  const quarantineIdentity = directoryChain[directoryChain.length - 1];
  const rootIdentity = directoryChain[directoryChain.length - 2];
  const stageName = '.stage-' + crypto.randomUUID();
  let stageIdentity;
  let itemsIdentity;
  let createdFiles = [];
  let published = false;
  try {
    stageIdentity = ensureChildDirectory(quarantineIdentity, stageName, 'QUARANTINE_DIRECTORY_UNAVAILABLE', true);
    requireWorkerSuccess(runImporterDirectoryWorker(stageIdentity, quarantineIdentity, {
      action: 'protect-private-directory',
    }));
    itemsIdentity = ensureChildDirectory(stageIdentity, 'items');
    createdFiles = writeWorkerFiles(itemsIdentity, stageIdentity, 'write-items', items.map(entry => ({
      name: entry.itemSha256 + '.bin',
      sha256: entry.itemSha256,
      data: entry.data,
    })));
    const manifest = {
      schema: 1,
      sourceSha256: expected.sourceSha256,
      archiveSha256: expected.archiveSha256,
      entries: items.map(entry => ({
        itemSha256: entry.itemSha256,
        scannerVersion: version,
        scanComplete: entry.scan.complete,
        status: 'pending-review',
      })),
    };
    const manifestBytes = Buffer.from(JSON.stringify(manifest) + '\n');
    if (manifestBytes.length > MAX_MANIFEST_BYTES) throw codedError('QUARANTINE_MANIFEST_TOO_LARGE');
    try {
      createdFiles.push(...writeWorkerFiles(stageIdentity, quarantineIdentity, 'write-manifest', [{
        name: 'manifest.json',
        data: manifestBytes,
      }]));
    } catch (error) {
      createdFiles.push(...(error.workerCreatedFiles || []));
      throw error;
    }
    assertStableDirectories();
    try {
      requireWorkerSuccess(runImporterDirectoryWorker(quarantineIdentity, rootIdentity, {
        action: 'publish',
        name: stageName,
        finalName: expected.archiveSha256,
        directoryIdentity: stageIdentity,
      }));
      published = true;
      assertStableDirectories();
      const finalStat = fs.lstatSync(finalDirectory);
      const batchChain = captureChildDirectory(directoryChain, finalDirectory, finalStat);
      const itemsPath = path.join(finalDirectory, 'items');
      const itemsStat = fs.lstatSync(itemsPath);
      captureChildDirectory(batchChain, itemsPath, itemsStat);
      assertDirectoryChain(batchChain);
      return verifyBatch(finalDirectory, expected);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      let winner;
      try { winner = fs.lstatSync(finalDirectory); }
      catch { throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE'); }
      assertStableDirectories();
      return verifyExistingBatch(finalDirectory, expected, directoryChain, winner);
    }
  } catch (error) {
    createdFiles.push(...(error.workerCreatedFiles || []));
    throw error;
  } finally {
    if (!published) cleanupStagedBatch(quarantineIdentity, rootIdentity, stageName, stageIdentity, itemsIdentity, createdFiles);
  }
}

function importMemory(file, root, apply = false) {
  const resolvedFile = path.resolve(file);
  const resolvedRoot = path.resolve(root);
  const releaseParse = acquireImportLock(resolvedRoot);
  try {
    const archiveBytes = readStableFile(resolvedFile, MAX_ARCHIVE_BYTES);
    const plan = archivePlan(resolvedFile, archiveBytes);
    const archiveSha256 = hash(archiveBytes);
    const expected = {
      sourceSha256: sourceDigest(resolvedFile),
      archiveSha256,
      itemHashes: plan.map(entry => entry.itemSha256),
    };
    const version = scannerVersion();
    const scanned = plan.map(entry => ({ ...entry, scan: scanEntry(entry) }));
    let manifest = {
      schema: 1,
      sourceSha256: expected.sourceSha256,
      archiveSha256,
      entries: scanned.map(entry => ({
        itemSha256: entry.itemSha256,
        scannerVersion: version,
        status: 'pending-review',
      })),
    };
    if (apply) {
      const clientRoot = ensureClientRoot(resolvedRoot);
      const quarantine = quarantineRoot(clientRoot, true);
      const directoryChain = captureDirectoryChain(clientRoot, quarantine);
      assertLegacyQuarantineLockAbsent(quarantine, directoryChain);
      assertDirectoryChain(directoryChain);
      manifest = stageBatch(clientRoot, expected, scanned, version, quarantine, directoryChain);
    }
    return receipt(manifest, !apply);
  } finally {
    releaseParse();
  }
}

// Keep the legacy API callable so old clients receive a stable rejection. The
// caller already knows each digest from preview; it cannot attest to a review.
function promoteMemory() {
  throw codedError('AUTOMATIC_PROMOTION_DISABLED');
}

function parseCli(argv) {
  const args = [...argv];
  const file = args.shift();
  if (file === 'promote') promoteMemory();
  if (!file) throw codedError('ARCHIVE_REQUIRED');
  let root;
  let apply = false;
  while (args.length) {
    const flag = args.shift();
    if (flag === '--client-root') {
      const value = args.shift();
      if (!value || !value.trim() || value.startsWith('--')) throw codedError('INVALID_ARGUMENT');
      root = path.resolve(value);
    } else if (flag === '--apply') apply = true;
    else if (flag !== '--allow-risk') throw codedError('INVALID_ARGUMENT');
  }
  return { file: path.resolve(file), root: root || clientRoot(), apply };
}

if (require.main === module) {
  try {
    const input = parseCli(process.argv.slice(2));
    const result = importMemory(input.file, input.root, input.apply);
    console.log(JSON.stringify(result));
  } catch (error) {
    const code = error && typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
      ? error.code
      : 'IMPORT_IO_OR_ARCHIVE_ERROR';
    console.error('IMPORT_FAILED: ' + code);
    process.exitCode = 2;
  }
}

module.exports = { importMemory, promoteMemory, scannerVersion, MAX_MANIFEST_BYTES, MAX_MANIFEST_ENTRIES, windowsHandleFileOpsSource, acquireImportLock };
