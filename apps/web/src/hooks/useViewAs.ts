'use client';

import { useEffect, useState } from 'react';
import { isViewAsTab } from '@/lib/view-as';

/**
 * True in a read-only "view as student" tab (after mount, so SSR and the first client render agree).
 * Use it to disable action buttons: `disabled={readOnly}` + `title={readOnly ? t('vaDisabledHint') : undefined}`.
 */
export function useViewAsReadOnly(): boolean {
  const [ro, setRo] = useState(false);
  useEffect(() => {
    setRo(isViewAsTab());
  }, []);
  return ro;
}
