'use client';

import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';

type Kind = 'mustChangePassword' | 'showOnSite' | 'testAccount';

/** Checkbox for admin account forms: "require password change at next login" / "show on the website". */
export function AccountCheckbox({
  kind, checked, onChange, disabled, note,
}: { kind: Kind; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; note?: string }) {
  const adminLocale = useAuthStore((s) => s.adminLocale);
  const t = getAdminT('common', adminLocale);
  const label = kind === 'mustChangePassword' ? t.mustChangePassword : kind === 'testAccount' ? t.testAccount : t.showOnSite;
  const hint = kind === 'mustChangePassword' ? t.mustChangePasswordHint : kind === 'testAccount' ? t.testAccountHint : t.showOnSiteHint;
  return (
    <label className={`flex items-start gap-3 ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 focus:ring-primary-500"
      />
      <span>
        <span className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</span>
        <span className="block text-xs text-gray-500 dark:text-gray-400">{hint}</span>
        {note && <span className="block text-xs text-amber-700 dark:text-amber-500 mt-0.5">{note}</span>}
      </span>
    </label>
  );
}

export function useAdminCommonT() {
  const adminLocale = useAuthStore((s) => s.adminLocale);
  return getAdminT('common', adminLocale);
}
