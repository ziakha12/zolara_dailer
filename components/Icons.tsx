type P = { className?: string };
const base = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const PhoneIcon = ({ className }: P) => (
  <svg {...base} className={className}><path fill="currentColor" d="M6 3h3l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3C10 21 3 14 3 6a3 3 0 0 1 3-3z" /></svg>
);
export const BackspaceIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z" /><path d="m11 9 6 6m0-6-6 6" /></svg>
);
export const MicIcon = ({ className, off }: P & { off?: boolean }) => (
  <svg {...base} className={className}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />{off && <path d="M4 4l16 16" />}</svg>
);
export const PauseIcon = ({ className }: P) => <svg {...base} className={className}><path d="M9 5v14M15 5v14" /></svg>;
export const GridIcon = ({ className }: P) => (
  <svg {...base} strokeWidth={3.500} className={className}>
    <path d="M6 5h.01M12 5h.01M18 5h.01M6 11h.01M12 11h.01M18 11h.01M6 17h.01M12 17h.01M18 17h.01" />
  </svg>
);

const I = (d: React.ReactNode) => ({ className }: P) => <svg {...base} className={className}>{d}</svg>;
export const DashboardIcon = I(<><rect x="3" y="3" width="7.500" height="9" rx="2" /><rect x="13.500" y="3" width="7.500" height="5" rx="2" /><rect x="13.500" y="11" width="7.500" height="10" rx="2" /><rect x="3" y="15" width="7.500" height="6" rx="2" /></>);
export const WaveIcon = I(<path d="M3 12h2M7 8v8M11 4v16M15 8v8M19 11v2" />);
export const ListIcon = I(<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />);
export const ChatIcon = I(<path d="M21 12a8 8 0 0 1-11.600 7.100L4 20l1-4.600A8 8 0 1 1 21 12z" />);
export const UsersIcon = I(<><circle cx="9" cy="8" r="3.500" /><path d="M2.500 20a6.500 6.500 0 0 1 13 0" /><circle cx="17.500" cy="9" r="2.500" /><path d="M17 14a5 5 0 0 1 4.500 5" /></>);
export const HashIcon = I(<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />);
export const PulseIcon = I(<path d="M3 12h4l3-8 4 16 3-8h4" />);
export const ShieldIcon = I(<><path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6z" /><path d="m9 12 2 2 4-4" /></>);
export const SunIcon = I(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400" /></>);
export const MoonIcon = I(<path d="M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z" />);
export const LogoutIcon = I(<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9" />);
export const MenuIcon = I(<path d="M4 6h16M4 12h16M4 18h16" />);
export const CloseIcon = I(<path d="M6 6l12 12M18 6 6 18" />);
export const ArrowOutIcon = I(<path d="M7 17 17 7M9 7h8v8" />);
export const ArrowInIcon = I(<path d="M17 7 7 17M15 17H7V9" />);
export const ClockIcon = I(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
export const CheckCircleIcon = I(<><path d="M22 11.100V12a10 10 0 1 1-5.900-9.100" /><path d="M22 4 12 14l-3-3" /></>);
