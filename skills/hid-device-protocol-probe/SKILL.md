---
name: hid-device-protocol-probe
description: "Windows 上诊断 USB HID 收发通路：按 collection 的 UsagePage、Usage 与报告长度定位命令通道，区分设备离线、探针错误与客户端接收问题。用于 HID 协议枚举、手柄 HID 探针、2.4G 接收器同步转圈、err=123/87/995。分享包只提供流程说明，不含本机 HID 探针脚本。触发词：HID 探针、HID 收发、HID 协议、手柄 HID、接收器 HID。"
---

# HID Device Protocol Probe

## Overview

When a separately sourced, reviewed helper is available, use it to measure the HID send/receive chain against the device. A vendor client's vague "syncing forever" symptom alone does not identify whether the channel, device, probe, or client receive path is responsible.

Windows only (`hid.dll`, `setupapi.dll`, `kernel32.dll`, `winmm.dll`). PowerShell 5.1, run from any shell.

## Packaged execution boundary

This share package contains the diagnostic guidance only. It does not contain `hid-enum.ps1`, `joy-check.ps1`, or `hid-rw-probe.ps1`. The paths below are expected interfaces for separately sourced local helpers, not commands installed by this package. Before running one, confirm its source, version, contents, and hash. If no reviewed helper is available, use only the read-only process/PnP evidence already available and report the HID round trip as unavailable; do not claim a device or client receive-path result.

## When to use

- A controller / dongle / peripheral configuration app is stuck on a sync mask with no error and no timeout.
- P-Invoke against HID produces results that look like "the device is broken": `CreateFile` err=123 on every enumerated path, product string coming back one character long, `ReadFile`/`WriteFile` err=87, `HidD_SetOutputReport` err=31, or a probe that simply never returns.
- `joyGetNumDevs()` says 16 but no slot looks active - decide whether nothing is attached or the probe is lying.
- Need to know whether a vendor channel (UsagePage `0xFF00`-`0xFFFF`, or bare `0xFF`) exists on a given device instance, and its real report lengths.

Not for: device disabled / driver missing (read `Win32_PnPEntity` `Status` and `ConfigManagerErrorCode` first), BLE GATT, UWP `Windows.Devices.HumanInterfaceDevice`, or raw USB descriptor dumps - different layer.

## Rules of engagement

1. **Send only read-only queries.** Reuse a request the client itself sends periodically (read firmware version, read status). Never send config-write, profile-upload or firmware-update frames from a probe - there is no rollback.
2. **Keep `.ps1` bodies ASCII.** PowerShell 5.1 decodes BOM-less files as the ANSI codepage, so Chinese literals get destroyed and the failure looks like a quoting bug. Comments and labels in ASCII, prose in this file.
3. **Never call a synchronous HID API on the main thread.** See Step 3 - this is what turns a probe into a hung process.
4. Do not read concurrent traffic as packet loss. HID allows multiple readers, so while a vendor client runs your probe also sees the client's polls, and the client sees yours.

## Step 1 - Enumerate collections, find the vendor channel

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<已审查辅助脚本目录>\hid-enum.ps1" -Filter vid_20bc
```

One line per top-level collection: `[VENDOR|OK|ERRn]`, `UP`/`U` (UsagePage/Usage), `In`/`Out`/`Feat` report byte lengths, VID/PID/rev, product and manufacturer strings, device path. The header line totals the vendor-channel candidates.

- Vendor channel candidate = `UP=0x00FF` or `0xFF00`-`0xFFFF` **and** `Out>0`. Generic Desktop page `0x01` (joystick `U=0x04`, gamepad `U=0x05`, keyboard `U=0x06`, mouse `U=0x02`) is not it. Consumer page is `0x0C`.
- Composite controllers expose several siblings (`mi_01&col01..colNN`, `ig_02`). The gamepad interface and the command interface are usually **different instance paths**; the one with `UP=0xFF` is the command channel.
- Record `In` and `Out` - Step 3 sizes its buffers from them.
- Devices can enumerate under an alternate VID in some modes (the reference device shows as `VID_20BC` or `VID_20DD` with the same `PID_5130`). Filter by PID when a VID gives nothing.

Four marshalling traps a probe implementation must handle and test:

| Trap | Symptom | Fix |
|---|---|---|
| `SP_DEVICE_INTERFACE_DETAIL_DATA_W.DevicePath` offset and `cbSize` | every `CreateFile` gives **err=123** (`ERROR_INVALID_NAME`) and the printed path starts `?hid#` instead of `\\?\hid#` | With the Unicode structure, `DevicePath` starts at **byte offset 4** on x86 and x64. Set `cbSize = 6` on x86 and `cbSize = 8` on x64, then use `Marshal.PtrToStringUni(ptr + 4)`. |
| `CharSet` on `HidD_Get*String` | one-character product and manufacturer strings | Declare them `CharSet=CharSet.Unicode` and pass a `StringBuilder`. The default ANSI marshaler reads the wide string byte-wise and stops at the first NUL. |
| Handle rights | some interfaces need elevation | `CreateFile(path, 0, 3, ...)` (access 0, share read+write) is enough for `HidD_GetAttributes`, `HidD_GetPreparsedData`, `HidP_GetCaps`. Don't ask for generic read/write just to read caps. |
| Path passed through MSYS/Git Bash | `\\?\hid#...` arrives as `\?\hid#...` and fails err=123 even when correct | Prefer `-Select <substring>` on the probe scripts; they enumerate and resolve the path in-process. If you must pass `-Path`, expect one backslash pair to disappear. |

## Step 2 - Prove the device is live (do not trust the first result)

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<已审查辅助脚本目录>\joy-check.ps1" -VidPattern 'VID_20BC'
```

When a separately reviewed probe is available, it should use `joyGetPosEx` with `dwSize` and `dwFlags` set before the call, and report every slot's return code. `rc=0` records API success. Correlate the slot with the intended device and check repeated samples while moving a known axis or pressing a button to establish fresh input from that device.

- Do not use `joyGetDevCaps` alone as a liveness check. In the original helper snapshot, its capability structure was marshalled incorrectly, making slots appear inactive while `joyGetNumDevs()` still reported 16. Verify the structure layout and API return code before treating that historical false negative as a device state.
- `rc=165` = `JOYERR_PARMS` (0xA5), indicating invalid parameters. `rc=167` = `JOYERR_UNPLUGGED`. Neither code by itself identifies an empty slot. Check `joyGetPosEx` structure size/flags, slot range and API support before classifying the device; PnP `status=OK` alone does not establish WinMM support or probe correctness.
- Some separately sourced probes also report PnP state and historical attach lists. A PID missing from an incomplete or inaccessible history is not proof that the device was never connected. Confirm the queried registry roots, permissions, and device instance before making that claim.

## Step 3 - Round trip: send a read-only query, capture replies

The command below applies only when a separately sourced helper has been reviewed and verified to implement this interface. Use its actual absolute path and a query verified as read-only for the selected device and protocol. Replace the path and payload placeholders before use.

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<已审查辅助脚本目录>\hid-rw-probe.ps1" -Select 'vid_20dd&pid_5130' -PayloadHex '<verified-read-only-query-hex>' -WindowMs 2500
```

Omit `-PayloadHex` for a pure passive listen (nothing is written, handle opened read-only). `-PayloadHex` must already include the report ID as byte 0, exactly as the app's own frame does; it is padded to `Out`.

| Error / shape | Meaning | Action |
|---|---|---|
| Probe never returns, has to be killed | A synchronous HID call may be blocked, delayed, or waiting on a driver/device. The timeout does not identify the cause or prove the request was not received. | Run synchronous reads and writes on dedicated worker threads. Use `CancelSynchronousIo` with a handle to the exact worker thread, then wait for that thread to finish before closing the device handle. Cancellation requests do not terminate the worker. A canceled operation commonly completes with **err=995** (`ERROR_OPERATION_ABORTED`); **997** is `ERROR_IO_PENDING` and **1223** is `ERROR_CANCELLED`. Record whether cancellation was requested and whether the worker exited. |
| `WriteFile` has no completion line before the timeout | The operation has not completed within the probe window. This alone does not show whether the request reached the device or whether the device is servicing the interface. | Check the helper timeout and cancellation result, wait for the worker exit, and preserve the write return status. A retry after waking the device may help isolate power state, but a timeout remains inconclusive. |
| `ReadFile`/`WriteFile` err=87 right after opening | Handle opened with `FILE_FLAG_OVERLAPPED` but called synchronously, or buffer length is not the caps length | Open with `flags = 0` for synchronous calls (or use a real `OVERLAPPED` for async), and size buffers from `In`/`Out`. |
| `HidD_SetOutputReport` err=31 (`ERROR_GEN_FAILURE`) | Windows reports a general device failure. This code alone leaves the cause undetermined. `ERROR_NOT_SUPPORTED` is 50. The historical probe also observed 31 on a collection reporting `Out=64`. | Check the collection, report length and report ID. Compare a protocol-authorized `WriteFile` query in a cancellable worker, and record both results. Review the helper's `-TrySetOutputReport` behavior before using it. |
| `WriteFile` err=87 on the ID-stripped variant | Byte 0 of the buffer must be the report ID | Expected; `-ProbeIdStripped` exists to prove it on a device, not as a send path. |
| `CreateFile` err=5 | Another holder is exclusive, or the interface needs elevation | Note it; vendor tools often run elevated and a non-elevated probe cannot read their modules either. |
| `CreateFile` err=123 | Invalid path | Offset trap or MSYS backslash loss - see Step 1. |
| `SKIPPED SEND: Out=0` | That collection takes no output reports; the frame was **not** sent | Switch to the sibling collection with `Out>0`. |

If the reviewed helper implements these counters, read the deduplicated `reply kinds` histogram over `report id + byte1` (byte1 is often the command), not a repeated raw stream. Otherwise report the actual raw output shape and do not infer unreported counters.

Use the documented code names and cancellation behavior when interpreting a probe result. A numeric status alone does not identify which layer produced it or establish that a frame was received.

- [System Error Codes 0–499](https://learn.microsoft.com/en-us/windows/win32/debug/system-error-codes--0-499-)
- [System Error Codes 500–999](https://learn.microsoft.com/en-us/windows/win32/debug/system-error-codes--500-999-)
- [System Error Codes 1000–1299](https://learn.microsoft.com/en-us/windows/win32/debug/system-error-codes--1000-1299-)
- [CancelSynchronousIo function](https://learn.microsoft.com/en-us/windows/win32/api/ioapiset/nf-ioapiset-cancelsynchronousio)

## Step 4 - Classify the failure (the payoff)

1. **No reply, write failed** - the attempted write did not complete successfully. Check the API result, collection, report length, report ID and handle mode before attributing a device fault.
2. **No reply, write succeeded** - no correlated response was observed in the capture window. The request may be invalid for the protocol, the response may use another collection, or the receive/capture path may be incomplete. Compare only sibling collections and frames supported by protocol evidence.
3. **A matching reply to your query** - the selected channel returned a response matching this query. If the vendor client still spins, its receive path is one hypothesis. Confirm with passive capture and client-side evidence before assigning the fault.
4. **The client frame was not observed during this probe window** - this is limited to the selected interface, capture mode and interval. Use client logs and instance registration to investigate whether it sends through another collection or handle before drawing a conclusion.

Distinguish "device never answers" from "client never asks" only when the query frame is known to be read-only, the device and protocol are in scope, and the active probe is authorized. A correct reply proves that frame was answered on that channel, not that every protocol operation is healthy.

## Step 5 - Vendor client bound to the wrong device instance

When Step 4 lands on case 3 or 4, look at how the client registers devices instead of theorising about dead threads:

1. Locate the client's resources (Electron: often `resources/app.asar`) and inspect its device script for registration calls. Names vary, the shape does not: `RegisterDev2(vid, pid, ...)`, `RegisterAlterDev(...)`, `SetUseDevPath`, `InitThreads`. Prefer the packaged read-only `asar-peek.cjs` flow in `electron-asar-code-forensics`. Full extraction requires a reviewed tool already available in the environment; do not run a package-fetch command as an implicit prerequisite.
2. Compare the registered PIDs against what Step 1 actually enumerated. A primary registration plus a secondary/alternate entry is a lead for further inspection, not proof of callback binding. Trace the selected device instance through open, read-loop and callback registration, then correlate a passive capture and client-side log for the same operation. If the primary is the *wired* PID and only a dongle PID is present, test whether the receive loop actually binds to the absent instance and whether a matching response reaches another collection or callback. A vendor instruction to connect a data cable is supporting context, not runtime proof.
3. Corroborate with available attach history only when its registry roots and coverage are known. Registry entries under `Enum\USB` or `Enum\HID` are historical and do not prove a device is currently connected. Use current PnP or HID collection enumeration for online state. Missing history entries alone do not prove that the user has only ever run wireless.
4. If instance binding is confirmed and the operation requires the wired device, collect read-only evidence first. Trigger a vendor-client operation only when that specific operation is authorized and its device-side effects are understood. Do not infer permission to sync, write configuration or upgrade firmware from a cable requirement. Claim that a particular operation requires a wired connection only when documentation or code for the target product version supports it. A **data** cable is required for any authorized wired check, since charge-only cables do not carry the data channel.

Historical reference case from a prior source session, not a result from a probe included in this share package: Betop KP70 (BTP-KP70A). `PID_5130` = 2.4G dongle, `PID_512F` = wired gamepad, code registered `RegisterDev2(0x20bc, 0x512f, ...)` as primary plus `RegisterAlterDev(0x20bc, 0x5130, ..., 0)` as alternate. Vendor channel `mi_01&col01` with `UP=0xFF U=0x03 In=64 Out=64`. Frame `[0x02][0x55]` answered `02 55 01 02 00 01`; `[0x02][0x11][0x00][0x10]` answered `02 11 00 10 00 8c 32 e7` immediately, while the passive stream carried only `0x15` status and `0x21` ping - never `0x11`. Wired connection fixed the sync. These frame results belong to that recorded device session and do not authorize replay. Verify each command's read-only effect against the matching device firmware and protocol before sending it.

## Wrong turns on record

- **"The client's HID receive thread died, restart it."** Restart and replug both changed nothing. "Can send, cannot receive" is also exactly what an instance-registration mismatch looks like - check Step 5 before promising a restart.
- **"No controller is connected."** From `joyGetNumDevs=16` with zero active slots - a `joyGetDevCaps` artifact (Step 2).
- **"Every device is busy / access denied."** Was err=123 from reading `DevicePath` at offset 8 (Step 1).
- **"The device reports junk strings."** Was a missing `CharSet.Unicode` (Step 1).
- **"The probe hung, so the device is broken."** The probe itself was the hazard: an uncancellable synchronous write on a sleeping device pins the process (Step 3).

## Validate the probe itself

A probe that silently reports "no replies" is worse than the bug being chased. Run all five controls; each one can fail.

1. **Wiring control** - `-Path` a deliberately corrupt path, expect `CreateFile FAILED err=123` (or 2). Proves the parameter reaches the API.
2. **Ambiguity control** - `-Select` a substring matching several collections, expect a refusal plus the candidate list, never a guess.
3. **Negative control** - `-Select` a collection with `Out=0` and pass `-PayloadHex`; expect `SKIPPED SEND` and **no bytes on the wire**. A script that prints nothing here is swallowing failures.
4. **Cancellation control** - use a separately reviewed test target and verify the helper reports its timeout, attempts cancellation on the exact worker thread, and waits for worker completion before closing the device handle. If the worker does not exit within the helper’s documented wait interval, record that outcome and do not claim bounded cancellation.
5. **Positive control** - a protocol-authorized read-only query on an awake vendor channel should show a non-zero reply count and the expected response kind. Zero replies with a successful write result means no matching reply was captured. Zero replies after a timeout or failed write are inconclusive about device receipt.

Always report the write result, reply count, timeout/cancellation result, and worker exit state together. If the hardware is asleep and no positive control is reachable, say so explicitly instead of implying the round trip was proven.

## Resources

- `hid-enum.ps1`, `joy-check.ps1`, and `hid-rw-probe.ps1` are not included in this share package. Their names and switches above describe the original local helper interface only. Do not assume an installed copy has these semantics without checking its source and testing the relevant positive and negative controls.
