'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/utils';
import { getAdminT } from '@/lib/admin-translations';
import {
  Settings,
  Save,
  Loader2,
  Phone,
  Mail,
  MapPin,
  Globe,
  CheckCircle2,
  Clock,
  MessageCircle,
  Map,
} from 'lucide-react';

interface SiteSettings {
  phone: string;
  email: string;
  address: string;
  addressAz: string;
  addressRu: string;
  addressEn: string;
  whatsapp: string;
  workingHours: string;
  workingHoursAz: string;
  workingHoursRu: string;
  workingHoursEn: string;
  googleMapsEmbed: string;
  googleMapsLink: string;
  facebook: string;
  instagram: string;
  linkedin: string;
  youtube: string;
  telegram: string;
  [key: string]: string;
}

const CONTACT_FIELDS = [
  {
    key: 'phone',
    label: 'phone' as const,
    icon: Phone,
    placeholder: '+994 50 123 45 67',
    type: 'tel',
  },
  {
    key: 'email',
    label: 'email' as const,
    icon: Mail,
    placeholder: 'info@futureup.az',
    type: 'email',
  },
  {
    key: 'whatsapp',
    label: 'whatsapp' as const,
    icon: MessageCircle,
    placeholder: '+994 50 123 45 67',
    type: 'tel',
    hint: 'whatsappHint' as const,
  },
];

const ADDRESS_FIELDS = [
  {
    key: 'addressAz',
    label: 'addressAz' as const,
    placeholder: 'Bakı, Azərbaycan, Nizami küç. 42',
  },
  {
    key: 'addressRu',
    label: 'addressRu' as const,
    placeholder: 'Баку, Азербайджан, ул. Низами 42',
  },
  {
    key: 'addressEn',
    label: 'addressEn' as const,
    placeholder: 'Baku, Azerbaijan, Nizami Street 42',
  },
];

const HOURS_FIELDS = [
  {
    key: 'workingHoursAz',
    label: 'hoursAz' as const,
    placeholder: 'B.e - Cümə: 09:00 - 18:00, Şənbə: 10:00 - 15:00',
  },
  {
    key: 'workingHoursRu',
    label: 'hoursRu' as const,
    placeholder: 'Пн - Пт: 09:00 - 18:00, Сб: 10:00 - 15:00',
  },
  {
    key: 'workingHoursEn',
    label: 'hoursEn' as const,
    placeholder: 'Mon - Fri: 09:00 - 18:00, Sat: 10:00 - 15:00',
  },
];

const SOCIAL_FIELDS = [
  {
    key: 'facebook',
    label: 'Facebook',
    placeholder: 'https://facebook.com/futureup',
    color: 'text-blue-700 dark:text-blue-400',
    bgColor: 'bg-blue-500/10',
  },
  {
    key: 'instagram',
    label: 'Instagram',
    placeholder: 'https://instagram.com/futureup',
    color: 'text-pink-700 dark:text-pink-400',
    bgColor: 'bg-pink-500/10',
  },
  {
    key: 'linkedin',
    label: 'LinkedIn',
    placeholder: 'https://linkedin.com/company/futureup',
    color: 'text-sky-700 dark:text-sky-400',
    bgColor: 'bg-sky-500/10',
  },
  {
    key: 'youtube',
    label: 'YouTube',
    placeholder: 'https://youtube.com/@futureup',
    color: 'text-red-700 dark:text-red-400',
    bgColor: 'bg-red-500/10',
  },
  {
    key: 'telegram',
    label: 'Telegram',
    placeholder: 'https://t.me/futureup',
    color: 'text-cyan-700 dark:text-cyan-400',
    bgColor: 'bg-cyan-500/10',
  },
];

const defaultSettings: SiteSettings = {
  phone: '',
  email: '',
  address: '',
  addressAz: '',
  addressRu: '',
  addressEn: '',
  whatsapp: '',
  workingHours: '',
  workingHoursAz: '',
  workingHoursRu: '',
  workingHoursEn: '',
  googleMapsEmbed: '',
  googleMapsLink: '',
  facebook: '',
  instagram: '',
  linkedin: '',
  youtube: '',
  telegram: '',
};

export default function AdminSettingsPage() {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('settings', adminLocale);
  const [settings, setSettings] = useState<SiteSettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    async function fetchSettings() {
      try {
        setLoading(true);
        const res = await api.get<{ success: boolean; data: SiteSettings }>(
          '/settings',
          { token: token || undefined }
        );
        if (res.success && res.data) {
          setSettings({
            ...defaultSettings,
            ...res.data,
          });
        }
      } catch (err) {
        console.error('Failed to fetch settings:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchSettings();
  }, [token]);

  const updateField = (key: string, value: string) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError('');
      setSaved(false);
      // The settings loaded here include every stored key. The mobile app config is edited (validated,
      // audited) on /admin/mobile — never write back the value loaded with this page over a newer one.
      const payload: Record<string, string> = { ...settings };
      delete payload['app.config'];
      const res = await api.put<{ success: boolean }>(
        '/admin/settings',
        payload,
        { token: token || undefined }
      );
      if (res.success) {
        setSaved(true);
        setTimeout(() => setSaved(false), 3000);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : t.errSave;
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <div className="w-40 h-8 bg-gray-200 dark:bg-gray-700/50 rounded animate-pulse" />
          <div className="w-64 h-4 bg-gray-200 dark:bg-gray-700/50 rounded animate-pulse" />
        </div>
        <div className="h-64 bg-white dark:bg-[#141927]/60 rounded-2xl border border-gray-200 dark:border-gray-800/50 animate-pulse" />
        <div className="h-48 bg-white dark:bg-[#141927]/60 rounded-2xl border border-gray-200 dark:border-gray-800/50 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t.title}</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">{t.subtitle}</p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {saved && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {t.savedOk}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Contact Information */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
            <Phone className="w-4 h-4 text-primary-600 dark:text-primary-300" />
            {t.contactTitle}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">
            {t.contactHint}
          </p>

          <div className="space-y-5">
            {CONTACT_FIELDS.map((field) => {
              const Icon = field.icon;
              return (
                <div key={field.key}>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    <span className="flex items-center gap-1.5">
                      <Icon className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
                      {t[field.label]}
                    </span>
                  </label>
                  <input
                    type={field.type}
                    value={settings[field.key]}
                    onChange={(e) => updateField(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all"
                  />
                  {'hint' in field && field.hint && (
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 ml-1">{t[field.hint]}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Address (multilingual) */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-accent-700 dark:text-accent-400" />
            {t.addressTitle}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">
            {t.addressHint}
          </p>

          <div className="space-y-4">
            {ADDRESS_FIELDS.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                  {t[field.label]}
                </label>
                <input
                  type="text"
                  value={settings[field.key]}
                  onChange={(e) => updateField(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-gray-900 dark:text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Working Hours (multilingual) */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
            <Clock className="w-4 h-4 text-orange-700 dark:text-orange-400" />
            {t.hoursTitle}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">
            {t.hoursHint}
          </p>

          <div className="space-y-4">
            {HOURS_FIELDS.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                  {t[field.label]}
                </label>
                <input
                  type="text"
                  value={settings[field.key]}
                  onChange={(e) => updateField(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-gray-900 dark:text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Google Maps */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
            <Map className="w-4 h-4 text-green-700 dark:text-green-400" />
            Google Maps
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">
            {t.mapsHint}
          </p>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.mapsEmbedUrl}
              </label>
              <input
                type="url"
                value={settings.googleMapsEmbed}
                onChange={(e) => updateField('googleMapsEmbed', e.target.value)}
                placeholder="https://www.google.com/maps/embed?pb=..."
                className="w-full px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-gray-900 dark:text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all"
              />
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 ml-1">
                {t.mapsEmbedHint}
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.mapsLink}
              </label>
              <input
                type="url"
                value={settings.googleMapsLink}
                onChange={(e) => updateField('googleMapsLink', e.target.value)}
                placeholder="https://maps.google.com/?q=..."
                className="w-full px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-gray-900 dark:text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all"
              />
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 ml-1">
                {t.mapsLinkHint}
              </p>
            </div>

            {/* Map preview */}
            {settings.googleMapsEmbed && (
              <div className="mt-4">
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-2">
                  {t.preview}
                </label>
                <div className="rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700/50 h-48">
                  <iframe
                    src={settings.googleMapsEmbed}
                    width="100%"
                    height="100%"
                    style={{ border: 0 }}
                    allowFullScreen
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Social Media */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
            <Globe className="w-4 h-4 text-secondary-600 dark:text-secondary-400" />
            {t.socialTitle}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">
            {t.socialHint}
          </p>

          <div className="space-y-4">
            {SOCIAL_FIELDS.map((field) => (
              <div key={field.key} className="flex items-center gap-3">
                <div
                  className={cn(
                    'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                    field.bgColor
                  )}
                >
                  <span className={cn('text-xs font-bold', field.color)}>
                    {field.label.charAt(0)}
                  </span>
                </div>
                <div className="flex-1">
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">
                    {field.label}
                  </label>
                  <input
                    type="url"
                    value={settings[field.key]}
                    onChange={(e) => updateField(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className="w-full px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-gray-900 dark:text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Submit */}
        <div className="flex items-center justify-end gap-3 sticky bottom-6">
          <button
            type="submit"
            disabled={saving}
            className={cn(
              'flex items-center gap-2 px-8 py-3 rounded-xl font-semibold text-white text-sm transition-all duration-200',
              'bg-gradient-to-r from-primary-500 to-secondary-600 hover:from-primary-600 hover:to-secondary-700',
              'shadow-lg shadow-primary-500/25 hover:shadow-xl hover:shadow-primary-500/30',
              'active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed'
            )}
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : saved ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            {saving ? t.saving : saved ? t.saved : t.save}
          </button>
        </div>
      </form>
    </div>
  );
}
