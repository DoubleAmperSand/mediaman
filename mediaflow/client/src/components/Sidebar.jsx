import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard, Film, BarChart3, Volume2, ListVideo, Server, Settings, Zap, ShieldCheck, Tag, Globe
} from 'lucide-react';
import { cn } from '../lib/utils.js';

const nav = [
  { to: '/',         icon: LayoutDashboard, label: 'Dashboard'    },
  { to: '/library',  icon: Film,            label: 'Library'      },
  { to: '/analyze',  icon: BarChart3,       label: 'Analyze'      },
  { to: '/audio',    icon: Volume2,         label: 'Audio & Subs' },
  { to: '/foreign',  icon: Globe,           label: 'Foreign Lang' },
  { to: '/verify',   icon: ShieldCheck,     label: 'Verify'       },
  { to: '/naming',   icon: Tag,             label: 'Naming'       },
  { to: '/jobs',     icon: ListVideo,       label: 'Jobs'         },
  { to: '/workers',  icon: Server,          label: 'Workers'      },
];

export default function Sidebar() {
  return (
    <aside className="fixed left-0 top-0 h-screen h-[100dvh] w-56 bg-surface-950 border-r border-border flex flex-col z-20">
      {/* Logo */}
      <div className="flex items-center gap-2.5 px-5 py-5 border-b border-border">
        <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center flex-shrink-0">
          <Zap size={16} className="text-white" />
        </div>
        <div>
          <div className="text-text-primary font-semibold text-sm leading-tight">MediaFlow</div>
          <div className="text-text-muted text-xs">Media Manager</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 py-4 space-y-0.5 overflow-y-auto">
        {nav.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => cn(
              'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors',
              isActive
                ? 'bg-indigo-600/20 text-indigo-300 font-medium'
                : 'text-text-secondary hover:text-text-primary hover:bg-surface-800'
            )}
          >
            {({ isActive }) => (
              <>
                <Icon size={17} className={isActive ? 'text-indigo-400' : ''} />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      {/* Bottom bar — version + settings */}
      <div className="px-3 py-3 border-t border-border flex items-center justify-between">
        <p className="text-text-muted text-xs pl-2">v1.0.0</p>
        <NavLink
          to="/settings"
          className={({ isActive }) => cn(
            'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors',
            isActive
              ? 'bg-indigo-600/20 text-indigo-300'
              : 'text-text-muted hover:text-text-primary hover:bg-surface-800'
          )}
        >
          {({ isActive }) => (
            <>
              <Settings size={14} className={isActive ? 'text-indigo-400' : ''} />
              Settings
            </>
          )}
        </NavLink>
      </div>
    </aside>
  );
}
