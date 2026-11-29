# Provenance and redistribution

This skill is adapted from [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill),
release [v2.5.1](https://github.com/Leonxlnx/taste-skill/tree/v2.5.1), pinned to commit
`f6b76575f949707b4e3c37cd86cb44b0b98643e8`. The upstream skill directory is
`skills/taste-skill/`. Qoder-Optimization imported it as `design-taste-frontend` in commit
`9fa909c06e0b3d63ef80c7c62453d9d575e655c2` (2026-11-16).

The upstream [MIT license at the pinned commit](https://github.com/Leonxlnx/taste-skill/blob/f6b76575f949707b4e3c37cd86cb44b0b98643e8/LICENSE)
credits **Copyright (c) 2026 Leonxlnx**. Its complete text is retained in
[LICENSE.txt](../LICENSE.txt). [assets/LICENSE.txt](../assets/LICENSE.txt) carries the same text
so the optional `design-assets` archive retains the notice when distributed separately.
Both copies preserve the upstream license text; the repository's own root license does not
replace this notice. Keep the applicable copyright and permission notices with copies or
substantial portions of the upstream software.

## Local changes

- The initial import renamed the skill, shortened its routing description, and removed the
  Claude-specific Stop hook; Qoder invokes the gate manually.
- The v0.2.9 packaging change made the large `assets/` directory an optional, version-matched
  archive. Scripts and references remain in the core package; runnable asset examples require
  the matching archive.
- Shared form handling now prevents concurrent requests, preserves the activated submitter
  and existing disabled states, and retains edits made while a request is pending.
- The mobile navigation contains keyboard focus and makes background content inert while
  open, restores prior state when closed, and cleans up when switching to the desktop layout.
- UI loops react to live reduced-motion changes, keep a manually paused loop paused, and
  expose a pause control during finite automatic runs as well as continuous runs.
- Local guidance distinguishes optional visual style from functional acceptance and records
  actual execution evidence. These adaptations are not claims about upstream defaults.
- Local capture servers now share malformed-request handling and physical directory boundary
  checks. Browser capture commands create unique profiles and preserve the supplied parent,
  pre-existing files, and concurrent runs instead of clearing reused directories.

## Other assets keep their own terms

The MIT notice above applies to the upstream software and documentation; it is not a blanket
license for every photograph, icon, font, logo, or third-party asset used by an example.

- [Icon sources](icons.md) pin the upstream sets and versions. Preserve each generated
  `icons-credits.json`, including the copies in
  [UI icons](../assets/ui/icons/icons-credits.json) and
  [demo icons](../assets/icons/demo/icons-credits.json). The recorded sets use CC0, MIT or ISC
  terms as specified there. Brand marks remain their owners' trademarks; an icon-set license
  does not grant endorsement or unrestricted trademark use.
- [Photograph guidance](photos.md) and [the photograph catalog](../assets/photos/photos.json)
  record the individual source, author and license. Retain the applicable attribution and
  license information for every selected photograph. Client-supplied or commissioned media
  still needs the client's applicable permission.
- Examples that fetch fonts or other external resources keep those providers' licenses and
  availability constraints. Self-hosting or redistribution requires retaining the relevant
  resource notices; the skill's MIT file does not supply those permissions.

This record identifies the imported source and the local adaptations. It is not an independent
license audit of all 19 UI fragments, the complete media library, or future downloaded assets.
