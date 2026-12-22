import { tr } from '@/domain/language/text';
/** Settings → Privacy: what stays on this Mac, and each service that can receive what a person
 * chooses to send. A new route off this Mac gets its own sentence here. */
export function PrivacyInformation({
  showLicense = false,
  showUpdates = true,
}: {
  showLicense?: boolean;
  /** The direct build checks for its own updates; the App Store updates its build. */
  showUpdates?: boolean;
}) {
  return (
    <div className="privacy-information">
      <p>
        {tr(
          'Your files, search indexes and previews stay on this Mac, apart from what you send to the services below. Viewer has no ads or analytics.',
        )}
      </p>
      <p>
        {tr(
          'A model receives only the file data you approve, at the endpoint you set. Revoke it in Models; a provider may keep what it already received.',
        )}
      </p>
      <p>
        {tr(
          'Dictation with a hosted provider sends each recording to the provider you allow in Speech. Dictation on this Mac sends nothing.',
        )}
      </p>
      <p>
        {tr(
          'Generate 3D sends the reviewed photo and its object mask to fal.ai, after you confirm each one.',
        )}
      </p>
      <p>{tr('API keys are encrypted by macOS and kept out of config.jsonc.')}</p>
      <p>{tr('Agents connect only from this Mac, to the folders you allow in Agents.')}</p>
      <p>
        {showUpdates
          ? tr(
              'Update checks send nothing about your files, and no report leaves this Mac unless you send it to source@plurid.com.',
            )
          : tr('No report leaves this Mac unless you send it to source@plurid.com.')}
      </p>
      {showLicense && (
        <p>
          {tr('Your license key holds your purchase email and is checked on this Mac, offline.')}
        </p>
      )}
    </div>
  );
}
