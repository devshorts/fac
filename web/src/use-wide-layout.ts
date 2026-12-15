import { useSyncExternalStore } from 'react';

const WIDE_QUERY = '(min-width: 1200px)';

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener('change', onChange);

  return () => {
    media.removeEventListener('change', onChange);
  };
}

/** True at 1200px and wider, where the detail panel sits beside the board instead of over it. */
export function useWideLayout(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(WIDE_QUERY).matches);
}
