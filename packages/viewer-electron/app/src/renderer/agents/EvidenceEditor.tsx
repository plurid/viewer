import { tr } from '@/domain/language/text';
import type { Assignment, WorkPlan } from '@/domain/agents/delegation';
export function EvidenceEditor({
  evidence,
  jobs,
  setEvidence,
  prefix = 'agent-text',
}: {
  evidence: WorkPlan['evidence'];
  jobs?: Assignment[];
  setEvidence(items: WorkPlan['evidence']): void;
  prefix?: string;
}) {
  return (
    <>
      {evidence.map((item, index) => (
        <section className="work-evidence" key={index}>
          <div className="work-heading">
            <label htmlFor={prefix + '-' + index}>
              {index + 1}. {item.name}
            </label>
            <button onClick={() => setEvidence(evidence.filter((_, i) => i !== index))}>
              {tr('Exclude')}
            </button>
          </div>
          {(item.source || item.session) && (
            <p>
              {tr(
                'Viewer keeps a local link to the original. Editing this excerpt detaches the link.',
              )}
            </p>
          )}
          <textarea
            id={prefix + '-' + index}
            rows={4}
            maxLength={32000}
            value={item.text}
            onChange={(e) =>
              setEvidence(
                evidence.map((entry, i) =>
                  i === index
                    ? {
                        name: entry.name,
                        text: e.currentTarget.value,
                        ...(entry.recipients ? { recipients: entry.recipients } : {}),
                      }
                    : entry,
                ),
              )
            }
          />
          {jobs && (jobs.length > 1 || item.recipients) && (
            <div className="work-actions">
              <span>{tr('Send to')}</span>
              {jobs.map((job, i) => (
                <label className="work-check" key={job.id}>
                  <input
                    type="checkbox"
                    aria-label={tr('Evidence {value} to assignment {value2}', {
                      value: index + 1,
                      value2: i + 1,
                    })}
                    checked={!item.recipients || item.recipients.includes(job.id)}
                    onChange={(event) => {
                      const selected = new Set(item.recipients ?? jobs.map((j) => j.id));
                      if (event.currentTarget.checked) selected.add(job.id);
                      else selected.delete(job.id);
                      setEvidence(
                        evidence.map((entry, n) =>
                          n === index
                            ? {
                                ...entry,
                                recipients: jobs.filter((j) => selected.has(j.id)).map((j) => j.id),
                              }
                            : entry,
                        ),
                      );
                    }}
                  />
                  {job.role === 'review' ? tr('Reviewer') : tr('Assignment')} {i + 1}
                </label>
              ))}
            </div>
          )}
        </section>
      ))}
      {evidence.length < 16 && (
        <div className="work-actions">
          <button onClick={() => setEvidence([...evidence, { name: 'Evidence', text: '' }])}>
            {tr('Add Evidence')}
          </button>
          <span>{tr('Only this brief and its evidence are shared.')}</span>
        </div>
      )}
    </>
  );
}
