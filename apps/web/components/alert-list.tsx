'use client';
import type { AlertDto } from '@spike/core';
import { fmtDateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { AlertIcon, useAlertText } from './alert-center';

export function AlertList({ items }: { items: AlertDto[] }) {
  const { lang } = useI18n();
  const text = useAlertText();
  return (
    <ul className="divide-y divide-line">
      {items.map((a) => {
        const { title, body } = text(a);
        return (
          <li key={`${a.id}-${a.type}`} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <span className="mt-0.5">
              <AlertIcon type={a.type} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{title}</p>
              {body && <p className="num w-fit max-w-full text-xs text-ink2">{body}</p>}
            </div>
            <time className="num shrink-0 text-xs text-ink3">{fmtDateTime(a.at, lang)}</time>
          </li>
        );
      })}
    </ul>
  );
}
