import { contextBridge, ipcRenderer, webUtils, sharedTexture } from 'electron';
import type { ApiMethod, ApiResult, DesktopEvent, ViewerAPI } from './domain/contracts';

const eventListeners = new Set<(event: DesktopEvent) => void>();
const publish = (_event: Electron.IpcRendererEvent, event: DesktopEvent) => {
  for (const listener of [...eventListeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error('Viewer event listener failed', error);
    }
  }
};
let currentDispatch: string | undefined;
async function invoke<T>(method: ApiMethod, ...args: unknown[]): Promise<T> {
  const dispatchID = currentDispatch;
  const result = (await (dispatchID
    ? ipcRenderer.invoke('viewer:request', method, args, dispatchID)
    : ipcRenderer.invoke('viewer:request', method, args))) as ApiResult<T>;
  // Electron drops custom Error properties when crossing contextBridge. A
  // plain rejection envelope preserves the code; the renderer restores Error.
  if (!result.ok) {
    const { error, code, readerProblem } = result;
    return Promise.reject({ message: error, code, readerProblem });
  }
  return result.value;
}
const api: ViewerAPI = {
  remote: (request) => invoke('remote', request),
  remoteTrash: (request) => invoke('remoteTrash', request),
  remoteOperate: (request) => invoke('remoteOperate', request),
  remoteInformation: (request) => invoke('remoteInformation', request),
  remoteSearch: (request) => invoke('remoteSearch', request),
  license: (request) => invoke('license', request),
  dialog: (request) => invoke('dialog', request),
  speech: (request) => invoke('speech', request),
  createTask: (input) => invoke('createTask', input),
  optimization: (request) => invoke('optimization', request),
  notes: (request) => invoke('notes', request),
  receipts: (request) => invoke('receipts', request),
  pdfInspect: (file) => invoke('pdfInspect', file),
  choosePDFs: () => invoke('choosePDFs'),
  imageInspect: (file) => invoke('imageInspect', file),
  media: (request) => invoke('media', request),
  browser: (request) =>
    invoke(
      'browser',
      request.kind === 'open'
        ? {
            ...request,
            texture:
              request.texture !== false &&
              typeof sharedTexture?.setSharedTextureReceiver === 'function',
          }
        : request,
    ),
  journalQuery: (query) => invoke('journalQuery', query),
  journalExportPreview: (query) => invoke('journalExportPreview', query),
  journalExport: (id) => invoke('journalExport', id),
  journalClear: () => invoke('journalClear'),
  htmlPreview: (resourceID, message) =>
    message === undefined
      ? invoke('htmlPreview', resourceID)
      : invoke('htmlPreview', resourceID, message),
  htmlPreviewClose: (id) => invoke('htmlPreviewClose', id),
  localServerStart: (root, paneID, sourceIdentity) =>
    invoke('localServerStart', root, paneID, sourceIdentity),
  localServers: () => invoke('localServers'),
  localServerInspect: (id) => invoke('localServerInspect', id),
  localServerAction: (id, action) => invoke('localServerAction', id, action),
  chat: (request) => invoke('chat', request),
  canvas: (request) => invoke('canvas', request),
  canvasLibrary: (request) => invoke('canvasLibrary', request),
  reconstruction: (request) => invoke('reconstruction', request),
  reconstructionKey: (key) => invoke('reconstructionKey', key),
  shellCommand: (action) => invoke('shellCommand', action),
  hotkeyStatus: () => invoke('hotkeyStatus'),
  restoreWindow: () => invoke('restoreWindow'),
  workspaceClaim: (id) => invoke('workspaceClaim', id),
  workspaceDefinitions: (request) => invoke('workspaceDefinitions', request),
  workspaceDefinitionFile: (request) => invoke('workspaceDefinitionFile', request),
  newWindow: () => invoke('newWindow'),
  git: (request) => invoke('git', request),
  gitWorktrees: (request) => invoke('gitWorktrees', request),
  gitReview: (request) => invoke('gitReview', request),
  observeRegion: (request) => invoke('observeRegion', request),
  agentWork: (request) => invoke('agentWork', request),
  agentSessions: (request) => invoke('agentSessions', request),
  gitResource: (source) => invoke('gitResource', source),
  gitAction: (request) => invoke('gitAction', request),
  watchRules: (request) => invoke('watchRules', request),
  relationships: (request) => invoke('relationships', request),
  workflow: (request) => invoke('workflow', request),
  querySnapshot: (query) => invoke('querySnapshot', query),
  compare: (request) => invoke('compare', request),
  duplicates: (request) => invoke('duplicates', request),
  operationPlan: (request) => invoke('operationPlan', request),
  commandsPublish: (target, commands, workspaces, owners) =>
    invoke('commandsPublish', target, commands, workspaces, owners),
  agentCommandResult: (id, error) => invoke('agentCommandResult', id, error),
  agentReviewList: () => invoke('agentReviewList'),
  agentReview: (id, approve) => invoke('agentReview', id, approve),
  agentGrants: () => invoke('agentGrants'),
  agentClients: (request) => invoke('agentClients', request),
  agentAudit: (clientID) => invoke('agentAudit', clientID),
  agentStop: (clientID) => invoke('agentStop', clientID),
  agentGrant: (actionID, root, capability, allow, clientID) =>
    invoke('agentGrant', actionID, root, capability, allow, clientID),
  configOpen: () => invoke('configOpen'),
  configValidate: () => invoke('configValidate'),
  configTransfer: (kind) => invoke('configTransfer', kind),
  backup: (request) => invoke('backup', request),
  configRestore: () => invoke('configRestore'),
  providerPermissionAgents: (id, endpoint, allow) =>
    invoke('providerPermissionAgents', id, endpoint, allow),
  settingsCategory: (category) => invoke('settingsCategory', category),
  agentAccess: (request) => invoke('agentAccess', request),
  agentNotices: (request) => invoke('agentNotices', request),
  project: (request) => invoke('project', request),
  tour: (request) => invoke('tour', request),
  fabrication: (request) => invoke('fabrication', request),
  lens: (request) => invoke('lens', request),
  checkpoints: (request) => invoke('checkpoints', request),
  inspect: (file, content, ocr) => invoke('inspect', file, content, ocr),
  terminalApplication: () => invoke('terminalApplication'),
  terminalExternal: (cwd, tmux) => invoke('terminalExternal', cwd, tmux),
  terminalStart: (request, definition) =>
    definition ? invoke('terminalStart', request, definition) : invoke('terminalStart', request),
  terminalStartAll: (items) => invoke('terminalStartAll', [...items]),
  terminalRunning: (request) => invoke('terminalRunning', request),
  terminalStatus: (request, wait) => invoke('terminalStatus', request, wait),
  terminalDefinitionCommand: (request, reference) =>
    invoke('terminalDefinitionCommand', request, reference),
  terminalCount: (workspaceID) => invoke('terminalCount', workspaceID),
  terminalWrite: (id, data) => invoke('terminalWrite', id, data),
  terminalResize: (id, cols, rows) => invoke('terminalResize', id, cols, rows),
  terminalAck: (id, bytes) => invoke('terminalAck', id, bytes),
  terminalClose: (id) => invoke('terminalClose', id),
  remoteTerminal: (request) => invoke('remoteTerminal', request),
  customExecute: (...args) => invoke('customExecute', ...args),
  runCommand: (script, target) => invoke('runCommand', script, target),
  declaredCommands: (directory) => invoke('declaredCommands', directory),
  terminalDeclaredCommand: (request, reference) =>
    invoke('terminalDeclaredCommand', request, reference),
  terminalDeclaredStart: (request, reference) =>
    invoke('terminalDeclaredStart', request, reference),
  commandDraft: (request) => (request ? invoke('commandDraft', request) : invoke('commandDraft')),
  executionList: () => invoke('executionList'),
  executionCancel: (id) => invoke('executionCancel', id),
  openSettings: (focus) => (focus ? invoke('openSettings', focus) : invoke('openSettings')),
  settingsGet: () => invoke('settingsGet'),
  settingsPatch: (patches, revision) => invoke('settingsPatch', patches, revision),
  promptLine: (request) => invoke('promptLine', request),
  promptPlan: (request) => invoke('promptPlan', request),
  promptCancel: (id) => invoke('promptCancel', id),
  modelSuggestions: (request) => invoke('modelSuggestions', request),
  sessionKeys: () => invoke('sessionKeys'),
  sessionKeysSet: (session) => invoke('sessionKeysSet', session),
  sessionKeysKeep: () => invoke('sessionKeysKeep'),
  sessionKeysDiscard: () => invoke('sessionKeysDiscard'),
  providerCredential: (id, key) => invoke('providerCredential', id, key),
  providerModels: (id) => invoke('providerModels', id),
  providerCheck: (request) => invoke('providerCheck', request),
  providerPermissionGet: (id) => invoke('providerPermissionGet', id),
  identifyFile: (file) => invoke('identifyFile', file),
  providerPermissionSet: (id, endpoint, level) =>
    invoke('providerPermissionSet', id, endpoint, level),
  indexStatus: () => invoke('indexStatus'),
  indexedQuery: (query) => invoke('indexedQuery', query),
  indexRebuild: () => invoke('indexRebuild'),
  actionStart: (request) => invoke('actionStart', request),
  actionGet: (id) => invoke('actionGet', id),
  actionList: () => invoke('actionList'),
  actionApply: (approval) => invoke('actionApply', approval),
  actionCancel: (id) => invoke('actionCancel', id),
  actionUndo: (id) => invoke('actionUndo', id),
  actionRecover: (id) => invoke('actionRecover', id),
  actionExportSummary: (id, destination) => invoke('actionExportSummary', id, destination),
  agentToken: () => invoke('agentToken'),
  contextPublish: (context) => invoke('contextPublish', context),
  thumbnail: (path, size, requestID) => invoke('thumbnail', path, size, requestID),
  appIcon: (path, size) => invoke('appIcon', path, size),
  diagnosticReport: (detail) => invoke('diagnosticReport', detail),
  document: (id, request) => (request ? invoke('document', id, request) : invoke('document', id)),
  cancelDocument: (id, requestID) => invoke('cancelDocument', id, requestID),
  resourceFormat: (id, extension) => invoke('resourceFormat', id, extension),
  bootstrap: () => invoke('bootstrap'),
  list: (file) => invoke('list', file),
  stat: (file, tagged) => invoke('stat', file, tagged),
  networkSharing: (request) => invoke('networkSharing', request),
  fileInformation: (file) => invoke('fileInformation', file),
  fileInformationUpdate: (file, revision, patch) =>
    invoke('fileInformationUpdate', file, revision, patch),
  chooseFolder: (defaultPath, native) =>
    native === undefined
      ? invoke('chooseFolder', defaultPath)
      : invoke('chooseFolder', defaultPath, native),
  reveal: (file) => invoke('reveal', file),
  openExternal: (file) => invoke('openExternal', file),
  openAddress: (address) => invoke('openAddress', address),
  checksum: (file, requestID) => invoke('checksum', file, requestID),
  checksumCancel: (requestID) => invoke('checksumCancel', requestID),
  download: (paths, requestID) => invoke('download', paths, requestID),
  downloadCancel: (requestID) => invoke('downloadCancel', requestID),
  fileIdentity: (file) => invoke('fileIdentity', file),
  connectServer: (address) => invoke('connectServer', address),
  remoteMount: (request) => invoke('remoteMount', request),
  camera: (request) => invoke('camera', request),
  remoteClipboard: (request) => invoke('remoteClipboard', request),
  remoteDrag: (request) => invoke('remoteDrag', request),
  taggedFiles: (tag, roots) => invoke('taggedFiles', tag, roots),
  nativeFilePanel: (kind, files) => invoke('nativeFilePanel', kind, files),
  applications: (paths) => invoke('applications', paths),
  applicationIcon: (id) => invoke('applicationIcon', id),
  fileViewer: (action) => invoke('fileViewer', action),
  windowButtons: (visible) => invoke('windowButtons', visible),
  chooseApplication: () => invoke('chooseApplication'),
  openWith: (paths, applicationID) => invoke('openWith', paths, applicationID),
  alwaysOpenWith: (paths, applicationID) => invoke('alwaysOpenWith', paths, applicationID),
  folderSizeStart: (paths) => invoke('folderSizeStart', paths),
  folderSizeGet: (id) => invoke('folderSizeGet', id),
  folderSizeCancel: (id) => invoke('folderSizeCancel', id),
  diskUsage: (action, folder) => invoke('diskUsage', action, folder),
  watch: (file, subscriber) => invoke('watch', file, subscriber),
  unwatch: (subscriber) => invoke('unwatch', subscriber),
  search: (request) => invoke('search', request),
  cancelSearch: (id) => invoke('cancelSearch', id),
  operate: (request) => invoke('operate', request),
  archiveLock: (path, password) => invoke('archiveLock', path, password),
  pdfFill: (request) => invoke('pdfFill', request),
  jobs: () => invoke('jobs'),
  dismissJobs: (ids) => invoke('dismissJobs', ids),
  cancelJob: (id) => invoke('cancelJob', id),
  pauseJob: (id, paused) => invoke('pauseJob', id, paused),
  resolveCollision: (id, decision, all, revision) =>
    invoke('resolveCollision', id, decision, all, revision),
  undo: (id) => invoke('undo', id),
  redo: (id) => invoke('redo', id),
  resource: (file, requestID) => invoke('resource', file, requestID),
  read: (id, limit) => invoke('read', id, limit),
  release: (id) => invoke('release', id),
  archive: (id) => invoke('archive', id),
  archiveEntry: (id, name) => invoke('archiveEntry', id, name),
  sqlite: (id, request) => invoke('sqlite', id, request),
  imageRendition: (id, request) => invoke('imageRendition', id, request),
  videoRendition: (id, requestID) => invoke('videoRendition', id, requestID),
  officeLayout: (id, request) => invoke('officeLayout', id, request),
  inspectPostscript: (id, requestID) => invoke('inspectPostscript', id, requestID),
  zotero: (request) => invoke('zotero', request),
  lookupMetadata: (value, requestID) => invoke('lookupMetadata', value, requestID),
  cancelMetadata: (requestID) => invoke('cancelMetadata', requestID),
  postscriptStatus: () => invoke('postscriptStatus'),
  renderPostscript: (id, requestID) => invoke('renderPostscript', id, requestID),
  officeWarm: () => invoke('officeWarm'),
  officeImage: (id, part, requestID) => invoke('officeImage', id, part, requestID),
  printPDF: (id, password) => invoke('printPDF', id, password),
  save: (state, visitSave) => invoke('save', state, visitSave),
  folderHistory: () => invoke('folderHistory'),
  folderCheck: (path) => invoke('folderCheck', path),
  flushed: (token, result) => invoke('flushed', token, result),
  clipboardWrite: (files, cut) => invoke('clipboardWrite', files, cut),
  clipboardWriteText: (text) => invoke('clipboardWriteText', text),
  copyPaths: (files) => invoke('copyPaths', files),
  clipboardRead: () => invoke('clipboardRead'),
  clipboardPaste: (destination) => invoke('clipboardPaste', destination),
  imageCodes: (id, requestID) => invoke('imageCodes', id, requestID),
  createCode: (request) => invoke('createCode', request),
  pictureCodes: (png) => invoke('pictureCodes', png),
  saveCodeTable: (request) => invoke('saveCodeTable', request),
  fileDropPaths: (files) =>
    invoke('fileDropPaths', files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
  fileDragStart: (paths, picture) =>
    picture ? invoke('fileDragStart', paths, picture) : invoke('fileDragStart', paths),
  volumesList: () => invoke('volumesList'),
  trashList: (folderID) => invoke('trashList', folderID),
  trashConfirmation: (revision) => invoke('trashConfirmation', revision),
  trashPreview: (itemID) => invoke('trashPreview', itemID),
  trashCopyPaths: (itemIDs) => invoke('trashCopyPaths', itemIDs),
  trashRestore: (itemIDs, destination) => invoke('trashRestore', itemIDs, destination),
  trashAccess: (locationID) => invoke('trashAccess', locationID),
  volumeEject: (path) => invoke('volumeEject', path),
  fileAccessList: () => invoke('fileAccessList'),
  fileAccessRevoke: (path) => invoke('fileAccessRevoke', path),
  fileAccessPrivacySettings: (pane) =>
    pane === undefined
      ? invoke('fileAccessPrivacySettings')
      : invoke('fileAccessPrivacySettings', pane),
  textEdit: (command) => invoke('textEdit', command),
  textOpen: (resourceID) => invoke('textOpen', resourceID),
  textSave: (file, text, expected, session, bom) =>
    invoke('textSave', file, text, expected, session, bom),
  textSaveAs: (text, name, session) => invoke('textSaveAs', text, name, session),
  textEditEnd: (session) => invoke('textEditEnd', session),
  textPrompt: (kind, name) => invoke('textPrompt', kind, name),
  unsavedWork: (work) => invoke('unsavedWork', work),
  bufferList: () => invoke('bufferList'),
  bufferRead: (id) => invoke('bufferRead', id),
  bufferWrite: (buffer) => invoke('bufferWrite', buffer),
  bufferDiscard: (id) => invoke('bufferDiscard', id),
  onEvent: (listener) => {
    if (!eventListeners.size) ipcRenderer.on('viewer:event', publish);
    const subscription = (event: DesktopEvent) => listener(event);
    eventListeners.add(subscription);
    return () => {
      eventListeners.delete(subscription);
      if (!eventListeners.size) ipcRenderer.removeListener('viewer:event', publish);
    };
  },
};
// Frames never cross contextBridge proxies. Transfer VideoFrames into the app's
// main world; its permanent receiver closes even frames for an unmounted plane.
sharedTexture?.setSharedTextureReceiver(async ({ importedSharedTexture }, id: string) => {
  const frame = importedSharedTexture.getVideoFrame();
  importedSharedTexture.release();
  try {
    window.postMessage({ type: 'viewer-browser-frame', id, frame }, '*', [frame]);
  } catch {
    frame.close();
  }
});
ipcRenderer.on(
  'viewer:browser-bitmap',
  (_event, value: { id: string; width: number; height: number; pixels: Uint8Array }) => {
    const pixels = new Uint8Array(value.pixels);
    window.postMessage(
      {
        type: 'viewer-browser-frame',
        id: value.id,
        width: value.width,
        height: value.height,
        pixels,
      },
      '*',
      [pixels.buffer],
    );
  },
);
contextBridge.exposeInMainWorld(
  'viewerDispatch',
  Object.freeze({
    set(id: string | undefined) {
      currentDispatch = typeof id === 'string' && id.length > 0 ? id : undefined;
    },
  }),
);
contextBridge.exposeInMainWorld('viewerNative', Object.freeze(api));
