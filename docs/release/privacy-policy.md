# Viewer privacy policy: owner review draft

Prepared October 13, 2026. This document is ready for the publisher's factual review; it has not
been published. Confirm the legal publisher, support address, effective date and public URL before
submission. The signing account is Propal Invest SRL; that alone does not establish every
legal/controller role.

Viewer is a file manager that runs on your Mac. Browsing, search indexing, previews, CAD conversion
and workspace preferences run locally. Viewer has no advertising, analytics service or automatic
upload of your files or diagnostic reports.

## Local files and application records

Viewer reads the files and folders you open or authorize. Its local records include workspace
layouts, navigation history, configuration, search indexes, preview caches, action proposals,
operation receipts, Trash original locations (`trash-origins-v1.json`), notes and checklists,
unsaved text, conversations with models and the tools they made, laser-job checks, command receipts,
downloaded speech models, a record of what connected agents did and the browser planes' own profile.
Receipts support review of interrupted operations and eligible Undo. These records can contain
filenames, folder paths, file metadata and, when you enable content indexing or actions, extracted
document text.

When something fails, Viewer writes a local diagnostic log (error messages and stack traces, which
can include file paths) and macOS crash dumps on your Mac. They are never sent anywhere. Help → Show
Diagnostic Log reveals the log, and Help → Show Crash Reports opens the folder of crash reports, so
you can choose to attach either to a support request.

**Help → Copy Report…** makes a report on your Mac with no personal file names or message text by
default: version/build, edition and license status, macOS, available hardware details, display
count/scales, language/region and bounded failure times, kinds, known classes, allowed structured
codes and recorded code locations inside Viewer, without function names. The Mac App Store edition
uses the same default without user, host or volume lookups. **Include message text** is optional and
off by default; excerpts can contain private text, Viewer removes what it recognizes, and you must
read them before sharing. In both editions those excerpts require account, Home, computer/host and
mounted-volume checks, including `id`, `scutil`, the Home realpath and `/Volumes`; a refused check
is named and excerpts are omitted. Viewer sends neither version to its developer. **Copy** puts the
displayed text on the general clipboard, which other apps can read and macOS may carry to your other
devices through Universal Clipboard.

The Mac App Store edition uses macOS folder/file authorization. Folder and open-file permissions
chosen in a native picker are saved privately and can survive relaunch; a file chosen for a single
export or import, like clipboard and drag permissions, lasts until Quit or revocation. Settings →
Permissions lets you inspect and revoke these capabilities. Revocation stops affected work and
clears related indexes and preview caches. Viewer does not restore revoked access by rereading an
unchanged clipboard or drag selection. Selecting the items again in a new native copy/drag or
granting them through the picker can authorize access again. A separately authorized parent folder
can still provide access. The direct-download edition uses your ordinary macOS filesystem
permissions.

Removing Viewer does not delete your original files. Application records can remain in macOS
application storage after uninstalling. Do not delete these records while Viewer is running; back up
records you want to retain first. Restoring a backup does not replace any native folder
authorization that macOS requires.

## Update checks

The direct-download edition checks for a newer version once a day when it opens, and when you choose
Viewer → Check for Updates…. It downloads a small file describing the latest release, and its
signature, from GitHub (github.com/plurid/viewer), which hosts the releases. GitHub receives
ordinary connection information, such as your IP address; no filenames, file contents or settings
are sent. Turn the daily check off in Settings → Privacy. Choosing Download opens the installer
address in your browser. The Mac App Store edition makes no update checks of its own.

## Trial and license key

A configured direct-download edition keeps trial dates and an optional signed license key in
`license-v1.json` in its local application data folder. The key contains the buyer's email and order
reference. These details stay on this Mac. Viewer verifies the key offline at every launch and sends
nothing to its developer for licensing. There is no activation server or online license check.

Choosing **Buy Viewer** opens the fixed purchase page in your browser. That website receives
ordinary browser connection information and the purchase details you enter under its own terms. The
App Store edition and a build without license configuration keep no license record.

## Optional model providers

Model actions are optional. They run when you invoke an action, and only after you explicitly
authorize the provider, endpoint and data level before transmission. The request includes your
instructions and the data level you allowed for that provider: names and metadata; document
excerpts; full document text; or text and pictures (photos and rendered drawing pages, at most 16
pictures in a request). Viewer bounds the transmitted evidence; approving extracted text does not
mean every byte of an original file is uploaded.

Two settings widen this, and both are off until you turn them on. **Let the model suggest actions**
in Settings → Browsing sends a folder's name and up to 8 file names for each of up to 12 kinds of
file to the model you use for Ask Viewer, once for a folder you stay in, without your asking each
time. A separate approval in Settings → Models lets an action that a connected agent starts send the
data level you approved for that provider.

Requests go directly from your Mac to the configured endpoint. Supported presets include OpenAI,
Anthropic, z.ai, DeepSeek, Qwen, Gemini, OpenRouter and Meta; you can also configure an endpoint
yourself. A local endpoint receives requests too. Your provider account, API key and endpoint
determine which organization receives the request and how that organization treats it. Consult that
provider's privacy and retention terms before allowing personal or confidential data.

Viewer saves your approval in a private permission document, separately from editable configuration.
Editing JSONC or using Viewer’s agent API cannot grant this model-data permission. Changing the
provider endpoint or clearing its API key invalidates the approval. Revoking access stops active
requests and prevents future requests. Data already transmitted may remain with the provider;
contact that provider to request deletion or exercise rights concerning its processing.

API keys are stored in a separate encrypted local credential document using macOS-backed encryption.
They are not included in normal JSONC configuration exports. Providers may also receive ordinary
network metadata, such as your IP address, when you connect or make a request.

## Dictation

Dictation is optional and is available in both the direct-download and Mac App Store editions.
Viewer records from the microphone only while you dictate, for at most 60 seconds, after macOS lets
Viewer use the microphone. Once microphone access is granted, Settings → Speech can list connected
microphone names without recording. Local transcription runs on your Mac with a Whisper model
(inside a sandbox-inheriting helper in the Mac App Store edition); installing one downloads it from
Hugging Face (huggingface.co), which receives ordinary connection information, or you can import a
verified local model file. Hosted transcription sends the recording, the model name and the
language, and no file names or contents, to the speech provider you added and allowed in Settings →
Speech: Meta, OpenAI, Deepgram or a compatible endpoint you enter. The approval is for one endpoint
and model; changing either, or the key, withdraws it. A connection check sends no audio.

**Make Subtitles** reads a recording you opened, with a speech model on your Mac. Neither its sound
nor its words are sent anywhere, and the words are kept in memory until you save them as a file.

## 3D reconstruction with fal.ai

Generating a 3D model from a photo is optional and uses your own fal key, entered in Settings →
Models. Viewer asks before each generation and only then sends the reviewed photo and its object
mask to fal.ai, and later downloads the generated model from fal. It is a paid generation on your
fal account, under fal's terms.

## Local agents, commands and terminal applications

Agent access is disabled until you enable it. Connected local agents authenticate with a private
token and use the roots/capabilities you permit. The shared connection uses its configured access
set; named clients have their own folder scopes, capabilities and budgets. Review which client
receives your connection information and revoke approvals you no longer need.

Custom commands, embedded terminals and external terminal handoffs run when invoked. A process,
connected agent or external application can read or transmit information under its own permissions
and policies. Its working directory is not a security boundary. Viewer does not control data that
you instruct another application or executable to process.

## Browser pages

Interactive browser planes connect to the sites you open and keep an isolated browser profile. Those
sites receive ordinary connection information and anything you enter or submit to them, under their
own policies. This browsing is separate from the restricted preview of a local HTML file. Local
server and browser views have different lifetimes, described in the user guides.

## Support and distribution

If you contact source@plurid.com, support receives only the information you choose to send.
Screenshots, logs and exported configuration can contain personal paths or document names; redact
information you do not want to share. Viewer does not automatically send these reports.

Help → Viewer Help, Getting Started and Keyboard Shortcuts show pages that ship with Viewer, with no
connection. A link on those pages to a web address, or to a page Viewer does not ship, opens in your
browser when you choose it. With no Viewer window open, Getting Started and Keyboard Shortcuts open
their page on github.com. Help → Report an Issue… opens github.com in your browser, and Help →
Viewer Website opens plurid.com. Those sites receive ordinary browser connection information.

Apple handles Mac App Store downloads, transactions and any diagnostics you choose to share with
Apple under Apple's own terms. A direct download may be notarized by Apple as part of distribution;
notarization concerns the application bundle, not your working files.

## Contact and changes

Questions about Viewer can be sent to source@plurid.com. Questions about data already sent to a
model provider should also go to that provider. Publish the effective date and describe material
changes when updating this policy.

Publisher review must reconcile this policy with the final binary, App Store privacy answers,
enabled third-party services and applicable legal obligations. Do not select “Data Not Collected”
solely because Viewer has no analytics: user-configured model providers must be assessed too.
[Apple App Privacy guidance](https://developer.apple.com/app-store/app-privacy-details/).
