import { useState } from 'react';
import { cn } from '../lib/utils.js';

export default function Tooltip({ children, content, className }) {
  const [visible, setVisible] = useState(false);

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
    >
      {children}
      {visible && content && (
        <div className={cn(
          'absolute z-50 bottom-full mb-2 left-1/2 -translate-x-1/2',
          'w-60 bg-surface-900 border border-border rounded-lg p-3',
          'text-xs text-text-secondary shadow-2xl pointer-events-none',
          className
        )}>
          {content}
          <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-border" />
        </div>
      )}
    </span>
  );
}
