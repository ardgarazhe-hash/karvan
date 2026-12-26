/** The KARVAN mark: a K whose stem is a road. */
export default function Logo({ size = 40 }: { size?: number }) {
  return <svg className="karvan-mark" width={size * 1.58} height={size} viewBox="50 58 1168 732" aria-hidden="true">
    <defs><linearGradient id="karvan-bronze" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stopColor="#e2bb92" /><stop offset=".5" stopColor="#c08d58" /><stop offset="1" stopColor="#8b6b3d" /></linearGradient></defs>
    <g fill="url(#karvan-bronze)">
      <path d="M362 62H673L562 306C420 345 290 420 163 545Z" />
      <path d="M895 62H1213L1015 200C870 208 730 240 600 298Z" />
      <path d="M55 786C150 560 480 290 1000 234C930 248 880 258 850 265C500 350 235 560 187 786Z" />
      <path d="M280 786C330 570 560 350 900 258L985 238C700 320 455 500 450 786Z" />
      <path d="M630 460C730 350 900 240 1140 214C980 245 880 300 838 370L1188 738H880Z" />
    </g>
  </svg>;
}
