export const LIMITS = [0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50, null] as const;
export type SpeedLimitValue = (typeof LIMITS)[number];
export const MAX_SIMULTANEOUS = 5;
