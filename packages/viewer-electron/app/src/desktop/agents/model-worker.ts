import type { ModelProvider } from '@/domain/services';
import type { WorkUsage } from '@/domain/agents/delegation';
import { modelPermissionCovers } from '@/domain/models/permissions';
import {
  providerModelID,
  providerTakesImages,
  validProviderEndpoint,
} from '@/domain/models/providers';
import { ModelPermissionRequired, type ModelPermissions } from '@/desktop/models/model-permissions';
import { ProviderHTTPError } from '@/desktop/models/provider-errors';
import {
  generateOutputTokens,
  generateTimeout,
  ProviderOutputLimit,
  type Providers,
} from '@/desktop/models/providers';
import {
  answerShape,
  RetryableRequest,
  workInput,
  workInstructions,
  WorkProblem,
  type WorkAdapter,
} from './work-adapter';

export async function modelWorkers(
  current: () => readonly ModelProvider[],
  permissions: ModelPermissions,
  models: Pick<Providers, 'generate'>,
): Promise<WorkAdapter[]> {
  return Promise.all(
    structuredClone(current()).map(async (provider): Promise<WorkAdapter> => {
      const { id, kind, endpoint, name, effort } = provider;
      const model = providerModelID(kind, provider.model);
      const revision = permissions.agentRevisionOf(id);
      const valid = validProviderEndpoint(kind, endpoint);
      const permission = valid ? await permissions.get(provider) : null;
      const unavailable = !valid
        ? 'Review the endpoint in Settings → Models.'
        : !model
          ? 'Select a model in Settings → Models.'
          : !modelPermissionCovers(permission, provider, 'full-text', 'agent')
            ? 'Allow agents to send document text in Settings → Models.'
            : undefined;
      const images =
        providerTakesImages(kind) && modelPermissionCovers(permission, provider, 'images', 'agent');
      const consent = () => {
        const active = current().find((p) => p.id === id);
        if (
          !active ||
          active.model !== provider.model ||
          active.kind !== kind ||
          active.endpoint !== endpoint ||
          active.effort !== effort ||
          permissions.agentRevisionOf(id) !== revision
        )
          throw new WorkProblem('The model or its permissions changed. Review a new run.');
      };
      return {
        provider: {
          id: 'model:' + id,
          kind: 'model',
          revision: String(revision),
          name,
          model,
          endpoint,
          images,
          outputLimit: kind !== 'meta',
          costLimit: false,
          effort,
          unavailable,
        },
        async execute(turn, signal) {
          consent();
          if (unavailable) throw new WorkProblem(unavailable);
          if (turn.picture && !images)
            throw new WorkProblem('This provider cannot receive pictures.');
          let usage: WorkUsage | undefined;
          try {
            const answer = await models.generate(
              provider,
              workInstructions(turn),
              workInput(turn),
              answerShape,
              signal,
              turn.picture ? 'images' : 'full-text',
              'agent',
              {
                task: 'assignment',
                images: turn.picture ? [turn.picture] : [],
                timeout: Math.min(generateTimeout, turn.timeout),
                maxOutputTokens: turn.maxOutputTokens,
                usage: (value) => {
                  usage = value;
                },
              },
            );
            consent();
            return { answer, usage };
          } catch (error) {
            consent();
            signal.throwIfAborted();
            if (error instanceof ProviderHTTPError && (error.status === 429 || error.status >= 500))
              throw new RetryableRequest(
                error.status === 429
                  ? 'The provider reached a quota or rate limit.'
                  : 'The provider is unavailable.',
              );
            if (error instanceof ModelPermissionRequired)
              throw new WorkProblem('Review data permissions in Settings → Models.');
            if (error instanceof ProviderOutputLimit)
              throw new WorkProblem(
                turn.maxOutputTokens !== undefined && turn.maxOutputTokens < generateOutputTokens
                  ? 'The answer was cut off at this run’s output limit. Raise Output tokens and run it again.'
                  : `The answer was cut off at ${generateOutputTokens.toLocaleString('en-US')} output tokens, the most one request may use. Ask for a shorter answer or divide the assignment.`,
                usage,
              );
            throw new WorkProblem(
              'The model could not finish this assignment. Check the connection and permissions in Settings → Models.',
            );
          }
        },
      };
    }),
  );
}
