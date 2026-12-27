import { ExternalLink, Globe } from 'lucide-react';
import type { Language } from '../types';
import { getOfficialWebsiteLabel, type VerifiedLinkInfo } from '../utils/schemeLinks';

/** Compact "Visit Official Website" link. Renders nothing without a verified URL. */
export function OfficialWebsiteLink({ info, language }: { info: VerifiedLinkInfo; language: Language }) {
  if (!info.isAvailable || !info.url) return null;
  return (
    <a
      href={info.url}
      target="_blank"
      rel="noopener noreferrer"
      title={info.url}
      className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 py-1 max-w-full text-xs font-semibold text-secondary dark:text-dark-secondary-text hover:underline"
    >
      <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{getOfficialWebsiteLabel(language)}</span>
      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span className="font-mono font-normal break-all text-on-surface-muted dark:text-dark-on-surface-muted">
        {info.domain}
      </span>
    </a>
  );
}
