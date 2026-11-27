interface RitmoLogoProps {
  size?: number;
  rounded?: boolean;
}

/**
 * Logo vettoriale fedele ad assets/logo-original-180.png:
 * fondo verde bosco #24563D, R morbida avorio #F6F4EE con onda finale e punto terracotta #C25934.
 */
export function RitmoLogo({ size = 34, rounded = true }: RitmoLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="512" height="512" rx={rounded ? 116 : 0} fill="#24563D" />
      <path
        d="M156 368V154C156 146 162 140 170 140H236C279 140 310 166 310 206C310 242 286 266 251 271L294 344C304 361 327 363 340 347L347 338C357 325 370 319 384 319"
        stroke="#F6F4EE"
        strokeWidth="34"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M156 271H240"
        stroke="#F6F4EE"
        strokeWidth="34"
        strokeLinecap="round"
      />
      <circle cx="382" cy="364" r="18" fill="#C25934" />
    </svg>
  );
}
