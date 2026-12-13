import { useEffect, useState } from "react";

export function useLocalStorage<T>(key: string, initial: T): [T, (value: T) => void] {
  const storageKey = `chess-predictor:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored === null) return initial;
      const parsed = JSON.parse(stored) as T;
      // Merge objects so settings added in later versions get their defaults.
      if (typeof initial === "object" && initial !== null && !Array.isArray(initial)) {
        return { ...initial, ...parsed };
      }
      return typeof parsed === typeof initial ? parsed : initial;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Storage can be unavailable (private mode, quota); the setting simply won't persist.
    }
  }, [storageKey, value]);

  return [value, setValue];
}
