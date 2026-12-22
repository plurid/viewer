# Try a feature, and see them all

`pnpm try` opens the packaged app where one feature is, ready to use. `pnpm features` makes one page
of every feature. Both need a build: run `pnpm package` first, from the repository root.

## Try one

```sh
pnpm try 74               # a check of the server list, by its number
pnpm try layout-nesting   # a review scene
pnpm try nest-parts       # a command, by its id
pnpm try contact sheet    # words: opens the only match, or lists them all
pnpm try --list           # everything there is
```

Viewer opens in a window of its own with sample files, beside any Viewer you have running. Your
settings, workspaces and files are not touched: the profile and the home folder are made for the
try. One thing reaches your Mac: in the checks that move a file from this Mac, the sample file goes
to your own Trash. The terminal says so first. What you give decides where it opens:

- **A review scene** is where `pnpm review` takes its picture, with the files that scene uses. Any
  scene in `tools/review/scenes` works.
- **A command** opens in the first scene that shows it. A command no scene shows is found for you in
  **⌘K**, over the sample files.
- **A check** of [everyday work](everyday-checks.md), 101 to 134, or of
  [server planes](server-checks.md), 1 to 83, opens where the check starts. The terminal prints its
  steps and what you must see.

The window shows a sample home folder, never yours. For a check or a command, its Desktop,
Documents, Downloads, Movies, Music and Pictures hold a few sample files.

After a check or a scene, the terminal asks for the result: **p** for pass, **f** and what you saw
for fail, **s** to skip. For checks 74 and 75, drag the file as the steps say: `pnpm try` watches
both windows and both folders and reads the result itself. Answers are kept in
`packages/viewer-electron/app/out/try/results.jsonl`, with the build they were given for.

**--light** and **--narrow** change the appearance and the window's size. **--hidden** prepares the
feature without showing a window, keeps a picture and quits. With it, checks 74 and 75 send the drag
as page events, which tests everything except whether macOS carries a drag from one window to
another. Only a person's drag shows that.

### The server

A check or a scene about servers starts one Docker container with a real OpenSSH server, so Docker
must be running. The first try builds its image, `viewer-try-server`, from `debian:trixie`; that
needs the network. The container listens on `127.0.0.1` only, at a random port, and is removed when
the try ends: quit Viewer, or press **⌃C** in the terminal.

**Build box** is server A, with the review's sample tree and the `viewer-checks` folder the checks
ask for. **Staging** is server B, behind a jump host. The keys, password, known hosts and `ssh`
configuration are made for the try: `~/.ssh` is neither read nor written. The terminal prints a
command for a shell in the container, for the changes a check asks you to make outside Viewer. While
it asks for a result, **cut** takes the server's network away and **back** returns it.

The container does not cover WebDAV, a slow or distant link, agents, or a Mac App Store build. It
stops when Viewer quits, so it can't show that quitting ends every connection either. Set those
checks up by hand.

## See them all

```sh
pnpm features
open packages/viewer-electron/app/out/features/index.html
```

The page is made from what the repository already keeps, so there is no second list to maintain:

| On the page                              | Comes from                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| Features, keys, commands, menus          | [Features and where to find them](../reference/capabilities.md)          |
| Features behind a switch, marked **Off** | `tools/features/behind.ts`                                               |
| Pictures                                 | The newest `pnpm review` run that has each scene                         |
| Checks and their steps                   | [Server checks](server-checks.md), [everyday checks](everyday-checks.md) |
| Features marked **Not built**            | [File-manager gaps](../research/file-manager-gaps.md)                    |
| Passed and failed                        | Your answers to `pnpm try`                                               |

Search looks in everything a feature holds, its commands and check steps included. **Has a problem**
shows what failed, in a check or in a review; **To check** shows what nobody has checked yet. Each
command to copy opens that feature with `pnpm try`. **More screens** holds the scenes no feature
names.

A picture is missing until `pnpm review` has captured its scene. Run `pnpm features` again after a
review or a try: the page does not update itself.

## Add a feature

Add its row to [Features and where to find them](../reference/capabilities.md), with each command as
its label and id: **Lay Out…** `lay-out`. While a switch keeps the feature off, add it to
`tools/features/behind.ts` instead, with its scenes and checks. `tests/feature-map.test.ts` fails
while a command is in neither.

A scene is matched to a feature by the commands its steps run. When it shows a feature another way,
it names the command in `shows`, or `tools/features/linked-scenes.ts` names both when the feature
has no command; see [Add a scene](review.md#add-a-scene). A new numbered check becomes something to
try through `tools/try/situations.ts`.

## Kept files

Each try keeps its sample home and profile in a kept temporary folder, `/tmp/viewer-try-<random>`,
and prints the path. Move them to the Trash when you no longer need them. The image stays for the
next try; `docker image rm viewer-try-server` removes it.
