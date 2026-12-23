import { useEffect, useState } from 'react';
import type { CameraItem } from '@/domain/files/cameras';
import { Icon } from '@/renderer/ui/Icon';

/** A device's own small picture of an item, asked for once the item scrolls into view. */
export function Thumbnail({ item }: { item: CameraItem }) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let live = true;
    // a fast scroll passes over most items: only one that stays is asked for
    const timer = setTimeout(() => {
      void window.viewer
        .camera({ kind: 'thumbnail', item: item.id })
        .then((answer) => {
          if (live && typeof answer === 'string') setImage(answer);
        })
        .catch(() => {});
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [item.id]);
  return (
    <span className="camera-import-picture">
      {image ? <img src={image} alt="" draggable={false} /> : <Icon name="image" size={24} />}
    </span>
  );
}
