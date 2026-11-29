import { useCallback, useEffect, useState } from 'react';

export function useLocalPreference(key: string, fallback: string) {
  const [stored, setStored] = useState<{ key: string; value: string }>();
  useEffect(() => {
    try { setStored({ key, value: localStorage.getItem(key) ?? fallback }); } catch {}
  }, [key, fallback]);
  const save = useCallback((next: string) => {
    setStored({ key, value: next });
    try { localStorage.setItem(key, next); } catch {}
  }, [key]);
  return [stored?.key === key ? stored.value : fallback, save] as const;
}
