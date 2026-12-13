import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ReactNode,
} from "react";
import { Loader2 } from "lucide-react";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "destructive"
  | "pill";

export type ButtonSize = "xs" | "sm" | "md";

interface BaseButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
  iconOnly?: boolean;
  isLoading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export type ButtonAsButtonProps = BaseButtonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof BaseButtonProps> & {
    href?: undefined;
  };

export type ButtonAsAnchorProps = BaseButtonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof BaseButtonProps> & {
    href: string;
  };

export type ButtonProps = ButtonAsButtonProps | ButtonAsAnchorProps;

export function Button(props: ButtonProps) {
  const {
    variant = "secondary",
    size = "sm",
    active = false,
    iconOnly = false,
    isLoading = false,
    leftIcon,
    rightIcon,
    className = "",
    children,
    ...rest
  } = props;

  const classes = [
    "ui-btn",
    `ui-btn--${variant}`,
    `ui-btn--${size}`,
    iconOnly ? "ui-btn--icon-only" : "",
    active ? "is-active" : "",
    isLoading ? "is-loading" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      {isLoading ? (
        <Loader2 size={13} className="ui-btn__spinner" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      {children}
      {rightIcon}
    </>
  );

  if (typeof props.href === "string") {
    const anchorProps = rest as Omit<
      AnchorHTMLAttributes<HTMLAnchorElement>,
      keyof BaseButtonProps
    >;
    return (
      <a className={classes} {...anchorProps}>
        {content}
      </a>
    );
  }

  const {
    type = "button",
    disabled,
    ...buttonProps
  } = rest as Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    keyof BaseButtonProps
  >;

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || isLoading}
      aria-pressed={variant === "pill" || active ? Boolean(active) : undefined}
      {...buttonProps}
    >
      {content}
    </button>
  );
}
