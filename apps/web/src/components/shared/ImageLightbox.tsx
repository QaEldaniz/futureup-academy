'use client';

import { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';

interface ImageLightboxProps {
  image: { src: string; alt: string } | null;
  onClose: () => void;
  closeLabel: string;
}

/** Full-screen view of one image: closes on backdrop click, the close button or Escape. */
export default function ImageLightbox({ image, onClose, closeLabel }: ImageLightboxProps) {
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [image, onClose]);

  return (
    <AnimatePresence>
      {image && (
        <motion.div
          key="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={image.alt || closeLabel}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 cursor-zoom-out"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.18 }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            title={closeLabel}
            autoFocus
            className="absolute top-3 right-3 p-2 rounded-full bg-white/10 text-white hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-white/60"
          >
            <X className="w-5 h-5" />
          </button>
          <motion.figure
            className="max-w-full max-h-full flex flex-col items-center"
            initial={reduce ? false : { scale: 0.94 }}
            animate={{ scale: 1 }}
            exit={reduce ? undefined : { scale: 0.94 }}
            transition={{ duration: reduce ? 0 : 0.18 }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.src}
              alt={image.alt}
              className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl bg-white"
            />
            {image.alt && <figcaption className="mt-2 text-center text-sm text-gray-200">{image.alt}</figcaption>}
          </motion.figure>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
