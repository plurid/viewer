import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { actionValues } from '@/domain/automation/actions';
import type { ActionInput, ActionValues } from '@/domain/automation/actions';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { FormField } from '@/renderer/ui/FormField';

interface Request {
  title: string;
  inputs: ActionInput[];
  finish(value: ActionValues | undefined): void;
}
let pending: Request | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function requestParameters(
  title: string,
  inputs: ActionInput[],
): Promise<ActionValues | undefined> {
  if (!inputs.length) return Promise.resolve({});
  if (!listeners.size || pending)
    return Promise.reject(new Error(tr('Finish the current command form first.')));
  return new Promise((resolve) => {
    pending = {
      title,
      inputs,
      finish(value) {
        pending = undefined;
        for (const listener of listeners) listener();
        resolve(value);
      },
    };
    for (const listener of listeners) listener();
  });
}
export function ActionParameters() {
  const request = useSyncExternalStore(subscribe, () => pending);
  return request ? <Parameters key={request.title} request={request} /> : null;
}
function Parameters({ request }: { request: Request }) {
  useEffect(
    () => () => {
      if (pending === request) request.finish(undefined);
    },
    [request],
  );
  const [values, setValues] = useState<ActionValues>(() =>
    Object.fromEntries(
      request.inputs.map((input) => [
        input.name,
        input.initial ?? (input.kind === 'boolean' ? 'false' : ''),
      ]),
    ),
  );
  const [error, setError] = useState('');
  return (
    <Dialog title={request.title} onClose={() => request.finish(undefined)}>
      <form
        className="command-parameters dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            request.finish(actionValues(request.inputs, values));
          } catch (value) {
            setError(errorText(value));
          }
        }}
      >
        {request.inputs.map((input, index) =>
          input.kind === 'boolean' ? (
            // a checkbox keeps its text beside it, not above it
            <label key={input.name} className="dialog-field-toggle">
              <input
                type="checkbox"
                checked={values[input.name] === 'true'}
                data-autofocus={index === 0 || undefined}
                onChange={(event) =>
                  setValues({ ...values, [input.name]: String(event.target.checked) })
                }
              />
              {input.label}
            </label>
          ) : (
            <FormField key={input.name} label={input.label + (input.required ? ' *' : '')}>
              {input.kind === 'choice' ? (
                <ChoiceButton
                  label={input.label}
                  value={values[input.name] ?? ''}
                  placeholder={tr('Choose…')}
                  choices={(input.choices ?? []).map((value) => ({ value, label: value }))}
                  onChoose={(value) => setValues({ ...values, [input.name]: value })}
                />
              ) : (
                <input
                  aria-label={input.label}
                  type={input.kind === 'number' ? 'number' : 'text'}
                  step="any"
                  required={input.required}
                  maxLength={4000}
                  data-autofocus={index === 0 || undefined}
                  value={values[input.name]}
                  onChange={(event) => setValues({ ...values, [input.name]: event.target.value })}
                />
              )}
            </FormField>
          ),
        )}
        {error && <p role="alert">{trMessage(error)}</p>}
        <footer>
          <button type="button" onClick={() => request.finish(undefined)}>
            {tr('Cancel')}
          </button>
          <button className="primary" type="submit">
            {tr('Run')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
