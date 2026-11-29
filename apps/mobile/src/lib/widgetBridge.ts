import type { WidgetSnapshot } from './habit';

/** Native widget bridge. No native widget target is configured in this build: nothing to update. */
export function pushWidgetSnapshot(_snapshot: WidgetSnapshot): void {}
