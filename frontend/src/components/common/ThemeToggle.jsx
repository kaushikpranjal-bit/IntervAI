import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../utils/theme';

export default function ThemeToggle({ compact = false }) {
  const { theme, toggleTheme } = useTheme();
  const next = theme === 'light' ? 'dark' : 'light';
  const Icon = next === 'light' ? Sun : Moon;

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="btn btn-secondary theme-toggle"
      style={compact ? { fontSize: '0.74rem', padding: '5px 8px' } : { fontSize: '0.82rem', padding: '0.45rem 0.75rem' }}
      title={`Switch to ${next} mode`}
      aria-label={`Switch to ${next} mode`}
    >
      <Icon size={compact ? 13 : 15} />
      {!compact && <span>{next === 'light' ? 'Light' : 'Dark'}</span>}
    </button>
  );
}
