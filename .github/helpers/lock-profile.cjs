'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Only use this on a freshly created test profile.
function secureLockProfile(directory) {
  if (process.platform !== 'win32') {
    fs.chmodSync(directory, 0o700);
    return;
  }
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$path = [IO.Path]::GetFullPath($env:QODER_TEST_LOCK_PROFILE)
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$adminsSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
# On a Modify-only TEMP, setting even the same owner would require WRITE_OWNER.
if ([IO.Directory]::GetAccessControl($path).GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $currentSid.Value) {
  $acl.SetOwner($currentSid)
}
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
[IO.Directory]::SetAccessControl($path, $acl)
$actual = [IO.Directory]::GetAccessControl($path)
$rules = @($actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
$expected = @($currentSid.Value, $systemSid.Value, $adminsSid.Value) | Sort-Object
$principals = @($rules | ForEach-Object { $_.IdentityReference.Value } | Sort-Object)
if (-not $actual.AreAccessRulesProtected -or
    $actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $currentSid.Value -or
    ($principals -join ',') -ne ($expected -join ',')) { throw 'LOCK_PROFILE_ACL_INVALID' }
foreach ($rule in $rules) {
  if ($rule.IsInherited -or $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or
      $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
      $rule.InheritanceFlags -ne $inheritance -or $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) {
    throw 'LOCK_PROFILE_RIGHTS_INVALID'
  }
}
`;
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  const secured = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', timeout: 60000, windowsHide: true,
    env: { ...process.env, QODER_TEST_LOCK_PROFILE: directory },
  });
  assert.equal(secured.status, 0, secured.stderr || secured.error?.message);
}

module.exports = { secureLockProfile };
