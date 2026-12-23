/** Set in vite.config.ts. Only builds made by the deploy workflow have a number. */
declare const __BUILD__: { number: string | null; commit: string; date: string };
