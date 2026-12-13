import type { ReactNode } from "react";

export interface CalloutBannerProps {
  icon?: ReactNode;
  children: ReactNode;
}

export function CalloutBanner({ icon, children }: CalloutBannerProps) {
  return (
    <div className="signature-callout">
      {icon}
      <p>{children}</p>
    </div>
  );
}
