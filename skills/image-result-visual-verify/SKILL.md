---
name: image-result-visual-verify
description: 生成图片后的可视验收 playbook：huge-output-guard 拦 >1.5MB 整图 Read，先用 pwsh7 System.Drawing 缩到约 620px 宽存 JPEG（q≈82）再比对；PNG 缩略图在噪点画面仍可能超限，必须走 JPEG；预览图落临时目录验完即删；把提示词分句映射为画面检查项逐条比对。触发词：图片验收、成图比对、缩图、huge-output-guard、JPEG 缩略图、imagegen 结果检查。
---

# 生成图片的可视验收（缩图→JPEG→Read→清理）

## §0 为什么有这条流程

imagegen 只提示「Check the result against the request」，实际执行时第一次直接 Read 2.4MB 原图被 huge-output-guard 硬拦；换成 PNG 缩略图 1.8MB 仍被拦；二次换成 JPEG 才成功。本技能固化这条替代链，避免重复踩体积阈值。

## §1 缩图（pwsh7 System.Drawing）

```powershell
#requires -Version 7.0
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('<临时目录>\gen.png')
$w = 620; $h = [int]($src.Height * $w / $src.Width)
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$g.DrawImage($src, 0, 0, $w, $h)
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]82)
$bmp.Save('<临时目录>\gen-preview.jpg', $enc, $ep)
$g.Dispose(); $bmp.Dispose(); $src.Dispose()
```

- 预览图统一落 `<临时目录>`，验收完删除，不留临时文件。
- **必须 JPEG**：星空/噪点类画面 PNG 压不小（实测 700px 仍有 1.8MB）；JPEG q≈82 在 620px 宽下稳定低于阈值。

## §2 逐句映射验收

1. 把提示词按分句拆成检查项（材质/结构/光照/构图各成一项）。
2. Read 缩略图，逐项比对：命中/偏差/缺失，偏差项写具体位置。
3. 汇报固定三段：文件路径、尺寸（原图与缩略图）、可微调项（如「光照方向与提示词相反」）。

## 相关

- `imagegen`（内置只读）：生成与改图；本技能管生成后的验收。
- `verify-ui-in-browser`：网页/客户端 UI 的真跑截图验收（另一领域）。
