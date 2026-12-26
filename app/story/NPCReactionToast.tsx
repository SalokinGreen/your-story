"use client";

import { useState, useEffect, useEffectEvent } from "react";
import { NPCReaction } from "../misc/structs";
import { StoredPortrait } from "../components/StoryImage";

interface NPCReactionToastProps {
  reaction: NPCReaction;
  onDismiss: () => void;
}

export default function NPCReactionToast({
  reaction,
  onDismiss,
}: NPCReactionToastProps) {
  const [isExiting, setIsExiting] = useState(false);
  const [progress, setProgress] = useState(100);

  const dismiss = useEffectEvent(onDismiss);
  useEffect(() => {
    if (isExiting) {
      const timeout = setTimeout(() => dismiss(), 300);
      return () => clearTimeout(timeout);
    }
    const timer = setInterval(() => setProgress((prev) => Math.max(0, prev - 1.25)), 50);
    const timeout = setTimeout(() => setIsExiting(true), 4000);
    return () => {
      clearInterval(timer);
      clearTimeout(timeout);
    };
  }, [isExiting]);

  return (
    <div
      className={`
        pointer-events-auto cursor-pointer
        flex items-center gap-3 
        bg-ys-surface
        backdrop-blur-sm
        border border-ys-border
        rounded-xl shadow-2xl
        px-4 py-3
        min-w-[280px] max-w-[360px]
        transform transition-all duration-300 ease-out
        ${
          isExiting
            ? "opacity-0 translate-x-4 scale-95"
            : "opacity-100 translate-x-0 scale-100"
        }
        hover:bg-ys-text/10
      `}
      onClick={() => setIsExiting(true)}
      style={{
        animation: isExiting ? "" : "slideInRight 0.3s ease-out",
      }}
    >
      {/* NPC Avatar */}
      <div className="relative shrink-0">
        <StoredPortrait
          imageId={reaction.npcPortraitImageId}
          alt={reaction.npcName}
          className="w-12 h-12 rounded-full object-cover object-top ring-2 ring-ys-border"
        >
          {reaction.npcImage ? (
            <img
              src={reaction.npcImage}
              alt={reaction.npcName}
              className="w-12 h-12 rounded-full object-cover object-top ring-2 ring-ys-border"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-ys-text/15 flex items-center justify-center ring-2 ring-ys-border">
              <span className="text-ys-text text-lg font-bold">
                {reaction.npcName.charAt(0).toUpperCase()}
              </span>
            </div>
          )}
        </StoredPortrait>
        {/* Online-style indicator dot */}
        <div className="absolute -bottom-0.5 -right-0.5 w-4 h-4 bg-ys-success rounded-full border-2 border-ys-surface flex items-center justify-center">
          {reaction.emoji && (
            <span className="text-[10px]">{reaction.emoji}</span>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ys-text truncate">
            {reaction.npcName}
          </span>
          <span className="text-ys-text truncate">{reaction.reaction}</span>
          {reaction.emoji && !reaction.npcImage && (
            <span className="text-lg shrink-0">{reaction.emoji}</span>
          )}
        </div>
        {reaction.context && (
          <p className="text-sm text-ys-muted truncate mt-0.5">
            {reaction.context}
          </p>
        )}
      </div>

      {/* Progress bar at bottom */}
      <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-ys-border rounded-b-xl overflow-hidden">
        <div
          className="h-full bg-ys-accent transition-all duration-50 ease-linear"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

// Container for multiple NPC reactions
interface NPCReactionContainerProps {
  reactions: (NPCReaction & { toastId: number })[];
  onDismissReaction: (id: number) => void;
}

export function NPCReactionContainer({
  reactions,
  onDismissReaction,
}: NPCReactionContainerProps) {
  if (reactions.length === 0) return null;

  return (
    <div className="fixed bottom-20 right-4 z-50 flex flex-col-reverse gap-3 pointer-events-none">
      {reactions.map((reaction) => (
        <NPCReactionToast
          key={reaction.toastId}
          reaction={reaction}
          onDismiss={() => onDismissReaction(reaction.toastId)}
        />
      ))}
      <style jsx global>{`
        @keyframes slideInRight {
          from {
            opacity: 0;
            transform: translateX(100%);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }
      `}</style>
    </div>
  );
}
