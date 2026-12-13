import type { ReactNode } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  RefreshCw,
  X,
} from "lucide-react";
import { Button } from "./Button";

export type AlertTone = "error" | "warning" | "info" | "success";

const ALERT_ICONS: Record<AlertTone, typeof AlertCircle> = {
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle2,
};

export interface AlertBannerProps {
  tone?: AlertTone;
  title?: ReactNode;
  children: ReactNode;
  compact?: boolean;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  className?: string;
}

export function AlertBanner({
  tone = "info",
  title,
  children,
  compact = false,
  onRetry,
  retryLabel = "Retry",
  onDismiss,
  className = "",
}: AlertBannerProps) {
  const Icon = ALERT_ICONS[tone];
  const isUrgent = tone === "error" || tone === "warning";

  return (
    <div
      className={`ui-alert ui-alert--${tone} ${
        compact ? "ui-alert--compact" : ""
      } ${className}`.trim()}
      role={isUrgent ? "alert" : "status"}
      aria-live={isUrgent ? "assertive" : "polite"}
    >
      <span className="ui-alert__icon" aria-hidden="true">
        <Icon size={compact ? 13 : 15} />
      </span>

      <div className="ui-alert__body">
        {title && <strong className="ui-alert__title">{title}</strong>}
        <div className="ui-alert__desc">{children}</div>
      </div>

      {(onRetry || onDismiss) && (
        <div className="ui-alert__actions">
          {onRetry && (
            <Button
              variant="ghost"
              size="xs"
              leftIcon={<RefreshCw size={11} />}
              onClick={onRetry}
            >
              {retryLabel}
            </Button>
          )}
          {onDismiss && (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              onClick={onDismiss}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
