import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Film, BarChart3, Volume2, ListVideo, Server, Settings,
  ShieldCheck, Tag, Globe, Wrench, ChevronDown, Workflow, LogOut, Pause
} from 'lucide-react';
import { cn } from '../lib/utils.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useActiveJobCount, useQueueState } from '../hooks/useJobEvents.js';

const mainNav = [
  { to: '/',           icon: LayoutDashboard, label: 'Dashboard'  },
  { to: '/library',    icon: Film,            label: 'Library'    },
  { to: '/analyze',    icon: BarChart3,       label: 'Analyze'    },
  { to: '/automation', icon: Workflow,        label: 'Automation' },
  { to: '/jobs',       icon: ListVideo,       label: 'Jobs'       },
  { to: '/workers',    icon: Server,          label: 'Workers'    },
];

const toolsNav = [
  { to: '/audio',   icon: Volume2,    label: 'Audio & Subs' },
  { to: '/foreign', icon: Globe,      label: 'Foreign Lang' },
  { to: '/verify',  icon: ShieldCheck, label: 'Verify'      },
  { to: '/naming',  icon: Tag,        label: 'Naming'       },
];

const TOOL_PATHS = toolsNav.map(t => t.to);

function NavItem({ to, icon: Icon, label, end, badge, paused }) {
  return (
    <NavLink
      to={to}
      end={end}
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
          <span className="flex-1">{label}</span>
          {paused && (
            <span
              className="w-5 h-5 flex items-center justify-center rounded-full bg-amber-500/20 text-amber-300"
              title="Queue paused — running jobs finish, nothing new starts"
              aria-label="Queue paused"
            >
              <Pause size={11} />
            </span>
          )}
          {badge > 0 && (
            <span
              className="min-w-[1.25rem] h-5 px-1.5 flex items-center justify-center rounded-full bg-indigo-500 text-white text-[11px] font-semibold leading-none tabular-nums"
              title={`${badge} job${badge === 1 ? '' : 's'} running`}
              aria-label={`${badge} running`}
            >
              {badge > 99 ? '99+' : badge}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

export default function Sidebar() {
  const location = useLocation();
  const { logout } = useAuth();
  const toolsActive = TOOL_PATHS.some(p => location.pathname.startsWith(p));
  const [toolsOpen, setToolsOpen] = useState(toolsActive);
  const activeJobs = useActiveJobCount();
  const queue = useQueueState();

  return (
    <aside className="fixed left-0 top-0 h-screen h-[100dvh] w-56 bg-surface-950 border-r border-border flex flex-col z-20">
      {/* Logo */}
      <div className="flex items-center gap-2.5 px-5 py-5 border-b border-border">
        <img src="/icon.svg" alt="MediaMan" className="w-8 h-8 rounded-lg flex-shrink-0" />
        <div>
          <div className="text-text-primary font-semibold text-sm leading-tight">MediaMan</div>
          <div className="text-text-muted text-xs">Media Manager</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 py-4 space-y-0.5 overflow-y-auto">
        {mainNav.map(({ to, icon, label }) => (
          <NavItem key={to} to={to} icon={icon} label={label} end={to === '/'} badge={to === '/jobs' ? activeJobs : 0} paused={to === '/jobs' && queue.paused} />
        ))}

        {/* Tools group */}
        <div className="pt-1">
          <button
            onClick={() => setToolsOpen(v => !v)}
            className={cn(
              'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors',
              toolsActive
                ? 'bg-indigo-600/20 text-indigo-300 font-medium'
                : 'text-text-secondary hover:text-text-primary hover:bg-surface-800'
            )}
          >
            <Wrench size={17} className={toolsActive ? 'text-indigo-400' : ''} />
            <span className="flex-1 text-left">Tools</span>
            <ChevronDown
              size={14}
              className={cn('transition-transform', toolsOpen ? 'rotate-180' : '')}
            />
          </button>

          {toolsOpen && (
            <div className="mt-0.5 ml-3 pl-3 border-l border-border space-y-0.5">
              {toolsNav.map(({ to, icon, label }) => (
                <NavItem key={to} to={to} icon={icon} label={label} />
              ))}
            </div>
          )}
        </div>
      </nav>

      {/* Bottom bar — version + settings + logout */}
      <div className="px-3 py-3 border-t border-border space-y-1">
        <div className="flex items-center justify-between">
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
        <button
          onClick={logout}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-text-muted hover:text-red-400 hover:bg-red-500/10 transition-colors"
        >
          <LogOut size={14} />
          Sign out
        </button>
      </div>
    </aside>
  );
}
