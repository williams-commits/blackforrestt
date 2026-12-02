import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

export function MarketAssetLink({
  href,
  unavailable,
  className,
  style,
  children,
}: {
  href: string;
  unavailable: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  if (unavailable) {
    return (
      <span
        aria-disabled="true"
        title="Market data unavailable"
        className={`${className ?? ""} cursor-not-allowed opacity-50`}
        style={style}
      >
        {children}
        <span className="sr-only">Market data unavailable</span>
      </span>
    );
  }

  return (
    <Link href={href} className={className} style={style}>
      {children}
    </Link>
  );
}
