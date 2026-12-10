// Pin infinite CSS animations (loaders, shimmers) to the document clock so
// timeline rows remounted while streaming never visibly jump back to frame 0.
// Adapted from Beautiful Chat (https://github.com/diip3sh/bb-plugin-beautiful-chat, MIT).
export function mountPhaseSync(): () => void {
  const sync = (event: AnimationEvent) => {
    const now = document.timeline.currentTime;
    if (now === null) return;
    const target = event.target as Element;
    for (const animation of target.getAnimations({ subtree: true })) {
      const effect = animation.effect as KeyframeEffect | null;
      if (effect?.target === target && effect.getTiming().iterations === Infinity) {
        animation.currentTime = now;
      }
    }
  };
  document.addEventListener("animationstart", sync, true);
  return () => document.removeEventListener("animationstart", sync, true);
}
