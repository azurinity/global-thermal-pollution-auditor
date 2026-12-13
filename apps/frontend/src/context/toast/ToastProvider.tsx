import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ToastViewport } from "../../components/Toast";
import {
  ToastContext,
  type ToastItem,
  type ToastOptions,
  type ToastTone,
} from "./ToastContext";

type TimerRegistry = Map<string, number>;

const MAX_VISIBLE_TOASTS = 4;
const DEFAULT_DURATION_MS = 3600;

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<TimerRegistry>(new Map());
  const counterRef = useRef<number>(0);

  const dismissToast = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const scheduleDismiss = useCallback((id: string, durationMs: number) => {
    if (durationMs <= 0) return;
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, durationMs);
    timersRef.current.set(id, timer);
  }, []);

  const pauseDismiss = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const showToast = useCallback(
    (tone: ToastTone, message: string, options?: ToastOptions): string => {
      counterRef.current += 1;
      const id = `toast-${Date.now()}-${counterRef.current}`;
      const durationMs = options?.durationMs ?? DEFAULT_DURATION_MS;

      const nextItem: ToastItem = {
        id,
        tone,
        title: options?.title,
        message,
        durationMs,
      };

      setToasts((prev) => {
        const trimmed = prev.slice(-(MAX_VISIBLE_TOASTS - 1));
        return [...trimmed, nextItem];
      });

      scheduleDismiss(id, durationMs);
      return id;
    },
    [scheduleDismiss],
  );

  const success = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("success", message, options),
    [showToast],
  );

  const error = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("error", message, { durationMs: 5200, ...options }),
    [showToast],
  );

  const info = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("info", message, options),
    [showToast],
  );

  const warning = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("warning", message, { durationMs: 4400, ...options }),
    [showToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const value = useMemo(
    () => ({
      toasts,
      showToast,
      success,
      error,
      info,
      warning,
      dismissToast,
    }),
    [toasts, showToast, success, error, info, warning, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport
        toasts={toasts}
        onDismiss={dismissToast}
        onPause={pauseDismiss}
        onResume={scheduleDismiss}
      />
    </ToastContext.Provider>
  );
}
