# Search

This page lists every term of the file query language, where you can type it, and what each kind of
search covers.

## Where to search

| Place                    | Opens with                                                              | Scope and controls                                                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Find File**            | **⌘F** (**Find File…**); in an editor or terminal ⌘F finds text instead | **Search scope**: **This Folder**, **Subfolders** or **Indexed Locations**. **Document text** searches indexed text. **Open Results** opens a search plane; **Save Search…** saves the query |
| Folder filter row        | **Search This Folder…**, or the plane toolbar's search button           | Filters the files plane as you type. **Subfolders** searches below it; use **Find File** with **Document text** for words inside documents                                                   |
| Search plane             | **Open Results**, `:find` or a saved search                             | Editable query, **Document text** checkbox, coverage summary, 150 results a page with **Previous** and **Next**                                                                              |
| Command line             | `:filter`, `:find`, `:select`, `:deselect`                              | See [the command language](command-line.md)                                                                                                                                                  |
| **Find Files with Tag…** | ⌘K                                                                      | One Finder tag; macOS only                                                                                                                                                                   |

A plane opened with **Open Results** or `:find` takes its title from the query. Editing the query
updates the title. A saved search keeps its chosen name even when it matches the original query.
Clearing an unnamed query shows **Search**.

## Query syntax

| Form            | Meaning                                                                     |
| --------------- | --------------------------------------------------------------------------- |
| `draft notes`   | Every word is in the name, in any order                                     |
| `"field notes"` | The phrase is in the name, in this order; a quote left open runs to the end |
| `a b`           | Both terms match                                                            |
| `a OR b`        | Either term matches; `OR` is uppercase                                      |
| `-term`         | The term does not match                                                     |
| `( … )`         | Groups terms                                                                |
| `~pattern`      | The name matches a regular expression                                       |
| `key:value`     | A filter from the table below                                               |

Names and paths are compared with case and accents folded: `cafe` finds `Café`. A query is at most
1,000 characters.

## Filters

| Filter     | Also written  | Values                                                                                    |
| ---------- | ------------- | ----------------------------------------------------------------------------------------- |
| `ext:`     | `extension:`  | Extensions, comma-separated, with or without the dot: `ext:pdf,epub`                      |
| `kind:`    | `type:`       | `file`, `folder`, `link`, `app`, `image`, `video`, `audio`, `text`, `document`, `archive` |
| `name:`    |               | Text in the name only, even with **Document text** on                                     |
| `path:`    | `in:`         | Text anywhere in the full path: `path:"Research papers"`                                  |
| `size`     |               | `size>10mb`, `size<=500kb`, `size=0`; see [sizes](#sizes)                                 |
| `modified` | `mod`, `date` | `modified<7d`, `modified:today`, `modified>=2026-01-01`; see [dates](#dates)              |
| `created`  |               | As `modified`, for the creation date                                                      |
| `tag:`     | `tags:`       | A Finder tag by its exact name, ignoring case: `tag:red`, `tag:"Project X"`               |
| `is:`      |               | `hidden`, `link`, `file`, `folder`                                                        |

`kind:` also accepts plurals and these words: `directory` and `dir` (folder), `symlink` (link),
`application` (app), `photo` (image), `movie` (video), `music` (audio), `doc` (document).

| Kind                              | Matches                                                           |
| --------------------------------- | ----------------------------------------------------------------- |
| `file`                            | Anything that is not a folder                                     |
| `folder`                          | Folders, except `.app` bundles                                    |
| `app`                             | `.app` bundles                                                    |
| `link`                            | Symbolic links                                                    |
| `image`, `video`, `audio`, `text` | Files whose detected type starts with that word                   |
| `document`                        | The document extensions listed below                              |
| `archive`                         | `zip`, `tar`, `gz`, `tgz`, `bz2`, `xz`, `7z`, `rar`, `dmg`, `zst` |

`kind:document` matches `pdf`, `pages`, `numbers`, `key`, `epub`, `txt`, `md`, `csv` and `rtf`; Word
`doc`, `docx`, `docm`, `dot`, `dotx` and `dotm`; Excel `xls`, `xlsx`, `xlsm`, `xlt`, `xltx` and
`xltm`; PowerPoint `ppt`, `pptx`, `pptm`, `pps`, `ppsx`, `pot`, `potx` and `potm`; OpenDocument
`odt`, `fodt`, `ott`, `ods`, `fods`, `ots`, `odp`, `fodp`, `otp`, `odg` and `fodg`; and Publisher
`pub`. Pages, Numbers, Keynote and `rtfd` packages count too.

Keys share two of these extensions. A `pub` or `key` file is left out when it is named as OpenSSH
names keys (`id_ed25519.pub`, `ssh_host_rsa_key.pub`) or, where its size is known, when it is under
16 KiB (16,384 bytes). EMF and WMF files are pictures: `kind:image` finds them.

### Sizes

| Unit      | Bytes             |
| --------- | ----------------- |
| none, `b` | 1                 |
| `k`, `kb` | 1,000             |
| `m`, `mb` | 1,000,000         |
| `g`, `gb` | 1,000,000,000     |
| `t`, `tb` | 1,000,000,000,000 |

Sizes are decimal, as Viewer and Finder show them: `size>10mb` finds what reads as more than 10 MB.
Values can have a fraction (`size>1.5gb`). Operators are `<`, `<=`, `>`, `>=` and `=`. A size filter
matches files only, never folders.

### Dates

| Value                           | Meaning                                                      |
| ------------------------------- | ------------------------------------------------------------ |
| `today`, `yesterday`            | That day, in local time                                      |
| `2026`, `2026-10`, `2026-10-30` | That year, month or day                                      |
| `12h`, `7d`, `2w`, `3mo`, `1y`  | A time ago: hours, days, weeks, 30-day months, 365-day years |

| Operator | With a time ago (`7d`) | With a day, month or year (`2026-01`) |
| -------- | ---------------------- | ------------------------------------- |
| `<`      | Newer than that        | Before it starts                      |
| `<=`     | Newer than that        | Up to its end                         |
| `>`      | Older than that        | After it ends                         |
| `>=`     | Older than that        | From its start                        |
| `:`, `=` | Newer than that        | Within it                             |

The forms `size:>10mb` and `modified:>2025-01-01` are also accepted.

### Name patterns

`~` starts a case-insensitive RE2 regular expression matched against the name: `~^IMG_\d+`. Groups,
alternatives, character classes and repetition work; lookaround and backreferences do not. A pattern
is at most 512 characters. Quote a pattern that contains spaces or parentheses:
`~"(draft|notes).*\.md$"`.

### Select by pattern

**Select by Pattern…** (⌃⌘=), **Deselect by Pattern…** (⌃⌘-), `:select` and `:deselect` also take
globs. When every word contains `*` or `?` and none starts with `-`, `~` or `(` or contains `:`,
`<`, `>`, `=` or `"`, each word is a glob and any of them may match: `*.md *.txt`, `IMG_????.jpg`.
Otherwise the text is a query.

### Errors

A query that does not parse shows its message under the field; on the command line the error also
marks the column. A folder filter keeps its last valid query while you correct it.

| Message                                         | Cause                               |
| ----------------------------------------------- | ----------------------------------- |
| `OR needs a term before it.` / `after it.`      | `OR` at the start or end of a group |
| `- needs a term after it.`                      | A `-` with nothing after it         |
| `A ( is not closed.` / `A ) closes nothing.`    | Unbalanced parentheses              |
| `Sizes read size>10mb, size<1kb, size=0.`       | Unknown size or unit                |
| `Dates read modified<7d, …`                     | Unknown date or duration            |
| `Use kind:file or kind:folder, or …`            | Unknown kind                        |
| `Use is:hidden, is:link, is:file or is:folder.` | Unknown `is:` value                 |
| `Use a valid RE2 name pattern. …`               | A pattern RE2 does not accept       |
| `A query is at most 1,000 characters; …`        | Too long; says how much to shorten  |

## Filename index

**Settings → Search** controls the index:

| Control                                  | Effect                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| **Indexed locations**, **Add Location…** | Folders to index; the default is your Home folder; at most 100                         |
| **Contents** beside a location           | Also extracts document text there; off by default                                      |
| **Scans and photos** beside a location   | Also reads text in scanned PDFs and pictures there; needs **Contents**; off by default |
| **Pause reading scans and photos**       | Stops that reading; text already read stays searchable                                 |
| **Largest scan or photo to read**        | 1 to 64 MB; 20 MB at first                                                             |
| **Rebuild Index**                        | Reads every location again, scans and photos too                                       |
| **Index size limit**                     | Soft limit for the local index. Set to 0 for no limit                                  |
| **Find files Git ignores**               | Off by default. On also finds what `.gitignore` files leave out                        |
| **Pause background indexing**            | Stops indexing; results may be incomplete while paused                                 |
| **Saved searches**                       | Lists saved searches; remove one here                                                  |
| **Excluded names and paths**             | One name or absolute path per line; at most 200                                        |
| **Add Common Exclusions**                | Adds the list below without replacing your rules                                       |

The index stores each file's name, path, extension, kind, size and modification time, locally.
Indexing never sends data to a model or off this Mac. Offline drives keep their last results.
Removing a location removes its rows and its **Contents** grant. Turning **Contents** off removes
the stored text for that location, also while indexing is paused; turning **Scans and photos** off
removes the text read there.

### Index size

New profiles have a 2 GB limit (2,000 MB). Older profiles keep indexing without a limit until you
set one. With a limit, Viewer indexes names across locations before reading document text. Each
document contributes at most 150,000 characters for searching and 150,000 characters of source
passages with their locations.

The limit applies to database space in use. The last batch of up to 100 names or one document can
take it slightly over. Settings shows the size on disk, including reusable pages. Rebuilding returns
unused pages to disk. A lower limit stops additional indexing and keeps existing results.

**Size limit reached** means indexed searches can miss files. Increase the limit or exclude folders
in **Settings → Search**. Searching the current folder still works. A subfolder search can scan the
folder directly when the index is incomplete.

### Excluded names and paths

A name matches any path component: `node_modules` skips every folder of that name. A full path
excludes that location and everything inside it. In the exclusion editor, `~/` refers to your home
folder and `~/Library` refers to the Library folder inside it. A bare `~` matches a folder named
`~`. Rules are not glob patterns. Matching folders are skipped before they are read, in indexing,
document text, subfolder searches of unindexed folders and Spotlight-assisted results. They still
show in ordinary folder browsing.

New configurations exclude `~/Library` and these names: `.git`, `node_modules`, `.venv`, `venv`,
`__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `.tox`, `.nox`, `.cache`, `.vite`,
`.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `.parcel-cache`, `.pnpm-store`, `.yarn`, `.npm`, `.bun`,
`.gradle`, `.m2`, `.cargo`, `.rustup`, `.opam`, `.nvm`, `.pyenv`, `site-packages`, `target` and
`out`. Existing lists are kept; **Add Common Exclusions** adds the names a list lacks. Rebuild the
index to pick up content that a removed rule skipped.

### Files Git ignores

Inside a Git repository, a search leaves out what its `.gitignore` files and `.git/info/exclude`
ignore, such as build output. This holds for the index, subfolder searches and Spotlight-assisted
results; the files still show in their folders.

- A search that starts in an ignored folder, or inside one, finds the files there. The index keeps
  their names for this, and none of their text.
- A repository inside another is read by its own rules.
- A repository at your home folder, or above it, is not used: it commonly ignores everything but
  settings files.
- Your global Git ignore file is not read, and searches on a server do not read any.

A saved change to a `.gitignore` applies to the index within a moment. Turn on **Find files Git
ignores** in **Settings → Search** to find these files too.

## Document text

With **Document text** on, the words at the top level of the query match a file's name or its
indexed text (including non-adjacent multi-word queries and `OR` queries, preferring passages that
contain every query word); `name:` still matches the name only, and every other filter still applies
to the file. Select a match to see its passage (**Page**, **Chapter**, **Line** or **Passage**) and
open the document there. Changing the query or scope clears the selection and hides old results and
passages until the new answer arrives. Paging within a search keeps its selection.

| Read for document text                                                                  | Limit                                    |
| --------------------------------------------------------------------------------------- | ---------------------------------------- |
| Any file under a location with **Contents** on                                          | 16 MB per file                           |
| PDF                                                                                     | First 16 pages; 20,000 characters a page |
| Word and Excel Open XML: `docx`, `docm`, `dotx`, `dotm`, `xlsx`, `xlsm`, `xltx`, `xltm` | Bounded extract                          |
| EPUB, FictionBook (`fb2`), web archives (`webarchive`)                                  | Bounded extract                          |
| Email: `eml`, `emlx`, `mbox`                                                            | Bounded extract                          |
| Certificates, keys, torrents and provisioning profiles                                  | Their readable fields                    |
| Other text files                                                                        | 4 MB; no NUL byte in the first 8 KB      |
| Scanned PDFs and pictures, with **Scans and photos** on                                 | See [below](#text-in-scans-and-photos)   |
| Stored text per file                                                                    | 150,000 characters                       |

PowerPoint files and the binary Office 97 to 2003 formats are not text-indexed, although Viewer lays
them out. Inspecting one file on demand can read further than the index.

### Text in scans and photos

With **Scans and photos** on for a location, macOS reads the text in its pictures and in PDFs that
have next to no text of their own. It happens on this Mac, after the names and documents are
indexed, the newest file first. The reader rests as long as it works, so a large photo library takes
hours; **Settings → Search** shows how many are left. Closing Viewer or pausing keeps what was read.

| Read         | Detail                                                                            |
| ------------ | --------------------------------------------------------------------------------- |
| Pictures     | `jpg`, `jpeg`, `png`, `heic`, `heif`, `tif`, `tiff`, `webp`, `gif`, `bmp`, `avif` |
| Scanned PDFs | Fewer than 100 characters of their own; the first 16 pages; not locked ones       |
| Languages    | Those macOS recognizes; it chooses for each picture                               |
| Again        | When the file changes, or with **Rebuild Index**                                  |

Not read: hidden files, files Git ignores, files still in iCloud, pictures under 64 pixels on a
side, and the copies a Photos library makes of its originals. A file that macOS cannot read is not
tried again until it changes.

Select a match to see the line that matched. **Show in Picture**, or **Page** for a PDF, opens it
with the line outlined. A search ignores accents, so a letter whose accent was missed still matches.
Handwriting and small or slanted print are often misread: a search that finds nothing does not show
that the words are not there.

## Search planes and saved searches

A search plane is folder-like: file actions, Quick Preview and selection work as in a folder. It
shows 150 results a page; **Next** reads more known matches.

| Command in a search plane             | Effect                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| **Add All Indexed Matches to Basket** | Up to 10,000 matches, after indexing has finished; changed files are refused |
| **Save as Smart Folder**              | A collection that follows the index                                          |

**Save Search…** in **Find File** stores the name, query, scope and **Document text** choice. A
saved query is as long as any query, up to 1,000 characters. Its name starts as the query, cut at a
word to 100 characters. You can keep 100 saved searches. Each saved search is a command in ⌘K under
**Saved searches**; choosing it opens a search plane.

For a bibliography query such as `author:Patel`,
[save a research collection](../guides/previews.md#save-and-reopen-a-research-collection) in the
bibliography plane. These searches use [reference filters](formats.md#bibliographies).

## Coverage

Recursive folder searches and search planes show a coverage summary. Expand it to see the location,
whether hidden files are included, index progress, unreadable entries and the excluded names and
paths. Indexing in another location does not make this search incomplete.

| Summary                  | Meaning                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| **Search finished**      | The available filename scope was searched                                                                                        |
| **Partial coverage**     | Paused or offline locations, unreadable entries, size or scan limits, text indexing off in a location, or scans still to be read |
| **Indexing in progress** | Results may change                                                                                                               |
| **Location not indexed** | The folder is outside **Indexed locations**                                                                                      |

| Limit                                                    | Value                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Candidates checked when a filter cannot run in the index | Up to 20,000. Viewer checks for another row before marking the scan incomplete. |
| Live scan of an unindexed folder                         | Stops at 20,000 matches or 500,000 entries                                      |
| Spotlight shortcut in a live scan                        | First 2,000 hits by name; the walk still completes the list                     |
| Finder tag lookup                                        | Spotlight, in the direct macOS build only                                       |

A live scan reports its checked entries, errors and limits; stopping it keeps the partial results.
An empty search with partial coverage says **No matches in the folders searched so far**; a complete
one says **No matching files**.

## Fuzzy matching in ⌘K

The command palette and **Find File** rank near-misses after exact, prefix and subsequence matches,
in labels, aliases and file names. Each word of 3 to 5 letters may be one edit away, a longer word
two, and a swap of adjacent letters counts as one edit: `git iint` finds **Run Command…**, whose
aliases include `git init`. Words keep their order. This only ranks suggestions: it never rewrites
or runs what you typed, and query filters stay literal.

**Related:** [Browse and organize](../guides/files.md) · [Command language](command-line.md) ·
[Configuration](configuration.md) · [Terms](terms.md)
