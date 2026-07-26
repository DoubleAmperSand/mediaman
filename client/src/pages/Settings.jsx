import { NavLink, Outlet } from 'react-router-dom';
import { FolderOpen, Cpu, Gauge, Bell, CalendarClock, Server, ShieldCheck } from 'lucide-react';
import { cn } from '../lib/utils.js';

const NAV = [
  { to: '/settings/libraries',   icon: FolderOpen,    label: 'Libraries'   },
  { to: '/settings/encoding',    icon: Cpu,            label: 'Encoding'    },
  { to: '/settings/performance', icon: Gauge,          label: 'Performance' },
  { to: '/settings/schedule',    icon: CalendarClock,  label: 'Schedule'    },
  { to: '/settings/services',    icon: Server,         label: 'Services'    },
  { to: '/settings/alerts',      icon: Bell,           label: 'Alerts'      },
  { to: '/settings/security',    icon: ShieldCheck,    label: 'Security'    },
];

export default function Settings() {
  return (
    <div className="flex flex-col min-h-screen">
      {/* Top sub-nav */}
      <div className="border-b border-border bg-surface-950 px-6 flex-shrink-0">
        <div className="flex items-center gap-1">
          {NAV.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => cn(
                'flex items-center gap-2 px-4 py-3.5 text-sm border-b-2 transition-colors -mb-px',
                isActive
                  ? 'border-indigo-500 text-indigo-300 font-medium'
                  : 'border-transparent text-text-secondary hover:text-text-primary hover:border-border'
              )}
            >
              {({ isActive }) => (
                <>
                  <Icon size={15} className={isActive ? 'text-indigo-400' : ''} />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </div>

      {/* Sub-page content */}
      <div className="flex-1">
        <Outlet />
      </div>
    </div>
  );
}
