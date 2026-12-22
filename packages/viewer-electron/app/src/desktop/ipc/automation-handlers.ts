import { tr } from '@/domain/language/text';
import type { BrowserWindow } from 'electron';
import path from 'node:path';
import type { ApiHandlers } from './schemas';
import type { Lenses } from '@/desktop/workspaces/lenses';
import type { Projects } from '@/desktop/workspaces/projects';
import type { Tours } from '@/desktop/workspaces/tours';
import type { Relationships } from '@/desktop/workspaces/relationships';
import type { Workflows } from '@/desktop/automation/workflows';
import type { WatchRules } from '@/desktop/automation/watch-rules';
import { chooseRemembered, type DialogAccess } from '@/desktop/native/dialogs';

type AutomationHandlers = Pick<
  ApiHandlers,
  'lens' | 'project' | 'tour' | 'workflow' | 'watchRules' | 'relationships'
>;
interface AutomationPorts {
  lenses: Pick<Lenses, 'list' | 'create' | 'apply' | 'trash' | 'share' | 'collapse'>;
  projects: Pick<Projects, 'read' | 'save'>;
  tours: Pick<Tours, 'read' | 'save' | 'stat'>;
  workflows: Pick<Workflows, 'request'>;
  watchRules: Pick<WatchRules, 'request'>;
  relationships: Pick<Relationships, 'request'>;
  fileAccess: DialogAccess;
  requireWindow(owner: number): BrowserWindow;
}

/** A workflow started here runs as the person's: a renderer cannot claim an agent's client. */
export function createAutomationHandlers(ports: AutomationPorts): AutomationHandlers {
  return {
    lens: async ([request]) => {
      if (request.kind === 'list') return ports.lenses.list(request.folder);
      if (request.kind === 'create')
        return ports.lenses.create(request.folder, request.name, request.ops);
      if (request.kind === 'apply')
        return ports.lenses.apply(request.folder, request.file, request.ops);
      if (request.kind === 'trash') return ports.lenses.trash(request.folder, request.file);
      if (request.kind === 'share') return ports.lenses.share(request.folder, request.file);
      await ports.lenses.collapse(request.lens, request.groups);
      return null;
    },
    project: async ([request], owner) => {
      if (request.kind === 'read') return ports.projects.read(request.file);
      if (request.kind === 'save')
        return ports.projects.save(request.file, request.revision, request.definition);
      const folder = await chooseRemembered(
        ports.fileAccess,
        ports.requireWindow(owner),
        {
          title:
            request.mode === 'open' ? tr('Open Project Folder') : tr('Create Project in Folder'),
          buttonLabel: request.mode === 'open' ? tr('Open Project') : tr('Choose Folder'),
          properties: ['openDirectory'],
          defaultPath: request.defaultPath,
        },
        true,
      );
      if (!folder) return null;
      return path.join(folder, 'viewer.project.jsonc');
    },
    tour: ([request]) =>
      request.kind === 'read'
        ? ports.tours.read(request.file)
        : request.kind === 'stat'
          ? ports.tours.stat(request.root, request.path, request.hash)
          : ports.tours.save(request.file, request.revision, request.definition),
    workflow: async ([request], owner) => {
      if (request.kind !== 'choose')
        return ports.workflows.request(
          request.kind === 'start'
            ? { ...request, context: { ...request.context, actor: 'user', clientID: undefined } }
            : request,
        );
      const create = request.mode === 'create';
      const chosen = await chooseRemembered(
        ports.fileAccess,
        ports.requireWindow(owner),
        {
          title: create ? tr('Create Workflow in Folder') : tr('Open Workflow'),
          buttonLabel: create ? tr('Choose Folder') : tr('Open Workflow'),
          properties: create ? ['openDirectory'] : ['openFile'],
          defaultPath: request.defaultPath,
          ...(request.mode === 'open'
            ? { filters: [{ name: 'Workflow JSONC', extensions: ['jsonc', 'json'] }] }
            : {}),
        },
        create,
      );
      if (!chosen) return null;
      return create ? path.join(chosen, 'viewer.workflow.jsonc') : chosen;
    },
    watchRules: ([request]) => ports.watchRules.request(request),
    relationships: ([request]) => ports.relationships.request(request),
  };
}
