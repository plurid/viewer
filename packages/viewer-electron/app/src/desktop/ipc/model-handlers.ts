import { tr } from '@/domain/language/text';
import type { BrowserWindow } from 'electron';
import type { DesktopEvent } from '@/domain/contracts';
import { modelDataLabels, modelEndpoint } from '@/domain/models/permissions';
import type { ApiHandlers } from './schemas';
import type { SettingsService } from '@/desktop/preferences/settings';
import { providerBinding, type Credentials, type Providers } from '@/desktop/models/providers';
import type { ModelPermissions } from '@/desktop/models/model-permissions';
import { ModelPermissionRequired } from '@/desktop/models/model-permissions';
import { confirmNatively } from '@/desktop/native/native-confirmation';
import type { FileAccess } from '@/desktop/files/file-access';
import { guessFile } from '@/desktop/models/file-guess';

type ModelHandlers = Pick<
  ApiHandlers,
  | 'providerCredential'
  | 'providerModels'
  | 'providerCheck'
  | 'providerPermissionGet'
  | 'providerPermissionSet'
  | 'providerPermissionAgents'
  | 'identifyFile'
>;
interface ModelPorts {
  settings: SettingsService;
  credentials: Credentials;
  providers: Providers;
  modelPermissions: ModelPermissions;
  fileAccess: Pick<FileAccess, 'require'>;
  window(sender: number): BrowserWindow | undefined;
  emit(event: DesktopEvent): void;
}

/** Credentials and data consent remain bound to the provider's current endpoint. */
export function createModelHandlers(ports: ModelPorts): ModelHandlers {
  const requireProvider = (id: string) => {
    const selected = ports.settings.snapshot().settings.providers.find((item) => item.id === id);
    if (!selected) throw new Error('This provider was removed. Add it again in Settings → Models.');
    return selected;
  };
  return {
    providerCredential: async (args) => {
      const provider = ports.settings
        .snapshot()
        .settings.providers.find((item) => item.id === args[0]);
      if (!args[1]) {
        if (provider) await ports.modelPermissions.set(provider, null);
        ports.emit({ type: 'model-permission', providerID: args[0] });
      } else if (!provider)
        // a key is tied to its provider's endpoint as it is saved: one without a provider was not
        throw new Error('Save the provider in Settings → Models before entering its key.');
      await ports.credentials.set(
        args[0],
        args[1],
        provider ? providerBinding(provider) : undefined,
      );
      ports.settings.announce();
      return;
    },
    providerModels: (args) => {
      const provider = ports.settings
        .snapshot()
        .settings.providers.find((provider) => provider.id === args[0]);
      if (!provider)
        throw new Error('This provider was removed. Add it again in Settings → Models.');
      return ports.providers.models(provider);
    },
    providerCheck: ([request]) =>
      ports.providers.check(requireProvider(request.providerID), request.kind),
    providerPermissionGet: ([id]) => ports.modelPermissions.get(requireProvider(id)),
    providerPermissionSet: async ([id, endpoint, level], senderID) => {
      const provider = requireProvider(id);
      if (modelEndpoint(provider) !== modelEndpoint({ endpoint }))
        throw new Error(
          'The provider endpoint changed. Review its new address before allowing data access.',
        );
      // A renderer could store this approval by itself, and with it send document text to any
      // https host it had configured: the person grants it here, natively.
      if (
        level &&
        !(await confirmNatively(
          ports.window(senderID),
          tr('Allow Viewer to send {data} to {provider}?', {
            data: tr(modelDataLabels[level]),
            provider: provider.name,
          }),
          tr(
            'Actions using this provider send your instructions and that data to:\n{modelEndpoint}\n\nYou can revoke this in Settings → Models.',
            { modelEndpoint: modelEndpoint(provider) },
          ),
          tr('Allow'),
        ))
      )
        throw new Error('Model data access was not allowed.');
      await ports.modelPermissions.set(provider, level);
      ports.emit({ type: 'model-permission', providerID: provider.id });
    },
    providerPermissionAgents: async ([id, endpoint, allow], senderID) => {
      const provider = requireProvider(id);
      if (modelEndpoint(provider) !== modelEndpoint({ endpoint }))
        throw new Error(
          'The provider endpoint changed. Review its new address before allowing data access.',
        );
      const permissionRevision = ports.modelPermissions.revisionOf(provider.id);
      const permission = await ports.modelPermissions.get(provider);
      if (allow && !permission) throw new ModelPermissionRequired();
      if (
        allow &&
        permission &&
        !(await confirmNatively(
          ports.window(senderID),
          tr('Let actions agents start send {data} to {provider}?', {
            data: tr(modelDataLabels[permission.level]),
            provider: provider.name,
          }),
          tr(
            "An agent's request to run an action then sends your files' data to:\n{modelEndpoint}\n\nYou can turn this off in Settings → Models.",
            { modelEndpoint: modelEndpoint(provider) },
          ),
          tr('Allow'),
        ))
      )
        throw new Error('Agent access to model data was not allowed.');
      await ports.modelPermissions.allowAgents(
        provider,
        allow,
        allow ? permission?.level : undefined,
        allow ? permissionRevision : undefined,
      );
      ports.emit({ type: 'model-permission', providerID: provider.id });
    },
    // asked for from a preview Viewer cannot show; an answer that takes longer is not waited for
    identifyFile: ([file]) =>
      guessFile(
        file,
        ports.settings.snapshot().settings,
        (...generate) => ports.providers.generate(...generate),
        (files) => ports.fileAccess.require(files),
        AbortSignal.timeout(30000),
      ),
  };
}
