/** Small stroke icons drawn inline, so the Forge bundle needs no icon dependency. */
const paths = {
  overview: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  lab: 'M9 3h6M10 3v6l-5.5 9A2 2 0 0 0 6.200 21h11.600a2 2 0 0 0 1.700-3L14 9V3M7.500 15h9',
  governance: 'M12 3l7.500 3v5.500c0 4.500-3 8-7.500 9.500-4.500-1.500-7.500-5-7.500-9.500V6zM9 12l2.200 2.200L15.200 10',
  trust: 'M7 3c0 6 10 6 10 12v6M17 3c0 6-10 6-10 12v6M8 6h8M8 18h8M10 12h4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  sidebar: 'M4 5h16v14H4zM10 5v14',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M7 10l5 5 5-5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  project: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16 16l4.500 4.500',
  sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600L19 19M19 5l-1.400 1.400M6.400 17.600L5 19',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  activity: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 8v4.500l3 2',
  scenario: 'M4 18l5-9 4 5 3-6 4 10zM8 5h.010M12 4h.010',
  guide: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM9.800 9.700a2.300 2.300 0 1 1 3.200 2.100c-.700.300-1 .800-1 1.500M12 16h.010',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  inspect: 'M4 5h16M4 10h9M4 15h6M15 13a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM17.200 18.200L20 21',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

/** Original KING mark: a three-point crown resting on a shield. */
export function KingMark() {
  return <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
    <path d="M17 1.500 31 6v10.500c0 8-5.800 13.500-14 16-8.200-2.500-14-8-14-16V6z" fill="#6a5bd6" />
    <path d="M9 12.500l4 3.200L17 9.500l4 6.200 4-3.200-1.700 8.500H10.700zM10.700 22.800h12.600v2H10.700z" fill="#fff" />
  </svg>;
}
