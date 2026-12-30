import React, { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';

export interface ReplyAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl?: string;
  sizeBytes?: number;
  localPath?: string;
}

const MAX_ATTACHMENTS = 3;
const MAX_DIMENSION = 1280;
const MAX_DATA_URL_BYTES = 260_000; // ~195 KB binary, comfortably under Firestore's 1 MB doc limit

async function compressImageFile(file: File): Promise<ReplyAttachment> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
      const scale = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.8;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > MAX_DATA_URL_BYTES && quality > 0.4) {
      quality -= 0.12;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > MAX_DATA_URL_BYTES) {
      const shrink = 0.72;
      const smallCanvas = document.createElement('canvas');
      smallCanvas.width = Math.max(1, Math.round(width * shrink));
      smallCanvas.height = Math.max(1, Math.round(height * shrink));
      const smallCtx = smallCanvas.getContext('2d');
      if (smallCtx) {
        smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
        dataUrl = smallCanvas.toDataURL('image/jpeg', 0.68);
      }
    }

    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      id,
      name: file.name || `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`,
      mimeType: 'image/jpeg',
      dataUrl,
      sizeBytes: Math.round((dataUrl.length * 3) / 4),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractImageAttachments(
  files: FileList | File[],
  existingCount: number
): Promise<{ added: ReplyAttachment[]; error?: string }> {
  const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
  if (imageFiles.length === 0) {
    return { added: [], error: 'Only image files (PNG, JPG, WebP, GIF) are supported.' };
  }
  const remaining = MAX_ATTACHMENTS - existingCount;
  if (remaining <= 0) {
    return { added: [], error: `Maximum ${MAX_ATTACHMENTS} screenshots per message.` };
  }

  const slice = imageFiles.slice(0, remaining);
  const added: ReplyAttachment[] = [];
  for (const file of slice) {
    try {
      added.push(await compressImageFile(file));
    } catch {
      return { added, error: `Failed to process "${file.name}".` };
    }
  }
  return {
    added,
    error: imageFiles.length > remaining ? `Attached first ${remaining} image(s) (max ${MAX_ATTACHMENTS}).` : undefined,
  };
}

export function AttachmentStrip({
  attachments,
  onRemove,
  onPreview,
}: {
  attachments: ReplyAttachment[];
  onRemove?: (id: string) => void;
  onPreview?: (att: ReplyAttachment) => void;
}) {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {attachments.map((att) => (
        <div
          key={att.id}
          className="relative group rounded-lg overflow-hidden border border-slate-700 bg-slate-950 w-16 h-16 shrink-0"
        >
          {att.dataUrl ? (
            <button
              type="button"
              onClick={() => onPreview?.(att)}
              className="w-full h-full block cursor-zoom-in"
              title={att.name}
            >
              <img src={att.dataUrl} alt={att.name} className="w-full h-full object-cover" />
            </button>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-400 p-1 text-center break-all">
              {att.name}
            </div>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(att.id)}
              className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-950/90 border border-slate-700 flex items-center justify-center text-slate-200 hover:bg-rose-500 hover:text-white transition"
              title="Remove image"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function ImageDropButton({
  attachments,
  onChange,
  compact = false,
  label = 'Drop or add screenshot',
}: {
  attachments: ReplyAttachment[];
  onChange: (next: ReplyAttachment[]) => void;
  compact?: boolean;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');

  async function handleFiles(files: FileList | File[]) {
    setError('');
    const res = await extractImageAttachments(files, attachments.length);
    if (res.added.length > 0) {
      onChange([...attachments, ...res.added]);
    }
    if (res.error) setError(res.error);
  }

  return (
    <div className="space-y-1.5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer transition flex items-center justify-center gap-1.5 rounded-xl border border-dashed ${
          dragging
            ? 'border-sky-400 bg-sky-500/15 text-sky-200'
            : 'border-slate-700 bg-slate-900/60 hover:border-slate-600 text-slate-400'
        } ${compact ? 'p-2.5' : 'px-3 py-2 text-xs'}`}
        title="Attach or drop screenshot(s)"
      >
        <ImagePlus className={compact ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
        {!compact && <span>{label} (drag, paste, or click)</span>}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
      </div>
      {error && <p className="text-[11px] text-rose-300">{error}</p>}
    </div>
  );
}

export function ImageLightbox({
  attachment,
  onClose,
}: {
  attachment: ReplyAttachment | null;
  onClose: () => void;
}) {
  if (!attachment?.dataUrl) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="relative max-w-full max-h-full" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={onClose}
          className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
        <img
          src={attachment.dataUrl}
          alt={attachment.name}
          className="max-w-[92vw] max-h-[82vh] rounded-xl border border-slate-700 shadow-2xl"
        />
        <p className="mt-2 text-center text-xs text-slate-400">{attachment.name}</p>
      </div>
    </div>
  );
}
