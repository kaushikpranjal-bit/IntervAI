import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'intervai:theme';
const listeners = new Set();

const getTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  listeners.forEach((notify) => notify());
}

export function setTheme(theme) {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage can be blocked; the choice then lasts until the page is reloaded.
  }
  applyTheme(theme);
}

// Keep other open tabs in step.
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) applyTheme(e.newValue);
});

function subscribe(notify) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme);
  return { theme, toggleTheme: () => setTheme(theme === 'light' ? 'dark' : 'light') };
}
