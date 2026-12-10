// Keep BB's prompt box from collapsing and re-expanding when closing the model
// picker popover with an outside click. While the popover is open, preventing
// focus loss on outside mousedown lets Radix close on pointerdown without a
// blur/refocus flicker, while inputs and links keep normal interaction.
// Adapted from Beautiful Chat (https://github.com/diip3sh/bb-plugin-beautiful-chat, MIT).
const POPOVER = '[data-radix-popper-content-wrapper] > [role="dialog"]:has([data-provider-logo]):has([role="listbox"])';
const KEEPS_FOCUS = 'input, textarea, select, [contenteditable="true"]';

export function mountModelPopoverFocus(): () => void {
  const onMouseDown = (event: MouseEvent) => {
    const popover = document.querySelector(POPOVER);
    const target = event.target as Element | null;
    if (!popover || !target || popover.contains(target) || target.closest(KEEPS_FOCUS)) return;
    event.preventDefault();
  };
  document.addEventListener("mousedown", onMouseDown, true);
  return () => document.removeEventListener("mousedown", onMouseDown, true);
}
