/** Clean a typed phone number to +E.164, or return null when it does not look like one */
export function normalizeNumber(raw: unknown): string | null {
    const n = String(raw ?? "").replace(/[\s\-().]/g, "").replace(/^00/, "+");
    return /^\+[1-9]\d{6,14}$/.test(n) ? n : null;
  }
  