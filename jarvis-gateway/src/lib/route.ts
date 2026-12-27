import { useEffect, useState } from 'react';

export const PAGES = ['assistant', 'models', 'integrations', 'voice', 'settings'] as const;
export type Page = (typeof PAGES)[number];

export function pageOf(hash: string): Page {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return (PAGES as readonly string[]).includes(name) ? (name as Page) : 'assistant';
}

export const HREF: Record<Page, string> = {
  assistant: '#/', models: '#/models', integrations: '#/integrations', voice: '#/voice', settings: '#/settings',
};

export function usePage(): Page {
  const [page, setPage] = useState<Page>(() => pageOf(location.hash));
  useEffect(() => {
    const follow = () => setPage(pageOf(location.hash));
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return page;
}
