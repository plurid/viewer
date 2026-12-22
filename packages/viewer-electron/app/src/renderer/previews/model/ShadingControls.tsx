import { tr } from '@/domain/language/text';
import { useEffect, useRef } from 'react';
import { IconButton } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { defaultModelAppearance, type ModelAppearance } from './appearance';
export function ShadingControls({
  id,
  value,
  change,
  close,
  hasDeformingMeshes,
}: {
  id: string;
  value: ModelAppearance;
  change(value: ModelAppearance): void;
  close(): void;
  hasDeformingMeshes: boolean;
}) {
  const fields = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fields.current?.querySelector('button')?.focus({ preventScroll: true });
  }, []);
  const unlit = value.shading === 'normals';
  return (
    <section
      className="model-shading-panel"
      id={id}
      aria-label={tr('Model shading')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <header>
        <strong>{tr('Shading')}</strong>
        <IconButton icon="close" label={tr('Close shading controls')} onClick={close} />
      </header>
      <div className="model-shading-fields" ref={fields}>
        <label>
          <span>{tr('Surface')}</span>
          <ChoiceButton
            label={tr('Model surface')}
            value={value.shading}
            choices={[
              { value: 'shaded', label: tr('Original materials') },
              { value: 'clay', label: tr('Clay') },
              { value: 'normals', label: tr('Normals') },
            ]}
            onChoose={(shading) =>
              change({ ...value, shading: shading as ModelAppearance['shading'] })
            }
          />
        </label>
        <label>
          <span>{tr('Lighting')}</span>
          <ChoiceButton
            label={tr('Model lighting')}
            value={value.lighting}
            disabled={unlit}
            choices={[
              { value: 'studio', label: tr('Studio') },
              { value: 'contrast', label: tr('Contrast') },
              { value: 'soft', label: tr('Soft') },
            ]}
            onChoose={(lighting) =>
              change({ ...value, lighting: lighting as ModelAppearance['lighting'] })
            }
          />
        </label>
        <label className="model-brightness">
          <span>
            {tr('Brightness')} <output>{Math.round(value.exposure * 100)}%</output>
          </span>
          <input
            aria-label={tr('Model brightness')}
            type="range"
            min="0.4"
            max="1.6"
            step="0.05"
            value={value.exposure}
            disabled={unlit}
            onChange={(event) => change({ ...value, exposure: Number(event.target.value) })}
          />
        </label>
        <label className="model-shading-toggle">
          <span>{tr('Show edges')}</span>
          <input
            type="checkbox"
            checked={value.edges}
            onChange={(event) => change({ ...value, edges: event.target.checked })}
          />
        </label>
        <label className="model-shading-toggle">
          <span>{tr('Shadows')}</span>
          <input
            type="checkbox"
            checked={value.shadows}
            disabled={unlit}
            onChange={(event) => change({ ...value, shadows: event.target.checked })}
          />
        </label>
        {hasDeformingMeshes && value.edges && (
          <p className="muted">
            {tr('Edges are shown on rigid meshes. Use Wireframe for animated surfaces.')}
          </p>
        )}
        <button onClick={() => change({ ...defaultModelAppearance })}>{tr('Reset shading')}</button>
      </div>
    </section>
  );
}
