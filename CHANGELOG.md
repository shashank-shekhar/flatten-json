# Change Log

All notable changes to the "flatten-json" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [1.1.0] - 2026-12-15

- Partial selections no longer fail to parse. Unclosed `{` / `[` are closed with the matching bracket, trailing commas are stripped, an unterminated string is closed, an incomplete trailing property (`"Key":`) or cut-off value (`tru`) is dropped, and closing brackets left over from outside the selection are ignored.
- A selection of several array elements (`{ … }, { … }`) or bare values (`1, 2, 3`) is flattened as a list; with **absolute path** it keeps the elements' original indices (e.g. `Items:3:Name`).
- Top-level arrays are now flattened (`0:Name`, `1:Name`, …) instead of rejected.
- A selection that closes its container and then continues into a sibling (e.g. from the middle of one array element into the next) is reported as an error, since its structure can't be inferred from the selection alone.
- Input with no JSON in it (empty, whitespace, or only comments) now reports "No JSON content found" instead of a confusing parse error.

## [1.0.1] - 2026-07-28

- Tolerate JSONC in the source — trailing commas and `//` / `/* */` comments (common in .NET config and VS Code JSON) are now accepted, via `jsonc-parser`. Also handle a dangling trailing comma on a selection pulled out of an array (e.g. a single `{ … },` element).
- When flattening an **Active Selection**, ask whether to flatten it as-is or with the absolute path from the document root, so a selected nested value produces fully-qualified keys (e.g. `Parent:Child`).
- Every picker (source, selection mode, separator) now remembers the last choice and pre-selects it, so you can press Enter through the dialogs to repeat the previous run. Options keep a fixed order (no more reordering the last-used one to the top).

## [1.0.0] - 2026-07-18

- Initial release: flatten nested JSON into flat, delimited keys, reading from the active document, active selection, clipboard, or a picked file.
- Add a key-separator picker (`:`, `.`, `__`, `/`, `_`, `-`) shown after choosing a JSON source, with the last-used separator remembered and offered first on the next run.
- Retry parsing wrapped in `{ }` when the source is invalid JSON only because its surrounding braces are missing.
- Throw an error instead of silently dropping data when two keys collide after flattening.