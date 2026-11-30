'use client';

import { useState } from 'react';
import { FileText, Video, Presentation, Sheet, Link2, File, ExternalLink, Copy } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { getEmbedUrl, getGoogleCard, googleKindLabel } from '@/lib/google-links';

const materialIcons: Record<string, React.ElementType> = {
  SLIDES: Presentation,
  DOCUMENT: FileText,
  VIDEO: Video,
  SPREADSHEET: Sheet,
  LINK: Link2,
  FILE: File,
};

export interface MaterialItem { id: string; title: string; type: string; url: string }

/** Lesson materials as students see them: tabs + embed (Slides, YouTube, Drive) / Google card / link. */
export default function LessonMaterialsView({ materials }: { materials: MaterialItem[] }) {
  const { t } = useLmsT();
  const [activeMaterial, setActiveMaterial] = useState(0);
  if (!materials.length) return null;
  const currentMaterial = materials[Math.min(activeMaterial, materials.length - 1)];
  const embedUrl = currentMaterial ? getEmbedUrl(currentMaterial.url) : null;
  const googleCard = currentMaterial && !embedUrl ? getGoogleCard(currentMaterial.url) : null;

  return (
    <div className="space-y-4">
      {/* Material tabs */}
      {materials.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-2">
          {materials.map((mat, idx) => {
            const Icon = materialIcons[mat.type] || File;
            return (
              <button
                key={mat.id}
                onClick={() => setActiveMaterial(idx)}
                className={`flex items-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all shrink-0 max-w-[85%] sm:max-w-sm ${
                  idx === activeMaterial
                    ? 'bg-primary-500 text-white shadow-md'
                    : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate" title={mat.title}>{mat.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Material content */}
      {currentMaterial && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 overflow-hidden">
          {embedUrl ? (
            <iframe
              src={embedUrl}
              className={currentMaterial.type === 'SLIDES' ? 'w-full h-[calc((100vw-2rem)*0.5625+40px)] sm:h-[500px] lg:h-[600px]' : 'w-full h-[70dvh] sm:h-[500px] lg:h-[600px]'}
              allowFullScreen
              frameBorder="0"
            />
          ) : googleCard ? (
            <div className="p-8 flex flex-col items-center text-center gap-4" data-testid="material-card">
              <div className="w-14 h-14 rounded-2xl bg-primary-50 dark:bg-primary-500/10 flex items-center justify-center">
                {(() => { const Icon = materialIcons[currentMaterial.type] || File; return <Icon className="w-7 h-7 text-primary-500" />; })()}
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{t(googleKindLabel[googleCard.kind])}</p>
                <p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{currentMaterial.title}</p>
                <p className="mt-2 max-w-md text-sm text-gray-500 dark:text-gray-400">
                  {t(googleCard.copyUrl ? 'materialExternalHint' : 'materialExternalHintNoCopy')}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                <a
                  href={googleCard.openUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-primary-500 text-white font-semibold hover:bg-primary-600 transition-colors"
                >
                  <ExternalLink className="w-5 h-5" /> {t('materialOpen')}
                </a>
                {googleCard.copyUrl && (
                  <a
                    href={googleCard.copyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 font-semibold hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                  >
                    <Copy className="w-5 h-5" /> {t('materialMakeCopy')}
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="p-8 text-center">
              <a
                href={currentMaterial.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-primary-500 text-white font-semibold hover:bg-primary-600 transition-colors"
              >
                <Link2 className="w-5 h-5" /> {t('openMaterial')}
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
