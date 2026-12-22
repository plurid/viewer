import { currentLanguage, tr } from '@/domain/language/text';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import type { ProvisionDistribution } from '@/domain/previews/data/provision';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { PreviewToolbar } from '@/renderer/previews/controls';
import { dateText, useInspected } from '@/renderer/previews/useInspected';
import './inspection.css';

const distributions: Readonly<Record<ProvisionDistribution, string>> = {
  development: tr('Development, on the listed devices'),
  'ad-hoc': tr('Ad hoc, on the listed devices'),
  'all-devices': tr('Any device: in-house or Developer ID'),
  store: tr('App Store'),
};
const expired = (value: string | undefined, now: number) =>
  !!value && !Number.isNaN(Date.parse(value)) && Date.parse(value) < now;

function Facts({ facts }: { facts: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="inspection-facts">
      {facts.map(
        ([label, value]) =>
          value !== undefined &&
          value !== '' && (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/**
 * A provisioning profile: its app, team, expiry, devices, entitlements and the developer
 * certificates it names. The envelope's signature is not checked, and the preview says so.
 */
export default function ProvisionPreview(context: PreviewContext) {
  const inspection = useInspected(context, 'provision');
  const [now] = useState(() => Date.now());
  if (inspection.status === 'loading') return <Loading label={tr('Reading profile…')} />;
  if (inspection.status === 'failed')
    return (
      <PreviewFailure
        context={context}
        icon="warning"
        title={tr("Can't read this profile")}
        detail={inspection.message}
      />
    );
  const profile = inspection.file;
  const lapsed = expired(profile.expires, now);
  return (
    <div className="inspection-viewer">
      <PreviewToolbar context={context}>
        <span className="toolbar-spacer" />
        <span className="muted tabular">
          {profile.distribution === 'all-devices'
            ? tr('All devices')
            : plural(profile.devices, 'device', 'devices')}{' '}
          · {plural(profile.entitlements.length, 'entitlement', 'entitlements')}
        </span>
      </PreviewToolbar>
      <div className="inspection-scroll">
        <p className="inspection-note">{tr('Viewer does not check this profile’s signature.')}</p>
        <article className="inspection-card" aria-label={tr('Profile')}>
          <header>
            <h3>{profile.name || tr('Untitled profile')}</h3>
            <span className={lapsed ? 'inspection-badge warning' : 'inspection-badge'}>
              {lapsed ? tr('Expired') : tr('Not expired')}
            </span>
          </header>
          {lapsed && (
            <p className="inspection-warning">
              {tr('Expired on {dateText}.', { dateText: dateText(profile.expires) })}
            </p>
          )}
          <Facts
            facts={[
              [tr('App ID'), <span className="inspection-mono">{profile.appID}</span>],
              [tr('App ID name'), profile.appIDName],
              [
                tr('Team'),
                [profile.team, profile.teamIDs.length ? `(${profile.teamIDs.join(', ')})` : '']
                  .filter(Boolean)
                  .join(' '),
              ],
              [tr('Distribution'), distributions[profile.distribution]],
              [tr('Platforms'), profile.platforms.join(', ')],
              [tr('Created'), dateText(profile.created)],
              [tr('Expires'), dateText(profile.expires)],
              [
                tr('Devices'),
                profile.distribution === 'all-devices'
                  ? tr('All')
                  : profile.devices.toLocaleString(currentLanguage()),
              ],
              ['UUID', profile.uuid && <span className="inspection-mono">{profile.uuid}</span>],
            ]}
          />
        </article>
        <article className="inspection-card" aria-label={tr('Entitlements')}>
          <header>
            <h3>{tr('Entitlements')}</h3>
          </header>
          {profile.entitlements.length ? (
            <dl className="inspection-facts">
              {profile.entitlements.map(({ key, value }) => (
                <div key={key}>
                  <dt className="inspection-mono">{key}</dt>
                  <dd>{value === 'Yes' || value === 'No' ? tr(value) : value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="inspection-note">{tr('The profile grants no entitlements.')}</p>
          )}
        </article>
        <article className="inspection-card" aria-label={tr('Developer certificates')}>
          <header>
            <h3>{tr('Developer certificates')}</h3>
          </header>
          {profile.certificates.length ? (
            <ul className="inspection-list">
              {profile.certificates.map((certificate, index) => (
                <li key={index}>
                  <strong>{certificate.subject}</strong>
                  {certificate.validTo && (
                    <span
                      className={expired(certificate.validTo, now) ? 'inspection-warning' : 'muted'}
                    >
                      {expired(certificate.validTo, now) ? tr('Expired on') : tr('Expires')}{' '}
                      {dateText(certificate.validTo)}
                    </span>
                  )}
                  {certificate.sha1 && (
                    <span className="inspection-mono muted">
                      {tr('SHA-1 {sha1}', { sha1: certificate.sha1 })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="inspection-note">{tr('The profile names no developer certificates.')}</p>
          )}
        </article>
      </div>
    </div>
  );
}
