'use client';
import { Button, Card, Empty } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const { t } = useI18n();
  return <Card><Empty title={t('crash')} hint={error.message} action={<Button className="mt-2" onClick={reset}>{t('retry')}</Button>} /></Card>;
}
