import { cn } from '#/lib/utils'

/** The mark: a calendar with a confirmed check (source: new-icon.svg at the repo root). */
export function LogoMark({ className }: { className?: string }) {
  // new-icon.svg, with the viewBox cropped to the artwork so it reads at 16–24px
  return (
    // width/height keep it icon-sized even before the stylesheet has loaded (slow networks)
    <svg
      viewBox="150 178 724 724"
      width="24"
      height="24"
      aria-hidden
      className={cn('size-6 shrink-0', className)}
    >
      <rect x="176" y="266" width="664" height="614" rx="120" fill="#FAFAFC" />
      <path d="M176 386a120 120 0 0 1 120-120h424a120 120 0 0 1 120 120v40H176Z" fill="#006BFB" />
      <g fill="#C8DEFB">
        <rect x="310" y="190" width="76" height="171" rx="38" />
        <rect x="630" y="190" width="76" height="171" rx="38" />
      </g>
      <g fill="#A7CBFB">
        <rect x="259" y="490" width="132" height="122" rx="30" />
        <rect x="442" y="490" width="132" height="122" rx="30" />
        <rect x="259" y="663" width="132" height="122" rx="30" />
        <rect x="442" y="663" width="132" height="122" rx="30" />
      </g>
      <circle cx="690" cy="732" r="164" fill="#09BA75" />
      <path
        d="m621 732 50 50 97-97"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="46"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Logo({ className, mark }: { className?: string; mark?: string }) {
  return (
    <span
      className={cn('flex items-center gap-2 text-[15px] font-semibold tracking-tight', className)}
    >
      <LogoMark className={mark} />
      Jinx Day
    </span>
  )
}
