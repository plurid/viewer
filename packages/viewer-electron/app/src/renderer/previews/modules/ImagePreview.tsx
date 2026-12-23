import { measured, tr } from '@/domain/language/text';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ImagePart } from '@/domain/files/inspection';
import { PhotoCompanions } from '@/renderer/previews/images/PhotoCompanions';
import { usePreviewState } from '@/renderer/previews/state';
import type { PreviewContext, QuarterTurn } from '@/renderer/previews/contracts';
import {
  PreviewToolbar,
  usePreviewCommands,
  useSelectionReader,
} from '@/renderer/previews/controls';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { usePreviewKeys } from '@/renderer/previews/keys';
import {
  containedSize,
  normalAngle,
  savedTurn,
  sideways,
  turnPoint,
  turnedFit,
  useRotateGesture,
} from '@/renderer/previews/rotation';
import { headerItem } from '@/renderer/workspace/header-overflow';
import { pinchScale, pinchZooms } from '@/renderer/workspace/pinch';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import { transformableImage } from '@/domain/operations/image-conversions';
import { optimizable } from '@/domain/operations/optimization';
import { boxRegion, fitRegion } from '@/domain/files/regions';
import { shortcutFor, shortcutGlyphs, withShortcut } from '@/domain/preferences/shortcuts';
import { EvidenceOverlay } from '@/renderer/previews/EvidenceOverlay';
import { CodeList, CodeOutlines, useImageCodes } from '@/renderer/previews/images/ImageCodes';
import { getState } from '@/renderer/state/store';

/** The stage's margin around a fitted picture (previews.css, `.image-stage img`). */
const stageMargin = 40;
const zoomLimits = { least: 0.1, most: 20 };
const clampZoom = (value: number) => Math.max(zoomLimits.least, Math.min(zoomLimits.most, value));
/** Where a picture is drawn: its stage, less the margin around it. */
const roomOf = (stage: HTMLElement) => ({
  width: stage.clientWidth - stageMargin,
  height: stage.clientHeight - stageMargin,
});
/** Why Save Rotated Copy waits, said to a pointer, the keyboard, VoiceOver and ⌘K alike. */
const copyWaits = tr('Turn the picture first, then save it turned.');

export default function ImagePreview(
  context: PreviewContext & { imagePart?: ImagePart; partLabel?: string },
) {
  const { imagePart, partLabel } = context;
  const { resource, active, interactive } = context;
  const [zoom, setZoom] = usePreviewState(context, 'image.zoom', 1);
  const [pan, setPan] = usePreviewState(context, 'image.pan', { x: 0, y: 0 });
  // the view's quarter turn, clockwise, remembered with the file's view; the picture never turns
  const [saved, setSaved] = usePreviewState<unknown>(context, 'image.turn', 0);
  const turn = savedTurn(saved);
  // The turn as drawn, counting whole turns: from 270 a quarter on is 360, not 0, so the
  // picture turns a quarter on rather than three back.
  const [spin, setSpin] = useState(turn);
  // how far two fingers have turned it on the trackpad, until they stop
  const [twist, setTwist] = useState(0);
  const twisting = useRef(0);
  // a quarter turn eases into place; a twist follows the fingers as they go
  const [easing, setEasing] = useState(false);
  const [loaded, setLoaded] = useState({ width: 0, height: 0 });
  const byteLimited = resource.entry.size > 64000000;
  const large =
    (!!resource.dimensions &&
      resource.dimensions.width * resource.dimensions.height >
        (context.limits?.maxImagePixels ?? 64000000)) ||
    byteLimited;
  const [thumbnail, setThumbnail] = useState('');
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  useEffect(() => {
    if (!large || byteLimited) return;
    let live = true;
    setThumbnail('');
    setThumbnailFailed(false);
    void context.services
      .thumbnail(resource.entry.path, 512)
      .then((value) => {
        if (!live) return;
        if (value) setThumbnail(value);
        else setThumbnailFailed(true);
      })
      .catch(() => {
        if (live) setThumbnailFailed(true);
      });
    return () => {
      live = false;
    };
  }, [large, byteLimited, resource.entry.path, context.services]);
  const [error, setError] = useState(false);
  const available = !error && !byteLimited && !thumbnailFailed && (!large || !!thumbnail);
  const stage = useRef<HTMLDivElement>(null);
  useSelectionReader(() => {
    const image = stage.current?.querySelector('img');
    if (!image || !loaded.width) return;
    return {
      name: partLabel ?? tr('Image'),
      text:
        (partLabel ? partLabel + ' · ' : '') +
        tr('Displayed source · {width} × {height} px · Zoom {zoom} · Rotation {turn}°', {
          width: loaded.width,
          height: loaded.height,
          zoom,
          turn,
        }),
      ...(!turn && !twist
        ? {
            anchor: {
              kind: 'image' as const,
              ...(imagePart ? { part: imagePart } : {}),
              x: 0,
              y: 0,
              width: 1,
              height: 1,
            },
            target: image.getBoundingClientRect(),
          }
        : {}),
    };
  });
  const [room, setRoom] = useState({ width: 0, height: 0 });
  // The codes in the picture are read when the person asks, and for the picture as a whole: a
  // frame or layer of it is not what the desktop reads.
  const readsCodes =
    available &&
    !imagePart &&
    !!context.services.imageCodes &&
    getState().bootstrap.platform === 'darwin';
  const [codesShown, setCodesShown] = useState(false);
  const [currentCode, setCurrentCode] = useState<number>();
  useEffect(() => {
    setCodesShown(false);
    setCurrentCode(undefined);
  }, [resource.id]);
  const codes = useImageCodes(context, codesShown && readsCodes);
  const source = context.evidence?.anchor;
  const region =
    source?.kind === 'image' &&
    source.part?.kind === imagePart?.kind &&
    source.part?.index === imagePart?.index
      ? source
      : undefined;
  useEffect(() => {
    const frame = stage.current;
    if (!frame) return;
    const resize = () => setRoom(roomOf(frame));
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    resize();
    return () => observer.disconnect();
  }, [available, resource.id]);
  const angle = spin + twist;
  // As the stylesheet lays it out, from its own size and the room, known with its first loaded
  // frame: measured after it is drawn, a remembered turn would be fitted one frame late.
  const shown = useMemo(() => containedSize(loaded, room), [loaded, room]);
  // Turned, the picture is drawn larger or smaller than the stylesheet lays it out, so that it
  // still fits the stage as a whole at zoom 1.
  const fit = turnedFit(shown, loaded, room, angle);
  // on its side, it waits unseen until it can be fitted, so it never shows at the wrong size
  const waiting = normalAngle(angle) % 180 !== 0 && shown.width <= 0;
  // the picture's own size: a large one shows a smaller copy, whose pixels are not the picture's
  const picture = resource.dimensions ?? loaded;
  // what the person sees, against the picture's own pixels: 100% is one pixel a point
  const scale =
    picture.width > 0 && shown.width > 0 ? (shown.width * fit * zoom) / picture.width : 0;
  useEffect(() => {
    if (!easing) return;
    const timer = setTimeout(() => setEasing(false), 200);
    return () => clearTimeout(timer);
  }, [easing, spin]);
  const rotate = useCallback(
    (quarters: 1 | -1) => {
      setEasing(true);
      setSpin((value) => value + quarters * 90);
      setSaved((value: unknown) => normalAngle(savedTurn(value) + quarters * 90));
    },
    [setSaved],
  );
  useRotateGesture(
    stage,
    active && interactive && available,
    (degrees) => {
      twisting.current += degrees;
      setEasing(false);
      setTwist(twisting.current);
    },
    () => {
      const total = twisting.current;
      twisting.current = 0;
      setEasing(true);
      setTwist(0);
      setSpin((value) => Math.round((value + total) / 90) * 90);
      setSaved((value: unknown) => savedTurn(savedTurn(value) + total));
    },
  );
  // the keys and their hints follow the person's own shortcuts (Settings → Shortcuts)
  const left = shortcutFor(context.shortcuts, 'image-rotate-left');
  const right = shortcutFor(context.shortcuts, 'image-rotate-right');
  usePreviewKeys(
    stage,
    {
      ...(left ? { [left]: () => rotate(-1) } : {}),
      ...(right ? { [right]: () => rotate(1) } : {}),
    },
    active && interactive && available,
    context.commands?.header,
  );
  // A region small in the picture is zoomed to fill most of the stage, once per evidence; the
  // reader's own zoom and pan take over from there. Turned, the stage is turned with it.
  const zoomedFor = useRef<object | undefined>(undefined);
  useEffect(() => {
    const evidence = context.evidence;
    const element = stage.current;
    if (!region || !evidence || !element || shown.width <= 0 || zoomedFor.current === evidence)
      return;
    zoomedFor.current = evidence;
    const across = sideways(turn);
    const view = fitRegion(region, shown, {
      width: across ? element.clientHeight : element.clientWidth,
      height: across ? element.clientWidth : element.clientHeight,
    });
    setZoom(view.zoom / fit);
    setPan(turnPoint(view.pan, turn));
  }, [region, context.evidence, shown, setZoom, setPan, turn, fit]);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!active || !interactive) return;
      event.preventDefault();
      event.stopPropagation();
      // A pinch zooms by what the fingers did; a scroll by a third of a percent a pixel.
      const scale = event.ctrlKey ? pinchScale(event) : Math.exp(-event.deltaY * 0.003);
      setZoom((value) => clampZoom(value * scale));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', wheel);
    };
  }, [active, interactive, available, setZoom]);
  // what Save Rotated Copy does, read when it runs: the host's callback is new each time it renders
  const copy = useRef(context.rotatedCopy);
  useLayoutEffect(() => {
    copy.current = context.rotatedCopy;
  });
  // the host offers it for a picture of its own a rotated copy can be made of
  const copies = !!context.rotatedCopy;
  const waitsWhy = useId();
  const saveCopy = useCallback(() => {
    if (turn) copy.current?.(turn as QuarterTurn);
  }, [turn]);
  const actualSize = useCallback(() => {
    if (!scale) return;
    setZoom((value) => clampZoom(value / scale));
    setPan({ x: 0, y: 0 });
  }, [scale, setZoom, setPan]);
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'image-rotate-left',
          icon: 'rotate-left',
          label: 'Rotate Left',
          aliases: [
            'turn left',
            'counterclockwise',
            'rotate image view',
            'picture',
            'photo',
            '90°',
          ],
          // the person's key, shown beside it in ⌘K and menus
          shortcut: shortcutGlyphs(left) || undefined,
          primary: true,
          available,
          run: () => rotate(-1),
        },
        {
          id: 'image-rotate-right',
          icon: 'rotate-right',
          label: 'Rotate Right',
          aliases: ['turn right', 'clockwise', 'rotate image view', 'picture', 'photo', '90°'],
          shortcut: shortcutGlyphs(right) || undefined,
          primary: true,
          available,
          run: () => rotate(1),
        },
        ...(copies
          ? [
              {
                id: 'image-rotated-copy',
                icon: 'image' as const,
                label: 'Save Rotated Copy',
                aliases: ['rotated copy', 'keep rotation'],
                available: available && turn !== 0,
                unavailable: available ? copyWaits : undefined,
                run: saveCopy,
              },
            ]
          : []),
        {
          id: 'image-fit',
          icon: 'fit',
          label: 'Fit Image',
          aliases: ['fi', 'zoom to fit'],
          primary: true,
          available,
          run: () => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          },
        },
        {
          id: 'image-actual-size',
          icon: 'actual-size',
          label: 'Actual Size',
          aliases: ['100%', 'one to one', 'pixels', 'zoom to 100%'],
          available: available && scale > 0,
          run: actualSize,
        },
        {
          id: 'zoom-in',
          icon: 'zoom-in',
          label: 'Zoom In',
          available: available && zoom < zoomLimits.most,
          run: () => setZoom((value) => clampZoom(value * 1.25)),
        },
        {
          id: 'zoom-out',
          icon: 'zoom-out',
          label: 'Zoom Out',
          available: available && zoom > zoomLimits.least,
          run: () => setZoom((value) => clampZoom(value / 1.25)),
        },
        ...(readsCodes
          ? [
              {
                id: 'image-codes',
                label: () => (codesShown ? tr('Hide Codes') : tr('Show Codes')),
                aliases: ['qr', 'qr code', 'barcode', 'read code', 'scan code'],
                available: true,
                run: () => setCodesShown((value) => !value),
              },
            ]
          : []),
      ],
      [
        readsCodes,
        codesShown,
        available,
        zoom,
        scale,
        actualSize,
        setPan,
        setZoom,
        rotate,
        left,
        right,
        copies,
        turn,
        saveCopy,
      ],
    ),
  );
  if (byteLimited || thumbnailFailed || error)
    return (
      <PreviewFailure
        context={context}
        icon="image"
        title={tr('Can’t show this image')}
        detail={
          byteLimited
            ? tr('It’s larger than 64 MB, the most a picture preview reads.')
            : thumbnailFailed
              ? tr('Viewer couldn’t make a smaller copy of this image to show.')
              : tr('It may be damaged, or saved in a format Viewer can’t read.')
        }
      />
    );
  if (large && !thumbnail) return <Loading label={tr('Making a smaller copy to show…')} />;
  const transform = `translate(${pan.x}px, ${pan.y}px) rotate(${angle}deg) scale(${zoom * fit})`;
  const transition = easing ? 'transform 150ms ease-out' : undefined;
  // Essential turns the picture; it zooms by a scroll, a pinch or ⌘+ and ⌘-, and the rest are
  // commands, in "…" and ⌘K
  const every = context.toolbar !== 'essential';
  return (
    <div className="image-viewer">
      {large && (
        <p className="inline-warning">
          {tr(
            'Showing a smaller copy of this large image. To see it at full size, raise Image pixel limit in Settings → Previews.',
          )}
        </p>
      )}
      <PreviewToolbar context={context}>
        {every && context.optimize && optimizable(resource.entry) && (
          <button {...headerItem('optimize', 8, ['optimize-files'])} onClick={context.optimize}>
            {tr('Optimize…')}
          </button>
        )}
        {every && context.editImage && transformableImage(resource.entry) && (
          <button {...headerItem('image-tools', 5, ['image-tools'])} onClick={context.editImage}>
            {tr('Image Tools…')}
          </button>
        )}
        {/* Always here, so a turn changes no control's place. Until there is a turn to keep it
            waits, focusable, saying why to a pointer, the keyboard and VoiceOver. The rarest of
            the picture's actions, it is the first to show as its icon and the first to give way,
            so it never costs another action its label. */}
        {copies && every && (
          <button
            {...headerItem('rotated-copy', 9, ['preview.image-rotated-copy'])}
            type="button"
            aria-disabled={turn ? undefined : true}
            aria-describedby={turn ? undefined : waitsWhy}
            title={turn ? undefined : copyWaits}
            onClick={saveCopy}
          >
            {tr('Save Rotated Copy')}
          </button>
        )}
        {every && (
          <>
            <IconButton
              {...headerItem('fit', 3, ['preview.image-fit'])}
              icon="fit"
              label={tr('Fit image')}
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            />
            <IconButton
              {...headerItem('zoom-out', 4, ['preview.zoom-out'])}
              icon="zoom-out"
              label={tr('Zoom out')}
              onClick={() => setZoom((value) => clampZoom(value / 1.25))}
            />
            <span className="tabular preview-zoom-level" {...headerItem('zoom', 6, 'detail')}>
              {Math.round((scale || zoom) * 100)}%
            </span>
            <IconButton
              {...headerItem('zoom-in', 4, ['preview.zoom-in'])}
              icon="zoom-in"
              label={tr('Zoom in')}
              onClick={() => setZoom((value) => clampZoom(value * 1.25))}
            />
          </>
        )}
        <IconButton
          {...headerItem('rotate-left', 5, ['preview.image-rotate-left'])}
          icon="rotate-left"
          label={tr('Rotate left')}
          title={withShortcut(tr('Rotate left'), shortcutGlyphs(left))}
          onClick={() => rotate(-1)}
        />
        <IconButton
          {...headerItem('rotate-right', 5, ['preview.image-rotate-right'])}
          icon="rotate-right"
          label={tr('Rotate right')}
          title={withShortcut(tr('Rotate right'), shortcutGlyphs(right))}
          onClick={() => rotate(1)}
        />
        {readsCodes && every && (
          <IconButton
            {...headerItem('codes', 7, ['preview.image-codes'])}
            icon="qr"
            label={codesShown ? tr('Hide codes') : tr('Show codes')}
            aria-pressed={codesShown}
            onClick={() => setCodesShown((value) => !value)}
          />
        )}
        <span className="toolbar-spacer" />
        <span className="muted" {...headerItem('size', 9, 'detail')}>
          {picture.width > 0 ? measured(`${picture.width} × ${picture.height}`) : ''}
        </span>
      </PreviewToolbar>
      {copies && every && !turn && (
        <span id={waitsWhy} hidden>
          {copyWaits}
        </span>
      )}
      {/* the stage and, when asked for, the list of codes beside it */}
      <div className="image-body">
        <div
          className="image-stage"
          ref={stage}
          {...pinchZooms}
          data-turn={turn}
          onContextMenu={(event) => {
            if (active && interactive) event.stopPropagation();
          }}
          onPointerDown={(event) => {
            if (active && interactive) event.stopPropagation();
            if (event.button !== 0 || !active || !interactive) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y };
          }}
          onPointerMove={(event) => {
            if (drag.current && active && interactive)
              setPan({
                x: drag.current.px + event.clientX - drag.current.x,
                y: drag.current.py + event.clientY - drag.current.y,
              });
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onDoubleClick={() => {
            if (interactive) {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }
          }}
        >
          <img
            src={large ? thumbnail || undefined : resource.url}
            alt={resource.entry.name}
            draggable={false}
            onError={() => setError(true)}
            onLoad={(event) => {
              // the room and the picture's own size together, so its first frame is fitted
              if (stage.current) setRoom(roomOf(stage.current));
              setLoaded({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }}
            style={{ transform, transition, visibility: waiting ? 'hidden' : undefined }}
          />
          {region && shown.width > 0 && (
            <div
              className="image-evidence-overlay"
              style={{
                width: shown.width,
                height: shown.height,
                transform: `translate(-50%, -50%) ${transform}`,
                transition,
              }}
            >
              <EvidenceOverlay
                region={region.polygon ?? boxRegion(region)}
                label={region.polygon ? tr('Outlined image region') : tr('Referenced image region')}
              />
            </div>
          )}
          {codes?.status === 'ready' && shown.width > 0 && (
            <div
              className="image-codes-overlay"
              style={{
                width: shown.width,
                height: shown.height,
                transform: `translate(-50%, -50%) ${transform}`,
                transition,
              }}
            >
              <CodeOutlines
                codes={codes.found.codes}
                current={currentCode}
                scale={zoom * fit}
                angle={angle}
              />
            </div>
          )}
        </div>
        {codes && (
          <CodeList
            reading={codes}
            onCurrent={setCurrentCode}
            onClose={() => setCodesShown(false)}
          />
        )}
      </div>
      {!resource.derivation && <PhotoCompanions context={context} />}
    </div>
  );
}
