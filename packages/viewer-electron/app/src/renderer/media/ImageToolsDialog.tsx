import { countedText, tr, trMessage } from '@/domain/language/text';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FileEntry, ViewerAPI } from '@/domain/contracts';
import { imagePresetPlan } from '@/domain/operations/export-presets';
import type { ImageExportPreset } from '@/domain/operations/export-presets';
import { imageTransformSchema, transformExtension } from '@/domain/operations/transforms';
import type { ImageTransform } from '@/domain/operations/transforms';
import { sourceVersion } from '@/domain/files/inspection';
import { baseName } from '@/domain/workspaces/planes';
import { Dialog, Failure, Loading } from '@/renderer/ui/primitives';
import { plural } from '@/domain/plural';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { DestinationField } from '@/renderer/ui/DestinationField';
import { FileNameField, fileNameError } from '@/renderer/ui/FileNameField';
import { FormField } from '@/renderer/ui/FormField';
import { NumberField } from '@/renderer/ui/NumberField';
import { useHomeText } from '@/renderer/ui/PathLabel';
import { measureLocalPoint } from '@/renderer/ui/projectedResize';
import type { Point } from '@/renderer/ui/projectedResize';
import { report } from '@/renderer/state/store';
import { useExportJobs } from '@/renderer/operations/useExportJobs';
import { useWorkspace } from '@/renderer/workspace/context';
import './image-tools.css';
import { statusLabel } from '@/renderer/ui/status-labels';
import { isActiveJob } from '@/domain/operations/jobs';
import { errorText } from '@/renderer/ui/error-text';

type CropGesture =
  | {
      local(point: Point): Point | undefined;
      start: Point;
      before?: ImageTransform['crop'];
    }
  | undefined;

function exportDimensions(width: number, height: number, plan: ImageTransform) {
  const sourceWidth = plan.crop?.width ?? width;
  const sourceHeight = plan.crop?.height ?? height;
  let scaleX = plan.width ? plan.width / sourceWidth : 1;
  let scaleY = plan.height ? plan.height / sourceHeight : 1;
  if (plan.fit !== 'fill') {
    const scale =
      plan.width && plan.height
        ? plan.fit === 'cover'
          ? Math.max(scaleX, scaleY)
          : Math.min(scaleX, scaleY)
        : plan.width
          ? scaleX
          : scaleY;
    scaleX = scale;
    scaleY = scale;
  }
  const resizedWidth = Math.max(1, Math.round(sourceWidth * Math.min(1, scaleX)));
  const resizedHeight = Math.max(1, Math.round(sourceHeight * Math.min(1, scaleY)));
  const outputWidth =
    plan.fit === 'cover' && plan.width ? Math.min(plan.width, resizedWidth) : resizedWidth;
  const outputHeight =
    plan.fit === 'cover' && plan.height ? Math.min(plan.height, resizedHeight) : resizedHeight;
  return {
    width: outputWidth,
    height: outputHeight,
    keepsSize:
      (scaleX > 1 || scaleY > 1) && outputWidth === sourceWidth && outputHeight === sourceHeight,
  };
}

export function ImageToolsDialog({
  files,
  paneID,
  onClose,
  initial,
}: {
  files: FileEntry[];
  paneID?: string;
  onClose(): void;
  initial?: ImageExportPreset;
}) {
  const workspace = useWorkspace();
  const [plan, setPlan] = useState(() => imagePresetPlan(initial));
  const [inspection, setInspection] = useState<Awaited<ReturnType<ViewerAPI['imageInspect']>>>();
  const [decoded, setDecoded] = useState<HTMLImageElement>(),
    [previewError, setPreviewError] = useState(''),
    [previewAttempt, setPreviewAttempt] = useState(0);
  const [folder, setFolder] = useState(files[0]!.parent),
    [name, setName] = useState(baseName(files[0]!.path).replace(/\.[^.]+$/, '') + ' converted');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [cropMode, setCropMode] = useState(false),
    [jobID, setJobID] = useState<string>();
  const preview = useRef<HTMLDivElement>(null),
    imageBox = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [bounds, setBounds] = useState({ width: 640, height: 420 });
  const drag = useRef<CropGesture>(undefined);
  const extension = transformExtension(plan.format);
  const nameError = fileNameError(name, extension);
  const tracking = useExportJobs(jobID ? [jobID] : []);
  const [job] = tracking.jobs;
  const working = busy || tracking.working;
  useEffect(() => {
    let live = true,
      resource: string | undefined;
    setInspection(undefined);
    setPreviewError('');
    void window.viewer
      .imageInspect(files[0]!.path)
      .then((value) => {
        if (!live) {
          void window.viewer.release(value.preview.id);
          return;
        }
        resource = value.preview.id;
        setInspection(value);
      })
      .catch((error) => {
        if (live) setPreviewError(String(error.message || error));
      });
    const off = window.viewer.onEvent((event) => {
      if (
        event.type === 'file-access' &&
        files.some(
          (file) =>
            file.path === event.path || file.path.startsWith(event.path.replace(/\/$/, '') + '/'),
        )
      ) {
        setInspection(undefined);
        setPreviewError(tr('File access changed. Try again to check the image.'));
        if (resource) void window.viewer.release(resource).catch(() => {});
      }
    });
    return () => {
      live = false;
      off();
      if (resource) void window.viewer.release(resource).catch(() => {});
    };
  }, [files, previewAttempt]);
  useEffect(() => {
    if (!preview.current) return;
    const observer = new ResizeObserver(() =>
      setBounds({ width: preview.current!.clientWidth, height: preview.current!.clientHeight }),
    );
    observer.observe(preview.current);
    return () => observer.disconnect();
  }, []);
  const swapped = plan.rotate === 90 || plan.rotate === 270;
  const width = inspection ? (swapped ? inspection.height : inspection.width) : 1,
    height = inspection ? (swapped ? inspection.width : inspection.height) : 1;
  const scale = Math.max(
    0.001,
    Math.min((bounds.width - 36) / width, (bounds.height - 36) / height),
  );
  useEffect(() => {
    setDecoded(undefined);
    if (!inspection) return;
    const image = new Image();
    let live = true;
    const timer = setTimeout(() => {
      if (live) setPreviewError(tr('The image preview is taking longer than expected.'));
    }, 15000);
    image.onload = () => {
      if (!live) return;
      clearTimeout(timer);
      setPreviewError('');
      setDecoded(image);
    };
    image.onerror = () => {
      if (!live) return;
      clearTimeout(timer);
      setPreviewError(tr("Viewer couldn't read this image."));
    };
    image.src = inspection.preview.url;
    return () => {
      live = false;
      clearTimeout(timer);
      image.src = '';
    };
  }, [inspection]);
  useLayoutEffect(() => {
    if (!decoded || !canvas.current) return;
    const element = canvas.current;
    const paint = () => {
      element.width = swapped ? decoded.naturalHeight : decoded.naturalWidth;
      element.height = swapped ? decoded.naturalWidth : decoded.naturalHeight;
      const context = element.getContext('2d');
      if (!context) {
        setPreviewError(tr("Viewer couldn't draw the preview."));
        return;
      }
      context.translate(element.width / 2, element.height / 2);
      context.rotate((plan.rotate * Math.PI) / 180);
      context.drawImage(decoded, -decoded.naturalWidth / 2, -decoded.naturalHeight / 2);
    };
    paint();
    const appearance = new MutationObserver(paint);
    appearance.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-look'],
    });
    return () => appearance.disconnect();
  }, [decoded, plan.rotate, swapped, bounds.width, bounds.height]);
  const exportImages = async () => {
    if (working) return;
    setBusy(true);
    setJobID(undefined);
    setError('');
    try {
      const normalized = imageTransformSchema.parse(plan);
      const extension = transformExtension(normalized.format);
      const filename = name + '.' + extension;
      const id = await window.viewer.operate({
        kind: 'convert',
        sources: files.map((file) => file.path),
        destination: folder,
        ...(files.length === 1 ? { name: filename } : {}),
        transform: normalized,
        expectedSources: files.map((file) => ({ path: file.path, version: sourceVersion(file) })),
      });
      setJobID(id);
    } catch (error) {
      setError(String(errorText(error) || error));
    } finally {
      setBusy(false);
    }
  };
  const crop = plan.crop;
  const output = inspection ? exportDimensions(width, height, plan) : undefined;
  const exported = output && {
    width: output.width,
    height: output.height,
    format: plan.format === 'webp' ? 'WebP' : plan.format.toUpperCase(),
  };
  const shownError = useHomeText(
    error ||
      tracking.problem ||
      (job?.status === 'failed'
        ? job.errors[0]?.message ||
          tr('Image export failed. Check the source and destination and try again.')
        : ''),
  );
  const status = useHomeText(
    job
      ? [statusLabel(job.status), job.detail].filter(Boolean).join(' · ')
      : busy || tracking.starting
        ? tr('Preparing export…')
        : tr('Originals are kept.'),
  );
  return (
    <Dialog
      title={
        files.length === 1
          ? tr('Image Tools · {name}', { name: files[0]!.name })
          : tr('Image Tools · {count}', { count: plural(files.length, 'image') })
      }
      onClose={onClose}
      wide
      className="image-tools-dialog"
    >
      <div className="image-tools-body">
        <div className="image-tools-preview" ref={preview}>
          {previewError ? (
            <Failure
              title={tr("Can't show the image preview")}
              detail={previewError}
              onRetry={() => setPreviewAttempt((value) => value + 1)}
            />
          ) : !inspection || !decoded ? (
            <Loading label={tr('Reading image…')} />
          ) : (
            <div
              ref={imageBox}
              className={`image-tools-canvas ${cropMode ? 'is-cropping' : ''}`}
              style={{ width: width * scale, height: height * scale }}
              onPointerDown={(event) => {
                if (!cropMode || event.button !== 0) return;
                event.preventDefault();
                const local = measureLocalPoint(event.currentTarget),
                  start = local({ x: event.clientX, y: event.clientY });
                if (!start) return;
                drag.current = { local, start, before: crop };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const gesture = drag.current;
                if (!gesture) return;
                const current = gesture.local({ x: event.clientX, y: event.clientY });
                if (!current) return;
                const clamp = (value: number, maximum: number) =>
                  Math.max(0, Math.min(maximum, Math.round(value / scale)));
                const left = clamp(Math.min(gesture.start.x, current.x), width),
                  right = clamp(Math.max(gesture.start.x, current.x), width);
                const top = clamp(Math.min(gesture.start.y, current.y), height),
                  bottom = clamp(Math.max(gesture.start.y, current.y), height);
                const x = left,
                  y = top,
                  cropWidth = right - left,
                  cropHeight = bottom - top;
                if (cropWidth > 0 && cropHeight > 0)
                  setPlan((plan) => ({
                    ...plan,
                    crop: { x, y, width: cropWidth, height: cropHeight },
                  }));
              }}
              onPointerUp={() => {
                drag.current = undefined;
              }}
              onPointerCancel={() => {
                const before = drag.current?.before;
                drag.current = undefined;
                setPlan((plan) => ({ ...plan, crop: before }));
              }}
            >
              <canvas ref={canvas} aria-label={tr('Source image and crop')} />
              {crop && (
                <div
                  className="image-tools-crop"
                  style={{
                    left: (crop.x / width) * 100 + '%',
                    top: (crop.y / height) * 100 + '%',
                    width: (crop.width / width) * 100 + '%',
                    height: (crop.height / height) * 100 + '%',
                  }}
                />
              )}
            </div>
          )}
        </div>
        <div className="image-tools-options dialog-form">
          <FormField label={tr('Format')}>
            <ChoiceButton
              label={tr('Image output format')}
              value={plan.format}
              choices={[
                { value: 'webp', label: tr('WebP') },
                { value: 'avif', label: tr('AVIF') },
                { value: 'jpeg', label: tr('JPEG') },
                { value: 'png', label: tr('PNG') },
              ]}
              onChoose={(format) =>
                setPlan((plan) => ({ ...plan, format: format as ImageTransform['format'] }))
              }
            />
          </FormField>
          {plan.format !== 'png' && (
            <FormField label={tr('Quality · {quality}', { quality: plan.quality })}>
              <input
                aria-label={tr('Image quality')}
                type="range"
                min={1}
                max={100}
                value={plan.quality}
                onChange={(event) =>
                  setPlan((plan) => ({ ...plan, quality: Number(event.target.value) }))
                }
              />
            </FormField>
          )}
          <div className="image-size-controls">
            {inspection && (
              <p className="muted">
                {files.length > 1 ? tr('First image: ') : ''}
                {tr('{width} × {height} px', {
                  width: inspection.width,
                  height: inspection.height,
                })}
                {inspection.alpha ? tr(', transparent') : ''}
              </p>
            )}
            <div className="image-tools-dimensions">
              <FormField label={tr('Width')}>
                <NumberField
                  aria-label={tr('Output width')}
                  empty
                  min={1}
                  max={32768}
                  placeholder={tr('Original')}
                  value={plan.width}
                  onCommit={(width) => setPlan((plan) => ({ ...plan, width }))}
                />
              </FormField>
              <FormField label={tr('Height')}>
                <NumberField
                  aria-label={tr('Output height')}
                  empty
                  min={1}
                  max={32768}
                  placeholder={tr('Original')}
                  value={plan.height}
                  onCommit={(height) => setPlan((plan) => ({ ...plan, height }))}
                />
              </FormField>
            </div>
            {output && (
              <>
                <p role="status">
                  {files.length > 1
                    ? tr('First image exports {width} × {height} px {format}', exported)
                    : tr('Exports {width} × {height} px {format}', exported)}
                </p>
                {output.keepsSize && (
                  <p className="muted">
                    {tr('Already smaller than the target; keeps {width} × {height}.', {
                      width: output.width,
                      height: output.height,
                    })}
                  </p>
                )}
              </>
            )}
          </div>
          <FormField label={tr('Resize')}>
            <ChoiceButton
              label={tr('Image resize fit')}
              value={plan.fit}
              choices={[
                { value: 'inside', label: tr('Fit · keep aspect ratio') },
                { value: 'cover', label: tr('Fill and crop') },
                { value: 'fill', label: tr('Stretch to size') },
              ]}
              onChoose={(fit) =>
                setPlan((plan) => ({ ...plan, fit: fit as ImageTransform['fit'] }))
              }
            />
          </FormField>
          <div className="image-tools-crop-actions">
            <button
              aria-pressed={cropMode}
              disabled={!inspection}
              onClick={() => {
                setCropMode((value) => !value);
                if (!crop && !cropMode)
                  setPlan((plan) => ({ ...plan, crop: { x: 0, y: 0, width, height } }));
              }}
            >
              {tr('Crop')}
            </button>
            <button
              disabled={!crop}
              onClick={() => {
                setCropMode(false);
                setPlan((plan) => ({ ...plan, crop: undefined }));
              }}
            >
              {tr('Reset Crop')}
            </button>
            <button
              onClick={() =>
                setPlan((plan) => ({
                  ...plan,
                  rotate: ((plan.rotate + 90) % 360) as ImageTransform['rotate'],
                  crop: undefined,
                }))
              }
            >
              {tr('Rotate')}
            </button>
          </div>
          {crop && files.length > 1 && (
            <p className="muted">{tr('The crop applies to every image.')}</p>
          )}
          {crop && (
            <div className="image-tools-dimensions">
              {(['x', 'y', 'width', 'height'] as const).map((field) => (
                <FormField key={field} label={tr('Crop {field}', { field })}>
                  <NumberField
                    aria-label={tr('Crop {field}', { field })}
                    min={field === 'x' || field === 'y' ? 0 : 1}
                    max={
                      field === 'x'
                        ? width - crop.width
                        : field === 'y'
                          ? height - crop.height
                          : field === 'width'
                            ? width - crop.x
                            : height - crop.y
                    }
                    value={crop[field]}
                    onCommit={(value) =>
                      setPlan((plan) => ({ ...plan, crop: { ...crop, [field]: value } }))
                    }
                  />
                </FormField>
              ))}
            </div>
          )}
          <FormField label={tr('Metadata')}>
            <ChoiceButton
              label={tr('Image metadata policy')}
              value={plan.metadata}
              choices={[
                { value: 'safe', label: tr('Keep color and credit · remove GPS') },
                { value: 'strip', label: tr('Remove metadata') },
                { value: 'all', label: tr('Keep all · includes location') },
              ]}
              onChoose={(metadata) =>
                setPlan((plan) => ({ ...plan, metadata: metadata as ImageTransform['metadata'] }))
              }
            />
          </FormField>
          {plan.format === 'jpeg' && (
            <FormField label={tr('Transparency background')}>
              <input
                type="color"
                aria-label={tr('JPEG background color')}
                value={plan.background}
                onChange={(event) =>
                  setPlan((plan) => ({ ...plan, background: event.target.value }))
                }
              />
            </FormField>
          )}
          {files.length === 1 && (
            <FileNameField
              value={name}
              extension={extension}
              onChange={setName}
              folder={folder}
              disabled={working}
            />
          )}
          <DestinationField path={folder} onChange={setFolder} disabled={working} />
        </div>
      </div>
      {shownError && (
        <p className="dialog-error" role="alert">
          {trMessage(shownError)}
        </p>
      )}
      <footer>
        <span className="muted" role="status">
          {status}
        </span>
        <span className="toolbar-spacer" />
        {job?.completed[0]?.destination && (
          <button
            onClick={() =>
              void workspace
                .openPath(job.completed[0]!.destination!, {
                  paneID,
                  linked: !!paneID,
                  activate: true,
                })
                .then(onClose)
                .catch(report)
            }
          >
            {tr('Open Result')}
          </button>
        )}
        <button onClick={onClose}>{tr('Close')}</button>
        {job && isActiveJob(job) && (
          <button onClick={() => void window.viewer.cancelJob(job.id).catch(report)}>
            {tr('Cancel Export')}
          </button>
        )}
        <button
          className="primary"
          disabled={
            working ||
            !inspection ||
            !!previewError ||
            !folder.trim() ||
            (files.length === 1 && !!nameError)
          }
          onClick={() => void exportImages()}
        >
          {busy
            ? tr('Preparing…')
            : files.length === 1
              ? tr('Export Image')
              : countedText(files.length, 'Export {count} Image', 'Export {count} Images')}
        </button>
      </footer>
    </Dialog>
  );
}
