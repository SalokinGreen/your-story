"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from "react";
import { logger } from "@/app/misc/logger";

export type NotificationType = "success" | "failure" | "info" | "warning";

export interface Notification {
  id: string;
  message: string;
  type: NotificationType;
  duration?: number;
}

interface NotificationContextType {
  notifications: Notification[];
  addNotification: (
    message: string,
    type: NotificationType,
    duration?: number
  ) => void;
  removeNotification: (id: string) => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined
);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [queue, setQueue] = useState<Omit<Notification, "id">[]>([]);
  const removeNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const next = queue[0];
  const timed = notifications.find((item) => (item.duration ?? 0) > 0);
  // Expiry has its own effect: a message joining the queue must not restart
  // the time already running on the one being shown.
  useEffect(() => {
    if (!timed?.duration) return;
    const timer = setTimeout(() => removeNotification(timed.id), timed.duration);
    return () => clearTimeout(timer);
  }, [timed, removeNotification]);

  useEffect(() => {
    if (timed || !next) return;
    const timer = setTimeout(() => {
      const notification = { ...next, id: Math.random().toString(36).slice(2, 9) };
      setNotifications((prev) => [...prev, notification]);
      setQueue((prev) => prev.slice(1));
    }, 300);
    return () => clearTimeout(timer);
  }, [next, timed]);

  const addNotification = useCallback(
    (message: string, type: NotificationType, duration = 4000) => {
      // Log errors and warnings to session storage
      if (type === "failure") {
        logger.error(`Notification: ${message}`);
      } else if (type === "warning") {
        logger.warn(`Notification: ${message}`);
      } else if (type === "info") {
        logger.info(`Notification: ${message}`);
      }
      // Don't log success notifications to avoid clutter

      setQueue((prev) => [...prev, { message, type, duration }]);
    },
    []
  );

  return (
    <NotificationContext.Provider
      value={{ notifications, addNotification, removeNotification }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotification() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error("useNotification must be used within NotificationProvider");
  }
  return context;
}
