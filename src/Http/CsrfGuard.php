<?php

declare(strict_types=1);

namespace App\Http;

use App\Config\Env;

/**
 * Enforces strict Origin/Referer validation and non-simple request headers
 * on every mutating HTTP call (POST, DELETE) to prevent CSRF without extra roundtrips.
 */
final class CsrfGuard
{
    public static function validate(Request $request): void
    {
        if (!in_array($request->method, ['POST', 'DELETE', 'PUT', 'PATCH'], true)) {
            return;
        }

        $origin = $request->header('origin');
        $referer = $request->header('referer');

        if ($origin !== null && $origin !== '') {
            if (!self::isOriginAllowed($origin)) {
                Response::error('UNAUTHORIZED', 'Origin not allowed.', 403);
            }
        } elseif ($referer !== null && $referer !== '') {
            $parts = parse_url($referer);
            if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
                Response::error('UNAUTHORIZED', 'Invalid referer header.', 403);
            }
            $refOrigin = strtolower($parts['scheme'] . '://' . $parts['host']);
            if (!empty($parts['port'])) {
                $refOrigin .= ':' . (int) $parts['port'];
            }
            if (!self::isOriginAllowed($refOrigin)) {
                Response::error('UNAUTHORIZED', 'Referer origin not allowed.', 403);
            }
        } elseif (Env::isProduction()) {
            // In production, require explicit Origin or Referer on browser mutations
            $hasCustomHeader = $request->header('x-requested-with') !== null;
            if (!$hasCustomHeader) {
                Response::error('UNAUTHORIZED', 'Missing origin verification.', 403);
            }
        }

        // Require non-simple header (X-Requested-With: fetch or application/json)
        $xrw = strtolower((string) $request->header('x-requested-with', ''));
        $ct = strtolower((string) $request->header('content-type', ''));
        $isFetchHeader = $xrw === 'fetch' || $xrw === 'xmlhttprequest';
        $isJsonCt = str_starts_with($ct, 'application/json');

        if (!$isFetchHeader && !$isJsonCt) {
            Response::error('UNAUTHORIZED', 'Missing required request header.', 403);
        }
    }

    public static function isOriginAllowed(string $origin): bool
    {
        $normalized = strtolower(rtrim(trim($origin), '/'));
        if ($normalized === '') {
            return false;
        }

        foreach (Env::allowedOrigins() as $allowed) {
            if (strtolower(rtrim($allowed, '/')) === $normalized) {
                return true;
            }
        }

        // Allow localhost / 127.0.0.1 in non-production for `php -S` local dev
        if (!Env::isProduction()) {
            $host = parse_url($normalized, PHP_URL_HOST);
            if (in_array($host, ['localhost', '127.0.0.1'], true)) {
                return true;
            }
        }

        return false;
    }
}
