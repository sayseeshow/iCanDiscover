<?php

declare(strict_types=1);

namespace App\Http;

use App\Config\Env;

/**
 * Standardized HTTP JSON, binary, redirect, and SSE response helpers.
 * Ensures strict security headers and zero internal leakage in errors.
 */
final class Response
{
    public static function securityHeaders(bool $isApi = true): void
    {
        if (headers_sent()) {
            return;
        }
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: strict-origin-when-cross-origin');
        if (Env::isProduction()) {
            header('Strict-Transport-Security: max-age=31536000; includeSubDomains');
        }
        if ($isApi) {
            header('Cache-Control: no-store, max-age=0');
        }
    }

    public static function applyCors(Request $request): void
    {
        if (headers_sent()) {
            return;
        }
        $origin = $request->header('origin');
        if ($origin !== null && CsrfGuard::isOriginAllowed($origin)) {
            header('Access-Control-Allow-Origin: ' . $origin);
            header('Vary: Origin');
            header('Access-Control-Allow-Credentials: true');
            header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
            header('Access-Control-Allow-Headers: Content-Type, X-Guest-Session-Id, X-Requested-With, Authorization');
        }
    }

    /**
     * @param array<string, mixed> $payload
     */
    public static function json(array $payload, int $status = 200, array $extraHeaders = []): never
    {
        if (!headers_sent()) {
            http_response_code($status);
            self::securityHeaders(true);
            header('Content-Type: application/json; charset=utf-8');
            foreach ($extraHeaders as $k => $v) {
                header($k . ': ' . $v);
            }
        }
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function error(
        string $code,
        string $message,
        int $status = 400,
        ?int $retryAfterSeconds = null
    ): never {
        $err = [
            'code' => $code,
            'message' => $message,
        ];
        $headers = [];
        if ($retryAfterSeconds !== null && $retryAfterSeconds > 0) {
            $err['retryAfterSeconds'] = $retryAfterSeconds;
            $headers['Retry-After'] = (string) $retryAfterSeconds;
        }
        self::json(['error' => $err], $status, $headers);
    }

    public static function redirect(string $location, int $status = 302): never
    {
        if (!headers_sent()) {
            http_response_code($status);
            self::securityHeaders(false);
            header('Location: ' . $location);
        }
        exit;
    }

    public static function binary(string $bytes, string $contentType, int $status = 200): never
    {
        if (!headers_sent()) {
            http_response_code($status);
            self::securityHeaders(true);
            header('Content-Type: ' . $contentType);
            header('Content-Length: ' . strlen($bytes));
        }
        echo $bytes;
        exit;
    }

    public static function startSse(): void
    {
        if (function_exists('ini_set')) {
            @ini_set('zlib.output_compression', '0');
            @ini_set('implicit_flush', '1');
        }
        while (ob_get_level() > 0) {
            @ob_end_flush();
        }
        if (!headers_sent()) {
            http_response_code(200);
            self::securityHeaders(true);
            header('Content-Type: text/event-stream; charset=utf-8');
            header('Cache-Control: no-cache, no-transform');
            header('X-Accel-Buffering: no');
            header('Content-Encoding: none');
        }
        @flush();
    }

    /**
     * @param array<string, mixed> $data
     */
    public static function sseEvent(string $event, array $data): void
    {
        echo 'event: ' . $event . "\n";
        echo 'data: ' . json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n\n";
        if (ob_get_level() > 0) {
            @ob_flush();
        }
        @flush();
    }
}
