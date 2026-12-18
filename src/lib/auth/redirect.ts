const TRUSTED_DUMMY_ORIGIN = "https://voney.invalid";

/**
 * Sanitizes a post-authentication redirect path to strictly allow relative same-origin paths.
 * Blocks protocol-relative URLs (`//...`), backslash bypasses (`/\...`), external origins,
 * non-HTTP schemes, and control characters.
 */
export function sanitizeRedirectPath(
  rawNext: string | null | undefined,
  fallback = "/",
): string {
  if (typeof rawNext !== "string" || !rawNext) {
    return fallback;
  }

  if (/[\u0000-\u001F\u007F]/.test(rawNext) || rawNext.includes("\\")) {
    return fallback;
  }

  if (!rawNext.startsWith("/") || rawNext.startsWith("//")) {
    return fallback;
  }

  try {
    const parsed = new URL(rawNext, TRUSTED_DUMMY_ORIGIN);
    if (
      parsed.origin !== TRUSTED_DUMMY_ORIGIN ||
      !parsed.pathname.startsWith("/") ||
      parsed.pathname.startsWith("//")
    ) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
