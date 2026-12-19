import { namesServer } from './registry';
import type { CommandContext, CommandRegistry, ResolvedCommand } from './registry';
import { humanDefinitionCommand } from '../../domain/agents/safety';

/**
 * Window actions keep their own scope; publishing a file selection must not hide them. A plane
 * showing a server folder has no commands for an agent, which gains no authority on servers
 * (ADR 0023): there the list is the window's own.
 */
export function agentCatalog(
  registry: CommandRegistry,
  context: CommandContext,
): ResolvedCommand[] {
  const commands = namesServer(context)
    ? []
    : registry.list({
        paneID: context.paneID,
        context,
        scope: context.selection.length ? 'files' : context.folder ? 'folder' : 'preview',
      });
  const seen = new Set(commands.map(({ id }) => id));
  for (const command of registry.list({ sources: ['window'], context, scope: 'window' })) {
    if (seen.has(command.id)) continue;
    seen.add(command.id);
    commands.push(command);
  }
  return commands.filter((command) => !humanDefinitionCommand(command.id));
}
