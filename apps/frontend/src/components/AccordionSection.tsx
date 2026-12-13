import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export interface AccordionSectionProps {
  title: string;
  icon?: ReactNode;
  open: boolean;
  onToggle: () => void;
  badge?: ReactNode;
  children: ReactNode;
}

export function AccordionSection({
  title,
  icon,
  open,
  onToggle,
  badge,
  children,
}: AccordionSectionProps) {
  return (
    <section className={`ui-accordion ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="ui-accordion__trigger"
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className="ui-accordion__title">
          {icon}
          <span>{title}</span>
        </span>
        <span className="ui-accordion__meta">
          {badge !== undefined && badge !== null && (
            <span className="ui-accordion__badge tabular-nums">{badge}</span>
          )}
          <ChevronDown
            size={14}
            className={`ui-accordion__chevron ${open ? "is-open" : ""}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {open && <div className="ui-accordion__body">{children}</div>}
    </section>
  );
}
