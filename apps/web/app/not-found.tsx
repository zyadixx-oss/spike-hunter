'use client';
import Link from 'next/link';
import { Card, Empty } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

export default function NotFound() {
  const { t } = useI18n();
  return <Card><Empty title={t('notfound')} action={<Link href="/" className="mt-2 font-semibold text-accent hover:underline">{t('home')}</Link>} /></Card>;
}
