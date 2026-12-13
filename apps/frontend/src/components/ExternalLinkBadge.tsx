import { ExternalLink } from "lucide-react";

interface ExternalLinkBadgeProps {
  href: string;
  label: string;
}

export function ExternalLinkBadge({ href, label }: ExternalLinkBadgeProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="external-link-badge"
    >
      <span>{label}</span>
      <ExternalLink size={11} />
    </a>
  );
}
