/**
 * Backward-compatible wrapper around packages/shared/src/icons.ts (60 vendored Lucide icons, ISC license).
 */
import { LUCIDE_ICONS, pickIcon, renderLucideIcon } from "./icons.ts";

export const EXPLAINER_ICONS: Record<string, string> = LUCIDE_ICONS;
export { pickIcon };

export function renderSvgIcon(iconName: string, size = 36, color = "currentColor", strokeWidth = 2): string {
  return renderLucideIcon(iconName, size, color, strokeWidth);
}
