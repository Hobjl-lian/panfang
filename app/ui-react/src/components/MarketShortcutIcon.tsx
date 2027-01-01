const gamepad = (
  <>
    <rect x="6" y="5" width="8" height="6" rx="3" opacity=".45" />
    <rect x="18" y="5" width="8" height="6" rx="3" opacity=".45" />
    <path
      fillRule="evenodd"
      d="M10 8h12c4.1 0 6.2 2.7 7.3 7.1l1.1 5.6c1.1 5.9-4.3 8.7-8.2 4.5l-1.6-1.8c-.9-1-1.7-1.4-3.1-1.4h-3c-1.4 0-2.2.4-3.1 1.4l-1.6 1.8c-3.9 4.2-9.3 1.4-8.2-4.5l1.1-5.6C3.8 10.7 5.9 8 10 8Z
         M8.7 13a1.3 1.3 0 0 1 2.6 0v1.3h1.3a1.3 1.3 0 0 1 0 2.6h-1.3v1.3a1.3 1.3 0 0 1-2.6 0v-1.3H7.4a1.3 1.3 0 0 1 0-2.6h1.3Z
         M20.5 15.6a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 1 0 0-3.6M24.3 11.9a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 1 0 0-3.6"
    />
  </>
);

const icons = {
  free: (
    <>
      <path
        d="M16 10C15 5 12 2.4 9.5 3.5 6 5 7.2 10 11 10h10c3.8 0 5-5 1.5-6.5C20 2.4 17 5 16 10Z"
        fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round" opacity=".55"
      />
      <rect x="2" y="9" width="28" height="6.5" rx="2.8" />
      <path d="M4 19q0-1.3 1.3-1.3h7.6q1.4 0 1.4 1.4v9q0 1.2-1.3 1.2H9q-5 0-5-5Zm24 0q0-1.3-1.3-1.3h-7.6q-1.4 0-1.4 1.4v9q0 1.2 1.3 1.2h4q5 0 5-5Z" />
    </>
  ),
  album: (
    <>
      <path opacity=".45" d="M4.7 23.4Q2.9 22.6 2.5 20L1.2 9.7Q.6 4.9 5.5 4.2L18 2.5Q22.8 1.8 24 6H12Q4.7 6 4.7 13Z" />
      <path
        fillRule="evenodd"
        d="M12.5 8H24q6 0 6 6v9q0 6-6 6H12.5q-6 0-6-6v-9q0-6 6-6Z
           M13.7 11.6a2.35 2.35 0 1 0 0 4.7 2.35 2.35 0 1 0 0-4.7
           M10.6 22.9l2.6-3q1.4-1.6 3-.2l1.4 1.2 3.2-4.2q1.5-2 3 0l2.7 4.1V23q0 2.6-2.9 2.6H12.1q-3.5 0-1.5-2.7Z"
      />
    </>
  ),
  dynamic: (
    <>
      <path d="M12.3 4.5c.9-2.9 4.6-2.9 5.5 0 1.8 5.6 3.7 7.5 9.3 9.3 2.9.9 2.9 4.6 0 5.5-5.6 1.8-7.5 3.7-9.3 9.3-.9 2.9-4.6 2.9-5.5 0-1.8-5.6-3.7-7.5-9.3-9.3-2.9-.9-2.9-4.6 0-5.5 5.6-1.8 7.5-3.7 9.3-9.3Z" />
      <circle cx="26.4" cy="5.2" r="3.3" opacity=".55" />
      <circle cx="4.6" cy="27" r="2.4" opacity=".45" />
    </>
  ),
  minimal_digit: (
    <>
      <path opacity=".5" d="M8 7Q8 .5 13 .5h6Q24 .5 24 7Zm0 18q0 6.5 5 6.5h6q5 0 5-6.5Z" />
      <path
        fillRule="evenodd"
        d="M12 4h8q8.5 0 8.5 8.5v7Q28.5 28 20 28h-8q-8.5 0-8.5-8.5v-7Q3.5 4 12 4Z
           M14.2 10.4a1.8 1.8 0 0 1 3.6 0v4.7l4.1 2.4a1.8 1.8 0 0 1-1.8 3.1l-5-2.9a1.8 1.8 0 0 1-.9-1.6Z"
      />
    </>
  ),
  game: gamepad,
  game_aux: gamepad,
  tool: (
    <>
      <circle cx="16" cy="16" r="12.5" fill="none" stroke="currentColor" strokeWidth="2.5" opacity=".45" />
      <circle cx="16" cy="16" r="8.3" fill="none" stroke="currentColor" strokeWidth="6.4" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
        <rect key={angle} x="12.6" y="1.5" width="6.8" height="7" rx="2.5" transform={`rotate(${angle} 16 16)`} />
      ))}
    </>
  ),
  study: (
    <>
      <path opacity=".45" d="M1 11q0-3 3-3h24q3 0 3 3v13q0 3-3 3-6-.6-10.5 1.6-1.5.8-3 0Q10 26.4 4 27q-3 0-3-3Z" />
      <path d="M3.5 7q0-2.7 2.8-2.7 4.2 0 7.1 1.6 1.4.8 1.4 2.5v15.2q0 1.7-1.6 1-3.2-1.4-7.1-1.3-2.6 0-2.6-2.6Zm25 0q0-2.7-2.8-2.7-4.2 0-7.1 1.6-1.4.8-1.4 2.5v15.2q0 1.7 1.6 1 3.2-1.4 7.1-1.3 2.6 0 2.6-2.6Z" />
      <path d="M21 4.7q2.2-.7 4.4-.7v8q0 1.4-1.1.6l-1.1-.8-1.1.8q-1.1.8-1.1-.6Z" fill="var(--to)" />
    </>
  ),
  mine: (
    <g transform="rotate(-15 16 16)">
      <path opacity=".5" d="M17 5h6q5 0 5 5v4q-5.8-1.2-5.8 3.1T28 20v3q0 5-5 5h-6v-6c6.8.7 6.8-10.7 0-10Z" />
      <path d="M14.7 5H9Q4 5 4 10v3c-4.5-.5-4.5 7.5 0 7v3q0 5 5 5h5.7v-7.6q0-1.5 1.6-.9c5.5 2.1 5.5-8.2 0-6q-1.6.6-1.6-.9Z" />
    </g>
  ),
  media_sync: (
    <>
      <rect x="5.5" y="3" width="21" height="8" rx="4" opacity=".45" />
      <path
        fillRule="evenodd"
        d="M9 8h14q7 0 7 7v6q0 7-7 7H9q-7 0-7-7v-6q0-7 7-7Z
           M12.7 14.3q0-2.6 2.4-1.3l6 3.5q2.3 1.5 0 3l-6 3.5q-2.4 1.3-2.4-1.3Z"
      />
    </>
  ),
  tool_eff: (
    <>
      <circle cx="16" cy="16" r="13.5" opacity=".45" />
      <path d="M18.5 1.9c1.8-1.9 4.6-.6 4 2l-2.1 8.4h4c2.6 0 3.5 2.6 1.8 4.4L13.5 30.1c-1.8 1.9-4.6.6-4-2l2.1-8.4h-4c-2.6 0-3.5-2.6-1.8-4.4Z" />
    </>
  ),
  more: (
    <>
      <rect x="3" y="4" width="11.5" height="11.5" rx="4.8" />
      <rect x="18.2" y="2.8" width="11.5" height="11.5" rx="4.1" transform="rotate(25 24 8.5)" opacity=".58" />
      <rect x="3" y="18" width="11.5" height="11.5" rx="4.8" />
      <rect x="17" y="18" width="11.5" height="11.5" rx="4.8" />
    </>
  ),
};

export type ShortcutCode = keyof typeof icons;

export function MarketShortcutIcon({ code }: { code: ShortcutCode }) {
  return (
    <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      {icons[code]}
    </svg>
  );
}
