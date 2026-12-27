"use client";

import React, { useEffect } from "react";
import { DynamicIcon } from "./DynamicIcon";
import { useViewportHeight } from "../misc/useViewportHeight";
import { useBackHandler } from "../misc/useBackHandler";

interface FullScreenViewProps {
  title: string;
  subtitle?: string;
  icon?: string;
  onClose: () => void;
  onBack?: () => void;
  headerActions?: React.ReactNode;
  tabs?: React.ReactNode;
  tabsClassName?: string;
  nav?: React.ReactNode;
  navClassName?: string;
  footer?: React.ReactNode;
  bodyClassName?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * A menu/settings surface that takes over the entire viewport - the
 * game/app-like alternative to a small centered modal card. Used for the
 * app's larger, content-heavy menus; small yes/no confirmations and
 * transient prompts should keep the classic centered-card treatment.
 */
export default function FullScreenView({
  title,
  subtitle,
  icon,
  onClose,
  onBack,
  headerActions,
  tabs,
  tabsClassName,
  nav,
  navClassName,
  footer,
  bodyClassName,
  className = "z-50",
  children,
}: FullScreenViewProps) {
  const viewportHeight = useViewportHeight();
  // Android back steps back inside the view when it has a back, else closes it
  // (decision 133). Registered here once for every full-screen menu.
  useBackHandler(true, onBack ?? onClose);

  // This view covers the viewport, but the page underneath is still
  // scrollable: on mobile that shows up as the whole screen sliding around
  // (and the address bar collapsing and expanding) whenever a drag lands
  // anywhere that isn't the body's own scroll area. Lock the document while
  // the takeover is mounted, restoring whatever was set before so a nested
  // FullScreenView - or the story page, which locks scrolling itself -
  // doesn't get unlocked when the inner one closes.
  useEffect(() => {
    const html = document.documentElement.style;
    const body = document.body.style;
    const previous = {
      htmlOverflow: html.overflow,
      bodyOverflow: body.overflow,
      bodyOverscroll: body.overscrollBehavior,
    };
    html.overflow = "hidden";
    body.overflow = "hidden";
    body.overscrollBehavior = "none";
    return () => {
      html.overflow = previous.htmlOverflow;
      body.overflow = previous.bodyOverflow;
      body.overscrollBehavior = previous.bodyOverscroll;
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 ${className} flex flex-col h-dvh bg-ys-bg text-ys-text animate-fade-in`}
      style={viewportHeight ? { height: `${viewportHeight}px` } : undefined}
    >
      <div className="shrink-0 flex items-center justify-between gap-3 px-3 sm:px-6 py-3 sm:py-4 border-b border-ys-border bg-ys-bg/95 backdrop-blur-2xl">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {onBack && (
            <button
              onClick={onBack}
              title="Back"
              aria-label="Back"
              className="p-2 -ml-1 text-ys-muted hover:text-ys-text hover:bg-ys-surface-2 rounded-lg transition-colors"
            >
              <DynamicIcon name="ArrowLeft" className="w-5 h-5" />
            </button>
          )}
          {icon && (
            <span className="p-1.5 sm:p-2 rounded-lg bg-ys-accent/10 ring-1 ring-ys-accent/20 shrink-0">
              <DynamicIcon
                name={icon}
                className="w-4 h-4 sm:w-5 sm:h-5 text-ys-accent"
              />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-bold text-ys-text truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-ys-muted truncate">{subtitle}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {headerActions}
          <button
            onClick={onClose}
            title="Close"
            aria-label="Close"
            className="p-2 text-ys-muted hover:text-ys-text hover:bg-ys-surface-2 rounded-lg transition-colors"
          >
            <DynamicIcon name="X" className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        </div>
      </div>

      {tabs && (
        <div
          className={`shrink-0 border-b border-ys-border overflow-x-auto scrollbar-hide ${tabsClassName ?? ""}`}
        >
          {tabs}
        </div>
      )}

      <div className="flex-1 flex overflow-hidden min-h-0">
        {nav && (
          <nav
            className={`shrink-0 border-r border-ys-border overflow-y-auto bg-ys-surface ${navClassName ?? ""}`}
          >
            {nav}
          </nav>
        )}
        <div
          className={`flex-1 overflow-y-auto min-h-0 ${bodyClassName ?? "p-4 sm:p-6"}`}
        >
          {children}
        </div>
      </div>

      {footer && (
        <div className="shrink-0 border-t border-ys-border bg-ys-surface">
          {footer}
        </div>
      )}
    </div>
  );
}
